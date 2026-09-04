# md

A slim markdown editor. Live preview: markdown syntax is hidden while the
cursor is elsewhere and comes back the moment it reaches the text.

The roadmap is `notes/TODO.md`, which is also the note the editor opens by
default and the file the browser checks are run against.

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

Tauri links against the system webview, which has to be installed first.
On Fedora:

```sh
sudo dnf install webkit2gtk4.1-devel libsoup3-devel gtk3-devel \
                 librsvg2-devel openssl-devel
```

Debian and Ubuntu want `libwebkit2gtk-4.1-dev`, `libsoup-3.0-dev`,
`libgtk-3-dev`, `librsvg2-dev` and `libssl-dev`. Without them `cargo` fails
at `pkg-config`, before compiling anything.

The desktop build reads `MD_VAULT` if it is set, and `~/md/notes` otherwise.
External links open in the system browser; the window is only ever the
editor.

## Layout

| | |
|---|---|
| `src/` | the editor: live preview, links, palette, sidebar, search |
| `server/vault.ts` | the vault over HTTP, for the browser |
| `src-tauri/vault/` | the vault in Rust, for the desktop app |
| `src-tauri/` | the desktop shell |
| `test/browser.ts` | checks that need real layout |

`src-tauri/vault` deliberately has no dependencies and no Tauri: it holds the
part worth testing, and it can be tested without the system libraries above.

## Checks

```sh
bun run check          # types
bun run check:vault    # the Rust vault
bun run check:browser  # against a running dev server
```
