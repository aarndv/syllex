//! On-demand search of portable study data in the selected vault.
use crate::{cards, notes};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceType {
    Note,
    CardFront,
    CardBack,
}

#[derive(Serialize)]
pub struct Hit {
    pub source_type: SourceType,
    pub title: String,
    pub snippet: String,
    pub score: u32,
    pub module: Option<String>,
    pub note_id: Option<String>,
    pub offset: Option<usize>,
    pub deck_id: Option<String>,
    pub card_id: Option<String>,
}

#[derive(Serialize)]
pub struct Results {
    pub hits: Vec<Hit>,
    pub skipped_notes: usize,
    pub cards_error: Option<String>,
    pub notes_error: Option<String>,
}

fn position(text: &str, query: &str) -> Option<usize> {
    let folded = text.to_lowercase();
    let byte = folded.find(query)?;
    Some(folded[..byte].chars().count())
}

fn snippet(text: &str, offset: usize, length: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    let start = offset.saturating_sub(45);
    let end = (offset + length + 65).min(chars.len());
    let clean: String = chars[start..end]
        .iter()
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        clean,
        if end < chars.len() { "…" } else { "" }
    )
}

pub fn search(root: &Path, query: &str) -> Results {
    let mut result = Results {
        hits: vec![],
        skipped_notes: 0,
        cards_error: None,
        notes_error: None,
    };
    let query = query.trim().to_lowercase();
    if query.chars().count() < 2 || query.chars().count() > 120 {
        return result;
    }
    match notes::search_sources(root) {
        Ok((sources, skipped)) => {
            result.skipped_notes = skipped;
            for note in sources {
                if let Some(offset) = position(&note.content, &query) {
                    result.hits.push(Hit {
                        source_type: SourceType::Note,
                        title: note
                            .module
                            .rsplit('/')
                            .next()
                            .unwrap_or(&note.module)
                            .into(),
                        snippet: snippet(&note.content, offset, query.chars().count()),
                        score: 70 + if offset == 0 { 10 } else { 0 },
                        module: Some(note.module),
                        note_id: Some(note.id),
                        offset: Some(offset),
                        deck_id: None,
                        card_id: None,
                    });
                }
            }
        }
        Err(error) => result.notes_error = Some(error),
    }
    match cards::read(root) {
        Ok(snapshot) => {
            for deck in snapshot.data.decks {
                for card in deck.cards {
                    for (source_type, text, base) in [
                        (SourceType::CardFront, &card.question, 90),
                        (SourceType::CardBack, &card.answer, 80),
                    ] {
                        if let Some(offset) = position(text, &query) {
                            result.hits.push(Hit {
                                source_type,
                                title: deck.name.clone(),
                                snippet: snippet(text, offset, query.chars().count()),
                                score: base + if offset == 0 { 10 } else { 0 },
                                module: None,
                                note_id: None,
                                offset: None,
                                deck_id: Some(deck.id.clone()),
                                card_id: Some(card.id.clone()),
                            });
                        }
                    }
                }
            }
        }
        Err(error) => result.cards_error = Some(error),
    }
    result
        .hits
        .sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.title.cmp(&b.title)));
    result.hits.truncate(50);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::{Card, CardData, Deck};

    #[test]
    fn card_sides_rank_and_empty_deck_is_safe() {
        let root = tempfile::tempdir().unwrap();
        cards::save(
            root.path(),
            CardData {
                decks: vec![
                    Deck {
                        id: "one".into(),
                        name: "Empty".into(),
                        cards: vec![],
                    },
                    Deck {
                        id: "two".into(),
                        name: "Biology".into(),
                        cards: vec![Card {
                            id: "card".into(),
                            question: "Mitosis begins".into(),
                            answer: "Mitosis ends".into(),
                            tag: None,
                        }],
                    },
                ],
            },
            None,
        )
        .unwrap();
        let result = search(root.path(), "mitosis");
        assert_eq!(result.hits.len(), 2);
        assert!(matches!(result.hits[0].source_type, SourceType::CardFront));
        assert_eq!(result.hits[0].deck_id.as_deref(), Some("two"));
        assert!(search(root.path(), "nothing").hits.is_empty());
    }

    #[test]
    fn note_edits_and_invalid_bytes_refresh_results() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("chapter.md"), "source module").unwrap();
        let note = notes::open(root.path(), "chapter.md").unwrap();
        assert!(search(root.path(), "photosynthesis").hits.is_empty());
        notes::save(
            root.path(),
            &note.id,
            "Photosynthesis happens here",
            &note.revision,
        )
        .unwrap();
        let result = search(root.path(), "photosynthesis");
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].module.as_deref(), Some("chapter.md"));
        let managed = crate::portable::ensure(root.path()).unwrap();
        std::fs::write(
            managed.join("notes").join(format!("{}.md", note.id)),
            [0xff],
        )
        .unwrap();
        let result = search(root.path(), "photosynthesis");
        assert!(result.hits.is_empty());
        assert_eq!(result.skipped_notes, 1);
    }
}
