#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! The desktop shell.
//!
//! Every operation is `md_vault`'s; this file only decides where the vault
//! is and hands the results to the front end. The dev server's middleware
//! answers the same five questions over HTTP.

use std::collections::BTreeMap;
use std::path::PathBuf;

use md_vault::{Error as VaultError, Vault};
use serde::Serialize;
use tauri::{Manager, State};

struct Notes(Vault);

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

#[tauri::command]
fn list_notes(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    notes.0.list().map_err(fail)
}

/// `None` rather than an error for a note that does not exist yet: opening
/// one is how it gets created.
#[tauri::command]
fn read_note(path: String, notes: State<'_, Notes>) -> Result<Option<String>, String> {
    match notes.0.read(&path) {
        Ok(text) => Ok(Some(text)),
        Err(VaultError::NotFound(_)) => Ok(None),
        Err(err) => Err(fail(err)),
    }
}

#[tauri::command]
fn write_note(path: String, text: String, notes: State<'_, Notes>) -> Result<(), String> {
    notes.0.write(&path, &text).map_err(fail)
}

#[tauri::command]
fn search_notes(query: String, notes: State<'_, Notes>) -> Result<Vec<Hit>, String> {
    let found = notes.0.search(&query, SEARCH_LIMIT).map_err(fail)?;
    Ok(found
        .into_iter()
        .map(|hit| Hit { path: hit.path, line: hit.line, text: hit.text })
        .collect())
}

#[tauri::command]
fn note_links(notes: State<'_, Notes>) -> Result<BTreeMap<String, Vec<String>>, String> {
    notes.0.links().map_err(fail)
}

/// `MD_VAULT` if it is set, otherwise `~/md/notes`, which is where the dev
/// server looks too.
fn vault_root(app: &tauri::App) -> PathBuf {
    if let Ok(dir) = std::env::var("MD_VAULT") {
        return PathBuf::from(dir);
    }
    app.path()
        .home_dir()
        .map(|home| home.join("md").join("notes"))
        .unwrap_or_else(|_| PathBuf::from("notes"))
}

fn main() {
    tauri::Builder::default()
        // Opens a URL in the system browser. Without it an external link
        // would navigate the webview, replacing the app with the website.
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let root = vault_root(app);
            // A vault that does not exist yet is an empty one, not an error.
            std::fs::create_dir_all(&root)?;
            app.manage(Notes(Vault::new(root)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_notes,
            read_note,
            write_note,
            search_notes,
            note_links
        ])
        .run(tauri::generate_context!())
        .expect("md failed to start");
}
