//! A check of editing that needs a window but no person: with
//! `NIB_SLINT_DRIVE=1`, `nib-slint <scratch vault>` writes `drive.md` there,
//! then types, presses keys and clicks in it through
//! `Window::dispatch_event`, as a keyboard and mouse would. After each step
//! it waits for the save and compares the note on disk, the text each row
//! holds and the row with the cursor with what they should be. It prints
//! each step, and exits with 1 at the first that fails. Run it under a
//! compositor, such as a headless weston.

use std::rc::Rc;
use std::time::Duration;

use slint::platform::{Key, PointerEventButton, WindowEvent};
use slint::{ComponentHandle, LogicalPosition, Model, SharedString, Timer};

use crate::Editor;

pub const NOTE: &str = "drive.md";
pub const START: &str = "one\ntwo\n- [ ] task\nlast";

/// Longer than `SAVE_AFTER`, so a step's save is on disk when it is checked.
const SETTLE: Duration = Duration::from_millis(800);

enum Act {
    /// Text as a key press gives it, or a paste when it holds a newline.
    Type(&'static str),
    Press(Key),
    /// A click at `x` on row `row`, counting from 0.
    Click(f32, usize),
}

struct Step {
    act: Act,
    /// The row with the cursor afterwards.
    active: i32,
    /// The note on disk afterwards.
    note: &'static str,
}

const fn step(act: Act, active: i32, note: &'static str) -> Step {
    Step { act, active, note }
}

fn steps() -> Vec<Step> {
    use Act::*;
    vec![
        step(Type("x"), 0, "xone\ntwo\n- [ ] task\nlast"),
        step(Press(Key::DownArrow), 1, "xone\ntwo\n- [ ] task\nlast"),
        step(Type("y"), 1, "xone\ntywo\n- [ ] task\nlast"),
        step(Press(Key::Return), 2, "xone\nty\nwo\n- [ ] task\nlast"),
        step(Press(Key::Backspace), 1, "xone\ntywo\n- [ ] task\nlast"),
        step(Press(Key::UpArrow), 0, "xone\ntywo\n- [ ] task\nlast"),
        step(Type("z"), 0, "xozne\ntywo\n- [ ] task\nlast"),
        // A pasted newline makes a row of its own, and the cursor follows it.
        step(Type("p\nq"), 1, "xozp\nqne\ntywo\n- [ ] task\nlast"),
        // The checkbox sits at the start of its row, inside the padding.
        step(Click(40.0, 3), 1, "xozp\nqne\ntywo\n- [x] task\nlast"),
        // Ticking a box leaves the cursor where it was, after the q.
        step(Type("w"), 1, "xozp\nqwne\ntywo\n- [x] task\nlast"),
        // A click on the drawn text itself puts the cursor at the line's end.
        step(Click(40.0, 4), 4, "xozp\nqwne\ntywo\n- [x] task\nlast"),
        step(Type("!"), 4, "xozp\nqwne\ntywo\n- [x] task\nlast!"),
        step(Click(300.0, 0), 0, "xozp\nqwne\ntywo\n- [x] task\nlast!"),
    ]
}

/// The middle of row `row` on a note of one-line rows at 16px: the editor's
/// padding, then rows 22px high with 4px between them.
fn row_y(row: usize) -> f32 {
    32.0 + row as f32 * 26.0 + 11.0
}

pub fn start(ui: &Editor) {
    let vault = std::env::args().nth(1).expect("a vault is given");
    let file = std::path::Path::new(&vault).join(NOTE);
    let steps = Rc::new(steps());
    let ui = ui.as_weak();
    Timer::single_shot(SETTLE, move || run(ui, file, steps, 0));
}

fn run(ui: slint::Weak<Editor>, file: std::path::PathBuf, steps: Rc<Vec<Step>>, at: usize) {
    let Some(step) = steps.get(at) else {
        println!("drive: all {} steps passed", steps.len());
        slint::quit_event_loop().ok();
        return;
    };
    let window = ui.unwrap();
    let window = window.window();
    match step.act {
        Act::Type(text) => key(window, text.into()),
        Act::Press(k) => key(window, k.into()),
        Act::Click(x, row) => {
            let position = LogicalPosition::new(x, row_y(row));
            let button = PointerEventButton::Left;
            window.dispatch_event(WindowEvent::PointerMoved { position });
            window.dispatch_event(WindowEvent::PointerPressed { position, button });
            window.dispatch_event(WindowEvent::PointerReleased { position, button });
        }
    }
    Timer::single_shot(SETTLE, move || {
        let editor = ui.unwrap();
        let note = std::fs::read_to_string(&file).unwrap_or_default();
        let active = editor.get_active();
        let name = describe(&steps[at].act);
        // The rows hold the lines they draw, one line each, so a row that
        // draws one line and holds another, or holds a newline, shows up
        // here, not only once it is edited.
        let model = editor.get_rows();
        let drawn = model.iter().map(|row| row.raw.to_string()).collect::<Vec<_>>();
        let lines = steps[at].note.split('\n').collect::<Vec<_>>();
        if note != steps[at].note || drawn != lines || active != steps[at].active {
            println!("drive: step {} ({name}) failed", at + 1);
            println!("  row with the cursor: {active}, expected {}", steps[at].active);
            println!("  note: {note:?}\n  expected: {:?}", steps[at].note);
            println!("  rows: {drawn:?}");
            if let Ok(file) = std::env::var("NIB_SLINT_SNAPSHOT") {
                let shot = editor.window().take_snapshot().expect("the window draws");
                crate::write_ppm(&file, shot.width(), shot.height(), shot.as_bytes());
                println!("  the window as it was: {file}");
            }
            std::process::exit(1);
        }
        println!("drive: step {} ({name}) passed", at + 1);
        run(ui, file, steps, at + 1);
    });
}

fn key(window: &slint::Window, text: SharedString) {
    window.dispatch_event(WindowEvent::KeyPressed { text: text.clone() });
    window.dispatch_event(WindowEvent::KeyReleased { text });
}

fn describe(act: &Act) -> String {
    match act {
        Act::Type(text) => format!("type {text:?}"),
        Act::Press(k) => format!("press {k:?}"),
        Act::Click(x, row) => format!("click row {row} at x {x}"),
    }
}
