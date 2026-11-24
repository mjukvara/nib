# nib in Slint: a prototype

An exploration, on the `slint` branch only: would a native Slint UI instead
of the webview make nib clearly faster and smaller, with the experience no
worse? Nothing here goes on `next` or `main`, and the app does not use it.

This first prototype answers the question most likely to rule Slint out:
whether live preview can be built at all. It opens one note of a vault and
edits it, saving every edit through the vault crate the app uses.

```sh
cargo run --release -- <vault> [note]
```

Without a note it opens `demo.md`, starting from nib's demo note when the
vault has none. It saves half a second after typing stops, as the app does,
and at once on Enter, Backspace that joins lines, and a ticked box. Point it
at a scratch vault: it is a prototype.

`NIB_SLINT_SNAPSHOT=<file.ppm>` draws one frame, saves it and exits, which
is how the drawing is checked without a screen. `./check-input.sh` checks
the editing: on a headless weston, it types, presses Enter, Backspace, Up and
Down, pastes a newline and clicks a checkbox and drawn text, through Slint's
`Window::dispatch_event`, and compares the note on disk and the text each
row holds after each step (`src/drive.rs`). It goes through Slint's event
handling, not the compositor's input or an input method.

`./check-seat.sh` goes through the compositor: on a headless sway, a
virtual keyboard and pointer and an input method type, select, copy, cut,
paste, undo, middle-click and compose, and it compares the note on disk and
both clipboards after each step (`examples/seat.rs`). It needs sway and
wl-clipboard, and runs in sway's own session, so it leaves your clipboard
alone. Its steps say what the prototype does today, losses included, such
as undo that is gone once the cursor leaves a line.

## Measuring it against today's app

`./measure.sh [runs] [memory|speed]` runs today's desktop app
(`../src-tauri/target/release/nib`, from `bun run tauri build --no-bundle`, or
`NIB_APP`) and the prototype the same way on a headless sway, three times by
default, and measures both halves unless told one:

- memory: each one's memory idle on the demo note and after typing into a
  note of 3,200 lines, summed over its processes, and what it needs on disk:
  the binary, and the rpm packages of every library its running processes
  map, WebKitGTK's included. `seat --type <text>` does the typing.
- speed: on the demo note and the large one, how long each takes from
  starting to its first frame and to keeping a typed key, and how long after
  a key sway shows the frame that changes, over 60 keys. `seat --start` and
  `seat --latency` do the timing, from the frames sway reports through
  wlr-screencopy.

## On Android

`./build-android.sh [x86_64|aarch64]` builds a signed APK, x86_64 for
Waydroid by default, aarch64 for a phone, and prints its path. It needs the
JDK, SDK and NDK where the repository's `CLAUDE.md` says, and no cargo-apk:
cargo builds `libnib_slint.so` with Slint's Android backend, and the APK is
a bare `NativeActivity` (`android/AndroidManifest.xml`). The app,
`org.dlon.nib.slint`, installs beside nib and keeps its vault in
`/sdcard/Android/data/org.dlon.nib.slint/files/vault`.

`./check-android.sh` installs it in Waydroid and types with Android's own
keyboard by tapping its keys on the screen, so the text goes through the
keyboard's composing, and compares the note on disk after each step.
`--observe` also runs the steps about a word the keyboard takes up, which
it does most times but not every time, and prints the note after each step.

`android/hash_memory.cpp` is there because the Skia that skia-bindings
downloads was built against a newer libc++ than NDK 27's.

## Why it draws a line at a time

In Slint 1.19, `TextInput` is the only element that gets the input method
and the Android keyboard (`InputMethodRequest::Enable` is sent from
`TextInput` alone), and it draws all of its text in one font, size, weight
and colour. `StyledText`, which has bold, emphasis, strikethrough, code and
links, is read-only, and draws no headings, task lists, images, tables or
code blocks. A custom editor on a `FocusScope` gets key presses but no
input method, so composed text and the phone's keyboard would not reach it.

So the only live preview Slint allows is a line at a time: the line with the
cursor is a `TextInput` holding the raw markdown, in one style, and every
other line is drawn. `src/lines.rs` takes the block syntax off (heading
marks, bullets, task boxes) and leaves the inline syntax to `StyledText`.

What that costs against today's editor, which reveals the syntax of the node
the cursor touches and keeps the rest of the line styled:

- The line being edited loses its styling: a heading is the right size but
  not bold, and bold, emphasis and code show as plain marked-up text.
- Syntax comes back for the whole line, not the node at the cursor.
- A selection cannot cross lines, and so neither can copy, cut or the
  primary selection. Undo is kept by each `TextInput` and lost when the
  cursor leaves its line.
- Up and Down move by source line, not by the line drawn on screen.
- A selection made with the keyboard does not reach the primary selection;
  only one made with the mouse does. Shift with Up or Down moves to the
  next line and drops the selection.
- A composition from the input method is dropped, not committed, when you
  click another line before finishing it. Slint commits one when a field
  loses the focus only on Android, where tapping another line commits it.
- On Android, the keyboard takes up the word before the cursor as a
  composition, and Slint keeps a composition out of the text, so the note on
  disk lacks that word until it is committed. Slint commits it at the
  cursor, which can put the word at the end of the line.
- Enter while composing drops the composition, and Android's Backspace at
  the start of a line does not join it to the line above.
