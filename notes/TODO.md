# nib

A slim markdown editor. The editing experience is the product; everything
else is support.

Editing this file in the editor itself is the smoke test.

The vault is `notes/`. It is ignored by git apart from this file, so notes
written in the app do not become part of the project.

## Block elements

Block decorations live in a StateField, not the view plugin. CodeMirror
rejects block decorations from plugins because they change the document's
block layout and it needs them before it measures.

- [x] Hide code fences
- [x] Syntax highlighting inside fenced code
- [x] Tables
- [x] Inline images
- [x] Horizontal rules as a drawn line
- [x] Click a rendered widget to put the cursor in it and reveal its source
- [x] Arrow-key motion lands on a rendered block instead of stepping over
      it. The landing logic is tested; the `moveVertically` call it builds
      on needs real layout, so that part is unchecked.
- [x] Render inline markdown inside table cells
- [x] Show the language of a fenced block once its fence line is hidden

## Next

- [x] Wiki link autocompletion from the vault index
- [x] Follow a `[[link]]` on click. `Mod-click` opens it in a new tab, and
      `Mod-Enter` follows the link under the cursor. A click inside a link
      the cursor is already in repositions instead of following, so a link
      can still be edited with the mouse.
- [x] Unresolved links are marked, and following one opens a note that is
      created when it is first edited
- [x] Follow an inline `[text](url)` too: external schemes open in a new
      tab, a relative `.md` target opens as a note
- [x] `[[Note|alias]]` renders the alias and resolves the target

- [x] The note's name shown above it and editable, which renames the file.
      A name with a slash in it moves the note
- [x] Renaming a note repoints the links that named it, through the
      parser rather than by replacing text -- a link can be written
      `[[old name]]` in any case, or `[[Old Name|with a label]]` whose
      label is not part of the target

## Editor core

- [x] Task checkboxes: hide `[ ]`, draw a real checkbox, toggle on click
- [x] Style list bullets without hiding them, the way Obsidian does
- [x] Audit what `markdownKeymap` already covers. Enter continues a list
      and `pasteURLAsLink` is on by default, both from `markdown()` rather
      than from here, so both are pinned by a browser check
- [x] Enter in a list adds the next item on the next line. `markdown()`'s
      Enter put a blank line before every new item once the list's first
      two items had one between them, and made that happen itself: Enter
      on an empty second item moved it down rather than ending the list.
      Now an empty item ends the list, and a blank line between items is
      only ever typed
- [x] Tab nests a list item by four, floored at the parent's content
      column so a wide marker like `100.` still contains its child. A
      selection shifts every line in it; a bare cursor types an indent
      where it stands, four spaces of which markdown reads as a code
      block. Shift-Tab outdents the line, and every Tab is swallowed, so
      focus never leaves the note for the browser
- [ ] IME / composition testing -- widgets are the usual thing that breaks it
- [x] `Mod-B` for bold and `Mod-I` for italic, toggling: applied to a
      selection, and taken off again when the selection already has them.
      Bold took `Mod-B` and the file tree moved to `Mod-Shift-B`, this
      being an editor of text before it is a manager of panels. Taking a
      mark off goes through the parser rather than the characters, so a
      cursor merely standing in bold text can unbolden it. Both live in the
      handler on the document rather than the editor's keymap: that keymap
      matches a shifted letter to its unshifted binding, so `Mod-b` fired
      for `Mod-Shift-B` as well and the tree's own shortcut bolded the note
      behind it.
- [x] Smart paste: already provided by `pasteURLAsLink`

- [x] Tabs. Opening replaces the one showing; `Mod-click` or middle click
      on a link opens a new one. The tab strip is hidden when only one note
      is open
- [x] Back and forward on `Alt-Left` / `Alt-Right`, `Mod-[` / `Mod-]`, and
      the mouse's side buttons

## Vault

Cheap compared to the editor. None of it is interesting until the editing
feels right.

- [x] Open arbitrary notes, by hash or by following a link
- [x] Remember the cursor and scroll position of each note across
      reloads, so following a link out and coming back returns you to
      where you were. The caret is what is put back, not a scroll offset:
      the note above it may have changed height. Putting it back is a
      measure, a move and a measure again, because the first move is
      against estimated heights for lines never drawn -- and it now repeats
      until the caret stops moving rather than three times. Three was
      enough until this file grew: a caret near the end of a long note is
      scrolled towards a bottom that is still an estimate, so each move is
      clamped short, and it was landing 80px out.
- [x] Make and remove folders from the tree's context menu; the empty space
      below the tree is the vault's own root
- [x] Drag a note onto a folder to move it. Links naming it follow, since
      moving a note is renaming it
- [ ] Dragging a folder into another folder
- [x] Quick switcher on `Mod-o`: fuzzy match over the index, weighted by
      how recently a note was opened. `Enter` opens, and a name that
      matches nothing offers to create it
- [x] A file tree in a sidebar, on `Mod-b` or the button beside it. Built
      from the note index, so it never disagrees with the palette -- which
      does mean a directory holding no notes does not appear
- [x] A field above the tree that filters it. The palette's own fuzzy match
      on the same text -- the note's path without its extension -- so a
      query that finds a note there finds it here. The answer is a tree
      rather than a list: every folder on the way down to a match stays and
      is opened, since a match inside a shut folder is one nobody sees, and
      what is left still reads as the vault. A folder whose own name matches
      stays even when it holds nothing that does, being somewhere a note
      could go. Shutting one by hand while filtering still shuts it, and is
      forgotten when the filter changes; nothing about a filter is written
      down, it being what you are doing rather than how you keep the tree.
      The field is made once and moved between renders rather than rebuilt
      with them, and the focus and caret are put back afterwards -- a save
      landing mid-word rebuilds the tree the field is inside. Worth the most
      on a phone, where `Mod-O` needs a keyboard and the tree is a drawer a
      thumb already has open, so the way out of it is a `×` beside the field
      as well as `Escape`.
- [x] Backlinks, under the tree. Resolved the way following a link
      resolves, so `[[todo]]` counts as a mention of `TODO.md`
- [x] Search on `Mod-Shift-F`, shelling out to ripgrep. A hit opens its
      note at its line
- [x] A Tauri desktop app, with the vault in Rust. The dev-server
      middleware stays for the browser, which means two implementations of
      the same five operations that can drift apart
- [x] Open a vault anywhere on the filesystem, and reopen the last one
- [x] Watch the vault, so what changes outside the app shows up in it: the
      index, the tree and the backlinks are read again, and a note edited
      elsewhere is picked up. The one showing is replaced in place, one held
      in another tab is dropped so switching to it reads it again, and a note
      with unsaved text is left to the clash question instead
- [ ] One conformance check run against both vault implementations, or
      drop the TypeScript one

## Android

Tauri v2 targets Android, so the route is `tauri android init` over the
vault and the front end that are already here. `nib-vault` is `std::fs`
with no dependencies and cross-compiles as it stands, `notify` watches with
inotify there too, search is Rust rather than ripgrep so there is no binary
to ship, and `backend.ts` is already the one seam every vault call goes
through -- Android sets `__TAURI_INTERNALS__` like the desktop does, so
`desktop` there means "has a Rust backend" and wants renaming.

Capacitor would mean a second vault in TypeScript, which is what this repo
already has one too many of. Native Kotlin would mean a second editor,
which is the product.

Where the notes live is the fork, and Android's scoped storage is what
makes it one. App-private storage works untouched, and nothing else on the
phone can see the notes, so syncing them is ours to solve. A real path like
`/sdcard/nib/notes` keeps the vault and the watcher exactly as they are and
lets Syncthing hold it level with the desktop, at the cost of
`MANAGE_EXTERNAL_STORAGE` -- fine sideloaded, refused by Play. SAF is what
Play wants and would mean a vault over `content://` URIs through JNI, a
rewrite of the part kept deliberately plain. Sideloaded, on a real path,
unless the store ever matters.

The toolchain is installed under `~/Android`, all of it without root: a
Temurin JDK 17, the SDK with platform 35, build-tools 35, NDK 27.3 and
platform-tools, plus the four Android Rust targets. `tauri android init`
has generated `src-tauri/gen/android`. The shell is a library with a thin
`main.rs` over it, because Android has no `main` to call.

The emulator does not run here and is not worth more time: it segfaults
about 25 seconds in on every configuration tried -- `-gpu off`, `guest` and
`swiftshader`, WiFi and Bluetooth off, less memory, fewer cores, stable and
canary builds -- while every host library it wants is present. This machine
is itself a KVM guest, so an emulator on it is nested virtualisation, which
is what Google's QEMU falls over on. `-accel off` survives and emulates the
CPU in software, far too slowly to say anything about typing.

Waydroid runs instead. It is a container rather than a virtual machine,
so it needs no nesting at all -- `waydroid` and a headless `weston`. It
wanted root to install, and is installed; starting it does not.
`check:android` builds for x86_64, which Waydroid is, installs and starts
the app there, and checks that it gets to the editor without crashing.
That is not a phone's input stack, which is the thing the first step below
is about.

So an Android change is tested twice: `check:android` here, for whether the
app starts at all, and then an APK sideloaded on the phone, which is the
only place the rest of the answer comes from. Build it, sign it, say where
the file is and what to look at once it is on.

A build wants three variables pointing into that: `JAVA_HOME` at the
Temurin JDK, `ANDROID_HOME` at `~/Android/Sdk`, and `NDK_HOME` at
`~/Android/Sdk/ndk/27.3.13750724`. `tauri android build --apk --target
aarch64` leaves an unsigned APK under
`src-tauri/gen/android/app/build/outputs/apk/`; `zipalign` and `apksigner`
with `~/.android/debug.keystore` make it installable. Release rather than
debug, since a debug build of the Rust says nothing useful about how the
app feels, and `RUSTFLAGS="-C strip=symbols"` is the difference between a
10MB APK and a 131MB one. Signing keys are not interchangeable: an APK
signed with a real keystore later will not install over this one without
uninstalling it first.

In order, each answering one risk:

- [x] Type in a note on a device. Answered on a phone, and the answer is
      that the editor is fine: typing, `[[` and its completions, code
      fences and the soft keyboard all behave. Tables went untested,
      because a vault that starts empty has no table in it to try. The
      shape of everything below it is unchanged, which is the good case.
- [x] The layout is what a phone breaks, not the editor. The tree was a
      fixed 15rem panel pushing the note aside, which on a phone is over
      half the screen; under 700px it is a drawer over the note instead,
      starts closed, and closes itself once a note is picked. The path
      along the top sat behind the system status bar, because the window is
      drawn edge to edge -- `targetSdk` 36 leaves no choice -- and the page
      said nothing about safe area insets; `viewport-fit=cover` and an
      inset on everything fixed puts it back. Checked at 390x844 in the
      browser suite, which is most of what a phone layout needs.
- [x] Storage. The vault is `/sdcard/nib/notes`, which the activity asks
      all-files access for once on a first run -- only Android's settings
      can give it, no dialog can. Until it is given, `startup_root` falls
      back to the app's own storage, and the answer can arrive long after
      startup asked: `adopt_shared_vault` looks again every time the window
      comes back to the front, moves the vault if it can now be reached and
      says so in the status line. `reveal_note` stops meaning anything there,
      there being no file manager to point at, so the tree's "show in file
      manager" is not offered. `set_vault` had nothing to call it either
      until the picker below.
      Answered on a phone: the vault is where it should be on a first run
      and on the runs after it, neither of the two hidden things is offered,
      and a file dropped into the folder from elsewhere turns up in the tree
      -- inotify does reach emulated storage, which was the part of this
      least worth betting on. Taking the access away again, from Settings
      and All files access, leaves the app where it is and every write
      failing in the status line until it is restarted, which is when
      `startup_root` looks at the remembered path, cannot stat it, and falls
      back to the app's own storage. Noisy, and fine: taking it away is
      deliberate, and the errors say so rather than the notes going quietly
      somewhere else.
- [ ] Touch layout, the rest of it. The drawer, the insets and long press
      are done. What is left is a way to the palette and to search without
      a `Mod-` key, and dragging a note into a folder, which is a mouse
      gesture with no thumb equivalent yet. Playwright at a phone viewport
      checks most of it without a device.
- [x] Long press in the tree opens the menu as it should, and selects some
      text as well. What it caught was "linked from 3", the backlinks
      heading below the tree: a long press on a row Android cannot select
      from reaches past it for the nearest text it can. Saying it on the
      rows was never going to cover that, so the whole panel says it.
- [x] Buttons for the palette and for search, at the right of the path bar
      and only on Android, where a keyboard shortcut is nothing at all.
- [x] Bold, italic and the rest on a selection, with a way to turn them off
      again. Four buttons in the path bar, out only while something is
      selected. The bar is at the top and the keyboard is at the bottom,
      which is a reach; a row that sits above the keyboard would be better,
      and wants `visualViewport` to know where the keyboard is.
- [ ] Nothing advertises the long press. It is the convention everywhere
      else on a phone, so it is discoverable by habit, but a row that shows
      it -- a trailing dots button, say -- is a different design and worth
      deciding rather than drifting into.
- [x] A picker of its own, so the vault is not only wherever the app is
      allowed to look. There is no system one to ask: Tauri's dialog plugin
      answers `FolderPickerNotImplemented` on mobile, and Android's own
      picker hands back a `content://` tree, which is neither a path
      `std::fs` reads nor something `notify` watches. All-files access
      already makes the filesystem readable, so the picker is ours --
      `browse_folders` lists one directory at a time, `nib_vault` does the
      reading, and the sidebar's "change" walks it: `/sdcard` at the top, a
      tap goes in, and the folder you are in is the one that opens. The
      other half of it is that `adopt_shared_vault` had to stop undoing the
      choice: it moves the vault only while the app is still in its own
      storage, rather than whenever the shared vault is not the open one.
      Answered on a phone: "change" lists `/sdcard`, `/sdcard/Note` opens
      from it and is still the vault after a restart and after the window
      has been away and come back.

      What the first build got wrong was everything around it. Opening a
      vault worked; reopening the app into one took long enough to look
      like a failure, and the cause was two walks of the vault that ran in
      `setup`, which is before the event loop -- so the window was up, and
      every command the front end sent sat behind them. `seed` walked the
      whole tree to decide whether to write the demo note, and registering
      the recursive watch walked it again to add an inotify watch per
      directory. Neither is slow on a desktop disk; both are on a phone,
      where every `read_dir` goes through FUSE. `Vault::is_empty` answers
      the first with one `read_dir`, and `watch_later` moves the second to
      a thread nothing waits on, keyed by a generation so a watch that
      arrives after the vault has moved on is dropped rather than
      installed.

      The third thing was latent rather than hit: `walk` forgave only
      `NotFound`, so a directory it could not read failed the whole
      listing -- which is what picking `/sdcard` itself would have done,
      `Android/data` being refused even to an app holding all-files
      access. Unreadable directories under the vault's root are skipped
      now; the root itself still fails, since a vault that cannot be read
      is worth saying so about.
- [ ] Sync, if it is on a real path: install Syncthing, point it at the
      folder, build nothing.
- [ ] A keystore of its own. The APK is built and sideloaded, signed with
      `~/.android/debug.keystore`, which is enough for a phone that trusts
      the person holding it and nothing more. Swapping in a real keystore
      later means uninstalling first, since the signature will not match.
      `src-tauri/gen/android` is committed now rather than ignored: the
      manifest wants a permission and the activity asks for it, and both
      would be lost the next time Tauri generated the project.

# Misc
- [x] Show path to current note. And make each component of path clickable.
      A row under the tabs: the vault, the folders and the note. A folder
      opens the tree at itself, expanding what it is inside and marking the
      row; the note is the last crumb and is not a button, since the title
      under it is what edits its name.
- [ ] Keep the web GUI as an option.
- [ ] Is it realistic to create a terminal interface that works similarly?
- [ ] Maybe: Thin client or SSH client. E.g. talk to API/vault hosted remotely (such as on VPN).
- [ ] Android client -- the route is the section above
- [x] Remove highlight on selected line. Gone the evening it was written
      down, and only ticked later: the pale wash on the line the cursor is
      on came from CodeMirror's `highlightActiveLine`, which is dropped
      rather than overridden, since a bare `.cm-activeLine` rule never
      outranked CodeMirror's own. A browser check keeps the class out of
      the page.
- [ ] If possible, force save before refresh (ctrl-r)
- [x] The app should include a demo markdown page when first launched (perhaps not saved in vault). Demos ctrl-o, etc. Essentially shows off features and acts as docs.
      `src-tauri/demo.md`, written into a vault that has nothing in it. It
      is saved rather than held apart: a note you cannot edit is a poor
      demonstration of an editor, and deleting every note brings it back,
      so nothing has to remember whether it has been seen.
- [ ] Animate collapsing file tree.
- [ ] Tabs. But do not reopen multiple tabs if one already exists for a given document. Maybe web version should just use browser tabs.
- [x] Daily note. `Daily/2026-09-26.md`, on `Mod-D` and on a button beside
      the palette's -- which is to say beside it wherever the palette has
      one, meaning Android, where a key is nothing at all.

      Each question this line was left open on has an answer now. A folder
      of its own, since a note a day buries the notes written on purpose
      within a month. `YYYY-MM-DD`, since it sorts as a date wherever it is
      sorted by name and cannot collide with a note somebody meant to call
      something. Read off the local clock rather than through
      `toISOString`, which is UTC and so names the wrong day either side of
      midnight -- an hour after it east of UTC, an hour before it west of
      UTC, both of them times somebody is writing in today's note. Written
      when it is opened rather than left until something is typed, unlike a
      link followed to a note that is not there: the key is pressed to go
      and write the day down, and a day that is in the tree and in the
      palette from the moment it is opened is what makes the folder a
      record. Empty, and no template: a template is a file somewhere and a
      setting saying where, and a vault is no place to keep settings. The
      second press of a day is therefore a way back to the note and not a
      way to blank it, which is the one thing here worth a check of its own.
- [ ] Tags
- [ ] Ctrl-O palette: make directories clickable. when clicking a dir, jump to it in the sidebar (and uncollapse), but search remains open.
      The jumping half is `revealFolder` in `sidebar.ts`, which the path
      along the top already uses; what is missing is directories in the
      palette.
- [ ] Ctrl-O: When I press ctrl-o and mouse is hovering it but not moving, don't select anything. Mouse should have to move to affect selection.
- [ ] Sidebar: Drag and drop notes
- [ ] Sidebar: Shift + click to select multiple consecutive notes. (Maybe ctrl + click to select multiple non-consecutive notes.)
- [ ] Make public? Packaging.
- [x] Tabs: Reorderable - drag and drop. Press a tab and it lifts, a line
      shows where it would land, and letting go puts it there; `Alt-Shift-
      Left` and `Alt-Shift-Right` carry the tab showing along without the
      mouse, the history keys with shift held. Not `Mod-Shift-Arrow`, which
      is the editor's own select-by-word. On a touch screen the press has
      to be held for a moment first, because the strip scrolls sideways
      under the same gesture and a flick across a full one is a scroll.
      Pointer capture waits for that moment too: a captured pointer
      delivers its click to whatever holds the capture, so capturing every
      press stopped a plain click from opening the tab.

      Two the phone and the desktop both found afterwards. The keys are
      claimed in the capture phase, ahead of the editor rather than behind
      it: CodeMirror binds `Alt-Arrow` to moving by syntax node and the
      shifted pair to selecting by it, so a binding on the way back up ran
      after the selection had already been dragged along with the tab. And
      the press under a middle click is claimed on the tab, as the tree
      claims it on its rows -- `auxclick` alone is too late, and the
      primary selection was pasted into the note while the tab closed.
- [x] Resizeable sidebar. Its right edge drags it between 160px and half
      the window, and a double click puts it back to 15rem. The width is
      the window's rather than the vault's, like whether the tree is
      showing, and is capped when applied rather than when stored, so a
      window made smaller gives up tree before note. The drawer on a
      narrow screen keeps its own width and has no edge to drag.
- [x] alt-arrow: back or forward (like mouse buttons). The keys were
      already there, one note a press. The buttons were not: in a browser a
      press went three notes, once for the press, once for the `auxclick`
      and once by the browser itself. Only the release moves now.
- [x] Show mtime somewhere. At the far end of the path along the top,
      as "edited" and the time for today, the day for this year, and the
      year too beyond that, with the full date under the pointer. Read out
      of the stamp a note already carries for saving, so it costs no extra
      call, and it moves on every save and on a change made elsewhere. Left
      out on a narrow screen, where the row is the phone's buttons too.
- [ ] Middle click scroll. (like FF autoscroll)
- [x] Tabs: Middle click to close. Anywhere on the tab, its `×` included;
      it had only been the name. The name already closed on a middle click,
      in the desktop app's WebKitGTK as well as in a browser.
- [x] Reload note and new files/dirs if edited elsewhere.
- [ ] Sidebar: New directory when right-clicking on directory (or free area if root).
- [ ] Maybe: Fancier Ctrl-Tab. Works the same, but shows miniature windows -- over more than one row when there are enough of them -- and arrow keys pick one too. Unsure about this one: it might just be annoying.
- [ ] Editor freezes for a while at times. Not found yet, and now
      instrumented rather than guessed at: the status line reports a freeze
      as it happens, `__stalls()` keeps the last twenty, and the shell
      prints vault operations slower than 100ms to stderr. Measured and
      ruled out in a browser: ordinary notes cost 2-4ms a keystroke and a
      6000-line one 8ms, with no task over 104ms across typing, scrolling,
      the palette, search and the tree; `savePosition` is 0.05ms of that;
      there is no listener leak. The one reproducible stall is a note whose
      paragraph is one very long line -- 216KB unbroken is 50ms a keystroke,
      all of it `@lezer/markdown` reparsing the paragraph -- which is not
      the shape of note this happens on. What did change: every vault
      command was a blocking one, which Tauri runs on the thread the window
      is drawn from, so any read or write that waited on the disk stopped
      the editor. They run on a thread pool now.

      A cause that grows with the vault rather than the note: the
      backlinks under the tree resolved every link in the vault by
      searching the list of notes, twice for a link by name, on every
      redraw of the tree. A save comes back from the watcher as a change,
      and that redraws the tree three times. 200 notes with 1000 links was
      80ms a redraw, 1000 with 5000 was 1.3s, 2000 with 20000 was ten
      seconds. Links are now resolved through a map built once per index,
      a few milliseconds at any of those sizes. Whether this is the
      freeze depends on how big the vault is it happens in.

## Desktop app
- [x] Add Ctrl-F. Find within the note, which is CodeMirror's search
      underneath and the app's own panel over it: the matching, the
      highlight on every hit and the walk between them are the editor's,
      which knows where the text is without it having been drawn. That is
      the reason it takes the key in a browser too -- only the viewport is
      rendered, so the browser's own find cannot see a match forty screens
      down. Smart case, as the vault's search means it. No replace: that is
      a second field and a second set of keys, and worth deciding on rather
      than drifting into.

## Android
- [ ] button that flicks open ctrl-o search

## Known issues

- [x] Autosave refuses to write over a note that changed on disk since it
      was opened, and asks which side to keep
- [ ] The Rust vault walks `node_modules` and the TypeScript one does not,
      so a vault opened on a project directory is a much bigger walk in the
      app than in a browser -- on every save, since that is when the index
      is read again.
- [ ] Every save is itself a change the watcher reports, so the index and
      the backlinks are read again after each one. Cheap on a vault this
      size; it wants an answer before a large one.
- [ ] Reading the index is three walks -- `list_notes`, `list_folders` and
      `note_links`, the last of which opens every note -- and a phone's
      storage is where that is felt: `/sdcard` is FUSE, so a walk costing
      20ms on a desktop disk costs seconds there. Nothing waits on the
      window for it any more, and the tree says "reading the vault" while
      it happens, but a vault the size of a phone's whole storage is still
      slow to open and slow after every save. One walk feeding all three
      would be the answer, or an index that is kept rather than re-read.
- [ ] `502 kB` bundle, mostly the markdown grammar's embedded HTML
      sublanguage. Trim once it matters.
- [x] Browser checks in `test/browser.ts` for the layout-dependent
      behaviour a DOM stub cannot see. Run with `bun run check:browser`,
      which serves a copy of `test/vault` on a dev server of its own. That
      vault's `TODO.md` is this roadmap as it was on 2026-10-10, frozen, so
      slimming this file does not change what the checks measure.
- [ ] No coverage of the decoration builder itself. It needs an
      `EditorView`, so it would have to be split from the view first.
- [x] `blocks.ts` walks the whole syntax tree on every keystroke. A
      StateField has no viewport to restrict it to, so instead it rebuilds
      only the blocks a change can have reached: those the edit and the
      selection touch, before and after, and those after the edit up to
      the first top-level block both trees agree on, since an opening
      fence reparses everything below it. On a 6400-line note that took a
      keystroke from 1.8ms to about 1ms of state update, against 0.7ms with
      no block preview at all, and a cursor move from 1.1ms to 0.03ms. The
      browser checks compare it against a whole build after random edits.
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

## Rendering check

Nothing below is roadmap. It is here so that opening this file exercises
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
