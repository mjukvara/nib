# md

A slim markdown editor. The editing experience is the product; everything
else is support.

Editing this file in the editor itself is the smoke test.

## Block elements

Block decorations live in a StateField, not the view plugin. CodeMirror
rejects block decorations from plugins because they change the document's
block layout and it needs them before it measures.

- [x] Hide code fences
- [x] Syntax highlighting inside fenced code
- [x] Tables
- [x] Inline images
- [x] Horizontal rules as a drawn line
- [ ] Arrow-key and selection behaviour across widget boundaries. Verified
      structurally, but vertical motion needs real layout, so it has only
      been checked headlessly.
- [ ] Render inline markdown inside table cells. Cells are plain text now.
- [ ] Show the language of a fenced block once its fence line is hidden

## Next

- [ ] Wiki link autocompletion from the vault index
- [ ] Follow a `[[link]]` on click and on `Enter`

## Editor core

- [x] Task checkboxes: hide `[ ]`, draw a real checkbox, toggle on click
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
- [ ] `blocks.ts` walks the whole syntax tree on every keystroke. A
      StateField has no viewport to restrict it to, so this needs a real
      answer before large notes.
- [ ] Image URLs resolve against the page, not against the note, so images
      break as soon as notes live in subfolders.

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
