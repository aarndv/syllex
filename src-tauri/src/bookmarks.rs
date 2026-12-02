use crate::{
    portable::{self, RecordKind},
    study,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bookmark {
    pub id: String,
    pub name: String,
    pub page_number: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BookmarkSet {
    pub sha256: String,
    pub items: Vec<Bookmark>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BookmarkData {
    pub modules: BTreeMap<String, BookmarkSet>,
}

#[derive(Serialize)]
pub struct BookmarkGroup {
    pub module: String,
    pub status: &'static str,
    pub items: Vec<Bookmark>,
}

fn validate_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err("Bookmark name must contain 1–120 printable characters".into());
    }
    Ok(())
}

fn validate_item(item: &Bookmark) -> Result<(), String> {
    validate_name(&item.name)?;
    if item.id.len() < 8
        || item.id.len() > 64
        || !item.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        || item.page_number == 0
        || item.page_number > 100_000
    {
        return Err("Bookmark ID or page is invalid".into());
    }
    Ok(())
}

fn supported(module: &str) -> bool {
    matches!(
        Path::new(module)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "pdf" | "ppt" | "pptx"
    )
}

fn validate(data: &BookmarkData) -> Result<(), String> {
    let mut case_paths = HashSet::new();
    let mut ids = HashSet::new();
    for (module, set) in &data.modules {
        portable::validate_module_identity(module)?;
        if !supported(module) || !case_paths.insert(module.to_lowercase()) {
            return Err("Bookmark module identity is invalid or collides by case".into());
        }
        if set.sha256.len() != 64 || !set.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Bookmark module fingerprint is invalid".into());
        }
        for item in &set.items {
            validate_item(item)?;
            if !ids.insert(&item.id) {
                return Err("Bookmark IDs are duplicated".into());
            }
        }
    }
    Ok(())
}

fn read(root: &Path) -> Result<(BookmarkData, Option<String>), String> {
    match portable::read_record(root, RecordKind::Bookmarks)? {
        Some((value, revision)) => {
            let data: BookmarkData = serde_json::from_value(value).map_err(|_| {
                "Portable bookmarks are invalid; original data was preserved".to_string()
            })?;
            validate(&data)?;
            Ok((data, Some(revision)))
        }
        None => Ok((BookmarkData::default(), None)),
    }
}

fn save(root: &Path, data: &BookmarkData, revision: Option<&str>) -> Result<(), String> {
    validate(data)?;
    let value = serde_json::to_value(data).map_err(|_| "Could not encode bookmarks".to_string())?;
    portable::write_record(root, RecordKind::Bookmarks, &value, revision)?;
    Ok(())
}

fn status(root: &Path, module: &str, sha256: &str) -> &'static str {
    match current_hash(root, module) {
        Ok(actual) if actual == sha256 => "available",
        Ok(_) => "changed",
        Err(_) => "missing",
    }
}

fn is_link_or_reparse(metadata: &std::fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Junctions and other reparse points can redirect path components even
        // when Rust does not classify them as symbolic links.
        return metadata.file_attributes() & 0x400 != 0;
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn current_hash(root: &Path, module: &str) -> Result<String, String> {
    portable::validate_module_identity(module)?;
    if !supported(module) {
        return Err("Bookmarks require a PDF or presentation".into());
    }
    let path = root.join(module);
    let canonical = path
        .canonicalize()
        .map_err(|_| "Module is unavailable".to_string())?;
    let root = root
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable".to_string())?;
    if !canonical.starts_with(&root)
        || !canonical.is_file()
        || canonical.strip_prefix(&root).ok().map(|p| {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        }) != Some(module.to_string())
    {
        return Err("Module identity changed or is outside the vault".into());
    }
    let mut component = root.clone();
    for part in module.split('/') {
        component.push(part);
        let metadata = component
            .symlink_metadata()
            .map_err(|_| "Module is unavailable".to_string())?;
        if is_link_or_reparse(&metadata) {
            return Err("Module path contains a link or reparse point".into());
        }
    }
    study::fingerprint_file(&canonical)
}

pub fn list(root: &Path) -> Result<Vec<BookmarkGroup>, String> {
    let (data, _) = read(root)?;
    Ok(data
        .modules
        .into_iter()
        .map(|(module, set)| BookmarkGroup {
            status: status(root, &module, &set.sha256),
            module,
            items: set.items,
        })
        .collect())
}

pub fn create(root: &Path, module: &str, item: Bookmark) -> Result<(), String> {
    validate_item(&item)?;
    let hash = current_hash(root, module)?;
    let (mut data, revision) = read(root)?;
    if data
        .modules
        .values()
        .any(|set| set.items.iter().any(|existing| existing.id == item.id))
    {
        return Err("Bookmark already exists".into());
    }
    let set = data
        .modules
        .entry(module.to_string())
        .or_insert_with(|| BookmarkSet {
            sha256: hash.clone(),
            items: Vec::new(),
        });
    if set.sha256 != hash {
        return Err("Module changed since its bookmarks were saved; recovery is required".into());
    }
    set.items.push(item);
    save(root, &data, revision.as_deref())
}

pub fn rename(root: &Path, module: &str, id: &str, name: &str) -> Result<(), String> {
    validate_name(name)?;
    let (mut data, revision) = read(root)?;
    let set = data
        .modules
        .get_mut(module)
        .ok_or("Bookmark is unavailable")?;
    if status(root, module, &set.sha256) != "available" {
        return Err("Module needs bookmark recovery".into());
    }
    let item = set
        .items
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or("Bookmark is unavailable")?;
    item.name = name.to_string();
    save(root, &data, revision.as_deref())
}

pub fn remove(root: &Path, module: &str, id: &str) -> Result<(), String> {
    let (mut data, revision) = read(root)?;
    let set = data
        .modules
        .get_mut(module)
        .ok_or("Bookmark is unavailable")?;
    let before = set.items.len();
    set.items.retain(|item| item.id != id);
    if set.items.len() == before {
        return Err("Bookmark is unavailable".into());
    }
    if set.items.is_empty() {
        data.modules.remove(module);
    }
    save(root, &data, revision.as_deref())
}

pub fn resolve(root: &Path, module: &str, id: &str) -> Result<u32, String> {
    let (data, _) = read(root)?;
    let set = data.modules.get(module).ok_or("Bookmark is unavailable")?;
    if status(root, module, &set.sha256) != "available" {
        return Err("Module changed or is missing; bookmark needs recovery".into());
    }
    set.items
        .iter()
        .find(|item| item.id == id)
        .map(|item| item.page_number)
        .ok_or("Bookmark is unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item() -> Bookmark {
        Bookmark {
            id: "12345678-1234".into(),
            name: "Start".into(),
            page_number: 3,
        }
    }

    #[test]
    fn copied_vault_retains_bookmarks_and_changed_module_needs_recovery() {
        let source = tempfile::tempdir().unwrap();
        let copied = tempfile::tempdir().unwrap();
        std::fs::write(source.path().join("reading.pdf"), b"original").unwrap();
        create(source.path(), "reading.pdf", item()).unwrap();
        assert_eq!(list(source.path()).unwrap()[0].status, "available");
        std::fs::copy(
            source.path().join("reading.pdf"),
            copied.path().join("reading.pdf"),
        )
        .unwrap();
        let managed = portable::ensure(source.path()).unwrap();
        let destination = copied.path().join(managed.file_name().unwrap());
        std::fs::create_dir_all(destination.join("records")).unwrap();
        std::fs::copy(managed.join("owner"), destination.join("owner")).unwrap();
        for name in ["manifest.json", "manifest.json.bak"] {
            std::fs::copy(managed.join(name), destination.join(name)).unwrap();
        }
        std::fs::copy(
            managed.join("records/bookmarks.json"),
            destination.join("records/bookmarks.json"),
        )
        .unwrap();
        assert_eq!(list(copied.path()).unwrap()[0].items, vec![item()]);
        std::fs::write(copied.path().join("reading.pdf"), b"replacement").unwrap();
        assert_eq!(list(copied.path()).unwrap()[0].status, "changed");
        assert!(resolve(copied.path(), "reading.pdf", &item().id).is_err());
        assert!(rename(copied.path(), "reading.pdf", &item().id, "New").is_err());
        assert!(create(
            copied.path(),
            "reading.pdf",
            Bookmark {
                id: "abcdef12".into(),
                ..item()
            }
        )
        .is_err());
        std::fs::remove_file(copied.path().join("reading.pdf")).unwrap();
        assert_eq!(list(copied.path()).unwrap()[0].status, "missing");
        remove(copied.path(), "reading.pdf", &item().id).unwrap();
        assert!(list(copied.path()).unwrap().is_empty());
        assert_eq!(
            std::fs::read(source.path().join("reading.pdf")).unwrap(),
            b"original"
        );
    }

    #[test]
    fn rejects_escape_collision_and_bad_record_without_overwriting_study() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("a.pdf"), b"a").unwrap();
        assert!(create(root.path(), "../a.pdf", item()).is_err());
        assert!(create(
            root.path(),
            "a.pdf",
            Bookmark {
                page_number: 0,
                ..item()
            }
        )
        .is_err());
        let study = study::StudyData::default();
        study::save(root.path(), &study, None).unwrap();
        let before = study::read(root.path()).unwrap().unwrap();
        create(root.path(), "a.pdf", item()).unwrap();
        rename(root.path(), "a.pdf", &item().id, "Later").unwrap();
        assert_eq!(list(root.path()).unwrap()[0].items[0].name, "Later");
        assert_eq!(study::read(root.path()).unwrap().unwrap(), before);
        let mut bad = read(root.path()).unwrap().0;
        bad.modules
            .insert("A.pdf".into(), bad.modules["a.pdf"].clone());
        assert!(save(root.path(), &bad, read(root.path()).unwrap().1.as_deref()).is_err());
        assert_eq!(list(root.path()).unwrap()[0].items[0].name, "Later");
    }

    #[cfg(unix)]
    #[test]
    fn linked_module_component_cannot_create_or_open_bookmark() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("course")).unwrap();
        std::fs::write(root.path().join("course/read.pdf"), b"original").unwrap();
        create(root.path(), "course/read.pdf", item()).unwrap();
        symlink("course", root.path().join("alias")).unwrap();
        assert!(create(
            root.path(),
            "alias/read.pdf",
            Bookmark {
                id: "abcdef12".into(),
                ..item()
            }
        )
        .is_err());
        std::fs::rename(root.path().join("course"), root.path().join("renamed")).unwrap();
        symlink("renamed", root.path().join("course")).unwrap();
        assert_eq!(list(root.path()).unwrap()[0].status, "missing");
        assert!(resolve(root.path(), "course/read.pdf", &item().id).is_err());
    }
}
