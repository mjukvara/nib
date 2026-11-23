//! A Slint prototype of nib's editor, for the exploration on the `slint`
//! branch. It opens one note of a vault and edits it with live preview one
//! line at a time, saving every edit through the same vault crate as the app.
//!
//! `nib-slint <vault> [note]`, from `main.rs`, or on Android the app
//! itself, which opens a vault in its own directory. Without a note it
//! opens `demo.md`, starting from nib's demo note if the vault has none. With
//! `NIB_SLINT_SNAPSHOT=<file.ppm>` it draws one frame, saves it and exits.
//! With `NIB_SLINT_DRIVE=1` it types and clicks in a note of its own and
//! checks it on disk, as `drive.rs` says.

mod drive;
mod lines;

use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

use lines::Kind;
use nib_vault::Vault;
use slint::{ComponentHandle, Model, ModelRc, StyledText, Timer, TimerMode, VecModel};

slint::include_modules!();

const DEMO: &str = include_str!("../../src-tauri/demo.md");

/// How long after the last keystroke a note is saved, as in today's app
/// (`SAVE_DEBOUNCE_MS` in `src/main.ts`).
const SAVE_AFTER: Duration = Duration::from_millis(500);

struct Note {
    vault: Vault,
    path: String,
    lines: Vec<String>,
}

impl Note {
    fn save(&self) -> String {
        match self.vault.write(&self.path, &self.lines.join("\n")) {
            Ok(_) => format!("{} saved", self.path),
            Err(error) => format!("{}: not saved: {error}", self.path),
        }
    }
}

/// Where Android starts the app: the vault is `vault` in the app's own
/// directory on shared storage, `/sdcard/Android/data/<package>/files`,
/// which needs no permission and which `adb shell` can read.
#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(app: slint::android::AndroidApp) {
    let root = app.external_data_path().expect("the app has a data directory").join("vault");
    slint::android::init(app).expect("the Android backend starts");
    open(root, None);
}

/// Opens `note` of the vault at `root` in a window and edits it until the
/// window closes.
pub fn open(root: impl Into<std::path::PathBuf>, note: Option<String>) {
    let vault = Vault::new(root);
    let driven = std::env::var_os("NIB_SLINT_DRIVE").is_some();
    if driven {
        vault.write(drive::NOTE, drive::START).expect("the note to drive is written");
    }
    let path = if driven {
        drive::NOTE.to_string()
    } else {
        note.unwrap_or_else(|| "demo.md".to_string())
    };
    let text = match vault.read(&path) {
        Ok(text) => text,
        Err(_) if path == "demo.md" => DEMO.to_string(),
        Err(error) => {
            eprintln!("nib-slint: {path}: {error}");
            std::process::exit(1);
        }
    };
    let note = Rc::new(RefCell::new(Note {
        vault,
        path,
        lines: text.split('\n').map(str::to_string).collect(),
    }));

    let ui = Editor::new().expect("the window opens");
    ui.set_rows(ModelRc::new(VecModel::from(rows(&note.borrow().lines))));
    // Typing saves once it pauses; splitting, joining and toggling save at
    // once and cancel a save still to come.
    let pending = Rc::new(Timer::default());

    ui.on_edited({
        let (note, pending) = (note.clone(), pending.clone());
        let ui = ui.as_weak();
        move |i, text, at| {
            let i = i as usize;
            if text.contains('\n') {
                // Only a typed Return is caught, so a pasted newline arrives
                // here. Each pasted line becomes a row of its own.
                let pieces: Vec<String> = text.split('\n').map(str::to_string).collect();
                let (row, at) = locate(&pieces, at.max(0) as usize);
                let ui = ui.unwrap();
                let mut n = note.borrow_mut();
                n.lines.splice(i..=i, pieces);
                pending.stop();
                ui.set_status(n.save().into());
                drop(n);
                rebuild(&ui, &note, (i + row) as i32, at as i32);
                return;
            }
            note.borrow_mut().lines[i] = text.to_string();
            // Only the raw text changes while a line is being typed in, so the
            // row's TextInput is not rebuilt under the cursor. The drawn form
            // is made when the cursor leaves the line, in `rebuild`.
            // `rebuild` gives the window a new model, so take the one it has.
            let model = ui.unwrap().get_rows();
            let mut row = model.row_data(i).expect("the row exists");
            row.raw = text;
            model.set_row_data(i, row);
            let (note, ui) = (note.clone(), ui.clone());
            pending.start(TimerMode::SingleShot, SAVE_AFTER, move || {
                let status = note.borrow().save();
                if let Some(ui) = ui.upgrade() {
                    ui.set_status(status.into());
                }
            });
        }
    });

    ui.on_split({
        let (note, pending) = (note.clone(), pending.clone());
        let ui = ui.as_weak();
        move |i, at| {
            let ui = ui.unwrap();
            let mut n = note.borrow_mut();
            let line = std::mem::take(&mut n.lines[i as usize]);
            let (head, tail) = line.split_at(boundary(&line, at));
            n.lines[i as usize] = head.to_string();
            n.lines.insert(i as usize + 1, tail.to_string());
            pending.stop();
            ui.set_status(n.save().into());
            drop(n);
            rebuild(&ui, &note, i + 1, 0);
        }
    });

    ui.on_join({
        let (note, pending) = (note.clone(), pending.clone());
        let ui = ui.as_weak();
        move |i| {
            let ui = ui.unwrap();
            let mut n = note.borrow_mut();
            let line = n.lines.remove(i as usize);
            let above = &mut n.lines[i as usize - 1];
            let at = above.len() as i32;
            above.push_str(&line);
            pending.stop();
            ui.set_status(n.save().into());
            drop(n);
            rebuild(&ui, &note, i - 1, at);
        }
    });

    ui.on_moved({
        let note = note.clone();
        let ui = ui.as_weak();
        move |i, at| {
            let ui = ui.unwrap();
            let line = &note.borrow().lines[i as usize];
            let at = if at < 0 { line.len() } else { boundary(line, at) };
            rebuild(&ui, &note, i, at as i32);
        }
    });

    ui.on_toggle({
        let (note, pending) = (note.clone(), pending.clone());
        let ui = ui.as_weak();
        move |i| {
            let ui = ui.unwrap();
            let mut n = note.borrow_mut();
            let Some(flipped) = lines::toggle_task(&n.lines[i as usize]) else { return };
            n.lines[i as usize] = flipped;
            pending.stop();
            ui.set_status(n.save().into());
            drop(n);
            let (active, cursor) = (ui.get_active(), ui.get_caret());
            rebuild(&ui, &note, active, cursor);
        }
    });

    if driven {
        drive::start(&ui);
    }

    if let (false, Ok(file)) = (driven, std::env::var("NIB_SLINT_SNAPSHOT")) {
        let window = ui.as_weak();
        slint::Timer::single_shot(std::time::Duration::from_millis(500), move || {
            let ui = window.unwrap();
            let shot = ui.window().take_snapshot().expect("the window draws");
            write_ppm(&file, shot.width(), shot.height(), shot.as_bytes());
            slint::quit_event_loop().ok();
        });
    }

    ui.run().expect("the event loop runs");
    if pending.running() {
        note.borrow().save();
    }
}

/// The line of `pieces` the byte offset `at` in them, joined by newlines,
/// falls in, and the offset in that line.
fn locate(pieces: &[String], mut at: usize) -> (usize, usize) {
    for (row, piece) in pieces.iter().enumerate() {
        if at <= piece.len() {
            return (row, at);
        }
        at -= piece.len() + 1;
    }
    let last = pieces.len() - 1;
    (last, pieces[last].len())
}

/// Draws every row again with the cursor on row `active` at byte `cursor`.
fn rebuild(ui: &Editor, note: &Rc<RefCell<Note>>, active: i32, cursor: i32) {
    ui.set_active(-1);
    ui.set_rows(ModelRc::new(VecModel::from(rows(&note.borrow().lines))));
    ui.set_cursor(cursor);
    ui.set_active(active);
}

fn rows(raw: &[String]) -> Vec<Row> {
    lines::parse(&raw.join("\n"))
        .into_iter()
        .zip(raw)
        .map(|(line, raw)| {
            let (kind, level, done) = match line.kind {
                Kind::Paragraph => (0, 0, false),
                Kind::Heading(level) => (1, level, false),
                Kind::Bullet => (2, 0, false),
                Kind::Task { done } => (3, 0, done),
                Kind::Code => (4, 0, false),
                Kind::Blank => (5, 0, false),
            };
            // Markdown StyledText cannot read, such as an image or a table
            // row, is shown as it is.
            // StyledText has a size of its own but no weight, so a heading
            // is made bold in the markdown it is given.
            let inline = match line.kind {
                Kind::Heading(_) => format!("**{}**", line.inline),
                _ => line.inline.clone(),
            };
            let styled = StyledText::from_markdown(&inline)
                .unwrap_or_else(|_| StyledText::from_plain_text(&line.inline));
            Row {
                raw: raw.into(),
                kind,
                level: level.into(),
                done,
                indent: line.indent as i32,
                styled,
            }
        })
        .collect()
}

/// The byte offset `at`, moved back to a character boundary in `line`.
fn boundary(line: &str, at: i32) -> usize {
    let mut at = (at.max(0) as usize).min(line.len());
    while !line.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn write_ppm(file: &str, width: u32, height: u32, rgba: &[u8]) {
    let mut out = format!("P6\n{width} {height}\n255\n").into_bytes();
    for pixel in rgba.as_chunks::<4>().0 {
        out.extend_from_slice(&pixel[..3]);
    }
    std::fs::write(file, out).expect("the snapshot is written");
}

#[cfg(test)]
mod tests {
    use super::locate;

    fn pieces(text: &str) -> Vec<String> {
        text.split('\n').map(str::to_string).collect()
    }

    #[test]
    fn locate_finds_the_line_after_a_paste() {
        let lines = pieces("xozp\nqne");
        assert_eq!(locate(&lines, 0), (0, 0));
        assert_eq!(locate(&lines, 4), (0, 4));
        assert_eq!(locate(&lines, 5), (1, 0));
        assert_eq!(locate(&lines, 6), (1, 1));
        assert_eq!(locate(&lines, 99), (1, 3));
    }
}
