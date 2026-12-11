//! Portable companion notes. Module paths are identities, never note file paths.
use crate::{
    original,
    portable::{self, RecordKind},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

static NOTE_LOCK: Mutex<()> = Mutex::new(());
const MAX_NOTE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    id: String,
    module: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source_sha256: Option<String>,
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum PageLinkStatus {
    Ready,
    Unbound,
    Changed,
}

#[derive(Serialize)]
pub struct CompanionNote {
    pub id: String,
    pub module: String,
    pub content: String,
    pub revision: String,
}

#[derive(Serialize)]
pub struct UnlinkedNote {
    pub id: String,
    pub module: String,
}

#[derive(Serialize)]
pub struct NoteSearchSource {
    pub id: String,
    pub module: String,
    pub content: String,
}

/// Read existing companion notes without creating a note for any module.
pub fn search_sources(root: &Path) -> Result<(Vec<NoteSearchSource>, usize), String> {
    let (list, _) = entries(root)?;
    let mut sources = Vec::new();
    let mut skipped = 0;
    for entry in &list {
        match read_note(root, entry) {
            Ok(note) => sources.push(NoteSearchSource {
                id: note.id,
                module: note.module,
                content: note.content,
            }),
            Err(_) => skipped += 1,
        }
    }
    Ok((sources, skipped))
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn entries(root: &Path) -> Result<(Vec<Entry>, Option<String>), String> {
    let Some((value, revision)) = portable::read_record(root, RecordKind::Notes)? else {
        return Ok((vec![], None));
    };
    let list: Vec<Entry> = serde_json::from_value(value)
        .map_err(|_| "Notes index is invalid; original notes were preserved".to_string())?;
    let mut ids = std::collections::HashSet::new();
    let mut modules = std::collections::HashSet::new();
    for entry in &list {
        portable::validate_module_identity(&entry.module)?;
        if entry.source_sha256.as_ref().is_some_and(|hash| {
            hash.len() != 64
                || !hash
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }) {
            return Err("Notes index has an invalid source fingerprint".into());
        }
        if entry.id.len() != 64
            || !entry.id.bytes().all(|b| b.is_ascii_hexdigit())
            || !ids.insert(&entry.id)
            || !modules.insert(&entry.module)
        {
            return Err(
                "Notes index has duplicate or invalid entries; original notes were preserved"
                    .into(),
            );
        }
    }
    Ok((list, Some(revision)))
}

fn note_dir(root: &Path) -> Result<PathBuf, String> {
    let dir = portable::ensure(root)?.join("notes");
    match dir.symlink_metadata() {
        Ok(meta) if !meta.file_type().is_dir() => {
            return Err("Notes directory is not a regular directory".into())
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(&dir).map_err(|e| format!("Could not create notes directory: {e}"))?
        }
        Err(e) => return Err(format!("Could not inspect notes directory: {e}")),
    }
    Ok(dir)
}

fn note_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid note identity".into());
    }
    Ok(note_dir(root)?.join(format!("{id}.md")))
}

fn read_note(root: &Path, entry: &Entry) -> Result<CompanionNote, String> {
    let path = note_path(root, &entry.id)?;
    let meta = path
        .symlink_metadata()
        .map_err(|e| format!("Could not inspect note: {e}"))?;
    if !meta.file_type().is_file() || meta.len() > MAX_NOTE_BYTES {
        return Err("Note is not a regular file or exceeds 8 MiB".into());
    }
    let mut bytes = Vec::new();
    File::open(&path)
        .map_err(|e| format!("Could not open note: {e}"))?
        .take(MAX_NOTE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Could not read note: {e}"))?;
    if bytes.len() as u64 > MAX_NOTE_BYTES {
        return Err("Note exceeds 8 MiB".into());
    }
    let content =
        String::from_utf8(bytes.clone()).map_err(|_| "Note is not valid UTF-8".to_string())?;
    Ok(CompanionNote {
        id: entry.id.clone(),
        module: entry.module.clone(),
        content,
        revision: digest(&bytes),
    })
}

fn validate_source(root: &Path, module: &str) -> Result<(), String> {
    portable::validate_module_identity(module)?;
    let file = original::validated_module(root, module)?;
    if file.starts_with(portable::ensure(root)?) {
        return Err("Managed study data cannot be used as a course module".into());
    }
    Ok(())
}

pub fn open(root: &Path, module: &str) -> Result<CompanionNote, String> {
    let _guard = NOTE_LOCK.lock().map_err(|_| "Notes are unavailable")?;
    validate_source(root, module)?;
    let (mut list, revision) = entries(root)?;
    if let Some(entry) = list.iter().find(|entry| entry.module == module) {
        return read_note(root, entry);
    }
    let dir = note_dir(root)?;
    let (id, _path, file) = (0..100)
        .find_map(|attempt| {
            let id = if attempt == 0 {
                digest(module.as_bytes())
            } else {
                digest(format!("{module}\0{attempt}").as_bytes())
            };
            if list.iter().any(|entry| entry.id == id) {
                return None;
            }
            let path = dir.join(format!("{id}.md"));
            match OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => Some(Ok((id, path, file))),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => None,
                Err(error) => Some(Err(format!("Could not create note: {error}"))),
            }
        })
        .ok_or("Could not find a free note identity")??;
    file.sync_all()
        .map_err(|e| format!("Could not sync new note: {e}"))?;
    drop(file);
    let entry = Entry {
        id,
        module: module.into(),
        source_sha256: None,
    };
    list.push(entry.clone());
    if let Err(error) = portable::write_record(
        root,
        RecordKind::Notes,
        &serde_json::to_value(&list).map_err(|e| e.to_string())?,
        revision.as_deref(),
    ) {
        // Leave the staged note intact if indexing fails; external changes must never be removed.
        return Err(error);
    }
    read_note(root, &entry)
}

pub fn open_unlinked(root: &Path, id: &str) -> Result<CompanionNote, String> {
    let (list, _) = entries(root)?;
    let entry = list
        .iter()
        .find(|entry| entry.id == id)
        .ok_or("Note is not indexed")?;
    read_note(root, entry)
}

pub fn save(
    root: &Path,
    id: &str,
    content: &str,
    expected_revision: &str,
) -> Result<String, String> {
    let _guard = NOTE_LOCK.lock().map_err(|_| "Notes are unavailable")?;
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err("Note exceeds 8 MiB".into());
    }
    let (list, _) = entries(root)?;
    let entry = list
        .iter()
        .find(|entry| entry.id == id)
        .ok_or("Note is not indexed")?;
    let current = read_note(root, entry)?;
    if current.revision != expected_revision {
        return Err(
            "CONFLICT: Note changed outside Syllex. Your draft was not overwritten.".into(),
        );
    }
    let path = note_path(root, id)?;
    let dir = path.parent().ok_or("Notes directory is missing")?;
    let mut stage =
        tempfile::NamedTempFile::new_in(dir).map_err(|e| format!("Could not stage note: {e}"))?;
    stage
        .write_all(content.as_bytes())
        .map_err(|e| format!("Could not write note: {e}"))?;
    stage
        .as_file()
        .sync_all()
        .map_err(|e| format!("Could not sync note: {e}"))?;
    // Retain the last good bytes before publishing the replacement.
    let backup = path.with_extension("md.bak");
    let mut backup_stage = tempfile::NamedTempFile::new_in(dir)
        .map_err(|e| format!("Could not stage note backup: {e}"))?;
    backup_stage
        .write_all(current.content.as_bytes())
        .map_err(|e| format!("Could not write note backup: {e}"))?;
    backup_stage
        .as_file()
        .sync_all()
        .map_err(|e| format!("Could not sync note backup: {e}"))?;
    backup_stage
        .persist(&backup)
        .map_err(|e| format!("Could not publish note backup: {}", e.error))?;
    // Recheck after staging to catch edits made while the save was prepared.
    if read_note(root, entry)?.revision != expected_revision {
        return Err(
            "CONFLICT: Note changed outside Syllex. Your draft was not overwritten.".into(),
        );
    }
    stage
        .persist(&path)
        .map_err(|e| format!("Could not publish note: {}", e.error))?;
    Ok(digest(content.as_bytes()))
}

pub fn save_recovery(root: &Path, id: &str, content: &str) -> Result<String, String> {
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err("Recovery copy exceeds 8 MiB".into());
    }
    let (list, _) = entries(root)?;
    if !list.iter().any(|entry| entry.id == id) {
        return Err("Note is not indexed".into());
    }
    let dir = note_dir(root)?.join("recovery");
    match dir.symlink_metadata() {
        Ok(meta) if !meta.file_type().is_dir() => {
            return Err("Recovery directory is not a regular directory".into())
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(&dir).map_err(|e| format!("Could not create recovery directory: {e}"))?
        }
        Err(e) => return Err(format!("Could not inspect recovery directory: {e}")),
    }
    let mut file = tempfile::Builder::new()
        .prefix(&format!("{id}-"))
        .suffix(".md")
        .tempfile_in(&dir)
        .map_err(|e| format!("Could not create recovery copy: {e}"))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("Could not write recovery copy: {e}"))?;
    file.as_file()
        .sync_all()
        .map_err(|e| format!("Could not sync recovery copy: {e}"))?;
    let (_, path) = file
        .keep()
        .map_err(|e| format!("Could not keep recovery copy: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn unlinked(root: &Path) -> Result<Vec<UnlinkedNote>, String> {
    let (list, _) = entries(root)?;
    Ok(list
        .into_iter()
        .filter(|entry| validate_source(root, &entry.module).is_err())
        .map(|entry| UnlinkedNote {
            id: entry.id,
            module: entry.module,
        })
        .collect())
}

pub fn relink(root: &Path, id: &str, module: &str) -> Result<CompanionNote, String> {
    let _guard = NOTE_LOCK.lock().map_err(|_| "Notes are unavailable")?;
    validate_source(root, module)?;
    let (mut list, revision) = entries(root)?;
    if list.iter().any(|entry| entry.module == module) {
        return Err("This module already has a companion note".into());
    }
    let entry = list
        .iter_mut()
        .find(|entry| entry.id == id)
        .ok_or("Note is not indexed")?;
    if validate_source(root, &entry.module).is_ok() {
        return Err("This note is still linked to an existing module".into());
    }
    let page_module = ["pdf", "ppt", "pptx"].iter().any(|extension| {
        module
            .rsplit('.')
            .next()
            .is_some_and(|part| part.eq_ignore_ascii_case(extension))
    });
    let fingerprint = if entry.source_sha256.is_some() && page_module {
        Some(page_source_fingerprint(root, module)?)
    } else {
        None
    };
    entry.module = module.into();
    entry.source_sha256 = fingerprint;
    portable::write_record(
        root,
        RecordKind::Notes,
        &serde_json::to_value(&list).map_err(|e| e.to_string())?,
        revision.as_deref(),
    )?;
    open_unlinked(root, id)
}

fn page_source_fingerprint(root: &Path, module: &str) -> Result<String, String> {
    portable::validate_module_identity(module)?;
    let mut directory = root
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable")?;
    for segment in module.split('/') {
        let exact = fs::read_dir(&directory)
            .map_err(|_| "Could not inspect the module path")?
            .filter_map(Result::ok)
            .any(|item| item.file_name().to_str() == Some(segment));
        if !exact {
            return Err("Module path case changed; relink the note to the exact module".into());
        }
        directory.push(segment);
    }
    let file = original::validated_module(root, module)?;
    if file.starts_with(portable::ensure(root)?) {
        return Err("Managed study data is not a module".into());
    }
    let supported = file
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| ["pdf", "ppt", "pptx"].contains(&value.to_ascii_lowercase().as_str()));
    if !supported {
        return Err("Page links require a PDF or presentation module".into());
    }
    crate::study::fingerprint_file(&file)
}

pub fn page_link_status(root: &Path, id: &str) -> Result<PageLinkStatus, String> {
    let (list, _) = entries(root)?;
    let entry = list
        .iter()
        .find(|entry| entry.id == id)
        .ok_or("Note is not indexed")?;
    let current = page_source_fingerprint(root, &entry.module)?;
    Ok(match &entry.source_sha256 {
        None => PageLinkStatus::Unbound,
        Some(saved) if *saved == current => PageLinkStatus::Ready,
        Some(_) => PageLinkStatus::Changed,
    })
}

pub fn bind_page_links(root: &Path, id: &str, rebind_changed: bool) -> Result<(), String> {
    let _guard = NOTE_LOCK.lock().map_err(|_| "Notes are unavailable")?;
    let (mut list, revision) = entries(root)?;
    let entry = list
        .iter_mut()
        .find(|entry| entry.id == id)
        .ok_or("Note is not indexed")?;
    let current = page_source_fingerprint(root, &entry.module)?;
    if entry
        .source_sha256
        .as_ref()
        .is_some_and(|saved| saved != &current)
        && !rebind_changed
    {
        return Err("Source module changed; review it before rebinding page links".into());
    }
    if entry.source_sha256.as_deref() == Some(current.as_str()) {
        return Ok(());
    }
    entry.source_sha256 = Some(current);
    portable::write_record(
        root,
        RecordKind::Notes,
        &serde_json::to_value(&list).map_err(|e| e.to_string())?,
        revision.as_deref(),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_link_binding_pauses_on_change_and_follows_relink() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("one.pdf"), b"first").unwrap();
        let note = open(root.path(), "one.pdf").unwrap();
        assert_eq!(
            page_link_status(root.path(), &note.id).unwrap(),
            PageLinkStatus::Unbound
        );
        bind_page_links(root.path(), &note.id, false).unwrap();
        assert_eq!(
            page_link_status(root.path(), &note.id).unwrap(),
            PageLinkStatus::Ready
        );
        fs::write(root.path().join("one.pdf"), b"changed").unwrap();
        assert_eq!(
            page_link_status(root.path(), &note.id).unwrap(),
            PageLinkStatus::Changed
        );
        assert!(bind_page_links(root.path(), &note.id, false).is_err());
        bind_page_links(root.path(), &note.id, true).unwrap();
        assert_eq!(
            page_link_status(root.path(), &note.id).unwrap(),
            PageLinkStatus::Ready
        );
        fs::rename(root.path().join("one.pdf"), root.path().join("two.pdf")).unwrap();
        relink(root.path(), &note.id, "two.pdf").unwrap();
        assert_eq!(
            page_link_status(root.path(), &note.id).unwrap(),
            PageLinkStatus::Ready
        );
        fs::remove_file(root.path().join("two.pdf")).unwrap();
        assert!(page_link_status(root.path(), &note.id).is_err());
        fs::write(root.path().join("two.md"), b"# text").unwrap();
        assert!(page_source_fingerprint(root.path(), "two.md").is_err());
        fs::write(root.path().join("Two.pdf"), b"second").unwrap();
        assert!(page_source_fingerprint(root.path(), "two.pdf").is_err());
    }
    #[test]
    fn create_save_conflict_and_relink_survive_vault_copy() {
        let source = tempfile::tempdir().unwrap();
        fs::write(source.path().join("module.pdf"), b"pdf").unwrap();
        let first = open(source.path(), "module.pdf").unwrap();
        bind_page_links(source.path(), &first.id, false).unwrap();
        assert_eq!(first.id, open(source.path(), "module.pdf").unwrap().id);
        let revision = save(
            source.path(),
            &first.id,
            "# Heading\n- item\n",
            &first.revision,
        )
        .unwrap();
        assert!(save(source.path(), &first.id, "wrong", &first.revision)
            .unwrap_err()
            .contains("CONFLICT"));
        assert_eq!(
            open(source.path(), "module.pdf").unwrap().revision,
            revision
        );
        fs::rename(
            source.path().join("module.pdf"),
            source.path().join("moved.pdf"),
        )
        .unwrap();
        assert_eq!(unlinked(source.path()).unwrap().len(), 1);
        relink(source.path(), &first.id, "moved.pdf").unwrap();
        assert!(unlinked(source.path()).unwrap().is_empty());
        assert_eq!(
            open(source.path(), "moved.pdf").unwrap().content,
            "# Heading\n- item\n"
        );
        fs::write(source.path().join("module.pdf"), b"replacement").unwrap();
        let replacement = open(source.path(), "module.pdf").unwrap();
        assert_ne!(replacement.id, first.id);
        let copied = tempfile::tempdir().unwrap();
        fs::write(copied.path().join("moved.pdf"), b"pdf").unwrap();
        let managed = portable::ensure(source.path()).unwrap();
        let copied_managed = copied.path().join(managed.file_name().unwrap());
        fs::create_dir_all(copied_managed.join("records")).unwrap();
        fs::create_dir_all(copied_managed.join("notes")).unwrap();
        for name in ["owner", "manifest.json", "manifest.json.bak"] {
            fs::copy(managed.join(name), copied_managed.join(name)).unwrap();
        }
        fs::copy(
            managed.join("records/notes.json"),
            copied_managed.join("records/notes.json"),
        )
        .unwrap();
        fs::copy(
            managed.join("notes").join(format!("{}.md", first.id)),
            copied_managed
                .join("notes")
                .join(format!("{}.md", first.id)),
        )
        .unwrap();
        assert_eq!(
            open(copied.path(), "moved.pdf").unwrap().content,
            "# Heading\n- item\n"
        );
        assert_eq!(
            page_link_status(copied.path(), &first.id).unwrap(),
            PageLinkStatus::Ready
        );
    }

    #[test]
    fn existing_files_and_external_edits_are_never_overwritten() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("module.pdf"), b"pdf").unwrap();
        let id = digest(b"module.pdf");
        let path = note_path(root.path(), &id).unwrap();
        fs::write(&path, "unrelated").unwrap();
        let note = open(root.path(), "module.pdf").unwrap();
        assert_ne!(note.id, id);
        assert_eq!(fs::read_to_string(&path).unwrap(), "unrelated");
        let note_path = note_path(root.path(), &note.id).unwrap();
        fs::write(&note_path, "external edit").unwrap();
        assert!(save(root.path(), &note.id, "draft", &note.revision)
            .unwrap_err()
            .contains("CONFLICT"));
        assert_eq!(fs::read_to_string(&note_path).unwrap(), "external edit");
        let recovery = save_recovery(root.path(), &note.id, "draft").unwrap();
        assert_eq!(fs::read_to_string(recovery).unwrap(), "draft");
    }
}
