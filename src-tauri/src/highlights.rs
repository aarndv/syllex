use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;

const SCHEMA_VERSION: i64 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HighlightRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Highlight {
    pub id: String,
    pub page_number: u32,
    pub color: String,
    pub rects: Vec<HighlightRect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

fn validate_comment(comment: &str) -> Result<(), String> {
    if comment.trim().is_empty()
        || comment.chars().count() > 4_000
        || comment
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err("Invalid highlight comment".into());
    }
    Ok(())
}

fn validated_document(vault_root: &str, relative_path: &str) -> Result<PathBuf, String> {
    let root = Path::new(vault_root)
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable".to_string())?;
    let document = root
        .join(relative_path)
        .canonicalize()
        .map_err(|_| "Document is unavailable".to_string())?;
    if !document.starts_with(&root) || !document.is_file() {
        return Err("Document is outside the selected vault".to_string());
    }
    let supported = document
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| matches!(value.to_ascii_lowercase().as_str(), "pdf" | "ppt" | "pptx"));
    if !supported {
        return Err("Highlights require a PDF or presentation".to_string());
    }
    Ok(document)
}

fn migrate(connection: &mut Connection) -> Result<(), String> {
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|_| "Could not read highlight database version".to_string())?;
    if version > SCHEMA_VERSION {
        return Err("Highlight database was created by a newer Syllex version".to_string());
    }
    if version == 0 {
        let transaction = connection
            .transaction()
            .map_err(|_| "Could not start highlight database migration".to_string())?;
        transaction
            .execute_batch(
                "CREATE TABLE highlights (
                    id TEXT PRIMARY KEY,
                    document_path TEXT NOT NULL,
                    page_number INTEGER NOT NULL CHECK (page_number > 0),
                    color TEXT NOT NULL,
                    rects_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX highlights_document_page ON highlights(document_path, page_number);
                PRAGMA user_version = 1;",
            )
            .map_err(|_| "Could not migrate highlight database".to_string())?;
        transaction
            .commit()
            .map_err(|_| "Could not commit highlight database migration".to_string())?;
    }
    Ok(())
}

fn open_at(path: &Path) -> Result<Connection, String> {
    let mut connection =
        Connection::open(path).map_err(|_| "Could not open highlight database".to_string())?;
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|_| "Could not configure highlight database".to_string())?;
    migrate(&mut connection)?;
    Ok(connection)
}

fn open_for_app(app: &tauri::AppHandle) -> Result<Connection, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not locate application data".to_string())?;
    std::fs::create_dir_all(&data_dir)
        .map_err(|_| "Could not create application data directory".to_string())?;
    open_at(&data_dir.join("highlights.sqlite3"))
}

pub(crate) fn validate_highlight(highlight: &Highlight) -> Result<(), String> {
    if let Some(comment) = &highlight.comment {
        validate_comment(comment)?;
    }
    if highlight.id.len() > 64
        || highlight.id.len() < 8
        || !highlight
            .id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        || highlight.page_number == 0
        || highlight.page_number > 100_000
        || !matches!(
            highlight.color.as_str(),
            "gold"
                | "yellow"
                | "orange"
                | "rose"
                | "pink"
                | "mint"
                | "lime"
                | "teal"
                | "blue"
                | "violet"
        )
        || highlight.rects.is_empty()
        || highlight.rects.len() > 128
    {
        return Err("Invalid highlight".to_string());
    }
    for rect in &highlight.rects {
        if ![rect.x, rect.y, rect.width, rect.height]
            .into_iter()
            .all(|value| value.is_finite() && (0.0..=1.0).contains(&value))
            || rect.width <= 0.0
            || rect.height <= 0.0
            || rect.x + rect.width > 1.000_001
            || rect.y + rect.height > 1.000_001
        {
            return Err("Invalid highlight geometry".to_string());
        }
    }
    Ok(())
}

pub fn set_comment(
    app: &tauri::AppHandle,
    vault_root: &str,
    relative_path: &str,
    id: &str,
    expected_comment: Option<String>,
    comment: Option<String>,
) -> Result<(), String> {
    if let Some(value) = &comment {
        validate_comment(value)?;
    }
    let _ = validated_document(vault_root, relative_path)?;
    let (mut study, revision) = crate::study::selected_read(app, Path::new(vault_root))?
        .ok_or("Portable study data is unavailable")?;
    let key = relative_path.replace('\\', "/");
    let entry = study
        .highlights
        .get_mut(&key)
        .ok_or("Highlight is unavailable")?;
    if !crate::study::fingerprint_matches(Path::new(vault_root), &key, &entry.sha256)? {
        return Err(
            "This module changed since its highlights were saved; study data needs recovery".into(),
        );
    }
    let item = entry
        .items
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or("Highlight is unavailable")?;
    update_comment(item, expected_comment.as_deref(), comment)?;
    crate::study::save(Path::new(vault_root), &study, Some(&revision))?;
    Ok(())
}

fn update_comment(
    item: &mut Highlight,
    expected_comment: Option<&str>,
    comment: Option<String>,
) -> Result<(), String> {
    if item.comment.as_deref() != expected_comment {
        return Err("Highlight comment changed outside this editor; reload before saving".into());
    }
    item.comment = comment;
    Ok(())
}

pub fn list(
    app: &tauri::AppHandle,
    vault_root: &str,
    relative_path: &str,
) -> Result<Vec<Highlight>, String> {
    let document = validated_document(vault_root, relative_path)?;
    if let Some((study, _)) = crate::study::selected_read(app, Path::new(vault_root))? {
        let key = relative_path.replace('\\', "/");
        return match study.highlights.get(&key) {
            Some(set)
                if crate::study::fingerprint_matches(Path::new(vault_root), &key, &set.sha256)? =>
            {
                Ok(set.items.clone())
            }
            Some(_) => Err(
                "This module changed since its highlights were saved; study data needs recovery"
                    .into(),
            ),
            None => Ok(Vec::new()),
        };
    }
    let connection = open_for_app(app)?;
    let mut statement = connection
        .prepare("SELECT id, page_number, color, rects_json FROM highlights WHERE document_path = ?1 ORDER BY created_at, rowid")
        .map_err(|_| "Could not read highlights".to_string())?;
    let rows = statement
        .query_map([document.to_string_lossy().as_ref()], |row| {
            let rects_json: String = row.get(3)?;
            let rects =
                serde_json::from_str(&rects_json).map_err(|_| rusqlite::Error::InvalidQuery)?;
            Ok(Highlight {
                id: row.get(0)?,
                page_number: row.get(1)?,
                color: row.get(2)?,
                rects,
                comment: None,
            })
        })
        .map_err(|_| "Could not read highlights".to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|_| "Could not decode highlights".to_string())
}

pub fn insert(
    app: &tauri::AppHandle,
    vault_root: &str,
    relative_path: &str,
    highlight: Highlight,
) -> Result<(), String> {
    validate_highlight(&highlight)?;
    let document = validated_document(vault_root, relative_path)?;
    if let Some((mut study, revision)) = crate::study::selected_read(app, Path::new(vault_root))? {
        let key = relative_path.replace('\\', "/");
        let sha256 = crate::study::fingerprint_file(&document)?;
        let entry = study
            .highlights
            .entry(key)
            .or_insert(crate::study::HighlightSet {
                sha256: sha256.clone(),
                items: Vec::new(),
            });
        if entry.sha256 != sha256 {
            return Err(
                "This module changed since its highlights were saved; study data needs recovery"
                    .into(),
            );
        }
        if entry.items.iter().any(|item| item.id == highlight.id) {
            return Err("Highlight already exists".into());
        }
        entry.items.push(highlight);
        crate::study::save(Path::new(vault_root), &study, Some(&revision))?;
        return Ok(());
    }
    let connection = open_for_app(app)?;
    let rects_json = serde_json::to_string(&highlight.rects)
        .map_err(|_| "Could not encode highlight".to_string())?;
    connection
        .execute(
            "INSERT INTO highlights(id, document_path, page_number, color, rects_json) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![highlight.id, document.to_string_lossy(), highlight.page_number, highlight.color, rects_json],
        )
        .map_err(|_| "Could not save highlight".to_string())?;
    Ok(())
}

pub fn delete(
    app: &tauri::AppHandle,
    vault_root: &str,
    relative_path: &str,
    id: &str,
) -> Result<(), String> {
    let document = validated_document(vault_root, relative_path)?;
    if let Some((mut study, revision)) = crate::study::selected_read(app, Path::new(vault_root))? {
        let key = relative_path.replace('\\', "/");
        if let Some(entry) = study.highlights.get_mut(&key) {
            if !crate::study::fingerprint_matches(Path::new(vault_root), &key, &entry.sha256)? {
                return Err("This module changed since its highlights were saved; study data needs recovery".into());
            }
            entry.items.retain(|item| item.id != id);
            crate::study::save(Path::new(vault_root), &study, Some(&revision))?;
        }
        return Ok(());
    }
    let connection = open_for_app(app)?;
    connection
        .execute(
            "DELETE FROM highlights WHERE document_path = ?1 AND id = ?2",
            params![document.to_string_lossy(), id],
        )
        .map_err(|_| "Could not remove highlight".to_string())?;
    Ok(())
}

pub fn move_document(
    app: &tauri::AppHandle,
    old_path: &Path,
    new_path: &Path,
) -> Result<(), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not locate application data".to_string())?;
    let database_path = data_dir.join("highlights.sqlite3");
    if !database_path.exists() {
        return Ok(());
    }
    let mut connection = open_at(&database_path)?;
    move_paths(&mut connection, old_path, new_path)
}

fn move_paths(connection: &mut Connection, old_path: &Path, new_path: &Path) -> Result<(), String> {
    let paths = {
        let mut statement = connection
            .prepare("SELECT DISTINCT document_path FROM highlights")
            .map_err(|_| "Could not read highlight metadata".to_string())?;
        let result = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|_| "Could not read highlight metadata".to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| "Could not read highlight metadata".to_string())?;
        result
    };
    let transaction = connection
        .transaction()
        .map_err(|_| "Could not start highlight metadata move".to_string())?;
    for path in paths {
        if let Ok(suffix) = Path::new(&path).strip_prefix(old_path) {
            let destination = new_path.join(suffix);
            transaction
                .execute(
                    "UPDATE highlights SET document_path = ?1 WHERE document_path = ?2",
                    params![destination.to_string_lossy(), path],
                )
                .map_err(|_| "Could not move highlight metadata".to_string())?;
        }
    }
    transaction
        .commit()
        .map_err(|_| "Could not commit highlight metadata move".to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_creates_versioned_table_and_reopens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("highlights.sqlite3");
        let connection = open_at(&path).unwrap();
        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 1);
        drop(connection);
        open_at(&path).unwrap();
    }

    #[test]
    fn rejects_escape_and_bad_geometry() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.pdf"), b"test").unwrap();
        assert!(validated_document(dir.path().to_str().unwrap(), "../note.pdf").is_err());
        assert!(validated_document(dir.path().to_str().unwrap(), "note.pdf").is_ok());
        let highlight = Highlight {
            id: "12345678-1234".to_string(),
            page_number: 1,
            color: "gold".to_string(),
            rects: vec![HighlightRect {
                x: 0.9,
                y: 0.1,
                width: 0.2,
                height: 0.1,
            }],
            comment: None,
        };
        assert!(validate_highlight(&highlight).is_err());
    }

    #[test]
    fn accepts_extended_highlight_palette() {
        for color in [
            "gold", "yellow", "orange", "rose", "pink", "mint", "lime", "teal", "blue", "violet",
        ] {
            let highlight = Highlight {
                id: "12345678-1234".to_string(),
                page_number: 1,
                color: color.to_string(),
                rects: vec![HighlightRect {
                    x: 0.1,
                    y: 0.1,
                    width: 0.2,
                    height: 0.1,
                }],
                comment: None,
            };
            assert!(validate_highlight(&highlight).is_ok(), "{color}");
        }
    }

    #[test]
    fn validates_plain_text_comments() {
        assert!(validate_comment("Reason for this mark\nSecond line").is_ok());
        assert!(validate_comment("  ").is_err());
        assert!(validate_comment("bad\0text").is_err());
        assert!(validate_comment(&"a".repeat(4_001)).is_err());
    }

    #[test]
    fn stale_comment_edit_preserves_current_value_and_mark() {
        let mut item = Highlight {
            id: "12345678".into(),
            page_number: 3,
            color: "gold".into(),
            rects: vec![HighlightRect {
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.4,
            }],
            comment: Some("newer".into()),
        };
        let original = item.clone();
        assert!(update_comment(&mut item, Some("older"), Some("lost".into())).is_err());
        assert_eq!(item, original);
        update_comment(&mut item, Some("newer"), None).unwrap();
        assert!(item.comment.is_none());
        assert_eq!(item.rects, original.rects);
    }

    #[test]
    fn moving_a_folder_updates_only_its_highlights() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("course");
        let new = dir.path().join("renamed");
        let untouched = dir.path().join("course-other").join("c.pdf");
        for (id, path) in [
            ("one", old.join("a.pdf")),
            ("two", old.join("sub").join("b.pdf")),
            ("three", untouched.clone()),
        ] {
            connection.execute(
                "INSERT INTO highlights(id, document_path, page_number, color, rects_json) VALUES (?1, ?2, 1, 'gold', '[]')",
                params![id, path.to_string_lossy()],
            ).unwrap();
        }
        move_paths(&mut connection, &old, &new).unwrap();
        let mut statement = connection
            .prepare("SELECT document_path FROM highlights ORDER BY rowid")
            .unwrap();
        let paths: Vec<String> = statement
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            paths.iter().map(PathBuf::from).collect::<Vec<_>>(),
            [new.join("a.pdf"), new.join("sub").join("b.pdf"), untouched]
        );
    }
}
