# Building nib

Installing from source, and working on nib. The [README](../README.md)
has the released packages.

## Installing from source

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

### On macOS

There is no script. Install Xcode's command line tools
(`xcode-select --install`), [Rust](https://rustup.rs) and
[bun](https://bun.sh), then:

```sh
git clone <this repo> nib && cd nib
bun install
bun run desktop:build
```

It leaves `nib.app` in `src-tauri/target/release/bundle/macos/`; copy it to
Applications. WKWebView comes with the system, so there is nothing else to
install.

### On Windows

There is no script either. Build it as in "The desktop app" under Development
below; what a build needs is the MSVC toolchain and the Visual Studio C++
build tools, and the bundle it leaves behind is an installer.

### On Android

Releases carry a signed APK. To build one yourself, follow "The phone"
under Development below, and install it with `adb install`.

## Development

`docs/direction.md` is a short outline of where nib is going. The pictures
in the README are of the demo vault in `docs/vault`, and `bun run screenshots`
takes them again, the typing one as frames that `ffmpeg` joins into a GIF.
The photo in the demo vault is from [Unsplash](https://unsplash.com), under
its licence.

### In a browser

```sh
bun install
bun run dev          # http://127.0.0.1:5173
```

`bun run` hands the build tools' scripts, `tsc` and `vite`, to the `node`
on `PATH`, which has to be 22.12 or later for them. Without a `node`, bun
runs them itself.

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

The bundle targets are `deb` and `rpm` on Linux, `nsis` on Windows and
`app` on macOS. Each platform builds the targets that apply to it and skips
the rest without complaining, so one list serves all of them. A release
also has a `.dmg` and an AppImage, which `release.yml` asks for by name.

The Linux packages are around 5MB because they depend on the system's
WebKitGTK rather than carrying it. The Windows installer is around 2.5MB for
the same reason: it expects the WebView2 runtime rather than bundling one.

An AppImage is not among the targets. It has to bundle that stack to be
self-contained -- 90MB of `libwebkit2gtk` alone, and 104MB compressed -- for
an application whose own code is under a megabyte. Releases carry one, built
on Ubuntu, for distributions without a `deb` or `rpm`. To build one here:

```sh
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 bun run tauri build --bundles appimage
```

On Fedora both are needed. `linuxdeploy` carries a `strip` older than the
libraries it is asked to strip -- Fedora builds them with `.relr.dyn`
relocations it does not recognise -- and it is itself an AppImage that
mounts itself with FUSE, which Fedora no longer ships in the version
AppImages want.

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

The installed app has the webview's inspector, for a bug that only shows up
in daily use: `Ctrl-Shift-I`, or `Cmd-Option-I` on macOS. In its console,
`__view` is the editor's `EditorView` and `__stalls()` lists the last
freezes. The phone's app has neither the inspector nor `__view`, since there
it would let anything that may debug over USB read the notes.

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

It installs as "nib test", with the ID `org.dlon.nib.test` and an icon that
says TEST, beside a released nib rather than over it. The two have settings
and tabs of their own, and each has to be given all-files access, but with it
both open the notes in `/sdcard/nib/notes`. `NIB_RELEASE_ID=1` in the
environment builds `org.dlon.nib` instead; only the release workflow sets it.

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
| `test/unit/` | checks of the front end that need no page, under `bun test` |
| `test/browser.ts`, `test/browser/` | checks that need real layout, and the groups they run in, side by side |
| `test/vault/` | the vault those checks run against, with the roadmap as it was on 2026-10-10 among it |
| `test/android.ts` | the app starting on Android, in Waydroid |
| `docs/` | the README's pictures, the demo vault they are of, and `screenshots.ts`, which takes them |

`src-tauri/vault` deliberately has no dependencies and no Tauri: it holds the
part worth testing, and it can be tested without the system libraries above.

### Checks

```sh
bun run check          # types
bun run check:unit     # the pure front-end functions
bun run check:vault    # the Rust vault
bun run check:browser  # on dev servers of its own
bun run check:android  # starts the app in Waydroid
```
