<p align="center">
  <img src="docs/banner.svg" alt="nib: a slim markdown editor for a folder of plain .md files. Desktop and Android.">
</p>

<p align="center">
  <a href="https://github.com/mjukvara/nib/releases/latest"><img src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows%20%7C%20Android-3b6ea5" alt="Platforms: Linux, macOS, Windows, Android"></a>
  <a href="https://github.com/mjukvara/nib/releases/latest"><img src="https://img.shields.io/github/v/release/mjukvara/nib?label=release&color=3f8a55" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-2f6b45" alt="License: GPL-3.0"></a>
</p>

<p align="center">
  <a href="https://github.com/mjukvara/nib/releases"><img src="docs/platforms.svg" width="480" alt="For Linux, macOS, Windows and Android"></a>
</p>

<p align="center">
  <b><a href="https://github.com/mjukvara/nib/releases">Download</a></b> ·
  <b><a href="docs/using.md">Using nib</a></b> ·
  <b><a href="CHANGELOG.md">Changelog</a></b>
</p>

![A note about raised beds in nib: a photo of a bed of lettuce and chives, a checklist and links drawn as they read, with the file tree beside it and two tabs above](docs/desktop.png)

## What it does

<p align="center">
  <img src="docs/typing.gif" width="800" alt="Typing in a note: a heading, an image from the vault that appears once its line is left, a checklist item with bold in it, a link and a tag completed from the vault, then a box ticked">
</p>

<p align="center"><sub>Typing. A line is drawn as it reads the moment the cursor leaves it, an image included, <code>[[</code> and <code>#</code> complete from the vault, and a box is ticked with a click.</sub></p>

| | |
|---|---|
| **Live preview.** Headings, links, checklists, tables, code and images are drawn as they read; the syntax comes back only where the cursor is. | **Linked notes.** `[[A note]]` is completed as it is typed, shows the start of the note on hover, and follows a rename. The notes linking to the one open are listed under the tree. |
| <img src="docs/palette.png" alt="The palette, matching three notes under Kitchen and offering to make a new one"> | <img src="docs/search.png" alt="Searching the vault for garlic, with a line from each note it is in"> |
| **The palette.** `Mod-O` finds a note by a fuzzy match on its path, and makes it if nothing matches. | **Search.** `Mod-Shift-F` searches every note, and a hit opens its note at its line. |
| <img src="docs/preview.png" alt="The pointer resting on a link to the seed list, with the start of that note shown beside it"> | <img src="docs/tags.png" alt="The palette opened from the tag garden, listing the two notes that carry it"> |
| **Hover.** The start of the note a link names, without leaving the one open. | **Tags.** A `#tag` opens the palette on every note that has it, and typing one offers the vault's tags, most used first. |
| <img src="docs/theme-light.png" alt="The sourdough note in the light theme, its steps and a shell one-liner drawn as code"> | <img src="docs/theme-dark.png" alt="The same note in the dark theme"> |
| **Light** and **dark**, whichever the system is set to. | Code blocks are highlighted in both. |

Tabs, a daily note and a file tree that filters as you type are in
[Using nib](docs/using.md), with every key. A note changed in another
program turns up without a reload.

An image is drawn from a file in the vault or from an `https:` address.
In the app, nothing else is loaded from the network.

### On a phone

The same editor and the same vault run on Android. A bar on top of the
keyboard holds the keys a phone lacks: the marks, a link, indent and
outdent, a heading, a list item and a checkbox, a link to an address,
an image, the date and time, undo and redo. Open notes are tiles, as a
phone's browser shows its tabs, and the bar along the top slides away
while a note is scrolled down.

The vault is a real directory, `/sdcard/nib/notes`. nib asks once for
all-files access to reach it, and keeps the notes in its own storage if
refused.

| | | |
|---|---|---|
| <img src="docs/phone.png" alt="The raised beds note on a phone, with its photo of a bed, with buttons for today's note, the palette and search along the top"> | <img src="docs/phone-keybar.png" alt="The note being edited on a phone, with the bar of buttons that sits on top of the keyboard along the bottom"> | <img src="docs/phone-tiles.png" alt="The open note as a tile with the start of its text, and three notes closed lately below it"> |
| The note, with the ways to another along the top. | Typing, with the bar that sits on top of the keyboard. | The open notes as tiles, and the ones closed lately. |

## What it does not do

These are left out on purpose, to keep nib small and the editing
first.

- **Sync.** A vault is an ordinary folder, and tools made for keeping
  folders level do it better. We recommend
  [Syncthing](https://syncthing.net) between the desktop's vault and
  `/sdcard/nib/notes`; nib watches the folder, so a synced change shows
  up in the note without a reload.
- **Rewrite your files.** What is on disk is what was typed. nib never
  reformats list markers or emphasis on save, so other tools can
  share the folder.
- **Plugins.** There is no plugin system. A feature that makes nib heavier
  or slower is not worth having.
- **Templates.** The daily note starts empty. A template is a setting, and
  a vault is no place to keep settings.

## Install

Every release has a file for each platform under
[Releases](https://github.com/mjukvara/nib/releases).

| Platform | |
|---|---|
| Linux | `dnf` or `apt` (see below), an AppImage, `deb` or `rpm`, or `./install.sh` from a clone |
| Windows | `-setup.exe` installer, or the plain `.exe` to run without installing |
| macOS | `.dmg`, for Apple silicon |
| Android | APK |

On Fedora, Debian and Ubuntu, on x86-64, nib can come from a repository of
its own, and is then updated with the rest of the system. On Fedora:

```sh
sudo dnf config-manager addrepo --from-repofile=https://mjukvara.github.io/nib/nib.repo
sudo dnf install nib
```

`dnf` asks whether to trust the key the repository is signed with. Its
fingerprint is `5634F8B5A3FA56CD2B3AE603608280ACDB93081F`.

On Debian and Ubuntu:

```sh
sudo wget -O /etc/apt/sources.list.d/nib.sources https://mjukvara.github.io/nib/nib.sources
sudo apt update
sudo apt install nib
```

Or build it yourself, as [docs/development.md](docs/development.md#installing-from-source)
says for each platform.

The Windows and macOS files are not signed with a certificate, so the system
warns before opening them the first time.

- **Windows.** SmartScreen says "Windows protected your PC", for the
  installer and the plain `.exe` alike. Click *More info*, then *Run
  anyway*. The plain `.exe` needs the WebView2 runtime, which Windows 10
  and 11 carry; the installer fetches it when it is missing. Like the
  installed nib, it keeps what it remembers, such as which vault it
  opened and the tabs, under `%APPDATA%\org.dlon.nib` and `%LOCALAPPDATA%\org.dlon.nib`,
  not beside itself, and it does not update itself.
- **macOS.** Open the `.dmg` and drag nib to Applications. The first time
  nib is opened, macOS says it could not verify that nib is free of
  malware. Click *Done*, open *System Settings* › *Privacy & Security*,
  and click *Open Anyway* next to the line about nib. Or, in a terminal,
  `xattr -dr com.apple.quarantine /Applications/nib.app`. Of a release up
  to v2026.12.4, macOS says instead that nib is damaged, with no *Open
  Anyway*; that command opens it too.
- **Android.** Open the APK on the phone, and allow the app that opened
  it, such as the browser or the file manager, to install apps when asked.

<a href="https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/mjukvara/nib"><img src="docs/obtainium.svg" width="196" align="right" alt="QR code that opens Obtainium with nib's address filled in"></a>

An APK opened this way is not updated. To get each new release on the
phone, install nib with [Obtainium](https://github.com/ImranR98/Obtainium),
which takes it from this page's releases:

1. Install Obtainium, from its own
   [releases](https://github.com/ImranR98/Obtainium/releases) or from
   [F-Droid](https://f-droid.org/packages/dev.imranr.obtainium.fdroid/).
2. Scan the code here with the phone, or open
   [this link](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/mjukvara/nib)
   on it. Obtainium's *Add app* opens with nib's address filled in. Or
   add an app by hand, with `https://github.com/mjukvara/nib` as the
   source URL.
3. Install nib from there, and allow Obtainium to install apps when
   asked. It looks for new releases from then on, and offers each one as
   an update.

<br clear="right">

A build from CI, or one you make yourself, installs beside a release, as
"nib test".

## Building it yourself

nib does not take issues or pull requests for now.

To build your own copy, or change it, follow
[docs/development.md](docs/development.md), and run the checks after a
change:

```sh
bun run check && bun run check:unit && bun run check:vault && bun run check:browser
```

[docs/direction.md](docs/direction.md) says where nib is going and which
decisions are settled.

## License

nib is free software under the GNU General Public License, version 3 or any
later version. The full text is in [LICENSE](LICENSE).
