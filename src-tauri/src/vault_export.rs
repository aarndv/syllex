//! A read-only, portable snapshot of the selected vault.
use cap_std::ambient_authority;
use serde::Serialize;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use zip::write::SimpleFileOptions;

#[derive(Default)]
pub struct ExportState(pub Mutex<Option<Arc<AtomicBool>>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub current_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub files: u64,
    pub bytes: u64,
    pub course_files: u64,
    pub managed_files: u64,
    pub managed_directory: Option<String>,
}

struct Entry {
    archive: String,
    directory: bool,
    size: u64,
    modified: Option<cap_std::time::SystemTime>,
    managed: bool,
}

fn checked_destination(root: &Path, destination: &Path) -> Result<PathBuf, String> {
    let parent = destination
        .parent()
        .ok_or("Choose a ZIP destination outside the vault")?;
    let parent = parent
        .canonicalize()
        .map_err(|_| "Destination folder is unavailable")?;
    if !parent.is_dir() || parent.starts_with(root) {
        return Err("ZIP destination must be outside the vault".into());
    }
    let name = destination.file_name().ok_or("Choose a ZIP filename")?;
    if !name
        .to_string_lossy()
        .to_ascii_lowercase()
        .ends_with(".zip")
    {
        return Err("Destination must have a .zip extension".into());
    }
    let target = parent.join(name);
    if target.symlink_metadata().is_ok() {
        return Err("Destination already exists; choose another filename".into());
    }
    Ok(target)
}

fn collect(
    root: &cap_std::fs::Dir,
    managed: Option<&str>,
    cancelled: &AtomicBool,
) -> Result<Vec<Entry>, String> {
    let mut entries = Vec::new();
    let mut names = HashSet::new();
    fn visit(
        dir: &cap_std::fs::Dir,
        prefix: &str,
        managed: Option<&str>,
        cancelled: &AtomicBool,
        entries: &mut Vec<Entry>,
        names: &mut HashSet<String>,
    ) -> Result<(), String> {
        let children = dir
            .read_dir(".")
            .map_err(|e| format!("Cannot inspect vault directory: {e}"))?;
        for child in children {
            if cancelled.load(Ordering::Relaxed) {
                return Err("Export cancelled".into());
            }
            let child = child.map_err(|e| format!("Cannot inspect vault entry: {e}"))?;
            let name = child
                .file_name()
                .into_string()
                .map_err(|_| "Vault contains a filename unsupported by ZIP export")?;
            let archive = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            crate::portable::validate_module_identity(&archive)
                .map_err(|_| format!("Vault contains a nonportable path: {archive}"))?;
            if !names.insert(archive.to_lowercase()) {
                return Err(format!("Vault has a Windows name collision: {archive}"));
            }
            let kind = child
                .file_type()
                .map_err(|e| format!("Cannot inspect {archive}: {e}"))?;
            if kind.is_symlink() {
                return Err(format!("Linked entry cannot be exported: {archive}"));
            }
            if !kind.is_file() && !kind.is_dir() {
                return Err(format!("Unsupported vault entry: {archive}"));
            }
            let metadata = dir
                .symlink_metadata(&name)
                .map_err(|e| format!("Cannot inspect {archive}: {e}"))?;
            let managed_entry = managed
                .is_some_and(|name| archive == name || archive.starts_with(&format!("{name}/")));
            let next_prefix = archive.clone();
            entries.push(Entry {
                archive,
                directory: kind.is_dir(),
                size: if kind.is_file() { metadata.len() } else { 0 },
                modified: metadata.modified().ok(),
                managed: managed_entry,
            });
            if kind.is_dir() {
                let child_dir = child
                    .open_dir()
                    .map_err(|e| format!("Cannot inspect directory: {e}"))?;
                visit(&child_dir, &next_prefix, managed, cancelled, entries, names)?;
            }
        }
        Ok(())
    }
    visit(root, "", managed, cancelled, &mut entries, &mut names)?;
    entries.sort_by(|a, b| a.archive.cmp(&b.archive));
    Ok(entries)
}

fn managed_directory(root: &cap_std::fs::Dir) -> Result<Option<String>, String> {
    let mut names = Vec::new();
    for entry in root
        .read_dir(".")
        .map_err(|e| format!("Cannot inspect vault: {e}"))?
    {
        let entry = entry.map_err(|e| format!("Cannot inspect vault: {e}"))?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !name.starts_with(".syllex") || !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            continue;
        }
        let dir = entry
            .open_dir()
            .map_err(|e| format!("Cannot inspect managed directory: {e}"))?;
        let Ok(marker) = dir.symlink_metadata("owner") else {
            continue;
        };
        if !marker.is_file() || marker.file_type().is_symlink() || marker.len() > 64 {
            continue;
        }
        let mut value = String::new();
        if dir
            .open("owner")
            .and_then(|mut file| file.read_to_string(&mut value))
            .is_ok()
            && value == "syllex-folder-order-v1"
        {
            names.push(name);
        }
    }
    names.sort();
    Ok(names.into_iter().next())
}

pub fn export<F: FnMut(ExportProgress)>(
    root: &Path,
    destination: &Path,
    cancelled: &AtomicBool,
    mut progress: F,
) -> Result<ExportSummary, String> {
    let root = root
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable")?;
    if !root.is_dir() {
        return Err("Selected vault is not a directory".into());
    }
    let target = checked_destination(&root, destination)?;
    let scoped_root = cap_std::fs::Dir::open_ambient_dir(&root, ambient_authority())
        .map_err(|e| format!("Cannot open selected vault: {e}"))?;
    let managed = managed_directory(&scoped_root)?;
    let entries = collect(&scoped_root, managed.as_deref(), cancelled)?;
    let files_total = entries.iter().filter(|e| !e.directory).count() as u64;
    let bytes_total = entries
        .iter()
        .try_fold(0u64, |sum, e| sum.checked_add(e.size))
        .ok_or("Vault is too large to count")?;
    let mut staged = tempfile::NamedTempFile::new_in(
        target.parent().ok_or("Destination folder is unavailable")?,
    )
    .map_err(|e| format!("Cannot stage ZIP: {e}"))?;
    let mut files_done = 0;
    let mut bytes_done = 0;
    let mut managed_files = 0;
    let mut writer = zip::ZipWriter::new(staged.as_file_mut());
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    for entry in &entries {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Export cancelled".into());
        }
        if entry.directory {
            writer
                .add_directory(format!("{}/", entry.archive), options)
                .map_err(|e| format!("Cannot add directory to ZIP: {e}"))?;
            continue;
        }
        let before = scoped_root
            .symlink_metadata(&entry.archive)
            .map_err(|e| format!("Cannot read {}: {e}", entry.archive))?;
        if !before.is_file()
            || before.file_type().is_symlink()
            || before.len() != entry.size
            || before.modified().ok() != entry.modified
        {
            return Err(format!(
                "Vault file changed during export: {}",
                entry.archive
            ));
        }
        let mut source = scoped_root
            .open(&entry.archive)
            .map_err(|e| format!("Cannot read {}: {e}", entry.archive))?;
        if !source.metadata().map_err(|e| e.to_string())?.is_file() {
            return Err(format!(
                "Vault file changed during export: {}",
                entry.archive
            ));
        }
        writer
            .start_file(&entry.archive, options)
            .map_err(|e| format!("Cannot add file to ZIP: {e}"))?;
        let mut buffer = [0u8; 128 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err("Export cancelled".into());
            }
            let count = source
                .read(&mut buffer)
                .map_err(|e| format!("Cannot read {}: {e}", entry.archive))?;
            if count == 0 {
                break;
            }
            writer
                .write_all(&buffer[..count])
                .map_err(|e| format!("Cannot write ZIP: {e}"))?;
            bytes_done += count as u64;
            progress(ExportProgress {
                files_done,
                files_total,
                bytes_done,
                bytes_total,
                current_path: entry.archive.clone(),
            });
        }
        let after = scoped_root
            .symlink_metadata(&entry.archive)
            .map_err(|e| format!("Cannot inspect {}: {e}", entry.archive))?;
        if after.len() != entry.size
            || after.modified().ok() != entry.modified
            || bytes_done > bytes_total
        {
            return Err(format!(
                "Vault file changed during export: {}",
                entry.archive
            ));
        }
        files_done += 1;
        if entry.managed {
            managed_files += 1;
        }
        progress(ExportProgress {
            files_done,
            files_total,
            bytes_done,
            bytes_total,
            current_path: entry.archive.clone(),
        });
    }
    writer
        .finish()
        .map_err(|e| format!("Cannot finish ZIP: {e}"))?;
    staged
        .as_file()
        .sync_all()
        .map_err(|e| format!("Cannot sync ZIP: {e}"))?;
    if cancelled.load(Ordering::Relaxed) {
        return Err("Export cancelled".into());
    }
    staged.persist_noclobber(&target).map_err(|e| {
        format!(
            "Cannot publish ZIP without replacing destination: {}",
            e.error
        )
    })?;
    Ok(ExportSummary {
        files: files_done,
        bytes: bytes_done,
        course_files: files_done - managed_files,
        managed_files,
        managed_directory: managed,
    })
}

#[tauri::command]
pub async fn export_vault_zip(
    app: tauri::AppHandle,
    state: tauri::State<'_, ExportState>,
    destination: String,
) -> Result<ExportSummary, String> {
    let root = crate::metadata::selected_vault(&app)?.ok_or("No vault is selected")?;
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|_| "Export state is unavailable")?;
        if active.is_some() {
            return Err("An export is already running".into());
        }
        *active = Some(flag.clone());
    }
    let result = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            export(Path::new(&root), Path::new(&destination), &flag, |value| {
                let _ = app.emit("vault-export-progress", value);
            })
        }
    })
    .await
    .map_err(|e| format!("Export worker failed: {e}"));
    if let Ok(mut active) = state.0.lock() {
        *active = None;
    }
    result?
}

#[tauri::command]
pub fn cancel_vault_export(state: tauri::State<'_, ExportState>) -> Result<(), String> {
    if let Some(flag) = state
        .0
        .lock()
        .map_err(|_| "Export state is unavailable")?
        .as_ref()
    {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Read;

    #[test]
    fn exports_course_and_managed_data_with_relative_names() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(vault.path().join("Course")).unwrap();
        fs::write(vault.path().join("Course/reading.pdf"), b"module").unwrap();
        let managed = crate::portable::ensure(vault.path()).unwrap();
        fs::write(managed.join("notes.md"), b"study").unwrap();
        let destination = outside.path().join("vault.zip");
        let summary = export(vault.path(), &destination, &AtomicBool::new(false), |_| {}).unwrap();
        assert_eq!(summary.course_files, 1);
        assert!(summary.managed_files >= 3);
        let mut archive = zip::ZipArchive::new(fs::File::open(destination).unwrap()).unwrap();
        let mut data = String::new();
        archive
            .by_name("Course/reading.pdf")
            .unwrap()
            .read_to_string(&mut data)
            .unwrap();
        assert_eq!(data, "module");
        assert!(archive.by_name(".syllex/owner").is_ok());
    }

    #[test]
    fn rejects_inside_and_existing_destination_without_writing() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let flag = AtomicBool::new(false);
        assert!(export(
            vault.path(),
            &vault.path().join("backup.zip"),
            &flag,
            |_| {}
        )
        .is_err());
        let destination = outside.path().join("backup.zip");
        fs::write(&destination, b"previous").unwrap();
        assert!(export(vault.path(), &destination, &flag, |_| {}).is_err());
        assert_eq!(fs::read(destination).unwrap(), b"previous");
    }

    #[test]
    #[cfg(not(windows))]
    fn rejects_case_collision_and_links() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let destination = outside.path().join("backup.zip");
        fs::write(vault.path().join("Note.md"), b"one").unwrap();
        fs::write(vault.path().join("note.md"), b"two").unwrap();
        assert!(
            export(vault.path(), &destination, &AtomicBool::new(false), |_| {})
                .unwrap_err()
                .contains("collision")
        );
        fs::remove_file(vault.path().join("note.md")).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outside.path(), vault.path().join("linked")).unwrap();
            assert!(
                export(vault.path(), &destination, &AtomicBool::new(false), |_| {})
                    .unwrap_err()
                    .contains("Linked")
            );
        }
        assert!(!destination.exists());
    }

    #[test]
    fn cancellation_and_source_change_remove_partial_zip() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let destination = outside.path().join("backup.zip");
        fs::write(vault.path().join("large.bin"), vec![7u8; 5 * 1024 * 1024]).unwrap();
        let flag = AtomicBool::new(false);
        let error = export(vault.path(), &destination, &flag, |_| {
            flag.store(true, Ordering::Relaxed)
        })
        .unwrap_err();
        assert!(error.contains("cancelled"));
        assert!(!destination.exists());
        let flag = AtomicBool::new(false);
        let source = vault.path().join("large.bin");
        let error = export(vault.path(), &destination, &flag, |_| {
            fs::write(&source, b"changed").unwrap();
        })
        .unwrap_err();
        assert!(error.contains("changed"));
        assert!(!destination.exists());
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_file_reports_error_without_publishing() {
        use std::os::unix::fs::PermissionsExt;
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let source = vault.path().join("unreadable.pdf");
        fs::write(&source, b"private").unwrap();
        fs::set_permissions(&source, fs::Permissions::from_mode(0)).unwrap();
        let permission_enforced = fs::File::open(&source).is_err();
        let destination = outside.path().join("backup.zip");
        let result = export(vault.path(), &destination, &AtomicBool::new(false), |_| {});
        fs::set_permissions(&source, fs::Permissions::from_mode(0o600)).unwrap();
        if !permission_enforced {
            return;
        }
        assert!(result.unwrap_err().contains("Cannot read"));
        assert!(!destination.exists());
    }

    #[test]
    fn empty_vault_has_explicit_zero_summary() {
        let vault = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let summary = export(
            vault.path(),
            &outside.path().join("empty.zip"),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        assert_eq!(summary.files, 0);
        assert_eq!(summary.bytes, 0);
    }
}
