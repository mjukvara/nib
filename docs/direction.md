# nib

A slim markdown editor. The editing experience is the product; everything
else is support.

## Direction

nib stays slim, focused and fast. A feature that makes it heavier or slower
is not worth having, and taking code out is welcome.

- Live preview over plain markdown files. The text on disk is what was
  typed, and the rendering steps aside where the cursor is.
- A vault of ordinary folders, with links, a palette, search, backlinks and
  a daily note, all kept cheap next to the editor.
- One editor in three places: the desktop app, a browser on the dev server,
  and an Android phone, sideloaded.
- Open questions rather than plans: a terminal interface, a thin client
  over a vault elsewhere, and packaging nib for others.

What has been done, and why, is in `CHANGELOG.md` and the commits.

## Decisions

Recorded so they do not get relitigated.

**CodeMirror 6, not ProseMirror or Tiptap.** Text stays the source of truth.
Document-model editors re-serialize on every save, which normalizes list
markers and emphasis characters and quietly churns files that other tools
also touch.

**Not Slint.** `StyledText` landed in 1.16 but is render-only; `TextInput`
has no data structure for styled runs, so live preview is not expressible.
See [slint#1325](https://github.com/slint-ui/slint/issues/1325). Revisit if
that changes.

A prototype on Slint 1.19, kept on the `slint` branch, measured it against
today's app in November 2026. Worse: the line being typed in loses its
styling, selection and undo stop at the end of a line, the Android keyboard
can drop words from a note or scramble a line, and on a note of 3,200 lines
a key shows after 119 ms against 17 ms. Start is no faster, the binary is
larger (21 against 8 MiB), and so is the app installed on Android (16
against 12 MB). Better: about a third less memory, about 300 MiB less to
install on a desktop without WebKitGTK, and a smaller Android APK (7.8
against 10.4 MB). A rewrite would also start with an editor component of
nib's own, which Slint's input method does not allow yet. The
branch's `measure.sh`, `check-seat.sh` and `check-android.sh` give a second
look its numbers.

**Tauri over Electron** when this gets packaged.
