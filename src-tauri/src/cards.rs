use crate::portable::{self, RecordKind};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CardData {
    pub decks: Vec<Deck>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Deck {
    pub id: String,
    pub name: String,
    pub cards: Vec<Card>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub id: String,
    pub question: String,
    pub answer: String,
    pub tag: Option<String>,
}

#[derive(Serialize)]
pub struct CardSnapshot {
    pub data: CardData,
    pub revision: Option<String>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn valid_text(text: &str, limit: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= limit
        && !text
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
}

fn validate(data: &CardData) -> Result<(), String> {
    let mut deck_ids = HashSet::new();
    let mut deck_names = HashSet::new();
    let mut card_ids = HashSet::new();
    for deck in &data.decks {
        if !valid_id(&deck.id) || !deck_ids.insert(&deck.id) {
            return Err("Deck IDs must be unique and valid".into());
        }
        if !valid_text(&deck.name, 120) || !deck_names.insert(deck.name.trim().to_lowercase()) {
            return Err("Deck names must be unique and 1–120 characters".into());
        }
        for card in &deck.cards {
            if !valid_id(&card.id) || !card_ids.insert(&card.id) {
                return Err("Card IDs must be unique and valid".into());
            }
            if !valid_text(&card.question, 10_000) || !valid_text(&card.answer, 10_000) {
                return Err("Card questions and answers must contain 1–10,000 characters".into());
            }
            if card.tag.as_ref().is_some_and(|tag| !valid_text(tag, 120)) {
                return Err("Card tags must contain 1–120 characters".into());
            }
        }
    }
    Ok(())
}

pub fn read(root: &Path) -> Result<CardSnapshot, String> {
    let Some((value, revision)) = portable::read_record(root, RecordKind::Cards)? else {
        return Ok(CardSnapshot {
            data: CardData::default(),
            revision: None,
        });
    };
    let data: CardData = serde_json::from_value(value)
        .map_err(|_| "Portable cards are invalid; saved data was preserved".to_string())?;
    validate(&data)?;
    Ok(CardSnapshot {
        data,
        revision: Some(revision),
    })
}

pub fn save(
    root: &Path,
    data: CardData,
    expected_revision: Option<&str>,
) -> Result<String, String> {
    validate(&data)?;
    let value = serde_json::to_value(data).map_err(|_| "Could not encode cards".to_string())?;
    portable::write_record(root, RecordKind::Cards, &value, expected_revision)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_survive_copy_and_stale_writes_fail() {
        let source = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        let data = CardData {
            decks: vec![Deck {
                id: "deck-1".into(),
                name: "History".into(),
                cards: vec![Card {
                    id: "card-1".into(),
                    question: "When?".into(),
                    answer: "Today".into(),
                    tag: Some("Unit 1".into()),
                }],
            }],
        };
        let revision = save(source.path(), data, None).unwrap();
        assert!(save(source.path(), CardData::default(), None).is_err());
        let managed = portable::ensure(source.path()).unwrap();
        let copied = target.path().join(managed.file_name().unwrap());
        std::fs::create_dir_all(copied.join("records")).unwrap();
        for name in ["owner", "manifest.json", "records/cards.json"] {
            std::fs::copy(managed.join(name), copied.join(name)).unwrap();
        }
        let snapshot = read(target.path()).unwrap();
        assert_eq!(
            snapshot.data.decks[0].cards[0].tag.as_deref(),
            Some("Unit 1")
        );
        assert_eq!(snapshot.revision.as_deref(), Some(revision.as_str()));
    }

    #[test]
    fn invalid_or_corrupt_edits_preserve_last_good_record() {
        let root = tempfile::tempdir().unwrap();
        let revision = save(root.path(), CardData::default(), None).unwrap();
        let invalid = CardData {
            decks: vec![Deck {
                id: "one".into(),
                name: "Deck".into(),
                cards: vec![Card {
                    id: "card".into(),
                    question: " ".into(),
                    answer: "A".into(),
                    tag: None,
                }],
            }],
        };
        assert!(save(root.path(), invalid, Some(&revision)).is_err());
        assert_eq!(
            read(root.path()).unwrap().revision.as_deref(),
            Some(revision.as_str())
        );
    }
}
