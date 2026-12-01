use crate::cards::Card;
use serde::Serialize;
use std::{fs, io::Write, path::Path};

#[derive(Serialize)]
pub struct PreviewRow {
    pub line: usize,
    pub question: String,
    pub answer: String,
    pub tag: Option<String>,
    pub error: Option<String>,
}

fn separator_valid(separator: &str) -> bool {
    !separator.is_empty()
        && separator.chars().count() <= 8
        && !separator.chars().any(|c| c.is_control() || c == '\\')
}

fn unescape(value: &str) -> Result<String, String> {
    let mut output = String::new();
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => output.push('\n'),
                Some('\\') => output.push('\\'),
                _ => return Err("Invalid backslash escape".into()),
            }
        } else {
            output.push(c);
        }
    }
    Ok(output)
}

fn escape(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\n', "\\n")
}

pub fn parse(content: &str, separator: &str) -> Result<Vec<PreviewRow>, String> {
    if !separator_valid(separator) {
        return Err("Choose a separator of 1–8 non-control characters, without a backslash".into());
    }
    let mut rows = Vec::new();
    for (index, raw) in content.lines().enumerate() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if line.trim().is_empty() {
            continue;
        }
        let fields: Vec<_> = line.split(separator).collect();
        let mut row = PreviewRow {
            line: index + 1,
            question: String::new(),
            answer: String::new(),
            tag: None,
            error: None,
        };
        if fields.len() < 2 || fields.len() > 3 {
            row.error = Some("Expected question, answer, and optional tag fields".into());
        } else {
            let decoded: Result<Vec<_>, _> = fields.iter().map(|field| unescape(field)).collect();
            match decoded {
                Ok(decoded) => {
                    row.question = decoded[0].clone();
                    row.answer = decoded[1].clone();
                    row.tag = decoded.get(2).filter(|tag| !tag.trim().is_empty()).cloned();
                    if row.question.trim().is_empty() || row.answer.trim().is_empty() {
                        row.error = Some("Question and answer cannot be blank".into());
                    } else if row.question.chars().count() > 10_000
                        || row.answer.chars().count() > 10_000
                        || row
                            .tag
                            .as_ref()
                            .is_some_and(|tag| tag.chars().count() > 120)
                    {
                        row.error = Some("Card text exceeds the supported length".into());
                    }
                }
                Err(error) => row.error = Some(error),
            }
        }
        rows.push(row);
    }
    Ok(rows)
}

pub fn preview_file(path: &Path, separator: &str) -> Result<Vec<PreviewRow>, String> {
    let meta = path
        .symlink_metadata()
        .map_err(|_| "Import file is unavailable")?;
    if !meta.file_type().is_file() || meta.len() > 8 * 1024 * 1024 {
        return Err("Import must be a regular UTF-8 file under 8 MB".into());
    }
    let content =
        fs::read_to_string(path).map_err(|_| "Import file must contain valid UTF-8 text")?;
    parse(&content, separator)
}

pub fn export_file(
    vault: &Path,
    path: &Path,
    separator: &str,
    cards: &[Card],
) -> Result<(), String> {
    if !separator_valid(separator) {
        return Err("Invalid card separator".into());
    }
    let root = vault
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable")?;
    let parent = path
        .parent()
        .ok_or("Export destination has no parent")?
        .canonicalize()
        .map_err(|_| "Export destination folder is unavailable")?;
    if parent.starts_with(&root) {
        return Err("Export destination must be outside the selected vault".into());
    }
    if path
        .symlink_metadata()
        .is_ok_and(|m| !m.file_type().is_file())
    {
        return Err("Export destination must be a regular file".into());
    }
    let mut output = String::new();
    for card in cards {
        if card.question.contains(separator)
            || card.answer.contains(separator)
            || card.tag.as_ref().is_some_and(|tag| tag.contains(separator))
        {
            return Err("A card contains the chosen separator; choose another separator".into());
        }
        output.push_str(&escape(&card.question));
        output.push_str(separator);
        output.push_str(&escape(&card.answer));
        if let Some(tag) = &card.tag {
            output.push_str(separator);
            output.push_str(&escape(tag));
        }
        output.push('\n');
    }
    let mut staged =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "Could not stage card export")?;
    staged
        .write_all(output.as_bytes())
        .map_err(|_| "Could not write card export")?;
    staged
        .as_file()
        .sync_all()
        .map_err(|_| "Could not sync card export")?;
    staged
        .persist(path)
        .map_err(|_| "Could not publish card export")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_escapes_and_flags_bad_rows() {
        let rows = parse("Q|A\\nline|tag\nBad|\nExtra|A|tag|four\n", "|").unwrap();
        assert_eq!(rows[0].answer, "A\nline");
        assert_eq!(rows[0].tag.as_deref(), Some("tag"));
        assert!(rows[1].error.is_some() && rows[2].error.is_some());
        assert!(parse("Q|A\\q", "|").unwrap()[0].error.is_some());
    }
    #[test]
    fn file_boundaries_and_round_trip() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let card = Card {
            id: "a".into(),
            question: "One\nTwo".into(),
            answer: "A\\B".into(),
            tag: Some("tag".into()),
        };
        let path = outside.path().join("cards.txt");
        export_file(vault.path(), &path, "::", &[card]).unwrap();
        let rows = preview_file(&path, "::").unwrap();
        assert_eq!(rows[0].question, "One\nTwo");
        assert_eq!(rows[0].answer, "A\\B");
        assert!(export_file(vault.path(), &vault.path().join("cards.txt"), "::", &[]).is_err());
    }
}
