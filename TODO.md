# md

A slim markdown editor. The editing experience is the product; everything
else is support.

Editing this file in the editor itself is the smoke test.

## Next

Block widgets are the next real chunk, and they are a different mechanism
from what exists today: `Decoration.replace` with a **widget**, plus cursor
navigation *around* the widget rather than through it.

- [ ] Hide code fences and render the block as a widget
- [ ] Syntax highlighting inside fenced code (`codeLanguages` in `markdown()`)
- [ ] Tables
- [ ] Inline images
- [ ] Horizontal rules as a drawn line
- [ ] Arrow-key and selection behaviour across widget boundaries

## Editor core

- [x] Task checkboxes: hide `[ ]`, draw a real checkbox, toggle on click
- [ ] Wiki link autocompletion from the vault index
- [ ] Follow a `[[link]]` on click and on `Enter`
- [ ] Style list bullets without hiding them, the way Obsidian does
- [ ] Audit what `markdownKeymap` already covers before writing list handling
- [ ] IME / composition testing -- widgets are the usual thing that breaks it
- [ ] Smart paste: URL over a selection becomes a link

## Vault

Cheap compared to the editor. None of it is interesting until the editing
feels right.

- [ ] Open arbitrary notes, not just the one in `location.hash`
- [ ] Quick switcher
- [ ] Backlinks, computed at index time
- [ ] Search, shelling out to ripgrep
- [ ] Replace the dev-server middleware in `server/vault.ts` with a Tauri
      backend

## Known issues

- [ ] Autosave has no conflict handling. Editing the same file in another
      program loses one side.
- [ ] `502 kB` bundle, mostly the markdown grammar's embedded HTML
      sublanguage. Trim once it matters.
- [ ] No test coverage. The decoration builder needs an `EditorView`, so it
      would have to be split from the view to be testable headlessly.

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
