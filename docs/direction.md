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

**Tauri over Electron** when this gets packaged.
