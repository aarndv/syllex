pub mod bookmarks;
pub mod card_io;
pub mod cards;
pub mod folder_order;
pub mod highlights;
pub mod metadata;
pub mod notes;
pub mod original;
pub mod portable;
pub mod ppt_converter;
pub mod study;
pub mod study_search;
pub mod vault;
pub mod vault_export;
pub mod watcher;

#[tauri::command]
fn watch_selected_vault(
    app: tauri::AppHandle,
    state: tauri::State<'_, watcher::WatchState>,
) -> Result<(), String> {
    if let Some(root) = metadata::selected_vault(&app)? {
        watcher::start(&app, &state, std::path::Path::new(&root))
    } else {
        watcher::stop(&state)
    }
}

#[tauri::command]
fn scan_vault(app: tauri::AppHandle, path: String) -> Result<vault::VaultScanResult, String> {
    let mut scan = vault::scan_vault(path)?;
    if metadata::selected_vault(&app)?.as_deref() == Some(scan.root_path.as_str()) {
        if let Err(error) = portable::ensure(std::path::Path::new(&scan.root_path)) {
            scan.warnings.push(format!("Portable study data: {error}"));
        } else if let Err(error) =
            study::ensure_for_app(&app, std::path::Path::new(&scan.root_path))
        {
            scan.warnings.push(format!("Study-data migration: {error}"));
        }
    }
    if let Err(error) = metadata::apply_library_overrides(&app, &mut scan) {
        scan.warnings.push(format!("Library study data: {error}"));
    }
    Ok(scan)
}

#[tauri::command]
fn get_cards(app: tauri::AppHandle) -> Result<cards::CardSnapshot, String> {
    let root = metadata::selected_vault(&app)?.ok_or("No vault is selected")?;
    cards::read(std::path::Path::new(&root))
}

#[tauri::command]
fn search_study_data(
    app: tauri::AppHandle,
    query: String,
) -> Result<study_search::Results, String> {
    let root = metadata::selected_vault(&app)?.ok_or("No vault is selected")?;
    Ok(study_search::search(std::path::Path::new(&root), &query))
}

#[tauri::command]
fn save_cards(
    app: tauri::AppHandle,
    data: cards::CardData,
    expected_revision: Option<String>,
) -> Result<String, String> {
    let root = metadata::selected_vault(&app)?.ok_or("No vault is selected")?;
    cards::save(
        std::path::Path::new(&root),
        data,
        expected_revision.as_deref(),
    )
}

#[tauri::command]
fn preview_card_import(
    path: String,
    separator: String,
) -> Result<Vec<card_io::PreviewRow>, String> {
    card_io::preview_file(std::path::Path::new(&path), &separator)
}

#[tauri::command]
fn export_deck_cards(
    app: tauri::AppHandle,
    deck_id: String,
    path: String,
    separator: String,
) -> Result<(), String> {
    let root = metadata::selected_vault(&app)?.ok_or("No vault is selected")?;
    let snapshot = cards::read(std::path::Path::new(&root))?;
    let deck = snapshot
        .data
        .decks
        .iter()
        .find(|deck| deck.id == deck_id)
        .ok_or("Deck is unavailable")?;
    card_io::export_file(
        std::path::Path::new(&root),
        std::path::Path::new(&path),
        &separator,
        &deck.cards,
    )
}

#[tauri::command]
fn add_module_to_vault(
    vault_root: String,
    target_course_rel_path: Option<String>,
    source_file_path: String,
) -> Result<vault::ModuleItem, String> {
    vault::add_module_to_vault(vault_root, target_course_rel_path, source_file_path)
}

#[tauri::command]
fn read_module_bytes(vault_root: String, relative_path: String) -> Result<Vec<u8>, String> {
    vault::read_module_bytes(vault_root, &relative_path)
}

#[tauri::command]
fn create_folder(vault_root: String, relative_path: String) -> Result<(), String> {
    vault::create_folder(vault_root, &relative_path)
}

#[tauri::command]
fn get_folder_orders(
    vault_root: String,
) -> Result<std::collections::HashMap<String, Vec<String>>, String> {
    folder_order::list(&vault_root)
}

#[tauri::command]
fn save_folder_order(
    vault_root: String,
    parent_path: String,
    folder_paths: Vec<String>,
) -> Result<(), String> {
    folder_order::save(&vault_root, &parent_path, folder_paths)
}

#[tauri::command]
fn set_item_hidden(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    hidden: bool,
) -> Result<(), String> {
    metadata::set_item_hidden(&app, &vault_root, &relative_path, hidden)
}

#[tauri::command]
fn set_item_display_name(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    display_name: String,
) -> Result<(), String> {
    metadata::set_item_display_name(&app, &vault_root, &relative_path, &display_name)
}

#[tauri::command]
fn get_selected_vault(app: tauri::AppHandle) -> Result<Option<String>, String> {
    metadata::selected_vault(&app)
}

#[tauri::command]
fn set_selected_vault(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<Option<String>, String> {
    metadata::set_selected_vault(&app, path)
}

#[tauri::command]
fn get_reading_progress(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
) -> Result<Option<u32>, String> {
    metadata::reading_progress(&app, &vault_root, &relative_path)
}

#[tauri::command]
fn save_reading_progress(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    page: u32,
) -> Result<(), String> {
    metadata::save_reading_progress(&app, &vault_root, &relative_path, page)
}

#[tauri::command]
fn list_highlights(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
) -> Result<Vec<highlights::Highlight>, String> {
    highlights::list(&app, &vault_root, &relative_path)
}

#[tauri::command]
fn save_highlight(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    highlight: highlights::Highlight,
) -> Result<(), String> {
    highlights::insert(&app, &vault_root, &relative_path, highlight)
}

#[tauri::command]
fn delete_highlight(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    id: String,
) -> Result<(), String> {
    highlights::delete(&app, &vault_root, &relative_path, &id)
}

#[tauri::command]
fn list_bookmarks(app: tauri::AppHandle) -> Result<Vec<bookmarks::BookmarkGroup>, String> {
    let root = note_root(&app)?;
    bookmarks::list(std::path::Path::new(&root))
}

#[tauri::command]
fn create_bookmark(
    app: tauri::AppHandle,
    module: String,
    bookmark: bookmarks::Bookmark,
) -> Result<(), String> {
    let root = note_root(&app)?;
    bookmarks::create(std::path::Path::new(&root), &module, bookmark)
}

#[tauri::command]
fn rename_bookmark(
    app: tauri::AppHandle,
    module: String,
    id: String,
    name: String,
) -> Result<(), String> {
    let root = note_root(&app)?;
    bookmarks::rename(std::path::Path::new(&root), &module, &id, &name)
}

#[tauri::command]
fn remove_bookmark(app: tauri::AppHandle, module: String, id: String) -> Result<(), String> {
    let root = note_root(&app)?;
    bookmarks::remove(std::path::Path::new(&root), &module, &id)
}

#[tauri::command]
fn resolve_bookmark(app: tauri::AppHandle, module: String, id: String) -> Result<u32, String> {
    let root = note_root(&app)?;
    bookmarks::resolve(std::path::Path::new(&root), &module, &id)
}

#[tauri::command]
fn set_highlight_comment(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
    id: String,
    expected_comment: Option<String>,
    comment: Option<String>,
) -> Result<(), String> {
    highlights::set_comment(
        &app,
        &vault_root,
        &relative_path,
        &id,
        expected_comment,
        comment,
    )
}

#[tauri::command]
fn create_vault(parent_dir: String, vault_name: String) -> Result<String, String> {
    vault::create_vault(parent_dir, &vault_name)
}

#[tauri::command]
fn list_subvaults(parent_dir: String) -> Result<Vec<vault::VaultSummary>, String> {
    vault::list_subvaults(parent_dir)
}

#[tauri::command]
fn check_libreoffice_installed() -> bool {
    ppt_converter::detect_libreoffice().is_some()
}

#[tauri::command]
fn convert_ppt_to_pdf(
    app: tauri::AppHandle,
    vault_root: String,
    relative_path: String,
) -> Result<Vec<u8>, String> {
    ppt_converter::convert_ppt_to_pdf(&app, &vault_root, &relative_path)
}

#[tauri::command]
fn preview_cache_summary(app: tauri::AppHandle) -> Result<ppt_converter::CacheSummary, String> {
    ppt_converter::cache_summary(&app, false)
}

#[tauri::command]
fn clear_preview_cache(app: tauri::AppHandle) -> Result<ppt_converter::CacheSummary, String> {
    ppt_converter::cache_summary(&app, true)
}

#[tauri::command]
fn open_original(app: tauri::AppHandle, relative_path: String) -> Result<(), String> {
    let root = metadata::selected_vault(&app)?.ok_or_else(|| "No vault is selected".to_string())?;
    let file = original::validated_module(std::path::Path::new(&root), &relative_path)?;
    original::open_in_system_app(&app, &file)
}

#[tauri::command]
fn read_markdown_module(
    app: tauri::AppHandle,
    relative_path: String,
) -> Result<original::MarkdownModule, String> {
    let root = metadata::selected_vault(&app)?.ok_or_else(|| "No vault is selected".to_string())?;
    original::read_markdown(std::path::Path::new(&root), &relative_path)
}

fn note_root(app: &tauri::AppHandle) -> Result<String, String> {
    metadata::selected_vault(app)?.ok_or_else(|| "No vault is selected".to_string())
}

#[tauri::command]
fn open_companion_note(
    app: tauri::AppHandle,
    module: String,
) -> Result<notes::CompanionNote, String> {
    notes::open(std::path::Path::new(&note_root(&app)?), &module)
}

#[tauri::command]
fn save_companion_note(
    app: tauri::AppHandle,
    id: String,
    content: String,
    expected_revision: String,
) -> Result<String, String> {
    notes::save(
        std::path::Path::new(&note_root(&app)?),
        &id,
        &content,
        &expected_revision,
    )
}

#[tauri::command]
fn save_companion_recovery(
    app: tauri::AppHandle,
    id: String,
    content: String,
) -> Result<String, String> {
    notes::save_recovery(std::path::Path::new(&note_root(&app)?), &id, &content)
}

#[tauri::command]
fn list_unlinked_notes(app: tauri::AppHandle) -> Result<Vec<notes::UnlinkedNote>, String> {
    notes::unlinked(std::path::Path::new(&note_root(&app)?))
}

#[tauri::command]
fn open_unlinked_note(app: tauri::AppHandle, id: String) -> Result<notes::CompanionNote, String> {
    notes::open_unlinked(std::path::Path::new(&note_root(&app)?), &id)
}

#[tauri::command]
fn relink_companion_note(
    app: tauri::AppHandle,
    id: String,
    module: String,
) -> Result<notes::CompanionNote, String> {
    notes::relink(std::path::Path::new(&note_root(&app)?), &id, &module)
}

#[tauri::command]
fn page_link_status(app: tauri::AppHandle, id: String) -> Result<notes::PageLinkStatus, String> {
    notes::page_link_status(std::path::Path::new(&note_root(&app)?), &id)
}

#[tauri::command]
fn bind_page_links(app: tauri::AppHandle, id: String, rebind_changed: bool) -> Result<(), String> {
    notes::bind_page_links(std::path::Path::new(&note_root(&app)?), &id, rebind_changed)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(watcher::WatchState::default())
        .manage(vault_export::ExportState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_cards,
            search_study_data,
            watch_selected_vault,
            save_cards,
            preview_card_import,
            export_deck_cards,
            scan_vault,
            add_module_to_vault,
            read_module_bytes,
            create_folder,
            get_folder_orders,
            save_folder_order,
            set_item_hidden,
            set_item_display_name,
            get_selected_vault,
            set_selected_vault,
            get_reading_progress,
            save_reading_progress,
            list_highlights,
            save_highlight,
            delete_highlight,
            list_bookmarks,
            create_bookmark,
            rename_bookmark,
            remove_bookmark,
            resolve_bookmark,
            set_highlight_comment,
            create_vault,
            list_subvaults,
            check_libreoffice_installed,
            convert_ppt_to_pdf,
            preview_cache_summary,
            clear_preview_cache,
            open_original,
            read_markdown_module,
            open_companion_note,
            save_companion_note,
            save_companion_recovery,
            list_unlinked_notes,
            open_unlinked_note,
            relink_companion_note,
            page_link_status,
            bind_page_links,
            vault_export::export_vault_zip,
            vault_export::cancel_vault_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
