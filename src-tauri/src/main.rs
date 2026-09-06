#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! The desktop shell.
//!
//! Every operation is `nib_vault`'s; this file decides which vault they run
//! against, remembers that choice, and hands the results to the front end.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use nib_vault::{Error as VaultError, Vault};
use serde::Serialize;
use tauri::{Manager, State};

/// The open vault, and where to remember it.
struct Notes {
    vault: Mutex<Vault>,
    settings: PathBuf,
}

#[derive(Serialize)]
struct Hit {
    path: String,
    line: usize,
    text: String,
}

/// Search results are capped here rather than in the front end, so a query
/// matching most of the vault cannot cost a window's worth of rendering.
const SEARCH_LIMIT: usize = 200;

fn fail(err: VaultError) -> String {
    err.to_string()
}

/// A poisoned lock means a command panicked while holding it. Nothing here
/// leaves the vault half-written, so recovering the value is safe.
fn vault(notes: &Notes) -> std::sync::MutexGuard<'_, Vault> {
    notes.vault.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[tauri::command]
fn list_notes(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    vault(&notes).list().map_err(fail)
}

#[derive(Serialize)]
struct Note {
    /// `None` for a note that does not exist yet: opening one is how it is
    /// created.
    text: Option<String>,
    /// What it looked like when read, for the write that follows to check.
    stamp: Option<String>,
}

#[tauri::command]
fn read_note(path: String, notes: State<'_, Notes>) -> Result<Note, String> {
    let held = vault(&notes);
    let stamp = held.stamp(&path).map_err(fail)?;
    match held.read(&path) {
        Ok(text) => Ok(Note { text: Some(text), stamp }),
        Err(VaultError::NotFound(_)) => Ok(Note { text: None, stamp: None }),
        Err(err) => Err(fail(err)),
    }
}

/// Write a note, and say what it looks like afterwards.
///
/// With `check`, `expected` is what the writer last saw -- `None` meaning it
/// believed there was no such note -- and a note that moved on since is
/// refused rather than written over. Without it the write is unconditional,
/// which is what copying a note or rewriting its links wants.
#[tauri::command]
fn write_note(
    path: String,
    text: String,
    expected: Option<String>,
    check: bool,
    notes: State<'_, Notes>,
) -> Result<String, String> {
    let held = vault(&notes);
    if check {
        held.write_if_unchanged(&path, &text, expected.as_deref()).map_err(fail)
    } else {
        held.write(&path, &text).map_err(fail)
    }
}

/// Show the note in the system's file manager, selected.
///
/// The path is resolved here rather than passed in, so this cannot be used
/// to point the file manager at anything outside the vault.
#[tauri::command]
fn reveal_note(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    let full = vault(&notes).resolve(&path).map_err(fail)?;
    tauri_plugin_opener::reveal_item_in_dir(full).map_err(|err| err.to_string())
}

#[tauri::command]
fn delete_note(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).delete(&path).map_err(fail)
}

#[tauri::command]
fn list_folders(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    vault(&notes).folders().map_err(fail)
}

#[tauri::command]
fn create_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).create_folder(&path).map_err(fail)
}

/// Removes what is in it too. Asking first is the front end's job.
#[tauri::command]
fn delete_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).delete_folder(&path).map_err(fail)
}

#[tauri::command]
fn rename_note(from: String, to: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).rename(&from, &to).map_err(fail)
}

#[tauri::command]
fn search_notes(query: String, notes: State<'_, Notes>) -> Result<Vec<Hit>, String> {
    let found = vault(&notes).search(&query, SEARCH_LIMIT).map_err(fail)?;
    Ok(found
        .into_iter()
        .map(|hit| Hit { path: hit.path, line: hit.line, text: hit.text })
        .collect())
}

#[tauri::command]
fn note_links(notes: State<'_, Notes>) -> Result<BTreeMap<String, Vec<String>>, String> {
    vault(&notes).links().map_err(fail)
}

#[tauri::command]
fn current_vault(notes: State<'_, Notes>) -> String {
    vault(&notes).root().display().to_string()
}

/// Point the app at another directory, and remember it for next time.
#[tauri::command]
fn set_vault(path: String, notes: State<'_, Notes>) -> Result<String, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    *vault(&notes) = Vault::new(&root);
    remember(&notes.settings, &root);
    Ok(root.display().to_string())
}

// --- where the vault is ---------------------------------------------------

fn remember(settings: &Path, root: &Path) {
    if let Some(parent) = settings.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let body = serde_json::json!({ "vault": root.display().to_string() });
    // Losing the preference is not worth failing the switch over.
    let _ = std::fs::write(settings, body.to_string());
}

fn remembered(settings: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(settings).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let path = PathBuf::from(value.get("vault")?.as_str()?);
    // A vault that has since been moved or deleted is not a vault.
    path.is_dir().then_some(path)
}

/// The last vault opened, else `NIB_VAULT`, else a vault beside the home
/// directory.
///
/// `~/md/notes` is looked for as well as `~/nib/notes`: this was called `md`
/// until recently, and the rename moved the settings file with the bundle
/// identifier, so an installation that had a vault remembered comes back
/// here having forgotten it. Falling back to the old path finds it again
/// rather than opening an empty directory next to it.
fn startup_root(app: &tauri::App, settings: &Path) -> PathBuf {
    if let Some(path) = remembered(settings) {
        return path;
    }
    if let Ok(dir) = std::env::var("NIB_VAULT") {
        return PathBuf::from(dir);
    }

    let Ok(home) = app.path().home_dir() else {
        return PathBuf::from("notes");
    };
    let preferred = home.join("nib").join("notes");
    let previous = home.join("md").join("notes");
    if !preferred.is_dir() && previous.is_dir() {
        return previous;
    }
    preferred
}

fn main() {
    tauri::Builder::default()
        // Opens a URL in the system browser. Without it an external link
        // would navigate the webview, replacing the app with the website.
        .plugin(tauri_plugin_opener::init())
        // The directory picker for choosing a vault.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let settings = app
                .path()
                .app_config_dir()
                .map(|dir| dir.join("settings.json"))
                .unwrap_or_else(|_| PathBuf::from("nib-settings.json"));

            let root = startup_root(app, &settings);
            // A vault that does not exist yet is an empty one, not an error.
            std::fs::create_dir_all(&root)?;
            app.manage(Notes { vault: Mutex::new(Vault::new(root)), settings });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_notes,
            read_note,
            write_note,
            rename_note,
            delete_note,
            reveal_note,
            list_folders,
            create_folder,
            delete_folder,
            search_notes,
            note_links,
            current_vault,
            set_vault
        ])
        .run(tauri::generate_context!())
        .expect("md failed to start");
}
