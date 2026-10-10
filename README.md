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
  typed and followed on a click, a renamed note takes the links to it
  along, and the notes linking to the one open are listed under the tree.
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
  buttons along the top for the keys a phone does not have.

<p>
  <img src="docs/palette.png" width="49%" alt="The palette, matching three notes under Kitchen and offering to make a new one">
  <img src="docs/search.png" width="49%" alt="Searching the vault for garlic, with a line from each note it is in">
</p>

<p align="center">
  <img src="docs/phone.png" width="300" alt="The same note on a phone, with buttons for today's note, the palette and search along the top">
</p>

The pictures are of the demo vault in `docs/vault`, and `bun run
screenshots` takes them again.

`notes/TODO.md` is a short outline of where nib is going; the browser checks
run against an older, longer copy of it in `test/vault`. Started without a
note named, the editor opens the one last worked in, as long as the vault
still has it; failing that a `TODO.md`, and failing that the vault's first
note by name. Only an empty vault opens `TODO.md` as a note that is not there
yet.

## Installing it on a new machine

```sh
git clone <this repo> nib && cd nib
./install.sh
```

`install.sh` is for Linux. It installs the build dependencies with `dnf`,
`apt` or `pacman`, installs `bun` and `rust` into your home directory if
they are missing, builds, and hands the resulting `deb` or `rpm` to the
package manager. It asks for `sudo` twice: once for the dependencies, once
for the package.

`./install.sh --local` skips the package and installs the binary, its icons
and a desktop entry under `~/.local` instead, which needs root only for the
dependencies -- and `./install.sh --deps` stops after those, for when you
only want to build.

On Windows there is no script: what a build needs there is the MSVC
toolchain and the Visual Studio C++ build tools, and the bundle it leaves
behind is an installer rather than a package -- see "Running it as a
desktop app" below.

## Running it in a browser

```sh
bun install
bun run dev          # http://127.0.0.1:5173
```

The vault is `notes/`, served by dev-server middleware in `server/vault.ts`.

## Running it as a desktop app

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

"change" is offered there too, and browses the filesystem itself rather
than asking the system: Tauri's dialog plugin answers
`FolderPickerNotImplemented` on mobile, and Android's own picker hands back
a `content://` tree, which is neither a path `std::fs` can read nor
something `notify` can watch. All-files access already makes the filesystem
readable, so the picker is the app's own -- `/sdcard` at the top, a folder a
tap, and the folder you are in is the one "open this folder" opens. A vault
picked that way is remembered like any other, and is left alone: coming back
to the front only ever moves the vault out of the app's own storage, never
out of one that was chosen.

What is still not offered on a phone is "show in file manager", there being
nothing to point at.

## Running it on a phone

Android is a Tauri target like the others, and the same front end and the
same Rust vault run there. The Gradle project under `src-tauri/gen/android`
is generated, but the manifest and the activity in it are edited by hand --
the permission above is asked for there -- so it is committed rather than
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

## Files changing underneath

The vault is watched, so a note edited in another program, a file dropped in
or a folder made outside the app turns up without a reload. The note showing
is replaced where it stands, keeping the cursor; a note holding text that has
not been saved yet is left alone and asks which side to keep, as it always
has.

The desktop app watches with `notify`. The browser is told over an event
stream from the dev server, which watches the vault a directory at a time:
recursive watching under bun on Linux reports the top level and nothing
below it.

## When it freezes

The editor keeps a watchdog on its own main thread. If the window stops
answering for longer than a moment, the status line says how long it was
gone and what it was waiting on -- `froze 1.4s waiting on read_note` -- and
the last twenty are kept per vault in `localStorage`, readable as
`__stalls()` where devtools are available.

The other half is on stderr: the desktop shell prints any vault operation
that took longer than 100ms, as `nib: note_links took 240ms`. Started from a
terminal, that separates a slow disk from a busy window. Vault operations
run on a thread pool rather than the thread the window is drawn on, so a
slow one no longer stops the editor from taking a keystroke.

## Getting around

| | |
|---|---|
| `Mod-O` | open a note; `Mod-Enter` opens it in a new tab |
| `Mod-N` | a new note, in the folder the one open is in |
| `Mod-D` | today's note, `Daily/2026-09-26.md` |
| `Mod-F` | find in the note showing; `Enter` and `Shift-Enter` walk the matches |
| `Mod-Shift-F` | search the vault; a hit opens its note at its line |
| `Mod-B`, `Mod-I` | bold and italic, on the selection or at the cursor |
| `Mod-Shift-B` | show or hide the file tree |
| `Mod-W` | close the tab showing |
| `Ctrl-Tab`, `Ctrl-PageDown` | the next tab, and `Shift` or `PageUp` for the previous |
| `Alt-Left`, `Alt-Right` | back and forward, as do the mouse's side buttons |
| `Alt-Shift-Left`, `Alt-Shift-Right` | carry the tab showing along the strip |
| `Mod-click`, middle click | open a link, a tree row or a result in a new tab |

`Mod-F` is the editor's own find rather than the browser's, in a browser
too: the editor draws the lines around the viewport and nothing else, so a
match further down the note is not in the page for a browser to find. It
matches the way the vault's search does -- a query in lower case ignores
case, one with a capital in it does not.

`Mod-D` opens the note for today -- `Daily/2026-09-26.md`, under a folder of
its own so that a note a day does not bury the notes written on purpose, and
named off the local clock so the day either side of midnight is the day you
are in rather than UTC's. It is written the moment it is opened, empty, and
the second press of a day is a way back to it rather than a way to blank it.
There is no template: a template is a setting, and a vault is no place to
keep settings.

Above the tree is a field that filters it. It matches the way the palette
does -- a fuzzy match on the note's path -- but answers with a tree rather
than a list: the folders on the way down to a match stay, and are opened,
so what is left still reads as the vault rather than as search results.
`Escape` clears it, and so does the `×` beside it, which is what a phone
has instead. It is worth the most there: `Mod-O` needs a keyboard, and the
tree is the drawer a thumb already has open.

A tab is dragged along the strip to move it: press and it lifts, a line
shows where it would land, and letting go puts it there. On a touch screen
the press has to be held for a moment first, so that a finger flicking
across a full strip still scrolls it.

Under the tabs is where the note sits in the vault -- `notes / folder /
note`. Clicking a folder there opens the tree at it, expanding whatever it
is inside and marking the row it landed on; clicking the vault takes the
tree back to its root. The cursor stays in the note either way: the tree is
being pointed at, not moved into.

## Layout

| | |
|---|---|
| `src/` | the editor: live preview, links, palette, sidebar, search |
| `server/vault.ts` | the vault over HTTP, for the browser |
| `src-tauri/vault/` | the vault in Rust, for the desktop app |
| `src-tauri/` | the desktop shell |
| `src-tauri/gen/android` | the phone's Gradle project, generated but committed |
| `test/browser.ts` | checks that need real layout |
| `test/vault/` | the vault those checks run against, an older copy of `notes/TODO.md` among it |
| `test/android.ts` | the app starting on Android, in Waydroid |
| `docs/` | the pictures above, the demo vault they are of, and `screenshots.ts`, which takes them |

`src-tauri/vault` deliberately has no dependencies and no Tauri: it holds the
part worth testing, and it can be tested without the system libraries above.

## Checks

```sh
bun run check          # types
bun run check:vault    # the Rust vault
bun run check:browser  # on a dev server of its own
bun run check:android  # starts the app in Waydroid
```
