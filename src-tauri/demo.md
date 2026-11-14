# Welcome to nib

This note is here because the vault was empty. It is a note like any other:
edit it, rename it, delete it. Delete every note and it comes back.

Markdown is hidden while the cursor is elsewhere and comes back the moment
the cursor reaches it. Put the cursor in this **bold**, this *emphasis*,
this ~~strikethrough~~ or this `code` and watch the marks appear.

## Lists

- A bullet, and Tab nests the one below it
- [ ] A task, drawn as a checkbox -- tap it
- [x] One already done

1. Ordered lists renumber themselves
2. Add one in the middle and see

## A table

Put the cursor in it to edit the source; move away and it draws again.

| element | drawn as | reveals on |
|---------|----------|-----------:|
| **bold** | inline mark | touch |
| `[ ]` | a checkbox | touch |
| this table | a block | cursor inside |

## Code

```ts
export function touchesSelection(state: EditorState, from: number, to: number) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from)
}
```

## Links

A [[wiki link]] that points nowhere yet: follow it and the note is created
when you first type in it. `[[` on its own offers what the vault already
has, and a link can carry [[Welcome to nib|its own text]] -- that one points
here. Rename a note and the links to it follow. An
[ordinary link](https://codemirror.net) opens in the browser.
A #tag is a link too: follow it to every note that has it.

An image, small enough to live in this file:

![a nib](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MCIgaGVpZ2h0PSI4MCIgdmlld0JveD0iMCAwIDgwIDgwIj48cGF0aCBkPSJNMTQgNjYgTDQ4IDE0IEw2NiAzMiBaIiBmaWxsPSJub25lIiBzdHJva2U9IiM5NDdiNTMiIHN0cm9rZS13aWR0aD0iMyIvPjxjaXJjbGUgY3g9IjQ0IiBjeT0iMzYiIHI9IjQiIGZpbGw9IiM5NDdiNTMiLz48L3N2Zz4=)

---

## Getting around

- `Mod-O` opens a note by a few letters of its path, and makes it if
  nothing matches. `Mod-Enter` there opens it in a new tab.
- `Mod-N` writes a new note beside this one, and `Mod-D` opens today's,
  under `Daily/`.
- `Mod-F` finds in this note, `Mod-Shift-F` searches every note.
- `Mod-Shift-B` shows the tree, with a filter above it and, below it, the
  notes that link to the one open. `Mod-click` and `Shift-click` select
  notes there, to move or delete them together.
- `Mod-click` on a link opens it in a tab of its own; `Ctrl-Tab` goes
  through the tabs and `Mod-W` closes one. `Alt-Left` goes back.
- `Mod-+` and `Mod--` zoom, `Mod-0` goes back to full size.
- A note changed in another program turns up without a reload.

On a phone there is no `Mod`: the button at the top left is the tree, the
buttons along the top stand in for the keys, and the path along the top
says where this note lives.
