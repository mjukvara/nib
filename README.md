# nib

A slim markdown editor for a folder of notes, on the desktop and on an
Android phone. The notes are plain `.md` files, and the editing is the
point: everything else is kept small and out of its way.

![A note about raised beds in nib: a checklist, a table and links drawn as they read, with the file tree beside it and two tabs above](docs/desktop.png)

- **Live preview.** Markdown is drawn as it reads -- headings, emphasis,
  links, checklists with real checkboxes, tables, code and images -- and
  its syntax comes back only where the cursor is, as around `**winter**`
  above.
- **Links between notes.** `[[A note]]` links are completed as they are
  typed and followed on a click, hovering one shows the start of the note
  it names, a renamed note takes the links to it along, and the notes
  linking to the one open are listed under the tree.
- **Tags.** A `#tag` in a note's text is followed as a link is, to the
  palette listing every note with that tag, whatever its case. A heading's
  `# `, code, a URL's `#fragment` and an issue's `#12` are not tags.
  Typing one offers the tags other notes have, most used first, and
  `Enter` or a tap picks one.
- **Tabs.** `Mod-click` on a link, or `Mod-Enter` in the palette, opens
  a note beside the others, and a tab is dragged along the strip to move
  it.
- **The palette.** `Mod-O` finds a note by a fuzzy match on its path, and
  makes it if nothing matches.
- **Search.** `Mod-Shift-F` searches every note, and a hit opens its note
  at its line.
- **The vault tree.** The folder as a tree beside the note, with a field
  that filters it. A note changed in another program turns up without a
  reload.
- **On a phone.** The same editor and the same vault run on Android, with
  buttons for the keys a phone does not have: the ways to another note
  and find in the note along the top, and the marks, a link, indent and
  outdent, a heading, a list item and a checkbox, a link to an address,
  the date and time, undo and redo on top of the keyboard. The bar along
  the top slides away while a note is scrolled down, and back on scrolling
  up.

<p>
  <img src="docs/palette.png" width="49%" alt="The palette, matching three notes under Kitchen and offering to make a new one">
  <img src="docs/search.png" width="49%" alt="Searching the vault for garlic, with a line from each note it is in">
</p>

<p align="center">
  <img src="docs/phone.png" width="300" alt="The same note on a phone, with buttons for today's note, the palette and search along the top">
</p>

## Using it

### Getting around

| | |
|---|---|
| `Mod-O` | open a note; `Mod-Enter` opens it in a new tab |
| `Mod-N` | a new note, in the folder the one open is in unless another is picked |
| `Mod-D` | today's note, `Daily/2026-09-26.md`; `Mod-Shift-D` opens it in a new tab |
| `Mod-F` | find in the note showing; `Enter` and `Shift-Enter` walk the matches |
| `Mod-H` | find and replace in the note showing; `Enter` replaces the match the cursor is on and moves to the next, `Mod-Enter` replaces them all |
| `Mod-Shift-F` | search the vault; a hit opens its note at its line |
| `Mod-B`, `Mod-I` | bold and italic, on the selection or at the cursor |
| `Mod-Shift-B` | show or hide the file tree |
| `Mod-W` | close the tab showing |
| `Mod-+`, `Mod--`, `Mod-0` | zoom in, out, and back to full size, in the desktop app; a browser zooms on them itself |
| `Ctrl-Tab`, `Ctrl-PageDown` | the next tab, and `Shift` or `PageUp` for the previous |
| `Alt-Left`, `Alt-Right` | back and forward, as do the mouse's side buttons |
| `Alt-Shift-Left`, `Alt-Shift-Right` | carry the tab showing along the strip |
| `Mod-click`, middle click | open a link, a result or a note in the tree in a new tab |
| `Alt-click`, `Shift-click` in the tree | select notes, to move or delete them together from the menu or drag them into a folder |

`Mod-F` is the editor's own find rather than the browser's, in a browser
too: the editor draws the lines around the viewport and nothing else, so a
match further down the note is not in the page for a browser to find. It
matches the way the vault's search does -- a query in lower case ignores
case, one with a capital in it does not. On a phone, the button beside
search in the path bar opens it, the one with lines under a glass.

`Mod-D` opens the note for today -- `Daily/2026-09-26.md`, under a folder of
its own so that a note a day does not bury the notes written on purpose, and
named off the local clock so the day either side of midnight is the day you
are in rather than UTC's. It is written the moment it is opened, empty, and
the second press of a day is a way back to it rather than a way to blank it.
There is no template: a template is a setting, and a vault is no place to
keep settings. The calendar button at the right end of the path bar opens
it too, on the desktop as on a phone.

Above the tree is a field that filters it. It matches the way the palette
does -- a fuzzy match on the note's path -- but answers with a tree rather
than a list: the folders on the way down to a match stay, and are opened,
so what is left still reads as the vault rather than as search results.
`Escape` clears it, and so does the `×` beside it, which is what a phone
has instead. It is worth the most there: `Mod-O` needs a keyboard, and the
tree is the drawer a thumb already has open.

Notes in the tree are selected as in Obsidian: `Alt-click` picks one
out or puts it back, and `Shift-click` takes every note shown from the last
one picked. The note open counts until something else is picked, so
`Alt-click` on a second note selects both. A right click on one of them
offers to move or delete them all; on any other note, the menu is about that
note and the selection goes. Moving asks for the folder in the palette, the
vault's root first as `/`, and leaves out the folder the notes are already
in. Dragging one of them onto a folder moves them all there, and dragging
any other note moves that note alone; holding a drag near the top or bottom
of the tree scrolls it. A plain click opens a note and drops
the selection, and so does typing in the filter. The menu and a drag act
only on the selected notes in sight, so one in a folder shut since is not
deleted or moved unseen.
A desktop set to move windows on `Alt` and a drag may take the click
before nib sees it; `Shift-click` still selects a range there.

A folder's menu, a right click or a long press on it, renames it in place.
Its notes go with it, and so do their tabs and the links that name them by
path; a link by title alone still finds them. A name already taken is
refused. Dragging a folder onto another moves it there, and onto the space
below the tree to the vault's root, with the same following along; it
cannot go into itself or a folder inside it.

A tab is dragged along the strip to move it: press and it lifts, a line
shows where it would land, and letting go puts it there. On a touch screen
the press has to be held for a moment first, so that a finger flicking
across a full strip still scrolls it.

At most eight tabs stay open: opening a ninth closes the one looked at
longest ago, which is still in the palette's recent notes. A tab pinned
from its menu (a right click, or a long press on a phone's tile) is never
closed that way, and stays pinned across restarts until it is unpinned or
closed by hand.

The Android app has no strip. A small square at the right end of the path
bar counts the open notes, as a phone's browser counts its tabs, and tapping
it shows them all as tiles with the start of each note, two to a row. A tap
on a tile opens that note, its `×` closes it, and "Done" or going back puts
the tiles away. Below them, under *Recently closed*, are the notes looked
at lately that are no longer open, the last one first, on shorter outlined
tiles, so closing a note loses nothing: a tap opens it in a tab again.

Under the tabs is where the note sits in the vault -- `notes / folder /
note`. Clicking a folder there opens the tree at it, expanding whatever it
is inside and marking the row it landed on; clicking the vault takes the
tree back to its root. The cursor stays in the note either way: the tree is
being pointed at, not moved into.

The first start after an update lists what changed since the last one,
taken from `CHANGELOG.md`. `Escape` or "Close" puts it away, and ticking
"Never show the changelog again" first stops it for good. A first install
shows nothing.

### The vault

The desktop app opens the last vault it was pointed at; "change" beside the
vault's name in the sidebar picks another directory. Failing that it reads
`NIB_VAULT`, and failing that `~/nib/notes` -- or `~/md/notes` if that is
where the vault still is, since this was called `md` until recently. External links open in the system
browser; the window is only ever the editor. Right clicking a note in the
tree can show it in the file manager, which a browser has no equivalent of.

In a browser the vault is fixed at `notes/`, so there is no picker.

On Android the vault is `/sdcard/nib/notes` -- a real directory, so the
vault and the watcher are the same ones the desktop has and a sync client
can hold the two level. Scoped storage is what stands in the way: reaching
anything outside the app's own files needs all-files access, which the app
asks for once, on a first run, and which only Android's settings can give.
Granted, the notes are there; refused, the app keeps them in its own
storage, where nothing else on the phone can see them and no permission is
needed. That is not a dead end -- give it the access later, from Android's
settings, and the vault moves the moment the app comes back to the front,
saying so in the status line.

"change" is offered there too, and browses the filesystem in the app
itself: `/sdcard` at the top, a folder a tap, and the folder you are in is
the one "open this folder" opens. A vault picked that way is remembered like
any other, and is left alone: coming back to the front only ever moves the
vault out of the app's own storage, never out of one that was chosen. What
is still not offered on a phone is "show in file manager", there being
nothing to point at.

Started without a note named, the editor opens the one last worked in, as
long as the vault still has it; failing that a `TODO.md`, and failing that
the vault's first note by name. An empty vault is given a welcome note,
which goes through what nib does and comes back when nib, starting or
opening the vault, finds it empty again.

The vault is watched, so a note edited in another program, a file dropped in
or a folder made outside the app turns up without a reload. The note showing
is replaced where it stands, keeping the cursor; a note holding text that has
not been saved yet is left alone and asks which side to keep, as it always
has.

## Installing

### On Linux

```sh
git clone <this repo> nib && cd nib
./install.sh
```

`install.sh` installs the build dependencies with `dnf`,
`apt` or `pacman`, installs `bun` and `rust` into your home directory if
they are missing, builds, and hands the resulting `deb` or `rpm` to the
package manager. It asks for `sudo` twice: once for the dependencies, once
for the package.

`./install.sh --local` skips the package and installs the binary, its icons
and a desktop entry under `~/.local` instead, which needs root only for the
dependencies -- and `./install.sh --deps` stops after those, for when you
only want to build.

### On Windows

There is no script. Build it as in "The desktop app" under Development
below: what a build needs is the MSVC toolchain and the Visual Studio C++
build tools, and the bundle it leaves behind is an installer.

### On Android

There is no published APK yet. Build one as in "The phone" under
Development below, and install it with `adb install`.

## Development

`docs/direction.md` is a short outline of where nib is going. The pictures
above are of the demo vault in `docs/vault`, and `bun run screenshots` takes
them again.

### In a browser

```sh
bun install
bun run dev          # http://127.0.0.1:5173
```

The vault is `notes/`, served by dev-server middleware in `server/vault.ts`,
which hands every operation to the Rust vault the desktop app ships. The dev
server builds it with `cargo` as it starts, so it needs a Rust toolchain.
An empty one is given the same welcome note as the desktop app's,
`src-tauri/demo.md`, so a fresh clone opens on a tour of the editor.

### The desktop app

```sh
bun run desktop        # tauri dev
bun run desktop:build  # a bundled application
```

The bundle targets are `deb` and `rpm` on Linux and `nsis` on Windows. Each
platform builds the targets that apply to it and skips the rest without
complaining, so one list serves all of them.

The Linux packages are around 5MB because they depend on the system's
WebKitGTK rather than carrying it. The Windows installer is around 2.5MB for
the same reason: it expects the WebView2 runtime rather than bundling one.

An AppImage is not built. It would have to bundle that stack to be
self-contained -- 90MB of `libwebkit2gtk` alone, and 104MB compressed -- for
an application whose own code is under a megabyte. If you want one anyway,
add `"appimage"` to `bundle.targets` and run:

```sh
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 bun run desktop:build
```

Both are needed. `linuxdeploy` carries a `strip` older than the libraries it
is asked to strip -- Fedora builds them with `.relr.dyn` relocations it does
not recognise -- and it is itself an AppImage that mounts itself with FUSE,
which Fedora no longer ships in the version AppImages want.

Bundles built here link against this machine's libraries, so they run on
this distribution and ones no older. Building somewhere older is what makes
them portable.

Tauri links against the system webview, which has to be installed first --
`./install.sh --deps` does this, or by hand on Fedora:

```sh
sudo dnf install webkit2gtk4.1-devel libsoup3-devel gtk3-devel \
                 librsvg2-devel openssl-devel
```

Debian and Ubuntu want `libwebkit2gtk-4.1-dev`, `libsoup-3.0-dev`,
`libgtk-3-dev`, `librsvg2-dev` and `libssl-dev`. Without them `cargo` fails
at `pkg-config`, before compiling anything.

On Windows the webview is WebView2, which Windows 11 and current Windows 10
already carry, so there is nothing to install for it. What is needed is the
MSVC toolchain -- a `rustup` default of `x86_64-pc-windows-msvc`, and the
Visual Studio C++ build tools it links against. `icons/icon.ico` is needed
too, and is in the repository: `tauri-build` refuses to start without one
here, since every Windows executable carries its icon as a resource.

### The phone

Android is a Tauri target like the others, and the same front end and the
same Rust vault run there. The Gradle project under `src-tauri/gen/android`
is generated, but the manifest and the activity in it are edited by hand --
all-files access is asked for there -- so it is committed rather than
regenerated.

```sh
export JAVA_HOME=~/Android/jdk-17.0.20.1+1
export ANDROID_HOME=~/Android/Sdk
export NDK_HOME=~/Android/Sdk/ndk/27.3.13750724
RUSTFLAGS="-C strip=symbols" bun run tauri android build --apk --target aarch64
```

That leaves an unsigned release APK under
`src-tauri/gen/android/app/build/outputs/apk/`; `zipalign` and `apksigner`
from `build-tools` with `~/.android/debug.keystore` make it installable.
Release rather than debug, because a debug build of the Rust says nothing
about how the app feels, and stripping symbols is the difference between a
10MB APK and a 131MB one. Signing keys are not interchangeable: an APK
signed with another keystore will not install over this one.

The folder picker is the app's own rather than the system's: Tauri's dialog
plugin answers `FolderPickerNotImplemented` on mobile, and Android's own
picker hands back a `content://` tree, which is neither a path `std::fs` can
read nor something `notify` can watch. All-files access already makes the
filesystem readable, so the app browses it itself.

### Layout

| | |
|---|---|
| `src/` | the editor: live preview, links, palette, sidebar, search |
| `server/vault.ts` | the vault over HTTP, for the browser, and its watch |
| `server/rust-vault.ts` | the routes, answered by the Rust vault's `nib-vault` helper |
| `src-tauri/vault/` | the vault in Rust, for the app and the dev server |
| `src-tauri/` | the desktop shell |
| `src-tauri/gen/android` | the phone's Gradle project, generated but committed |
| `test/browser.ts` | checks that need real layout |
| `test/vault/` | the vault those checks run against, with the roadmap as it was on 2026-10-10 among it |
| `test/android.ts` | the app starting on Android, in Waydroid |
| `docs/` | the pictures above, the demo vault they are of, and `screenshots.ts`, which takes them |

`src-tauri/vault` deliberately has no dependencies and no Tauri: it holds the
part worth testing, and it can be tested without the system libraries above.

### Checks

```sh
bun run check          # types
bun run check:vault    # the Rust vault
bun run check:browser  # on a dev server of its own
bun run check:android  # starts the app in Waydroid
```

## License

nib is free software under the GNU General Public License, version 3 or any
later version. The full text is in `LICENSE`.
