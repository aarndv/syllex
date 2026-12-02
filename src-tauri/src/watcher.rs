use notify::{
    event::{EventKind, ModifyKind},
    RecommendedWatcher, RecursiveMode, Watcher,
};
use serde::Serialize;
use std::{
    path::{Component, Path},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::Emitter;

#[derive(Default)]
pub struct WatchState(pub Mutex<Option<RecommendedWatcher>>);

#[derive(Clone, Serialize)]
pub struct VaultChange {
    pub root: String,
    pub paths: Vec<String>,
}

fn collect_burst(
    rx: &mpsc::Receiver<Vec<String>>,
    mut paths: Vec<String>,
    delay: Duration,
) -> Vec<String> {
    while let Ok(next) = rx.recv_timeout(delay) {
        paths.extend(next);
    }
    paths.sort();
    paths.dedup();
    paths
}

fn scoped_relative(root: &Path, path: &Path) -> Option<String> {
    let canonical_root = root.canonicalize().ok()?;
    let relative = path.strip_prefix(root).ok()?;
    if relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return None;
    }
    let first = relative.components().next()?;
    if crate::folder_order::is_managed_dir(&root.join(first.as_os_str())) {
        return None;
    }
    // Deletions cannot be canonicalized. For existing paths, reject links and escapes.
    if path.exists() {
        let mut current = root.to_path_buf();
        for component in relative.components() {
            current.push(component);
            if current.symlink_metadata().ok()?.file_type().is_symlink() {
                return None;
            }
        }
        if !path.canonicalize().ok()?.starts_with(&canonical_root) {
            return None;
        }
    }
    Some(relative.to_string_lossy().into_owned())
}

fn changes_vault_content(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_)
            | EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Name(_) | ModifyKind::Any)
            | EventKind::Remove(_)
    )
}

pub fn start(app: &tauri::AppHandle, state: &WatchState, root: &Path) -> Result<(), String> {
    let root = root
        .canonicalize()
        .map_err(|_| "Selected vault is unavailable")?;
    if !root.is_dir() {
        return Err("Selected vault is not a directory".into());
    }
    let (tx, rx) = mpsc::channel::<Vec<String>>();
    let callback_root = root.clone();
    let error_app = app.clone();
    let mut watcher =
        notify::recommended_watcher(move |result: notify::Result<notify::Event>| match result {
            Ok(event) => {
                if !changes_vault_content(&event.kind) {
                    return;
                }
                let paths: Vec<_> = event
                    .paths
                    .iter()
                    .filter_map(|path| scoped_relative(&callback_root, path))
                    .collect();
                if !paths.is_empty() {
                    let _ = tx.send(paths);
                }
            }
            Err(error) => {
                let _ = error_app.emit(
                    "vault-watch-error",
                    format!("Vault watching failed: {error}. Use Refresh to update the library."),
                );
            }
        })
        .map_err(|error| format!("Could not start vault watcher: {error}"))?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|error| format!("Could not watch vault: {error}"))?;
    let mut guard = state.0.lock().map_err(|_| "Vault watcher is unavailable")?;
    *guard = Some(watcher);
    drop(guard);
    let app = app.clone();
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let paths = collect_burst(&rx, first, Duration::from_millis(250));
            let _ = app.emit(
                "vault-files-changed",
                VaultChange {
                    root: root.to_string_lossy().into_owned(),
                    paths,
                },
            );
        }
    });
    Ok(())
}

pub fn stop(state: &WatchState) -> Result<(), String> {
    *state.0.lock().map_err(|_| "Vault watcher is unavailable")? = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scope_and_managed_filter() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("module.pdf"), b"file").unwrap();
        let managed = crate::portable::ensure(root.path()).unwrap();
        assert_eq!(
            scoped_relative(root.path(), &root.path().join("module.pdf")).as_deref(),
            Some("module.pdf")
        );
        assert!(scoped_relative(root.path(), &managed.join("manifest.json")).is_none());
        assert!(scoped_relative(root.path(), &root.path().join("../outside.pdf")).is_none());
    }

    #[test]
    fn coalesces_repeated_paths() {
        let (tx, rx) = mpsc::channel();
        tx.send(vec!["a.pdf".into(), "b.pdf".into()]).unwrap();
        tx.send(vec!["a.pdf".into()]).unwrap();
        assert_eq!(
            collect_burst(&rx, vec!["b.pdf".into()], Duration::from_millis(1)),
            vec!["a.pdf", "b.pdf"]
        );
    }

    #[test]
    fn reading_a_module_does_not_report_a_content_change() {
        use notify::event::{AccessKind, CreateKind, MetadataKind, ModifyKind, RemoveKind};
        assert!(!changes_vault_content(&EventKind::Access(AccessKind::Any)));
        assert!(!changes_vault_content(&EventKind::Any));
        assert!(!changes_vault_content(&EventKind::Modify(
            ModifyKind::Metadata(MetadataKind::Any)
        )));
        assert!(changes_vault_content(&EventKind::Create(CreateKind::Any)));
        assert!(changes_vault_content(&EventKind::Modify(ModifyKind::Any)));
        assert!(changes_vault_content(&EventKind::Remove(RemoveKind::Any)));
    }
}
