//! The shell around the vault.
//!
//! Every operation is `nib_vault`'s; this file decides which vault they run
//! against, remembers that choice, and hands the results to the front end.
//!
//! It is a library rather than a binary because Android has no `main` to
//! call: the platform loads a native library and calls the entry point
//! `mobile_entry_point` generates. `main.rs` is the desktop's way in to the
//! same `run`.
//!
//! Everything that touches the disk is `#[tauri::command(async)]`, which
//! runs it on a thread pool. A plain command runs on the thread the window
//! is drawn from, so a read that waits on the disk is a window that does not
//! repaint or take a keystroke until it comes back -- and a vault lives on
//! whatever disk the user keeps it on.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use nib_vault::{Error as VaultError, Vault};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// The open vault, where to remember it, and the watch on it.
struct Notes {
    vault: Mutex<Vault>,
    settings: PathBuf,
    /// Dropped when the vault changes, which stops the old watch and ends
    /// the thread reporting it. `None` if the system would not give us one:
    /// a vault that cannot be watched is still a vault to edit.
    watcher: Mutex<Option<RecommendedWatcher>>,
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

/// A note for a vault that has nothing in it.
///
/// A first run otherwise lands on a note that does not exist yet: a blank
/// page, with nothing on it to say what the editor does or to try it on.
/// This is an ordinary note -- edit it, rename it, delete it -- and what
/// brings it back is the vault being empty again, not the app remembering
/// whether it has been seen.
const DEMO: &str = include_str!("../demo.md");
const DEMO_NAME: &str = "Welcome to nib.md";

fn seed(vault: &Vault) {
    match vault.list() {
        Ok(notes) if notes.is_empty() => {
            // A vault that cannot be written to is a problem the editor will
            // report the moment anything is typed; it is not this function's
            // to announce.
            let _ = vault.write(DEMO_NAME, DEMO);
        }
        _ => {}
    }
}

fn fail(err: VaultError) -> String {
    err.to_string()
}

/// Anything slower than this was long enough to be felt.
const SLOW: Duration = Duration::from_millis(100);

/// Time a vault operation, and say so on stderr when it was slow.
///
/// A freeze is only ever noticed after it has let go, by which time there is
/// nothing left to ask. This is the half of the answer the front end cannot
/// measure: how much of a wait was the vault's own work on the disk, rather
/// than time the call spent queued behind a window that was already busy.
/// `nib` started from a terminal prints these; started from a desktop entry
/// it costs an `Instant::now`.
fn timed<T>(what: &str, run: impl FnOnce() -> T) -> T {
    let started = Instant::now();
    let done = run();
    let took = started.elapsed();
    if took >= SLOW {
        eprintln!("nib: {what} took {}ms", took.as_millis());
    }
    done
}

/// A poisoned lock means a command panicked while holding it. Nothing here
/// leaves the vault half-written, so recovering the value is safe.
fn vault(notes: &Notes) -> std::sync::MutexGuard<'_, Vault> {
    notes.vault.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[tauri::command(async)]
fn list_notes(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    timed("list_notes", || vault(&notes).list()).map_err(fail)
}

#[derive(Serialize)]
struct Note {
    /// `None` for a note that does not exist yet: opening one is how it is
    /// created.
    text: Option<String>,
    /// What it looked like when read, for the write that follows to check.
    stamp: Option<String>,
}

#[tauri::command(async)]
fn read_note(path: String, notes: State<'_, Notes>) -> Result<Note, String> {
    let held = vault(&notes);
    let stamp = held.stamp(&path).map_err(fail)?;
    match timed("read_note", || held.read(&path)) {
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
#[tauri::command(async)]
fn write_note(
    path: String,
    text: String,
    expected: Option<String>,
    check: bool,
    notes: State<'_, Notes>,
) -> Result<String, String> {
    let held = vault(&notes);
    timed("write_note", || {
        if check {
            held.write_if_unchanged(&path, &text, expected.as_deref())
        } else {
            held.write(&path, &text)
        }
    })
    .map_err(fail)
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

#[tauri::command(async)]
fn delete_note(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).delete(&path).map_err(fail)
}

#[tauri::command(async)]
fn list_folders(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    timed("list_folders", || vault(&notes).folders()).map_err(fail)
}

#[tauri::command(async)]
fn create_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).create_folder(&path).map_err(fail)
}

/// Removes what is in it too. Asking first is the front end's job.
#[tauri::command(async)]
fn delete_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).delete_folder(&path).map_err(fail)
}

#[tauri::command(async)]
fn rename_note(from: String, to: String, notes: State<'_, Notes>) -> Result<(), String> {
    vault(&notes).rename(&from, &to).map_err(fail)
}

#[tauri::command(async)]
fn search_notes(query: String, notes: State<'_, Notes>) -> Result<Vec<Hit>, String> {
    let found = timed("search_notes", || vault(&notes).search(&query, SEARCH_LIMIT)).map_err(fail)?;
    Ok(found
        .into_iter()
        .map(|hit| Hit { path: hit.path, line: hit.line, text: hit.text })
        .collect())
}

#[tauri::command(async)]
fn note_links(notes: State<'_, Notes>) -> Result<BTreeMap<String, Vec<String>>, String> {
    timed("note_links", || vault(&notes).links()).map_err(fail)
}

#[tauri::command]
fn current_vault(notes: State<'_, Notes>) -> String {
    vault(&notes).root().display().to_string()
}

/// Point the app at another directory, and remember it for next time.
#[tauri::command(async)]
fn set_vault(path: String, app: AppHandle, notes: State<'_, Notes>) -> Result<String, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    open_vault(&root, &app, &notes);
    Ok(root.display().to_string())
}

/// Take up the shared vault, if the phone has started letting us have it.
///
/// All-files access is given in Android's settings, which is somewhere the
/// app is not: the answer comes back long after startup asked the question,
/// so the front end asks this again every time the window returns to the
/// front. The new root is returned when there is one, and nothing when the
/// app is already there or is still not allowed.
#[tauri::command(async)]
fn adopt_shared_vault(app: AppHandle, notes: State<'_, Notes>) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        let Some(root) = shared_vault() else {
            return Ok(None);
        };
        if vault(&notes).root() == root {
            return Ok(None);
        }
        open_vault(&root, &app, &notes);
        // A vault reached for the first time is a first run of its own: the
        // demo is what an empty one opens on, here as much as at startup.
        seed(&vault(&notes));
        Ok(Some(root.display().to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        // Nowhere else has a vault it is kept out of until asked.
        let _ = (app, notes);
        Ok(None)
    }
}

/// Open `root` as the vault, in place of whatever was open.
fn open_vault(root: &Path, app: &AppHandle, notes: &Notes) {
    *vault(notes) = Vault::new(root);
    // The watch belongs to the vault, not to the app: the old one is
    // replaced here rather than left reporting a directory nobody is in.
    *notes.watcher.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = watch(app, root);
    remember(&notes.settings, root);
}

// --- the vault changing underneath ----------------------------------------

/// How long changes are collected for before the front end is told.
const SETTLE: Duration = Duration::from_millis(120);

/// Whether an event is worth waking the front end for.
///
/// Reads are not changes, and neither is anything under a dotted name: the
/// vault does not list those, and they are where editors put their lock and
/// swap files while writing the note beside them. Only the part of a path
/// inside the vault is judged that way -- the vault itself may well be under
/// a dotted directory, and that says nothing about what is in it.
fn worth_reporting(event: &notify::Event, root: &Path) -> bool {
    if matches!(event.kind, notify::EventKind::Access(_)) {
        return false;
    }
    event.paths.iter().any(|path| {
        let inside = path.strip_prefix(root).unwrap_or(path);
        !inside
            .components()
            .any(|part| part.as_os_str().to_string_lossy().starts_with('.'))
    })
}

/// Watch a vault, and tell the front end when anything in it moves.
///
/// What moved is not sent, only that something did: the front end answers by
/// reading the vault again, and a list of paths would only be a way to read
/// less of it.
///
/// The watch is returned so that whoever holds it decides how long it lives.
/// Dropping it closes the channel, which ends the thread below with it.
fn watch(app: &AppHandle, root: &Path) -> Option<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel();
    // Events name absolute paths, so what counts as hidden is judged against
    // the vault's own root rather than against wherever it happens to live.
    let judged = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.is_ok_and(|event| worth_reporting(&event, &judged)) {
            // The receiver is gone once this watch has been replaced, which
            // is not an error: the next event on it simply goes nowhere.
            let _ = tx.send(());
        }
    })
    .ok()?;
    watcher.watch(root, RecursiveMode::Recursive).ok()?;

    let app = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            // One save in another program is several events, and a folder
            // copied in is a great many. Wait for the burst to stop before
            // saying anything, so the vault is read once rather than a
            // hundred times.
            while rx.recv_timeout(SETTLE).is_ok() {}
            let _ = app.emit("vault-changed", ());
        }
    });

    Some(watcher)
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

/// Where a phone keeps a vault that is not the app's alone.
///
/// `/sdcard` is the current user's external storage on every Android there
/// is -- a symlink rather than a device, so it stays right on a phone with
/// more than one user of its own -- and a vault under it is an ordinary
/// directory: `std::fs` reads it, `notify` watches it, and Syncthing can
/// hold it level with the desktop. Reaching outside the app's own storage
/// is what needs all-files access, which the activity asks for on a first
/// run; until it is given, the app stays where it needs no permission and
/// nothing else on the phone can see the notes.
#[cfg(target_os = "android")]
const SHARED_VAULT: &str = "/sdcard/nib/notes";

/// The shared vault, if it can be had.
///
/// Answered by trying rather than by asking Android whether the permission
/// is held: what matters is whether the directory can be made and written
/// to, which the permission is only one of the reasons for. The probe is a
/// dotted name, which neither the vault nor the watch above looks at.
#[cfg(target_os = "android")]
fn shared_vault() -> Option<PathBuf> {
    let root = PathBuf::from(SHARED_VAULT);
    std::fs::create_dir_all(&root).ok()?;
    let probe = root.join(".nib-writable");
    std::fs::write(&probe, b"").ok()?;
    let _ = std::fs::remove_file(&probe);
    Some(root)
}

/// The last vault opened, else shared storage on a phone and the app's own
/// storage while that is refused, else `NIB_VAULT`, else a vault beside the
/// home directory.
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

    // A phone has no home directory to keep a vault beside and no
    // environment to name one. Shared storage is the one place a vault is
    // both ours and reachable by whatever syncs it; `app_data_dir` is where
    // the app can write without being allowed to, and is where it waits
    // while all-files access is refused.
    #[cfg(target_os = "android")]
    return shared_vault().unwrap_or_else(|| {
        app.path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join("notes")
    });

    #[cfg(not(target_os = "android"))]
    {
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
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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
            let watcher = watch(app.handle(), &root);
            let vault = Vault::new(root);
            seed(&vault);
            app.manage(Notes {
                vault: Mutex::new(vault),
                settings,
                watcher: Mutex::new(watcher),
            });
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
            set_vault,
            adopt_shared_vault
        ])
        .run(tauri::generate_context!())
        .expect("md failed to start");
}
