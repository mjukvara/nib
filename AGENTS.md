# Working on nib

`README.md` is the short tour, `docs/using.md` says how the app is meant
to behave, and `docs/development.md` how to build and work on it.
`docs/direction.md` is a short outline of the direction and the decisions
not to relitigate; change it only when the direction does. The detailed
roadmap is kept outside the repository. `src-tauri/demo.md` is the note an
empty vault is given, in the app and on the dev server, and the one place
that shows every element the editor draws; its one image is inline, so an
image from a file is not among them. The browser checks run against
a copy of the old roadmap as it was on 2026-10-10, in `test/vault`, so
neither can change what they measure.

What is true of one machine only -- where its toolchains are, which
keystore signs its APKs, what devices it has -- is in `CLAUDE.local.md`
beside this file. It is not checked in; Claude Code reads it on its own,
and any other agent should read it too when it is there.

`CHANGELOG.md` says what changed, newest first under the day it was made. A
change adds its line there in the same commit, so dropping the commit drops the
line with it. A day lists what is new or works differently first, under no
heading of its own, then the important fixes, under `### Fixes`, and last the
small changes, fixes or not, that few would notice or miss, under
`### Smaller changes`. Add a heading when the day has none. A new line always
goes above the newest release's heading (`# v2026.12.5 (2026-12-22)`), under a
heading for its day there, also when the release has that day too. Look again
after a rebase: a release made meanwhile can have put its heading above the
line. `release.yml` adds those headings, so write none by hand. The text of a
GitHub Release has the same order: it gives the first sentence of each new thing
and fix, so let that sentence say what changed on its own, and covers the small
ones in one line. The app shows the changelog after an update, new things first
across its days too, so say what is different for someone using nib, not how the
code got there. What a release offers and how to install or update nib, such as
with Obtainium, belongs there too. Other changes to the README and the docs, the
checks, CI, the dev server or how nib is built need no line.

## Building the Android app

`JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` have to be set, which they are not
by default; `CLAUDE.local.md` says where they point on a given machine. Then:

```sh
RUSTFLAGS="-C strip=symbols" bun run tauri android build --apk --target aarch64
```

Release, not debug: a debug build of the Rust says nothing about how the app
feels, and stripping symbols is the difference between a 10MB APK and a 131MB
one. It takes three to four minutes, so run it in the background and poll the
log rather than waiting on it in the foreground.

It leaves an unsigned APK at

```
src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
```

which needs aligning with `zipalign` and signing with `apksigner`, both from
the SDK's `build-tools`, before a phone will take it. `java` has to be on
`PATH` for `apksigner`, not merely in `JAVA_HOME`. Signing keys are not
interchangeable: an APK signed with a different keystore will not install
over one signed with another.

So what this builds is a test build, an app of its own to Android: its ID is
`org.dlon.nib.test`, its name "nib test", and its icon says TEST. It installs
beside a released nib, with its own settings, tabs and all-files access, but
both open `/sdcard/nib/notes` once they have that access. Only `release.yml`
sets `NIB_RELEASE_ID=1`, which builds `org.dlon.nib`. The Kotlin package and
Tauri's `identifier` are `org.dlon.nib` in both, so the test build's activity
is `org.dlon.nib.test/org.dlon.nib.MainActivity`.

`src-tauri/gen/android` is committed rather than generated. The manifest asks
for `MANAGE_EXTERNAL_STORAGE` and `MainActivity.kt` opens the settings screen
for it, and both would be lost the next time Tauri generated the project.

## Testing an Android change

`bun run check:android` builds a release APK for x86_64, which is what
Waydroid is, signs it, and starts Waydroid on a headless `weston`. It installs
the app over whatever was there, clears its data, grants it all-files access
as the owner's phone has it, and launches it. Playwright attaches to the page
over adb, and the check sees that the editor has drawn, that nib is the
activity in front with its process alive, and that the crash log is empty. It
tries the home-screen shortcuts, then types into a note, and sees it saved to
`/sdcard` and read back after a cold start. It then runs the
phone checks in `test/phone.ts`, which the browser suite runs at a phone's
size too, with touch emulated over DevTools, since Waydroid's input is a
mouse and nib would take the desktop's path. Last, a tap through Android's
own input raises its keyboard, and typing at the end of a long note has to
keep the line just above the bar on the keyboard, and the bar has to stay on
the keyboard while the note is swiped down and up. It prints the WebView's
version, since the phone's updates on its own. Waydroid's image is a
`userdebug` build, on which Android's WebView lets DevTools attach to any
app. For a system that is not debuggable, such as a Play Store emulator, the
check's APK also turns WebView debugging on itself: `NIB_WEBVIEW_DEBUG=1` sets
the `WEBVIEW_DEBUG` build-config field, which the phone's APK never has. A
Waydroid session it started is stopped again; one already running is left
running, though the check presses back in it and clears its crash log.
`NIB_KEEP_WAYDROID=<minutes>` leaves the session it started running for that
long once all has passed, with nib stopped in it, so that the next check needs
no boot. It holds 2 to 3 GB of memory meanwhile. The process that holds it,
`test/waydroid.ts`, stops it after that, and at once when a check fails or is
killed; `waydroid session stop` ends it sooner.
`bun run check:android keyboard` runs one group of its checks alone, after
those that nib starts, which is enough while working on it: `shortcuts`,
`notes`, `bar` (the bar on the keyboard, find, composed text), `keyboard`
(a long note scrolled and typed in with Android's keyboard up) or `access`
(notes written without all-files access, and then with it). Run all of them
before committing. The check
leaves a screenshot and Android's log, whose paths it prints at the end. It
keeps the last three APKs it built in `src-tauri/target/check-android`, each
named by a hash of what the app is built from, and takes one of those when
nothing in that has changed, such as when only `test/` has; delete them to
build again. Beside them, in `generated`, it keeps the files Tauri's build
scripts write into `src-tauri/gen/android`, and puts them into a new worktree
before a build, which saves compiling Tauri and nib a second time. A build
takes about three minutes in a new worktree that starts with a copy of
`src-tauri/target`, once Gradle's build cache in `~/.gradle` has what it
needs, and several more without either. The checks take about three minutes
more, about one of which is Android's boot. So background it.
`NIB_APK=<signed apk>` takes that APK instead.

So an Android change is answered in four parts, in this order:

1. `cargo check --manifest-path src-tauri/Cargo.toml --target aarch64-linux-android`
   -- the only way to know the `#[cfg(target_os = "android")]` branches even
   compile. Do this as well as the host `cargo check`; the two cover
   different code.
2. The browser suite at a phone viewport, which covers the layout and the
   touch gestures without a device.
3. `check:android`, which answers whether the app starts on Android and gets
   as far as the editor -- on x86_64, with a mouse's input stack, not the
   phone's.
4. An APK for a real phone, aarch64 and signed, with a list of what to look
   at. Anything about touch, the keyboard, or how the app feels is only
   answered there.

CI does not run `check:android`. Run it here for any change to the bar on the
keyboard (`src/keybar.ts`), to the insets or the keyboard's height in
`src/style.css` or `MainActivity.kt`, or to the versions of Tauri or
CodeMirror: the browser suite only imitates the keyboard, and how the WebView
makes room for a real one is what has broken the bar.

Say plainly which of these a claim rests on. "Compiles for the device",
"starts on Android" and "works on the phone" are not the same sentence.

## The checks

```sh
bun run check          # tsc
bun run check:unit     # bun test, for the pure front-end functions
bun run check:vault    # cargo test for the Rust vault
bun run check:browser  # Playwright, on dev servers of its own
bun run check:android  # Waydroid, for a change that reaches Android
```

`check:unit` runs `test/unit/*.test.ts` under `bun test`, in about a
second, without a page. A function that needs no `EditorView` and no DOM is
checked there rather than in the browser suite. So is the production build,
which nothing else here loads: `bundle.test.ts` builds it and checks what the
window loads first.

`check:browser` runs its checks in five groups side by side: `editor`,
`tree`, `notes`, `phone` and `text`, in `test/browser/`. Each is a process that
starts a dev server of its own, on 127.0.0.1 from port 5175 up, on a fresh
copy of `test/vault`, and drives a real page against it. `bun run
check:browser tree` runs one group alone, which is enough while working on
it; run all of them before committing. Checks of a new area go in the group
they belong to, and need nothing from another group. The dev server's vault
is the Rust one the app ships: `server/rust-vault.ts` builds the crate's
`nib-vault` helper with `cargo` as the server starts and hands it every
operation, so `cargo` has to be on `PATH`. Only the watch is TypeScript. It
takes about a minute and a half, so background it. `notes/` and a `bun run dev`
already running are left alone. Do not edit any source file
while it runs: its servers hot-reload too, and a run that picked up an edit
halfway through is not a result. It drives the Chromium the locked
Playwright was released with, as CI does; when Playwright moves, `bunx
playwright install chromium` fetches the new one. `CHROME_PATH` points it at
another.

The `text` group is a hunt for lost and overwritten text: sequences of typing,
opening, renaming, copying, deleting and reloading, with typing going on as the
page reloads, some of it by real keys or composed as on a phone, Enter and
Backspace among them, with another note opened halfway through, of giving a
note two titles in a row, of moving notes, one or two at a time, into folders
and renaming, moving and deleting those, also while a note is being copied, and
of other programs writing, removing and renaming notes, some of which nib is
told to rename, copy or delete at once, or to give their name to another note,
or whose text it is told to load as another note is opened, with the vault's
answers delayed, against a model of what each note should hold. The check runs
a few fixed ones. After a change to how notes are opened, saved or moved, let
it look further, and vary the first seed:

```sh
bun run test/browser/text.ts hunt 1000 50          # 50 sequences from seed 1000; shrinks what fails
bun run test/browser/text.ts replay '<sequence>'   # one of them again, step by step
```

A sequence takes 10 to 20 seconds, and up to 40 on a busy machine. One the
vault leaves without an answer for half a minute, as a stalled disk does, says
so and is run again, three times in all at most. Each group has ports of its
own, so set `NIB_CHECK_PORT` to run a hunt beside another check. A sequence that
found a bug goes into `KEPT` there, shrunk, with the fix. Whether a sequence
fails can hang on timing, so replay it a few times before calling it fixed.

The page and the desktop shell share no types a compiler sees both sides of.
`src/ipcSamples.ts` holds calls and their answers instead: `bun run check`
checks them against `Commands` in `src/backend.ts`, and the shell's `cargo
test --manifest-path src-tauri/Cargo.toml` makes them for real. Run both after
changing a command or what it answers, and give a new one a sample.

Run the first four before committing anything that touches the front end.
A check that fails identically with your work stashed is not yours -- prove
it that way before chasing it.

CI runs the same four on every pull request and every push to `main`, from
`.github/workflows/checks.yml`, along with the desktop app's `cargo test`
and a `tauri build --no-bundle` on Linux. The build is what notices Tauri's
npm packages and crates on different minor releases, which the CLI refuses to
build with. It is a second opinion on a clean machine, not a replacement for
running them here first.

`.github/workflows/macos.yml` runs the vault's and the desktop app's tests on
macOS and builds `nib.app` there, on every push to `next` and `main` and not
on pull requests, since GitHub often has no Mac free. Nothing else here runs
macOS, so look at its result on `next` after landing and before promoting. A
run cancelled without having started had no Mac, and says nothing about the
change: re-run it.

`.github/workflows/apk.yml` builds the phone's APK, release and aarch64 as
above, on every pull request and every push to `main`, and keeps
it as the run's `nib-apk` download. It is a test build, and the workflow fails
if its ID is not `org.dlon.nib.test`. It is signed with the keystore in the
`ANDROID_KEYSTORE` secret (base64) when that is set, and left unsigned, with
`-unsigned` in its name, when it is not.

Neither `checks.yml` nor `apk.yml` runs on pushes to `next`: a change lands
there as the very commit its pull request's run checked, so that run, and its
`nib-apk`, is the one to read.

`.github/workflows/release.yml` runs on a pushed tag `v<major>.<minor>.<patch>`,
which promoting `next` to `main` makes, such as `v2026.12.1`.
It builds each platform's files on that platform's runner, with the tag's
version, which overrides the `0.1.0` in the manifests: the AppImage, the
`deb` and the `rpm` on Linux, the NSIS `.exe` on Windows, the `.dmg` on
macOS (Apple silicon), and the phone's APK. Once all of them are built, it
publishes a GitHub Release named after the tag with them, and with the text
`packaging/release-notes.ts` makes of what `CHANGELOG.md` gained since the
previous tag. Then it commits the release's heading in `CHANGELOG.md` to `next`,
with `packaging/release-heading.ts`; if that fails, the next release adds it. A
failed build, such as `macos` with no Mac free, holds the release back until it
is re-run on its own and passes. The desktop files are
not signed with a certificate; `nib.app` is signed ad hoc, and the `macos` job
fails if that signature does not hold. The APK is signed with nib's release
keystore, alias `nib`, from the `ANDROID_RELEASE_KEYSTORE` (base64) and
`ANDROID_RELEASE_KEYSTORE_PASSWORD` secrets; without them the workflow fails
before building anything. It also fails, before publishing, if
the APK's ID is not `org.dlon.nib`, since installed releases would get no more
updates. That key is not the debug one, but an APK from `apk.yml` or a build
here has the test build's ID, and installs beside a released one.
Started by hand (`gh workflow run release.yml --ref next`), it builds and
signs the same way with the version in `tauri.conf.json`, keeps the files
as the run's artifacts for a week, and creates no release, which checks the
packaging and the keystore secrets before a tag. Its summary page shows the
text the release would have. Agents may change the workflow but never push a
tag.

`.github/workflows/packages.yml` runs after a release is published, and puts
the `deb` and the `rpm` of the last five into an `apt` and a `dnf` repository
on GitHub Pages, at `https://mjukvara.github.io/nib/`.
`packaging/repositories.sh` builds them and signs their metadata with the key
in the `PACKAGES_GPG_KEY` secret. An installed nib trusts that key alone, so
with another one everybody has to add the repository again, and the README,
which gives its fingerprint, has to change. Until the secret is set and Pages
is on, the workflow says so and deploys nothing. `packaging/check.sh` installs
and upgrades nib from such repositories in Debian and Fedora containers, and
sees that tampered metadata is refused. The workflow runs it before it deploys,
and on a pull request that changes either. It upgrades from the second newest
release, so one that does not install keeps the next one out too, until it is
marked as a pre-release, which leaves it out. Marking it starts nothing, so the
workflow then has to be started by hand on `main`. That deploys to users, so
agents never do it, nor mark a release. The `site` job's log names the
algorithm, fingerprint and user ID of the key it signed with. To run the check
here, which needs `podman`:

```sh
packaging/download.sh /tmp/nib-packages
packaging/check.sh /tmp/nib-packages
```

## Watching the vault

The desktop app watches with `notify`. The browser is told over an event
stream from the dev server, which watches the vault a directory at a time:
recursive watching under bun on Linux reports the top level and nothing
below it. Bun also drops some of the events that come within a
millisecond or so of each other, so the names they carry are not all that
moved: the server compares each directory an event came from with how it was.

## When the editor freezes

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

## Traps met already

- `pkill -f vite` matches the shell running it, and kills that instead. Kill
  by pid, and check a port rather than a process name to confirm.
- The editor binds `Alt-Arrow` and `Mod-Shift-Arrow`. A window listener in
  the bubble phase runs after CodeMirror has already acted on them; claim
  such keys in the capture phase.
- A middle click pastes the primary selection into whatever has the focus,
  and Chromium does it after the release, past `auxclick`, even when the
  `mousedown` was claimed. `src/middle.ts` refuses that paste for every
  middle click outside a text field; don't claim it again per element.
- Pointer capture delivers the following `click` to whatever holds the
  capture, not to what was pressed. Capture when a drag begins, not when the
  press does.
