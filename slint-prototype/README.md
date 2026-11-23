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
  loses the focus only on Android.
