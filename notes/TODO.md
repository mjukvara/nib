# nib

A slim markdown editor. The editing experience is the product; everything
else is support.

Editing this file in the editor itself is the smoke test.

The vault is `notes/`. It is ignored by git apart from this file, so notes
written in the app do not become part of the project.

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

## Rendering check

Nothing below is direction. It is here so that opening this file exercises
every element the editor knows how to draw. Put the cursor in any of them
to see the source come back.

A fenced block, with the fences hidden and the contents highlighted:

```ts
export function touchesSelection(state: EditorState, from: number, to: number) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from)
}
```

A table, including alignment:

| element | mechanism | reveals on |
|---------|-----------|-----------:|
| **bold** | inline mark | touch |
| `[ ]` | inline widget | touch |
| ~~table~~ | block widget | selection inside |
| [fence](#) | hidden line | selection inside |

A horizontal rule:

---

An image:

![alt](demo.svg)

And the inline set: **strong**, *emphasis*, ~~strikethrough~~, `code`,
an [inline link](https://codemirror.net), a resolved [[TODO]], an aliased
[[TODO|link with its own text]], and an unresolved [[wiki link]].
