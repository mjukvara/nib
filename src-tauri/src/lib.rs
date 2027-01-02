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

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use nib_vault::{Error as VaultError, Vault};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

mod system;

/// The open vault, where to remember it, and the watch on it.
struct Notes {
    vault: Mutex<Vault>,
    /// Held through every command that changes the disk, and only those:
    /// writes, renames, deletes and folder moves go one at a time, while
    /// reads go past them. A save is not held back while the one before it
    /// is still on a slow disk, and the front end's `flushSave` returns
    /// without waiting for a write already under way, so without this a
    /// rename or a delete can land between a write's temporary file and its
    /// rename onto the note, and the note comes back.
    changes: Mutex<()>,
    settings: PathBuf,
    /// Dropped when the vault changes, which stops the old watch and ends
    /// the thread reporting it. `None` if the system would not give us one,
    /// or if the one being set up has not arrived yet: a vault that cannot
    /// be watched is still a vault to edit.
    watcher: Mutex<Option<RecommendedWatcher>>,
    /// Which vault is open, counted rather than named.
    ///
    /// A watch is set up away from the vault it is for, and can arrive after
    /// that vault has been closed again. This is what it is checked against
    /// on the way in.
    generation: AtomicU64,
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
    match vault.is_empty() {
        Ok(true) => {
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

/// The open vault, to work on without holding its lock.
///
/// A `Vault` is only where it is, so this is a copy of the root, and the
/// lock is let go before any of the work on the disk starts. Holding it
/// through the work made every command wait for the one before it: a save
/// queued behind `note_links` reading every note, or behind a search. What
/// the lock is for is the switch to another vault, which changes which
/// directory the next command goes to. A command already under way finishes
/// in the vault it started in, rather than holding up the switch.
fn vault(notes: &Notes) -> Vault {
    Vault::new(held(notes).root())
}

/// A poisoned lock means a command panicked while holding it. Nothing here
/// leaves the vault half-written, so recovering the value is safe.
fn held(notes: &Notes) -> std::sync::MutexGuard<'_, Vault> {
    notes.vault.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Change the vault, after any change already under way has finished.
///
/// The lock is taken before the copy of the vault, so a change that waited
/// goes to the vault that is open when its turn comes.
fn change<T>(notes: &Notes, run: impl FnOnce(&Vault) -> T) -> T {
    let _one_at_a_time = notes.changes.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    run(&vault(notes))
}

#[derive(Serialize)]
struct Index {
    notes: Vec<String>,
    folders: Vec<String>,
}

/// The notes and the folders, from one walk of the vault.
#[tauri::command(async)]
fn list_index(notes: State<'_, Notes>) -> Result<Index, String> {
    let index = timed("list_index", || vault(&notes).index()).map_err(fail)?;
    Ok(Index { notes: index.notes, folders: index.folders })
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
    let open = vault(&notes);
    match timed("read_note", || open.read_stamped(&path)) {
        Ok((text, stamp)) => Ok(Note { text: Some(text), stamp: Some(stamp) }),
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
    change(&notes, |open| {
        timed("write_note", || {
            if check {
                open.write_if_unchanged(&path, &text, expected.as_deref())
            } else {
                open.write(&path, &text)
            }
        })
    })
    .map_err(fail)
}

/// Where a new image can go without meeting a file, as near `path` as can be.
#[tauri::command(async)]
fn free_image_path(path: String, notes: State<'_, Notes>) -> Result<String, String> {
    timed("free_image_path", || vault(&notes).free_image_path(&path)).map_err(fail)
}

/// Save an image put into a note, from base64, as a new file.
#[tauri::command(async)]
fn add_image(path: String, data: String, notes: State<'_, Notes>) -> Result<(), String> {
    let bytes = nib_vault::from_base64(&data).ok_or("the image did not arrive whole")?;
    change(&notes, |open| timed("add_image", || open.add_image(&path, &bytes))).map_err(fail)
}

/// An image picked in the system's file dialog.
#[derive(Serialize)]
struct PickedImage {
    name: String,
    /// Where it is in the vault, if it is in there.
    inside: Option<String>,
}

#[tauri::command(async)]
fn picked_image(path: PathBuf, notes: State<'_, Notes>) -> Result<PickedImage, String> {
    let image = timed("picked_image", || vault(&notes).picked_image(&path)).map_err(fail)?;
    Ok(PickedImage { name: image.name, inside: image.inside })
}

/// Copy an image picked outside the vault into it, as a new file.
#[tauri::command(async)]
fn copy_image(from: PathBuf, path: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| timed("copy_image", || open.copy_image(&from, &path))).map_err(fail)
}

/// Show the note in the system's file manager, selected.
///
/// The path is resolved here rather than passed in, so this cannot be used
/// to point the file manager at anything outside the vault. Async because
/// it waits on D-Bus, which may first have to start a file manager.
#[tauri::command(async)]
fn reveal_note(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    let full = vault(&notes).resolve(&path).map_err(fail)?;
    system::reveal(&full)
}

/// Hand a link from a note to the system's browser or mail program.
///
/// In the app there is nowhere else for it to go: navigating would replace
/// the editor with the website.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    system::open_url(&url)
}

#[tauri::command(async)]
fn delete_note(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| open.delete(&path)).map_err(fail)
}

#[tauri::command(async)]
fn list_folders(notes: State<'_, Notes>) -> Result<Vec<String>, String> {
    timed("list_folders", || vault(&notes).folders()).map_err(fail)
}

#[tauri::command(async)]
fn create_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| open.create_folder(&path)).map_err(fail)
}

/// Removes what is in it too. Asking first is the front end's job.
#[tauri::command(async)]
fn delete_folder(path: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| open.delete_folder(&path)).map_err(fail)
}

#[tauri::command(async)]
fn rename_folder(from: String, to: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| open.rename_folder(&from, &to)).map_err(fail)
}

#[tauri::command(async)]
fn rename_note(from: String, to: String, notes: State<'_, Notes>) -> Result<(), String> {
    change(&notes, |open| open.rename(&from, &to)).map_err(fail)
}

#[tauri::command(async)]
fn search_notes(query: String, notes: State<'_, Notes>) -> Result<Vec<Hit>, String> {
    let found = timed("search_notes", || vault(&notes).search(&query, SEARCH_LIMIT)).map_err(fail)?;
    Ok(found
        .into_iter()
        .map(|hit| Hit { path: hit.path, line: hit.line, text: hit.text })
        .collect())
}

/// The links and the tags of the notes asked for, read in one pass.
#[derive(Serialize)]
struct Links {
    links: BTreeMap<String, Vec<String>>,
    tags: BTreeMap<String, Vec<String>>,
}

#[tauri::command(async)]
fn note_links(paths: Vec<String>, notes: State<'_, Notes>) -> Result<Links, String> {
    let read = timed("note_links", || vault(&notes).links(&paths)).map_err(fail)?;
    Ok(Links { links: read.links, tags: read.tags })
}

#[tauri::command]
fn current_vault(notes: State<'_, Notes>) -> String {
    vault(&notes).root().display().to_string()
}

/// Point the app at another directory, and remember it for next time.
#[tauri::command(async)]
fn set_vault<R: Runtime>(
    path: String,
    app: AppHandle<R>,
    notes: State<'_, Notes>,
) -> Result<String, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    open_vault(&root, &app, &notes);
    Ok(root.display().to_string())
}

/// A directory, and the directories inside it, for choosing a vault by hand.
#[derive(Serialize)]
struct Browse {
    /// The directory listed.
    path: String,
    /// The one above it, or `None` at the top of what is worth browsing.
    parent: Option<String>,
    folders: Vec<Folder>,
    /// Whether a vault opened here could be written to.
    writable: bool,
}

#[derive(Serialize)]
struct Folder {
    name: String,
    path: String,
}

/// List the directories inside `path`, so that a vault can be picked without
/// a system picker to ask.
///
/// The desktop borrows the system's, through `set_vault`'s dialog. A phone
/// has none to borrow: Tauri's dialog plugin answers
/// `FolderPickerNotImplemented` on mobile, and what Android itself offers is
/// `ACTION_OPEN_DOCUMENT_TREE`, which hands back a `content://` tree -- not a
/// path `std::fs` can read, and not something `notify` can watch, so not a
/// vault this can open. All-files access, which the app already asks for,
/// makes the filesystem readable as it stands, so the picker is ours to
/// draw: this is the one call it needs, and `set_vault` is what it ends in.
///
/// `path` absent means "wherever a picker should open", which differs by
/// platform and is `browse_start`'s to answer.
#[tauri::command(async)]
fn browse_folders(path: Option<String>, notes: State<'_, Notes>) -> Result<Browse, String> {
    let here = match path {
        Some(path) => PathBuf::from(path),
        None => browse_start(&notes),
    };
    if !here.is_dir() {
        return Err(format!("not a directory: {}", here.display()));
    }

    // Named in the failure as well as in the listing: the picker draws the
    // path from the answer, and a call that has no answer to draw from has
    // only this to say where it was.
    let folders = timed("browse_folders", || nib_vault::subdirectories(&here))
        .map_err(|err| format!("{}: {}", here.display(), unreadable(err)))?;
    Ok(Browse {
        parent: parent_of(&here).map(|path| path.display().to_string()),
        folders: folders
            .into_iter()
            .map(|name| Folder { path: here.join(&name).display().to_string(), name })
            .collect(),
        writable: nib_vault::writable(&here),
        path: here.display().to_string(),
    })
}

/// Why a directory could not be listed, in terms of what to do about it.
///
/// Permission denied is the one worth translating. On a phone it is not a
/// broken vault but the all-files access the app was refused, and the only
/// place to give it is a settings screen this message has to name, because
/// nothing in the app can open it a second time: `MainActivity` asks once
/// ever, and this is somebody looking for the folder that asking was for.
fn unreadable(err: VaultError) -> String {
    #[cfg(target_os = "android")]
    if matches!(&err, VaultError::Io(io) if io.kind() == std::io::ErrorKind::PermissionDenied) {
        return "not allowed to look in here -- nib needs all-files access, \
                which is in Android's settings under Apps"
            .to_string();
    }
    fail(err)
}

/// The directory above `path`, as far up as there is any point going.
///
/// A phone stops at `/sdcard`: above it is `/storage/emulated`, which not
/// even all-files access lists, so climbing into it would be a dead end
/// drawn as a folder. Everywhere else the climb ends where `parent` does, at
/// the root of the filesystem.
fn parent_of(path: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "android")]
    if path == Path::new(SHARED_ROOT) {
        return None;
    }
    path.parent().map(|parent| parent.to_path_buf())
}

/// Where the picker opens when it is not told.
///
/// A phone opens at the top of its shared storage rather than inside the
/// vault: the vault's own subfolders are the one place a vault is not, and
/// `/sdcard` is a couple of taps from anywhere a phone keeps notes --
/// including the app's own storage, which is nowhere near it and which the
/// climb above cannot reach. Elsewhere the open vault is the nearest thing
/// to where you already were.
fn browse_start(notes: &Notes) -> PathBuf {
    #[cfg(target_os = "android")]
    {
        let top = PathBuf::from(SHARED_ROOT);
        if top.is_dir() {
            return top;
        }
    }
    vault(notes).root().to_path_buf()
}

/// Whether `adopt_shared_vault` would move, asked before it is.
///
/// Moving can give a note another name, so the page takes no typing
/// meanwhile, which puts the phone's keyboard away. That is worth it for the
/// one move, not every time the window returns to the front.
#[tauri::command(async)]
fn shared_vault_waits<R: Runtime>(app: AppHandle<R>, notes: State<'_, Notes>) -> bool {
    #[cfg(target_os = "android")]
    {
        vault(&notes).root() == private_vault(&app) && shared_vault().is_some()
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, notes);
        false
    }
}

/// Take up the shared vault, if the phone has started letting us have it.
///
/// All-files access is given in Android's settings, which is somewhere the
/// app is not: the answer comes back long after startup asked the question,
/// so the front end asks this again every time the window returns to the
/// front. The new root is returned when there is one, and nothing when the
/// app is already there or is still not allowed.
#[tauri::command(async)]
fn adopt_shared_vault<R: Runtime>(
    app: AppHandle<R>,
    notes: State<'_, Notes>,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        // Only the vault nobody chose is moved out of. Starting in the app's
        // own storage and leaving it the moment the phone allows it is what
        // this is for; a vault the picker was pointed at is a decision, and
        // the window coming back to the front is not a reason to undo it --
        // nor is being in the shared vault already a reason to reopen it.
        //
        // All of it as one change: a save that comes meanwhile waits, and
        // goes to the shared vault rather than to a folder just emptied.
        Ok(change(&notes, |open| {
            if open.root() != private_vault(&app) {
                return None;
            }
            let root = shared_vault()?;
            bring_notes(open.root(), &root);
            open_vault(&root, &app, &notes);
            // A vault reached for the first time is a first run of its own: the
            // demo is what an empty one opens on, here as much as at startup.
            seed(&Vault::new(&root));
            Some(root.display().to_string())
        }))
    }
    #[cfg(not(target_os = "android"))]
    {
        // Nowhere else has a vault it is kept out of until asked.
        let _ = (app, notes);
        Ok(None)
    }
}

/// Open `root` as the vault, in place of whatever was open.
fn open_vault<R: Runtime>(root: &Path, app: &AppHandle<R>, notes: &Notes) {
    *held(notes) = Vault::new(root);
    // The watch belongs to the vault, not to the app. The old one stops
    // here rather than being left reporting a directory nobody is in; the
    // new one arrives when it has been set up, which is not something to
    // keep the vault waiting on.
    let generation = notes.generation.fetch_add(1, Ordering::SeqCst) + 1;
    *notes.watcher.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    watch_later(app, root.to_path_buf(), generation);
    remember(&notes.settings, root);
}

/// Start watching `root`, without anything waiting for it.
///
/// Registering a recursive watch is a walk of its own: `notify` adds an
/// inotify watch for every directory under the vault, which on a large one
/// is seconds of work and thousands of descriptors. Done where it used to
/// be, it was seconds nothing else could happen in -- in `setup` that is
/// before the event loop runs, so the window is up and every command the
/// front end sends is queued behind a walk of somebody's filesystem, and in
/// `set_vault` it is the switch itself that hangs.
///
/// `generation` is the vault this was asked for. A watch that arrives after
/// the vault has moved on is dropped rather than installed: the app stays
/// usable while this is being set up, which is the whole point of it being
/// here, and what it is usable for includes opening another vault.
fn watch_later<R: Runtime>(app: &AppHandle<R>, root: PathBuf, generation: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        let watcher = watch(&app, &root);
        let notes = app.state::<Notes>();
        let mut slot = notes.watcher.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if notes.generation.load(Ordering::SeqCst) == generation {
            *slot = watcher;
        }
    });
}

// --- the vault changing underneath ----------------------------------------

/// The event the front end is told of changes with.
const VAULT_CHANGED: &str = "vault-changed";

/// How long changes are collected for before the front end is told.
const SETTLE: Duration = Duration::from_millis(120);

/// The paths in an event worth waking the front end for.
///
/// Reads are not changes, and neither is anything under a name the vault
/// does not list: dotted names, where editors put their lock and swap files
/// while writing the note beside them, and `node_modules`, which an install
/// fills with thousands of files at once. Only the part of a path inside the
/// vault is judged that way -- the vault itself may well be under a dotted
/// directory, and that says nothing about what is in it.
fn reported_paths(event: &notify::Event, root: &Path) -> Vec<PathBuf> {
    if matches!(event.kind, notify::EventKind::Access(_)) {
        return Vec::new();
    }
    event
        .paths
        .iter()
        .filter(|path| {
            let inside = path.strip_prefix(root).unwrap_or(path);
            inside
                .components()
                .all(|part| nib_vault::listed(&part.as_os_str().to_string_lossy()))
        })
        .cloned()
        .collect()
}

/// The notes a burst of changes touched, when notes are all it touched.
///
/// A note whose text changed is all a save is, nib's own or another
/// program's, and the front end answers one by reading that note again
/// rather than the whole vault. Anything else -- a path that is not there
/// any more, a folder, a file that is not a note -- may have changed the
/// index, and is `None`: read the vault again. A note made outside is still
/// named here, and the front end, which knows which notes it has, reads the
/// vault again for that.
fn changed_notes<'a>(
    paths: impl IntoIterator<Item = &'a PathBuf>,
    root: &Path,
) -> Option<Vec<String>> {
    paths
        .into_iter()
        .map(|path| {
            if !path.is_file() || path.extension()? != "md" {
                return None;
            }
            let parts = path
                .strip_prefix(root)
                .ok()?
                .components()
                .map(|part| part.as_os_str().to_str())
                .collect::<Option<Vec<_>>>()?;
            Some(parts.join("/"))
        })
        .collect()
}

/// Tell the front end what a burst of changes touched.
fn tell_page<R: Runtime>(app: &AppHandle<R>, paths: &BTreeSet<PathBuf>, root: &Path) {
    let _ = app.emit(VAULT_CHANGED, changed_notes(paths, root));
}

/// Watch a vault, and tell the front end when anything in it moves.
///
/// The event carries the notes that changed, or nothing when more than notes
/// moved; see `changed_notes`.
///
/// The watch is returned so that whoever holds it decides how long it lives.
/// Dropping it closes the channel, which ends the thread below with it.
fn watch<R: Runtime>(app: &AppHandle<R>, root: &Path) -> Option<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel::<Vec<PathBuf>>();
    // Events name absolute paths, so what counts as hidden is judged against
    // the vault's own root rather than against wherever it happens to live.
    let judged = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        let paths = reported_paths(&event, &judged);
        if !paths.is_empty() {
            // The receiver is gone once this watch has been replaced, which
            // is not an error: the next event on it simply goes nowhere.
            let _ = tx.send(paths);
        }
    })
    .ok()?;
    watcher.watch(root, RecursiveMode::Recursive).ok()?;

    let app = app.clone();
    let root = root.to_path_buf();
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            // One save in another program is several events, and a folder
            // copied in is a great many. Wait for the burst to stop before
            // saying anything, so the vault is read once rather than a
            // hundred times.
            let mut paths: BTreeSet<PathBuf> = first.into_iter().collect();
            while let Ok(more) = rx.recv_timeout(SETTLE) {
                paths.extend(more);
            }
            tell_page(&app, &paths, &root);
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

/// The top of that storage, and of what the picker can browse: a vault is
/// somewhere under here, wherever else on the phone it might be.
#[cfg(target_os = "android")]
const SHARED_ROOT: &str = "/sdcard";

/// The shared vault, if it can be had.
///
/// Answered by trying rather than by asking Android whether the permission
/// is held: what matters is whether the directory can be made and written
/// to, which the permission is only one of the reasons for. The trying is
/// `nib_vault::writable`, which is the same question the picker asks of any
/// directory it offers.
#[cfg(target_os = "android")]
fn shared_vault() -> Option<PathBuf> {
    let root = PathBuf::from(SHARED_VAULT);
    std::fs::create_dir_all(&root).ok()?;
    nib_vault::writable(&root).then_some(root)
}

/// Where a phone keeps a vault it needs no permission for.
///
/// The app's own storage: always writable, invisible to everything else on
/// the phone, and so where the vault waits while all-files access is
/// refused. Being the vault nobody chose is also what makes it the only one
/// `adopt_shared_vault` will move out from under.
#[cfg(target_os = "android")]
fn private_vault<R: tauri::Runtime>(app: &impl Manager<R>) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from(".")).join("notes")
}

/// Move the notes written while shared storage was refused from the app's
/// own storage, where nothing shows them any more and uninstalling deletes
/// them, to the shared vault.
///
/// A demo nobody has touched is not one of them: it is there because the
/// vault was empty, and the shared one gets its own if it is.
#[cfg(any(target_os = "android", test))]
fn bring_notes(private: &Path, shared: &Path) {
    let waiting = Vault::new(private);
    if waiting.read(DEMO_NAME).is_ok_and(|text| text == DEMO) {
        let _ = waiting.delete(DEMO_NAME);
    }
    // What could not be moved is still where it was, and the next start tries
    // again. Not worth refusing the shared vault over.
    if let Err(err) = nib_vault::move_into(private, shared) {
        eprintln!("nib: some notes are still in {}: {err}", private.display());
    }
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
    return shared_vault().unwrap_or_else(|| private_vault(app));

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

/// Serve an image from the vault to the page, on the `vault:` scheme.
///
/// A note's image is a file beside it, which the page cannot otherwise
/// load: it is not served from the vault, and a `file:` URL is closed to
/// it. The front end asks for `vault://localhost/<path>`, or
/// `http://vault.localhost/<path>` on Android, the path encoded as one
/// component. Read off the window's thread, like every command.
fn serve_image(app: &AppHandle, uri: &tauri::http::Uri) -> tauri::http::Response<Vec<u8>> {
    let open = vault(&app.state::<Notes>());
    let read = percent_decode(uri.path().trim_start_matches('/'))
        .ok_or_else(|| VaultError::Rejected(uri.path().to_string()))
        .and_then(|path| timed("image", || open.image(&path)));
    let response = tauri::http::Response::builder()
        // A file changed outside is asked for again rather than kept.
        .header("Cache-Control", "no-cache")
        .header("X-Content-Type-Options", "nosniff")
        // An SVG opened on its own, outside an <img>, would run its scripts
        // in the page's origin, which can write notes. This keeps it inert.
        .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        );
    match read {
        Ok((bytes, kind)) => response.header("Content-Type", kind).body(bytes),
        Err(err) => {
            let status = match err {
                VaultError::NotFound(_) => 404,
                VaultError::Rejected(_) => 400,
                _ => 500,
            };
            response.status(status).body(err.to_string().into_bytes())
        }
    }
    .expect("a response from a status and plain headers")
}

/// Undo `encodeURIComponent`. `None` for an escape that is not one, or text
/// that is not UTF-8.
fn percent_decode(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, after)) = rest.split_first() {
        if byte == b'%' {
            let hex = std::str::from_utf8(after.get(..2)?).ok()?;
            bytes.push(u8::from_str_radix(hex, 16).ok()?);
            rest = &after[2..];
        } else {
            bytes.push(byte);
            rest = after;
        }
    }
    String::from_utf8(bytes).ok()
}

/// When the window was first asked to close, while it has not.
///
/// Tauri leaves the closing to the page once the page listens for it, so that
/// it can save first. A page that has frozen, or waits on a disk that does
/// not answer, would then keep the window for good, so asking again closes it
/// whatever the page is doing.
#[derive(Default)]
struct Closing(Option<Instant>);

/// Sooner than this, a second request is the same one: a double click.
const SAME_REQUEST: Duration = Duration::from_secs(2);
/// Later than this, it is a new one, and the page gets to save again.
const NEW_REQUEST: Duration = Duration::from_secs(15);

impl Closing {
    /// Take a request to close, and say whether to stop waiting for the page.
    fn insisted(&mut self, now: Instant) -> bool {
        match self.0.map(|first| now.duration_since(first)) {
            Some(waited) if waited < SAME_REQUEST => false,
            Some(waited) if waited < NEW_REQUEST => true,
            _ => {
                self.0 = Some(now);
                false
            }
        }
    }
}

/// The handler for the commands named, and for the tests their names.
macro_rules! commands {
    ($($name:ident),* $(,)?) => {
        fn handler<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
            tauri::generate_handler![$($name),*]
        }

        #[cfg(test)]
        const COMMANDS: &[&str] = &[$(stringify!($name)),*];
    };
}

// Each is called by the page as `Commands` in `src/backend.ts` says, and has
// samples in `src/ipcSamples.ts` that hold the two together.
commands![
    list_index,
    read_note,
    write_note,
    free_image_path,
    add_image,
    picked_image,
    copy_image,
    rename_note,
    rename_folder,
    delete_note,
    reveal_note,
    open_url,
    list_folders,
    create_folder,
    delete_folder,
    search_notes,
    note_links,
    current_vault,
    browse_folders,
    set_vault,
    shared_vault_waits,
    adopt_shared_vault,
];

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // How a phone opens a link: Android hands the URL to another app. A
    // desktop does it with `open_url`, without the plugin's dependencies.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_opener::init());
    let closing = Mutex::new(Closing::default());
    builder
        .on_window_event(move |window, event| {
            if !matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                return;
            }
            let mut closing = closing.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if closing.insisted(Instant::now()) {
                let _ = window.destroy();
            }
        })
        // The directory picker for choosing a vault.
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("vault", |context, request, responder| {
            let app = context.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve_image(&app, request.uri())));
        })
        .setup(|app| {
            let settings = app
                .path()
                .app_config_dir()
                .map(|dir| dir.join("settings.json"))
                .unwrap_or_else(|_| PathBuf::from("nib-settings.json"));

            let root = startup_root(app, &settings);
            // A vault that does not exist yet is an empty one, not an error.
            std::fs::create_dir_all(&root)?;
            // The access can have been given while nib was not running, or
            // to a nib that left the notes behind.
            #[cfg(target_os = "android")]
            {
                let private = private_vault(app);
                if root == Path::new(SHARED_VAULT) && private.is_dir() {
                    bring_notes(&private, &root);
                }
            }
            let vault = Vault::new(&root);
            seed(&vault);
            app.manage(Notes {
                vault: Mutex::new(vault),
                changes: Mutex::new(()),
                settings,
                watcher: Mutex::new(None),
                generation: AtomicU64::new(0),
            });
            // After `manage`, which is what the thread asks for the vault.
            watch_later(app.handle(), root, 0);
            // Last, and `"create": false` in `tauri.conf.json` so that it is
            // not made sooner: Tauri makes a window before it runs this, and
            // a page that loads before `manage` is refused its first question,
            // which vault is open, and stays at "loading…" for good.
            for window in &app.config().app.windows {
                tauri::WebviewWindowBuilder::from_config(app.handle(), window)?.build()?;
            }
            Ok(())
        })
        .invoke_handler(handler())
        .run(tauri::generate_context!())
        .expect("nib failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{CreateKind, EventKind};
    use serde_json::Value;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::Listener;

    fn created(path: &str) -> notify::Event {
        notify::Event::new(EventKind::Create(CreateKind::File)).add_path(PathBuf::from(path))
    }

    #[test]
    fn percent_decoding_undoes_encode_uri_component() {
        assert_eq!(percent_decode("pics%2Fa%20b%C3%A5.png").as_deref(), Some("pics/a bå.png"));
        assert_eq!(percent_decode("plain.png").as_deref(), Some("plain.png"));
        for bad in ["%", "%2", "%zz.png", "%FF.png"] {
            assert_eq!(percent_decode(bad), None, "should have refused {bad:?}");
        }
    }

    #[test]
    fn asking_again_closes_the_window_whatever_the_page_does() {
        let start = Instant::now();
        let after = |secs| start + Duration::from_secs(secs);
        let mut closing = Closing::default();
        assert!(!closing.insisted(start), "the first request is the page's to answer");
        assert!(!closing.insisted(after(1)), "a double click is one request");
        assert!(closing.insisted(after(3)), "asked again with no answer");
        assert!(!closing.insisted(after(60)), "much later, the page gets to save again");
        assert!(closing.insisted(after(63)));
    }

    #[test]
    fn notes_are_brought_along_but_not_an_untouched_demo() {
        let dir = std::env::temp_dir().join(format!("nib-shell-test-bring-{}", std::process::id()));
        let (private, shared) = (Vault::new(dir.join("private")), Vault::new(dir.join("shared")));
        private.write(DEMO_NAME, DEMO).unwrap();
        private.write("mine.md", "mine").unwrap();
        bring_notes(private.root(), shared.root());
        let first = shared.list();
        private.write(DEMO_NAME, "edited").unwrap();
        bring_notes(private.root(), shared.root());
        let second = shared.list();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(first.unwrap(), ["mine.md"]);
        assert_eq!(second.unwrap(), [DEMO_NAME, "mine.md"]);
    }

    #[test]
    fn a_save_does_not_wait_for_a_read_under_way() {
        let root = std::env::temp_dir()
            .join(format!("nib-shell-test-unlocked-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = Notes {
            vault: Mutex::new(Vault::new(&root)),
            changes: Mutex::new(()),
            settings: root.join("settings"),
            watcher: Mutex::new(None),
            generation: AtomicU64::new(0),
        };
        let (reading, started) = mpsc::channel();
        let (finish, finished) = mpsc::channel::<()>();
        let (saving, its_turn) = mpsc::channel();
        let notes = &notes;
        std::thread::scope(|scope| {
            // A long read, such as `note_links` over a big vault, stands in
            // here as a command that has its vault and has not finished.
            scope.spawn(move || {
                let open = vault(notes);
                reading.send(()).unwrap();
                let _ = finished.recv();
                drop(open);
            });
            started.recv().unwrap();
            scope.spawn(move || {
                change(notes, |open| {
                    let _ = saving.send(());
                    open.write("note.md", "saved").unwrap();
                })
            });
            // Only until the save has its turn: the write after that takes as
            // long as the disk does, which says nothing about the lock.
            let turn = its_turn.recv_timeout(Duration::from_secs(5));
            finish.send(()).unwrap();
            turn.expect("the save waited for the read");
        });
        assert_eq!(std::fs::read_to_string(root.join("note.md")).unwrap(), "saved");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_rename_waits_for_a_write_under_way() {
        let root = std::env::temp_dir()
            .join(format!("nib-shell-test-ordered-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = Notes {
            vault: Mutex::new(Vault::new(&root)),
            changes: Mutex::new(()),
            settings: root.join("settings"),
            watcher: Mutex::new(None),
            generation: AtomicU64::new(0),
        };
        let (writing, started) = mpsc::channel();
        let (finish, finished) = mpsc::channel::<()>();
        let (renaming, its_turn) = mpsc::channel();
        let notes = &notes;
        std::thread::scope(|scope| {
            // A save whose write is still on a slow disk: it has started and
            // its temporary file is not yet the note.
            scope.spawn(move || {
                change(notes, |open| {
                    writing.send(()).unwrap();
                    let _ = finished.recv();
                    open.write("a.md", "typed").unwrap();
                })
            });
            started.recv().unwrap();
            scope.spawn(move || {
                change(notes, |open| {
                    let _ = renaming.send(());
                    open.rename("a.md", "b.md")
                })
                .unwrap();
            });
            let early = its_turn.recv_timeout(Duration::from_millis(300));
            finish.send(()).unwrap();
            assert!(early.is_err(), "the rename went ahead of the write");
        });
        assert!(!root.join("a.md").exists(), "the renamed note came back");
        assert_eq!(std::fs::read_to_string(root.join("b.md")).unwrap(), "typed");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn changes_the_vault_does_not_list_are_not_reported() {
        let root = Path::new("/home/someone/.config/vault");
        assert!(!reported_paths(&created("/home/someone/.config/vault/note.md"), root).is_empty());
        assert!(!reported_paths(&created("/home/someone/.config/vault/sub/note.md"), root).is_empty());
        for quiet in [
            "/home/someone/.config/vault/.note.md.swp",
            "/home/someone/.config/vault/.git/index",
            "/home/someone/.config/vault/node_modules/pkg/README.md",
            "/home/someone/.config/vault/sub/node_modules/pkg/README.md",
        ] {
            assert!(reported_paths(&created(quiet), root).is_empty(), "should not report {quiet}");
        }
    }

    #[test]
    fn a_burst_of_note_edits_names_the_notes_and_anything_else_names_none() {
        let root = std::env::temp_dir()
            .join(format!("nib-shell-test-changed-{}", std::process::id()));
        struct Gone(PathBuf);
        impl Drop for Gone {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _gone = Gone(root.clone());
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join("top.md"), "").unwrap();
        std::fs::write(root.join("sub/inner.md"), "").unwrap();
        std::fs::write(root.join("sub/pic.png"), "").unwrap();

        let notes = [root.join("top.md"), root.join("sub/inner.md")];
        assert_eq!(
            changed_notes(&notes, &root),
            Some(vec!["top.md".to_string(), "sub/inner.md".to_string()])
        );
        for other in [
            root.join("gone.md"),
            root.join("sub"),
            root.join("sub/pic.png"),
            PathBuf::from("/elsewhere/x.md"),
        ] {
            let burst = [root.join("top.md"), other.clone()];
            let named = changed_notes(&burst, &root);
            assert_eq!(named, None, "{} should mean reading the vault again", other.display());
        }
    }

    /// The page's half of the commands and the event: see the file.
    fn ipc_samples() -> Value {
        let file = include_str!("../../src/ipcSamples.ts");
        let (_, json) = file.split_once("export const samples = ").expect("the samples");
        // Only the one value: what follows it is TypeScript.
        serde_json::Deserializer::from_str(json)
            .into_iter()
            .next()
            .expect("a value")
            .expect("the samples are JSON between the first line and `satisfies`")
    }

    /// Change every string in `value`.
    fn each_string(value: &mut Value, change: &impl Fn(&str) -> String) {
        match value {
            Value::String(text) => *text = change(text),
            Value::Array(items) => items.iter_mut().for_each(|item| each_string(item, change)),
            Value::Object(fields) => fields.values_mut().for_each(|item| each_string(item, change)),
            _ => {}
        }
    }

    /// An app on the mock runtime whose vault is `<dir>/vault`, holding what
    /// the samples count on.
    fn sample_app(dir: &Path) -> tauri::App<tauri::test::MockRuntime> {
        let vault = Vault::new(dir.join("vault"));
        vault.write("note.md", "see [[other]] #tag").unwrap();
        vault.create_folder("folder").unwrap();
        std::fs::write(dir.join("picked.png"), "an image").unwrap();
        let app = mock_builder()
            .invoke_handler(handler())
            .build(mock_context(noop_assets()))
            .unwrap();
        app.manage(Notes {
            vault: Mutex::new(vault),
            changes: Mutex::new(()),
            settings: dir.join("settings.json"),
            watcher: Mutex::new(None),
            generation: AtomicU64::new(0),
        });
        app
    }

    /// Call each command as the page does, through Tauri, and see that it
    /// answers what the page was compiled to expect.
    #[test]
    fn the_commands_take_and_answer_what_the_page_expects() {
        let samples = ipc_samples();
        let commands = samples["commands"].as_object().unwrap();
        assert_eq!(
            commands.keys().map(String::as_str).collect::<BTreeSet<_>>(),
            COMMANDS.iter().copied().collect::<BTreeSet<_>>(),
            "the shell's commands and the page's"
        );

        let dir = std::env::temp_dir().join(format!("nib-shell-test-ipc-{}", std::process::id()));
        let shown = dir.display().to_string();
        let mut wrong = Vec::new();
        for (command, cases) in commands {
            for case in cases.as_array().unwrap() {
                let _ = std::fs::remove_dir_all(&dir);
                let app = sample_app(&dir);
                let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
                    .build()
                    .unwrap();
                // No arguments reach Tauri as an empty object, as from the page.
                let mut args = case.get("args").cloned().unwrap_or_else(|| serde_json::json!({}));
                each_string(&mut args, &|text| text.replace("<dir>", &shown));
                let request = tauri::webview::InvokeRequest {
                    cmd: command.clone(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }
                        .parse()
                        .unwrap(),
                    body: args.into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                };
                let (outcome, mut answer) = match get_ipc_response(&window, request) {
                    Ok(body) => ("returns", body.deserialize::<Value>().unwrap()),
                    Err(err) => ("throws", err),
                };
                each_string(&mut answer, &|text| {
                    // As `stampTime` in the page reads one.
                    match text.split_once('-') {
                        Some((time, _)) if time.parse::<u64>().is_ok() => "<stamp>".to_string(),
                        _ => text.replace(&shown, "<dir>"),
                    }
                });
                if case.get(outcome) != Some(&answer) {
                    wrong.push(format!("{command}: {case}\n  but it {outcome} {answer}"));
                }
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
        assert!(wrong.is_empty(), "not as in src/ipcSamples.ts:\n{}", wrong.join("\n"));
    }

    #[test]
    fn the_page_is_told_of_changes_in_the_form_it_expects() {
        let samples = ipc_samples();
        let events = samples["events"].as_object().unwrap();
        assert_eq!(events.keys().collect::<Vec<_>>(), [VAULT_CHANGED]);

        let dir = std::env::temp_dir().join(format!("nib-shell-test-event-{}", std::process::id()));
        let app = sample_app(&dir);
        let root = dir.join("vault");
        let (tell, told) = mpsc::channel();
        app.listen_any(VAULT_CHANGED, move |event| {
            let _ = tell.send(serde_json::from_str::<Value>(event.payload()).unwrap());
        });
        let mut payloads = Vec::new();
        for changed in ["note.md", "folder"] {
            tell_page(app.handle(), &BTreeSet::from([root.join(changed)]), &root);
            payloads.push(told.recv_timeout(Duration::from_secs(5)).expect("an event"));
        }
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(events[VAULT_CHANGED], Value::Array(payloads));
    }
}
