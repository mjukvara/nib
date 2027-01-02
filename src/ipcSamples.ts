import type { Commands, Events } from "./backend"

/**
 * Calls the page makes of the desktop shell, and what comes back.
 *
 * Nothing loads this. It is where the two sides, which no compiler sees
 * together, are held to the same shapes. `bun run check` checks it against
 * the types in `backend.ts`, and the shell's `cargo test` makes each call
 * for real and compares the answer. A field, argument or command renamed on
 * one side alone fails one of the two.
 *
 * So the value has to be JSON as well as TypeScript. Each call meets a vault
 * at `<dir>/vault` that holds `note.md`, with the text "see [[other]] #tag",
 * and an empty `folder`, and has `<dir>/picked.png` beside it. `<stamp>` stands for any stamp in an answer.
 *
 * An argument that may be null needs a call whose answer differs from the one
 * null gives. The shell takes one it does not know the name of as null, and
 * does not refuse the call.
 */

/** What a command answers with, over a transport that has only JSON. */
type Answer<T> = [T] extends [void] ? null : T

type Call<Command extends (...args: never) => unknown> = (Parameters<Command> extends [infer Args]
  ? { args: Args }
  : { args?: never }) &
  ({ returns: Answer<ReturnType<Command>> } | { throws: string })

interface Samples {
  commands: { [C in keyof Commands]: Call<Commands[C]>[] }
  events: { [E in keyof Events]: Events[E][] }
}

export const samples = {
  "commands": {
    "list_index": [{ "returns": { "notes": ["note.md"], "folders": ["folder"] } }],
    "read_note": [
      { "args": { "path": "note.md" }, "returns": { "text": "see [[other]] #tag", "stamp": "<stamp>" } },
      { "args": { "path": "new.md" }, "returns": { "text": null, "stamp": null } },
      { "args": { "path": ".new.md" }, "throws": "nib does not list names that start with a dot, such as .new.md" }
    ],
    "write_note": [
      { "args": { "path": "new.md", "text": "a", "expected": null, "check": true }, "returns": "<stamp>" },
      { "args": { "path": "note.md", "text": "a", "expected": null, "check": false }, "returns": "<stamp>" },
      {
        "args": { "path": "note.md", "text": "a", "expected": "1-stale", "check": true },
        "throws": "changed on disk since it was opened: note.md"
      },
      {
        "args": { "path": "new.md", "text": "a", "expected": "1-stale", "check": true },
        "throws": "changed on disk since it was opened: new.md"
      }
    ],
    "free_image_path": [
      { "args": { "path": "folder/a.png" }, "returns": "folder/a.png" },
      { "args": { "path": "a.heic" }, "throws": "nib cannot show this kind of image: a.heic" }
    ],
    "add_image": [
      { "args": { "path": "folder/a.png", "data": "iVBORw==" }, "returns": null },
      { "args": { "path": "a.png", "data": "not base64" }, "throws": "the image did not arrive whole" },
      { "args": { "path": "a.sh", "data": "iVBORw==" }, "throws": "nib cannot show this kind of image: a.sh" }
    ],
    "picked_image": [
      { "args": { "path": "<dir>/picked.png" }, "returns": { "name": "picked.png", "inside": null } },
      { "args": { "path": "<dir>/vault/folder/a.png" }, "returns": { "name": "a.png", "inside": "folder/a.png" } },
      { "args": { "path": "<dir>/a.heic" }, "throws": "nib cannot show this kind of image: a.heic" }
    ],
    "copy_image": [
      { "args": { "from": "<dir>/picked.png", "path": "folder/a.png" }, "returns": null },
      { "args": { "from": "<dir>/vault/note.md", "path": "a.png" }, "throws": "nib cannot show this kind of image: note.md" }
    ],
    "rename_note": [{ "args": { "from": "note.md", "to": "new.md" }, "returns": null }],
    "rename_folder": [{ "args": { "from": "folder", "to": "new" }, "returns": null }],
    "delete_note": [{ "args": { "path": "note.md" }, "returns": null }],
    "reveal_note": [{ "args": { "path": "../out.md" }, "throws": "not a note in this vault: ../out.md" }],
    "open_url": [
      { "args": { "url": "file:///a" }, "throws": "not opening file:///a: only web and mail links open from a note" }
    ],
    "list_folders": [{ "returns": ["folder"] }],
    "create_folder": [
      { "args": { "path": "new" }, "returns": null },
      { "args": { "path": "node_modules" }, "throws": "nib does not list what is called node_modules" }
    ],
    "delete_folder": [{ "args": { "path": "folder" }, "returns": null }],
    "search_notes": [
      { "args": { "query": "see" }, "returns": [{ "path": "note.md", "line": 1, "text": "see [[other]] #tag" }] }
    ],
    "note_links": [
      {
        "args": { "paths": ["note.md"] },
        "returns": { "links": { "note.md": ["other"] }, "tags": { "note.md": ["tag"] } }
      }
    ],
    "current_vault": [{ "returns": "<dir>/vault" }],
    "browse_folders": [
      {
        "args": { "path": null },
        "returns": {
          "path": "<dir>/vault",
          "parent": "<dir>",
          "folders": [{ "name": "folder", "path": "<dir>/vault/folder" }],
          "writable": true
        }
      },
      {
        "args": { "path": "<dir>/vault/folder" },
        "returns": { "path": "<dir>/vault/folder", "parent": "<dir>/vault", "folders": [], "writable": true }
      }
    ],
    "set_vault": [{ "args": { "path": "<dir>/vault/folder" }, "returns": "<dir>/vault/folder" }],
    "shared_vault_waits": [{ "returns": false }],
    "adopt_shared_vault": [{ "returns": null }]
  },
  "events": {
    "vault-changed": [["note.md"], null]
  }
} satisfies Samples
