//! Drives the prototype through a compositor's input, as a person would:
//! a virtual keyboard and pointer, and an input method, on a headless sway
//! (`check-seat.sh` starts it). `drive.rs` goes through Slint's own events;
//! this goes through Wayland, winit and the clipboard, which that skips.
//!
//! `seat <nib-slint> <vault> <note>` starts the prototype on the note once
//! its keyboard exists: sway tells a text input it has the focus only when
//! the focus changes, so a window focused before the keyboard exists never
//! gets the input method. After each step it waits for the save, then
//! compares the note on disk, and the clipboard or primary selection where
//! a step says so, with what they should be. It prints each step and exits
//! with 1 at the first that fails. With `--observe` it prints what it finds
//! after each step and does not compare.
//!
//! `seat --type <text>` only types the text into the window that has the
//! focus, and exits; `measure.sh` uses it on both apps, as it does the two
//! modes that time what reaches the screen, through wlr-screencopy:
//!
//! - `seat --latency <keys>` types that many keys into the focused window,
//!   each once the screen has been still for `QUIET`, and prints for each
//!   how long after the key sway showed the first frame that changed, and
//!   the last one before the screen was still again.
//! - `seat --start <note> <command>...` starts the command and types a
//!   number and a space every `TOKEN_EVERY` from then on, until three
//!   seconds after the first frame. Once the note on disk is still, it
//!   prints when the window was first drawn, and from when on a key typed
//!   was not lost, read from the first number that reached the note.

use std::io::Write;
use std::os::fd::AsFd;
use std::process::Command;
use std::time::{Duration, Instant};

use wayland_client::globals::{registry_queue_init, GlobalList, GlobalListContents};
use wayland_client::protocol::wl_buffer::WlBuffer;
use wayland_client::protocol::wl_keyboard;
use wayland_client::protocol::wl_output::WlOutput;
use wayland_client::protocol::wl_pointer::ButtonState;
use wayland_client::protocol::wl_registry::WlRegistry;
use wayland_client::protocol::wl_seat::WlSeat;
use wayland_client::protocol::wl_shm::{self, WlShm};
use wayland_client::protocol::wl_shm_pool::WlShmPool;
use wayland_client::{delegate_noop, Connection, Dispatch, EventQueue, Proxy, QueueHandle};
use wayland_protocols_misc::zwp_input_method_v2::client::zwp_input_method_manager_v2::ZwpInputMethodManagerV2;
use wayland_protocols_misc::zwp_input_method_v2::client::zwp_input_method_v2::{
    self, ZwpInputMethodV2,
};
use wayland_protocols_misc::zwp_virtual_keyboard_v1::client::zwp_virtual_keyboard_manager_v1::ZwpVirtualKeyboardManagerV1;
use wayland_protocols_misc::zwp_virtual_keyboard_v1::client::zwp_virtual_keyboard_v1::ZwpVirtualKeyboardV1;
use wayland_protocols_wlr::screencopy::v1::client::zwlr_screencopy_frame_v1::{
    self, ZwlrScreencopyFrameV1,
};
use wayland_protocols_wlr::screencopy::v1::client::zwlr_screencopy_manager_v1::ZwlrScreencopyManagerV1;
use wayland_protocols_wlr::virtual_pointer::v1::client::zwlr_virtual_pointer_manager_v1::ZwlrVirtualPointerManagerV1;
use wayland_protocols_wlr::virtual_pointer::v1::client::zwlr_virtual_pointer_v1::ZwlrVirtualPointerV1;

/// The note the check starts from; `check-seat.sh` writes it.
pub const START: &str = "alpha beta\ngamma\n- [ ] task\nlast";

/// The output's size, which `check-seat.sh` sets; the window fills it.
const WIDTH: u32 = 900;
const HEIGHT: u32 = 1000;

/// Longer than the prototype's save delay, so a step's save is on disk.
const SETTLE: Duration = Duration::from_millis(800);

const SHIFT: u32 = 1;
const CTRL: u32 = 4;
const KEY_LEFTSHIFT: u32 = 42;
const KEY_LEFTCTRL: u32 = 29;
const BTN_LEFT: u32 = 0x110;
const BTN_MIDDLE: u32 = 0x112;

enum Act {
    /// Text typed on the keyboard, a key at a time.
    Type(&'static str),
    /// A key with modifiers, such as `ctrl+c` or `shift+End`.
    Chord(&'static str),
    /// A left click at `x` on row `row`.
    Click(f64, usize),
    /// A left drag from one row to another, each at its own `x`.
    Drag((f64, usize), (f64, usize)),
    /// A middle click at `x` on row `row`.
    Middle(f64, usize),
    /// The clipboard is set by another program.
    Copy(&'static str),
    /// The input method shows a composition, not yet committed.
    Preedit(&'static str),
    /// The input method commits text, ending any composition.
    Commit(&'static str),
}

struct Step {
    act: Act,
    note: &'static str,
    clipboard: Option<&'static str>,
    primary: Option<&'static str>,
}

fn step(act: Act, note: &'static str) -> Step {
    Step {
        act,
        note,
        clipboard: None,
        primary: None,
    }
}

impl Step {
    fn clipboard(mut self, text: &'static str) -> Self {
        self.clipboard = Some(text);
        self
    }
    fn primary(mut self, text: &'static str) -> Self {
        self.primary = Some(text);
        self
    }
}

fn steps() -> Vec<Step> {
    use Act::*;
    const PASTED: &str = "pasted xalpha beta\ngamma\n- [ ] task\nlast";
    const MIDDLE: &str = "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlast";
    vec![
        // The window opens with the cursor at the start of the first line.
        step(Type("x"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        // A selection made with the keyboard does not reach the primary
        // selection; only one made with the mouse does, further down.
        step(Chord("shift+End"), "xalpha beta\ngamma\n- [ ] task\nlast").primary(""),
        step(Chord("ctrl+c"), "xalpha beta\ngamma\n- [ ] task\nlast").clipboard("alpha beta"),
        // Another program's text first, so that the cut has to replace it.
        step(Copy("zzz"), "xalpha beta\ngamma\n- [ ] task\nlast").clipboard("zzz"),
        step(Chord("ctrl+x"), "x\ngamma\n- [ ] task\nlast").clipboard("alpha beta"),
        // Undo works within the line...
        step(Chord("ctrl+z"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        step(Chord("Down"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        step(Chord("Up"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        // ...and is gone once the cursor has left it: the typed x stays.
        step(Chord("ctrl+z"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        step(Copy("pasted "), "xalpha beta\ngamma\n- [ ] task\nlast"),
        step(Chord("Home"), "xalpha beta\ngamma\n- [ ] task\nlast"),
        step(Chord("ctrl+v"), PASTED).clipboard("pasted "),
        // Shift with Down moves to the next line, as Down does, and drops
        // the selection: there is nothing to copy, so the clipboard keeps
        // what it had.
        step(Chord("shift+End"), PASTED),
        step(Chord("shift+Down"), PASTED),
        step(Chord("ctrl+c"), PASTED).clipboard("pasted "),
        // A drag from the start of the line being edited down into the next
        // line selects within the first line only, here all of it.
        step(Click(300.0, 0), PASTED),
        step(Drag((LEFT, 0), (880.0, 1)), PASTED).primary("pasted xalpha beta"),
        step(Chord("ctrl+c"), PASTED).clipboard("pasted xalpha beta"),
        // A middle click on a drawn line does nothing; on the line being
        // edited it pastes the primary selection where it is clicked, here
        // inside "alpha".
        step(Middle(60.0, 1), PASTED),
        step(Middle(120.0, 0), MIDDLE),
        // A composition is not in the note until it is committed.
        step(Click(300.0, 3), MIDDLE),
        step(Preedit("ni"), MIDDLE),
        step(
            Commit("nib"),
            "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlastnib",
        ),
        step(
            Preedit("é"),
            "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlastnib",
        ),
        step(
            Commit("é"),
            "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlastnibé",
        ),
        // A click on another line in the middle of a composition drops it:
        // Slint commits a composition when a field loses the focus only on
        // Android.
        step(
            Preedit("ab"),
            "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlastnibé",
        ),
        step(
            Click(300.0, 1),
            "pasted xalphpasted xalpha betaa beta\ngamma\n- [ ] task\nlastnibé",
        ),
    ]
}

/// Just inside the left of the text, at the start of a line.
const LEFT: f64 = 33.0;

/// The middle of row `row`, on a note of one-line rows at 16px, as in
/// `drive.rs`: the editor's padding, then rows 22px high with 4px between.
fn row_y(row: usize) -> f64 {
    32.0 + row as f64 * 26.0 + 11.0
}

#[derive(Default)]
struct State {
    /// Whether the compositor has the input method active, so that a text
    /// input has focus and is enabled.
    active: bool,
    /// The `done` events so far; a commit names this as its serial.
    done: u32,
    /// The shm buffer a screencopy frame asks for: format, width, height
    /// and stride.
    buffer: Option<(wl_shm::Format, u32, u32, u32)>,
    /// Frames sway has copied, by number, with when it showed them, in
    /// nanoseconds of `CLOCK_MONOTONIC`, or `None` when the copy failed.
    copied: Vec<(u32, Option<u64>)>,
}

impl Dispatch<ZwlrScreencopyFrameV1, u32> for State {
    fn event(
        state: &mut Self,
        _: &ZwlrScreencopyFrameV1,
        event: zwlr_screencopy_frame_v1::Event,
        number: &u32,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            zwlr_screencopy_frame_v1::Event::Buffer {
                format,
                width,
                height,
                stride,
            } => {
                if let Ok(format) = format.into_result() {
                    state.buffer = Some((format, width, height, stride));
                }
            }
            zwlr_screencopy_frame_v1::Event::Ready {
                tv_sec_hi,
                tv_sec_lo,
                tv_nsec,
            } => {
                let secs = (u64::from(tv_sec_hi) << 32) | u64::from(tv_sec_lo);
                let at = secs * 1_000_000_000 + u64::from(tv_nsec);
                state.copied.push((*number, Some(at)));
            }
            zwlr_screencopy_frame_v1::Event::Failed => state.copied.push((*number, None)),
            _ => {}
        }
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for State {
    fn event(
        _: &mut Self,
        _: &WlRegistry,
        _: <WlRegistry as Proxy>::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

impl Dispatch<ZwpInputMethodV2, ()> for State {
    fn event(
        state: &mut Self,
        _: &ZwpInputMethodV2,
        event: zwp_input_method_v2::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        match event {
            zwp_input_method_v2::Event::Activate => state.active = true,
            zwp_input_method_v2::Event::Deactivate => state.active = false,
            zwp_input_method_v2::Event::Done => state.done += 1,
            zwp_input_method_v2::Event::Unavailable => {
                eprintln!("seat: another input method is running");
                std::process::exit(1);
            }
            _ => {}
        }
    }
}

delegate_noop!(State: ignore WlSeat);
delegate_noop!(State: ZwpVirtualKeyboardManagerV1);
delegate_noop!(State: ZwpVirtualKeyboardV1);
delegate_noop!(State: ZwlrVirtualPointerManagerV1);
delegate_noop!(State: ZwlrVirtualPointerV1);
delegate_noop!(State: ZwpInputMethodManagerV2);
delegate_noop!(State: ZwlrScreencopyManagerV1);
delegate_noop!(State: ignore WlOutput);
delegate_noop!(State: ignore WlShm);
delegate_noop!(State: WlShmPool);
delegate_noop!(State: ignore WlBuffer);

/// Now on `CLOCK_MONOTONIC`, in nanoseconds: the clock sway stamps a copied
/// frame with. `Instant` reads the same clock but does not show its value.
fn monotonic() -> u64 {
    #[repr(C)]
    struct Timespec {
        sec: i64,
        nsec: i64,
    }
    extern "C" {
        fn clock_gettime(clock: i32, time: *mut Timespec) -> i32;
    }
    const CLOCK_MONOTONIC: i32 = 1;
    let mut time = Timespec { sec: 0, nsec: 0 };
    // SAFETY: clock_gettime only writes the struct it is given, which has
    // the layout of a timespec on 64-bit Linux.
    let status = unsafe { clock_gettime(CLOCK_MONOTONIC, &mut time) };
    assert_eq!(status, 0, "clock_gettime reads the monotonic clock");
    time.sec as u64 * 1_000_000_000 + time.nsec as u64
}

fn ms(nanos: i64) -> f64 {
    nanos as f64 / 1e6
}

/// A US keymap, in a file the compositor can map, and its size. The seat
/// has no keyboard of its own to take one from.
fn us_keymap() -> (std::fs::File, u32) {
    let context = xkbcommon::xkb::Context::new(xkbcommon::xkb::CONTEXT_NO_FLAGS);
    let keymap = xkbcommon::xkb::Keymap::new_from_names(
        &context,
        "",
        "",
        "us",
        "",
        None,
        xkbcommon::xkb::KEYMAP_COMPILE_NO_FLAGS,
    )
    .expect("the US keymap compiles");
    let mut text = keymap
        .get_as_string(xkbcommon::xkb::KEYMAP_FORMAT_TEXT_V1)
        .into_bytes();
    text.push(0);
    let mut file = tempfile();
    file.write_all(&text).expect("the keymap is written");
    (file, text.len() as u32)
}

/// A file removed as soon as it is open, so only its descriptor is left.
fn tempfile() -> std::fs::File {
    let path = std::env::temp_dir().join(format!("nib-seat-keymap-{}", std::process::id()));
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&path)
        .expect("the keymap file is created");
    std::fs::remove_file(&path).ok();
    file
}

/// Binds a global the check needs, up to `version`, or stops with its name.
fn bind<I>(globals: &GlobalList, qh: &QueueHandle<State>, version: u32, name: &str) -> I
where
    I: Proxy + 'static,
    State: Dispatch<I, ()>,
{
    globals
        .bind(qh, 1..=version, ())
        .unwrap_or_else(|error| panic!("the compositor has no {name}: {error}"))
}

struct Seat {
    queue: EventQueue<State>,
    state: State,
    keyboard: ZwpVirtualKeyboardV1,
    pointer: ZwlrVirtualPointerV1,
    method: ZwpInputMethodV2,
    clock: Instant,
    globals: GlobalList,
}

/// Copies of the output into one shm buffer, used only for when sway shows
/// a frame, not for what is in it.
struct Screen {
    manager: ZwlrScreencopyManagerV1,
    output: WlOutput,
    buffer: WlBuffer,
    _file: std::fs::File,
    frames: u32,
}

/// How long the screen must show no new frame before a key is typed.
const QUIET: Duration = Duration::from_millis(150);

/// How often `--start` types a number.
const TOKEN_EVERY: Duration = Duration::from_millis(50);

impl Seat {
    fn open() -> Seat {
        let conn = Connection::connect_to_env().expect("a Wayland compositor runs");
        let (globals, mut queue) = registry_queue_init::<State>(&conn).expect("the registry");
        let qh = queue.handle();
        let seat: WlSeat = bind(&globals, &qh, 7, "seat");
        let keyboards: ZwpVirtualKeyboardManagerV1 = bind(&globals, &qh, 1, "virtual keyboard");
        let pointers: ZwlrVirtualPointerManagerV1 = bind(&globals, &qh, 2, "virtual pointer");
        let methods: ZwpInputMethodManagerV2 = bind(&globals, &qh, 1, "input method");
        let keyboard = keyboards.create_virtual_keyboard(&seat, &qh, ());
        let (keymap, size) = us_keymap();
        keyboard.keymap(
            wl_keyboard::KeymapFormat::XkbV1.into(),
            keymap.as_fd(),
            size,
        );
        let pointer = pointers.create_virtual_pointer(Some(&seat), &qh, ());
        let method = methods.get_input_method(&seat, &qh, ());
        let mut state = State::default();
        queue.roundtrip(&mut state).expect("the compositor answers");
        Seat {
            queue,
            state,
            keyboard,
            pointer,
            method,
            clock: Instant::now(),
            globals,
        }
    }

    /// Reads what has come from the compositor, without waiting for it.
    fn pump(&mut self) {
        self.queue.flush().expect("the compositor takes requests");
        if let Some(guard) = self.queue.prepare_read() {
            // Nothing to read yet is not an error here.
            let _ = guard.read();
        }
        self.queue
            .dispatch_pending(&mut self.state)
            .expect("the compositor's events are handled");
    }

    fn screen(&mut self) -> Screen {
        let qh = self.queue.handle();
        let manager: ZwlrScreencopyManagerV1 = bind(&self.globals, &qh, 3, "screencopy");
        let output: WlOutput = bind(&self.globals, &qh, 1, "output");
        let shm: WlShm = bind(&self.globals, &qh, 1, "shm");
        let probe = manager.capture_output(0, &output, &qh, u32::MAX);
        self.flush();
        let (format, width, height, stride) = self
            .state
            .buffer
            .expect("sway offers an shm buffer to copy into");
        probe.destroy();
        let file = tempfile();
        file.set_len(u64::from(stride * height))
            .expect("the buffer's file has room");
        let pool = shm.create_pool(file.as_fd(), (stride * height) as i32, &qh, ());
        let buffer = pool.create_buffer(
            0,
            width as i32,
            height as i32,
            stride as i32,
            format,
            &qh,
            (),
        );
        pool.destroy();
        self.flush();
        Screen {
            manager,
            output,
            buffer,
            _file: file,
            frames: 0,
        }
    }

    /// Asks for the next frame that changes anything on screen, and gives
    /// its number, for `shown`.
    fn watch(&mut self, screen: &mut Screen) -> u32 {
        screen.frames += 1;
        let frame =
            screen
                .manager
                .capture_output(0, &screen.output, &self.queue.handle(), screen.frames);
        frame.copy_with_damage(&screen.buffer);
        self.queue.flush().expect("the compositor takes requests");
        screen.frames
    }

    /// When frame `number` was shown, once it has been; `None` until then.
    fn shown(&mut self, number: u32) -> Option<u64> {
        self.pump();
        let copied = self.state.copied.iter().find(|(n, _)| *n == number)?;
        Some(copied.1.expect("sway copies the frame"))
    }

    /// Waits up to `limit` for frame `number`, and says when it was shown.
    fn wait_shown(&mut self, number: u32, limit: Duration) -> Option<u64> {
        let until = Instant::now() + limit;
        loop {
            if let Some(at) = self.shown(number) {
                return Some(at);
            }
            if Instant::now() >= until {
                return None;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    fn time(&self) -> u32 {
        self.clock.elapsed().as_millis() as u32
    }

    fn flush(&mut self) {
        self.queue
            .roundtrip(&mut self.state)
            .expect("the compositor answers");
    }

    /// Presses a key with modifiers held. The modifiers are keys of their
    /// own, since sway works out the modifiers from the keys that are down.
    fn key(&mut self, code: u32, modifiers: u32) {
        self.press(code, modifiers);
        std::thread::sleep(Duration::from_millis(30));
    }

    /// Presses and releases a key, without waiting after it.
    fn press(&mut self, code: u32, modifiers: u32) {
        let held: Vec<u32> = [(SHIFT, KEY_LEFTSHIFT), (CTRL, KEY_LEFTCTRL)]
            .into_iter()
            .filter(|(mask, _)| modifiers & mask != 0)
            .map(|(_, key)| key)
            .collect();
        for &key in &held {
            self.keyboard.key(self.time(), key, 1);
        }
        self.keyboard.key(self.time(), code, 1);
        self.keyboard.key(self.time(), code, 0);
        for &key in held.iter().rev() {
            self.keyboard.key(self.time(), key, 0);
        }
        self.flush();
    }

    fn to(&mut self, x: f64, row: usize) {
        let time = self.time();
        let y = row_y(row);
        self.pointer
            .motion_absolute(time, x as u32, y as u32, WIDTH, HEIGHT);
        self.pointer.frame();
        self.flush();
        std::thread::sleep(Duration::from_millis(50));
    }

    fn button(&mut self, button: u32, state: ButtonState) {
        let time = self.time();
        self.pointer.button(time, button, state);
        self.pointer.frame();
        self.flush();
        std::thread::sleep(Duration::from_millis(50));
    }

    fn click(&mut self, button: u32, x: f64, row: usize) {
        self.to(x, row);
        self.button(button, ButtonState::Pressed);
        self.button(button, ButtonState::Released);
    }

    /// Waits for the compositor to activate the input method, which it does
    /// once a text input in the focused window is enabled.
    fn method(&mut self) -> u32 {
        let until = Instant::now() + Duration::from_secs(3);
        while !self.state.active {
            assert!(
                Instant::now() < until,
                "the input method is never activated"
            );
            self.flush();
            std::thread::sleep(Duration::from_millis(50));
        }
        self.state.done
    }

    fn act(&mut self, act: &Act) {
        match *act {
            Act::Type(text) => {
                for c in text.chars() {
                    let (code, modifiers) =
                        keycode(c).unwrap_or_else(|| panic!("no key for {c:?}"));
                    self.key(code, modifiers);
                }
            }
            Act::Chord(chord) => {
                let (code, modifiers) = chord_code(chord);
                self.key(code, modifiers);
            }
            Act::Click(x, row) => self.click(BTN_LEFT, x, row),
            Act::Middle(x, row) => self.click(BTN_MIDDLE, x, row),
            Act::Drag((x0, row0), (x1, row1)) => {
                self.to(x0, row0);
                self.button(BTN_LEFT, ButtonState::Pressed);
                self.to((x0 + x1) / 2.0, row0);
                self.to(x1, row1);
                self.button(BTN_LEFT, ButtonState::Released);
            }
            Act::Copy(text) => {
                let status = Command::new("wl-copy").arg("--").arg(text).status();
                assert!(
                    status.is_ok_and(|s| s.success()),
                    "wl-copy sets the clipboard"
                );
            }
            Act::Preedit(text) => {
                let serial = self.method();
                let end = text.len() as i32;
                self.method.set_preedit_string(text.into(), end, end);
                self.method.commit(serial);
                self.flush();
            }
            Act::Commit(text) => {
                let serial = self.method();
                self.method.commit_string(text.into());
                self.method.commit(serial);
                self.flush();
            }
        }
    }
}

/// The text a selection holds, or "" when it holds none.
fn paste(primary: bool) -> String {
    let mut command = Command::new("wl-paste");
    command.arg("--no-newline");
    if primary {
        command.arg("--primary");
    }
    match command.output() {
        Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout).into(),
        _ => String::new(),
    }
}

/// The evdev code and modifiers for a character on a US keyboard.
fn keycode(c: char) -> Option<(u32, u32)> {
    const ROWS: [(&str, u32); 4] = [
        ("1234567890", 2),
        ("qwertyuiop", 16),
        ("asdfghjkl", 30),
        ("zxcvbnm", 44),
    ];
    let lower = c.to_ascii_lowercase();
    let shift = if c.is_ascii_uppercase() { SHIFT } else { 0 };
    for (keys, first) in ROWS {
        if let Some(i) = keys.find(lower) {
            return Some((first + i as u32, shift));
        }
    }
    match c {
        ' ' => Some((57, 0)),
        '-' => Some((12, 0)),
        '!' => Some((2, SHIFT)),
        _ => None,
    }
}

fn chord_code(chord: &str) -> (u32, u32) {
    let mut modifiers = 0;
    let mut parts = chord.split('+').peekable();
    let mut key = "";
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            key = part;
        } else {
            modifiers |= match part {
                "shift" => SHIFT,
                "ctrl" => CTRL,
                _ => panic!("no modifier {part}"),
            };
        }
    }
    let code = match key {
        "Return" => 28,
        "BackSpace" => 14,
        "Home" => 102,
        "End" => 107,
        "Up" => 103,
        "Down" => 108,
        "Left" => 105,
        "Right" => 106,
        _ => {
            keycode(key.chars().next().expect("a key"))
                .filter(|_| key.len() == 1)
                .unwrap_or_else(|| panic!("no key {key}"))
                .0
        }
    };
    (code, modifiers)
}

fn describe(act: &Act) -> String {
    match act {
        Act::Type(text) => format!("type {text:?}"),
        Act::Chord(chord) => format!("press {chord}"),
        Act::Click(x, row) => format!("click row {row} at x {x}"),
        Act::Middle(x, row) => format!("middle click row {row} at x {x}"),
        Act::Drag((x0, r0), (x1, r1)) => {
            format!("drag from row {r0} at x {x0} to row {r1} at x {x1}")
        }
        Act::Copy(text) => format!("another program copies {text:?}"),
        Act::Preedit(text) => format!("compose {text:?}"),
        Act::Commit(text) => format!("commit {text:?}"),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let [flag, text] = &args[..] {
        if flag == "--type" {
            // Types into whatever window has the focus, for `measure.sh`,
            // which starts the app itself.
            let mut seat = Seat::open();
            // The window is told about the new keyboard and its keymap
            // first; a key sent at once was lost.
            std::thread::sleep(Duration::from_millis(500));
            for c in text.chars() {
                let (code, modifiers) = keycode(c).unwrap_or_else(|| panic!("no key for {c:?}"));
                seat.key(code, modifiers);
            }
            return;
        }
        if flag == "--latency" {
            let keys = text.parse().expect("--latency takes a number of keys");
            latency(keys);
            return;
        }
    }
    if args.len() >= 3 && args[0] == "--start" {
        start(&args[1], &args[2..]);
        return;
    }
    let observe = args.iter().any(|a| a == "--observe");
    let paths: Vec<&String> = args.iter().filter(|a| !a.starts_with("--")).collect();
    let [app, vault, note] = paths[..] else {
        eprintln!(
            "usage: seat [--observe] <nib-slint> <vault> <note>, seat --type <text>, \
             seat --latency <keys> or seat --start <note> <command>..."
        );
        std::process::exit(2);
    };
    let file = std::path::Path::new(vault).join(note);
    let mut seat = Seat::open();
    let mut app = Command::new(app)
        .args([vault, note])
        .spawn()
        .expect("the prototype starts");
    wait_for_window(app.id());
    let status = run(&mut seat, &file, observe);
    app.kill().ok();
    app.wait().ok();
    std::process::exit(status);
}

/// Waits until sway shows a window of process `pid`, and a moment more for
/// it to draw and take the focus.
fn wait_for_window(pid: u32) {
    let until = Instant::now() + Duration::from_secs(10);
    let needle = format!("\"pid\": {pid},");
    loop {
        let tree = Command::new("swaymsg").args(["-t", "get_tree"]).output();
        if tree.is_ok_and(|tree| String::from_utf8_lossy(&tree.stdout).contains(&needle)) {
            break;
        }
        assert!(Instant::now() < until, "the prototype's window never opens");
        std::thread::sleep(Duration::from_millis(100));
    }
    std::thread::sleep(Duration::from_secs(1));
}

/// Runs the steps, and gives the exit status.
fn run(seat: &mut Seat, file: &std::path::Path, observe: bool) -> i32 {
    let steps = steps();
    for (n, step) in steps.iter().enumerate() {
        let name = describe(&step.act);
        seat.act(&step.act);
        std::thread::sleep(SETTLE);
        seat.flush();
        let on_disk = std::fs::read_to_string(file).unwrap_or_default();
        let clipboard = step.clipboard.map(|_| paste(false));
        let primary = step.primary.map(|_| paste(true));
        if observe {
            println!("seat: step {} ({name})", n + 1);
            println!(
                "  note: {on_disk:?}\n  clipboard: {:?}\n  primary: {:?}",
                paste(false),
                paste(true)
            );
            continue;
        }
        let failed = on_disk != step.note
            || clipboard.as_deref() != step.clipboard
            || primary.as_deref() != step.primary;
        if failed {
            println!("seat: step {} ({name}) failed", n + 1);
            println!("  note: {on_disk:?}\n  expected: {:?}", step.note);
            if let (Some(got), Some(want)) = (&clipboard, step.clipboard) {
                println!("  clipboard: {got:?}, expected {want:?}");
            }
            if let (Some(got), Some(want)) = (&primary, step.primary) {
                println!("  primary selection: {got:?}, expected {want:?}");
            }
            return 1;
        }
        println!("seat: step {} ({name}) passed", n + 1);
    }
    if !observe {
        println!("seat: all {} steps passed", steps.len());
    }
    0
}

/// What `--latency` types, a key at a time, over and over.
const TYPED: &str = "the quick brown fox jumps over the lazy dog ";

/// Waits until the screen has shown no new frame for `QUIET`, and gives the
/// frame still waiting for a change, and when the last one before it was
/// shown, if one was.
fn quiet(seat: &mut Seat, screen: &mut Screen, mut frame: u32) -> (u32, Option<u64>) {
    let mut last = None;
    while let Some(at) = seat.wait_shown(frame, QUIET) {
        last = Some(at);
        frame = seat.watch(screen);
    }
    (frame, last)
}

/// Types `keys` keys into the focused window, each on a still screen, and
/// prints a line for each: `key <n> <first ms> <last ms> <frames>`, or
/// `key <n> none` when no frame came within two seconds.
fn latency(keys: usize) {
    let mut seat = Seat::open();
    let mut screen = seat.screen();
    // The window is told about the new keyboard first, as for --type.
    std::thread::sleep(Duration::from_millis(500));
    let mut frame = seat.watch(&mut screen);
    for (n, c) in TYPED.chars().cycle().take(keys).enumerate() {
        frame = quiet(&mut seat, &mut screen, frame).0;
        let (code, modifiers) = keycode(c).unwrap_or_else(|| panic!("no key for {c:?}"));
        let sent = monotonic();
        seat.press(code, modifiers);
        let Some(first) = seat.wait_shown(frame, Duration::from_secs(2)) else {
            println!("key {} none", n + 1);
            continue;
        };
        let mut frames = 1;
        let mut last = first;
        frame = seat.watch(&mut screen);
        while let Some(at) = seat.wait_shown(frame, QUIET) {
            frames += 1;
            last = at;
            frame = seat.watch(&mut screen);
        }
        println!(
            "key {} {:.1} {:.1} {frames}",
            n + 1,
            ms(first as i64 - sent as i64),
            ms(last as i64 - sent as i64)
        );
    }
}

/// Starts `command`, types numbers into it from the start, and prints
/// `start <first frame ms> <first kept key ms> <numbers lost after it>`,
/// all from when the command started, or `start <first frame ms> none`.
fn start(note: &str, command: &[String]) {
    let mut seat = Seat::open();
    let mut screen = seat.screen();
    std::thread::sleep(Duration::from_millis(500));
    // Sway answers a new client's first copy at once, so let the screen
    // settle before the app starts.
    let first = seat.watch(&mut screen);
    let frame = quiet(&mut seat, &mut screen, first).0;
    let began = monotonic();
    let clock = Instant::now();
    let mut app = Command::new(&command[0])
        .args(&command[1..])
        .spawn()
        .expect("the app starts");
    let mut first_frame = None;
    // When each number was typed: number n at sent[n - 1].
    let mut sent = Vec::new();
    loop {
        if first_frame.is_none() {
            first_frame = seat.shown(frame);
        }
        let done = match first_frame {
            Some(at) => monotonic() > at + 3_000_000_000,
            None => clock.elapsed() > Duration::from_secs(30),
        };
        if done {
            break;
        }
        if clock.elapsed() >= TOKEN_EVERY * sent.len() as u32 {
            sent.push(monotonic());
            for c in format!("{} ", sent.len()).chars() {
                let (code, modifiers) = keycode(c).expect("a digit or a space");
                seat.press(code, modifiers);
            }
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    let text = still(std::path::Path::new(note));
    let _ = Command::new("kill").arg(app.id().to_string()).status();
    app.wait().ok();
    let Some(at) = first_frame else {
        println!("start none none");
        return;
    };
    let window = ms(at as i64 - began as i64);
    let typed: String = text
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == ' ')
        .collect();
    let numbers: Vec<usize> = typed
        .split_whitespace()
        .filter_map(|n| n.parse().ok())
        .collect();
    // The first number may be the end of one whose first digits were lost;
    // the second was typed whole.
    let kept = match numbers[..] {
        [a, b, ..] if a + 1 == b => Some(a),
        [_, b, ..] => Some(b),
        _ => None,
    };
    let Some(kept) = kept.filter(|&n| n >= 1 && n <= sent.len()) else {
        println!("start {window:.0} none");
        return;
    };
    let from = numbers.iter().position(|&n| n == kept).unwrap_or(0);
    let lost = (sent.len() - kept + 1).saturating_sub(numbers.len() - from);
    println!(
        "start {window:.0} {:.0} {lost}",
        ms(sent[kept - 1] as i64 - began as i64)
    );
}

/// The note once it starts with a typed number and has not changed for
/// three seconds, waiting at most two minutes: a slow app may still be
/// taking the keys, and saves only once it has caught up.
fn still(path: &std::path::Path) -> String {
    let until = Instant::now() + Duration::from_secs(120);
    let mut text = std::fs::read_to_string(path).unwrap_or_default();
    let mut since = Instant::now();
    let typed = |text: &str| text.starts_with(|c: char| c.is_ascii_digit());
    while Instant::now() < until && (!typed(&text) || since.elapsed() < Duration::from_secs(3)) {
        std::thread::sleep(Duration::from_millis(200));
        let now = std::fs::read_to_string(path).unwrap_or_default();
        if now != text {
            text = now;
            since = Instant::now();
        }
    }
    text
}
