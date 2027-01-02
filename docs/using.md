# Using nib

How nib behaves, key by key. The [README](../README.md) is the short tour.

## Getting around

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
| `Ctrl-Tab`, `Ctrl-PageDown` | the next tab, and `Ctrl-Shift-Tab` or `Ctrl-PageUp` the previous |
| `Alt-Left`, `Alt-Right` | back and forward, as do `Mod-[`, `Mod-]` and the mouse's side buttons; not on macOS, where `Option-Left` and `Option-Right` move by word |
| `Alt-Shift-Left`, `Alt-Shift-Right` | carry the tab showing along the strip, as do `Mod-Shift-PageUp` and `Mod-Shift-PageDown`, the only pair for it on macOS |
| `Mod-click`, middle click | open a link, a result or a note in the tree in a new tab |
| middle press beside or below the note | scroll it, faster the further the pointer goes from where it was pressed, as Firefox's autoscroll does; let go after moving, or click once and then click again or press `Escape`, to stop. In the text a middle click still pastes |
| `Alt-click`, `Shift-click` in the tree | select notes, to move or delete them together from the menu or drag them into a folder |

`Mod-F` is the editor's own find rather than the browser's, in a browser
too: the editor draws the lines around the viewport and nothing else, so a
match further down the note is not in the page for a browser to find. It
matches the way the vault's search does -- a query in lower case ignores
case, one with a capital in it does not, and a backslash is only a
backslash. On a phone, the button beside search in the path bar opens it,
the one with lines under a glass.

`Mod-D` opens the note for today -- `Daily/2026-09-26.md`, under a folder of
its own so that a note a day does not bury the notes written on purpose, and
named off the local clock so the day either side of midnight is the day you
are in rather than UTC's. It is written the moment it is opened, empty, and
the second press of a day is a way back to it rather than a way to blank it.
There is no template: a template is a setting, and a vault is no place to
keep settings. The calendar button at the right end of the path bar opens
it too, on the desktop as on a phone.

Once something is typed, the `Mod-O` palette lists the folders it matches
too, as `folder/`. Picking one opens the tree at it, as the path bar's
folders do, and leaves the palette open with what was typed, so the note
being looked for can still be picked from there.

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

A markdown link to a note, such as `[seeds](../Garden/Seed%20list.md)`, counts
from the folder of the note it is written in, as an image's path does, or from
the top of the vault with a leading `/`. Moving or renaming either note leaves
such a link as it was.

An image pasted into a note is saved as a file beside it, named by the date and
time, such as `2026-12-31-155305.png`, and the note gets the `![](…)` that shows
it. Where what was copied has text too, as a spreadsheet's cells do, the text is
pasted. On Linux, an image copied in a web browser can come as its address alone:
the note then links to it on the web, and the status line says so. Undoing the
paste, or deleting or moving the note, leaves the file where it is. On the phone,
*Paste* in the menu of a long press takes an image, always as a PNG. Android's
keyboards cannot put one in themselves, such as from their own list of what was
copied.

On the phone, the picture button over the keyboard puts in an image that is there
already, such as a photo. Android's own picker opens, and the image picked is copied
beside the note as it is, under its own name without what a link or a file name
cannot hold. When a file there has the name, the new one gets a number, as in
`IMG_1 2.jpg`. The link goes in at the cursor, with the name as its text. A kind of
image that nib cannot show, such as HEIC, is refused.

*Insert image…* in the `Mod-O` palette does the same on every platform, once a part
of its name is typed, such as "image". Notes and folders with that in their names
come first. On the desktop it opens the system's file dialog, and an image picked
from inside the vault is linked to where it is rather than copied.

The `[[links]]` to a note that is renamed or moved follow it. They name it by its
title, or by its path when another note has the same title.

A folder's menu, a right click or a long press on it, renames it in place.
Its notes go with it, and so do their tabs and the links that name them by
path; a link by title alone still finds them. A name already taken is
refused. Dragging a folder onto another moves it there, and onto the space
below the tree to the vault's root, with the same following along; it
cannot go into itself or a folder inside it. The menu also deletes a folder,
after asking, with everything in it: images and other files too, not only notes.

A note or folder cannot be given a name that starts with a dot, nor a folder
the name `node_modules`: nib leaves those out of the tree, search and links.
One that is there already can be opened by a link, edited, and given another name.

Nor can a note or folder be given a name that a `[[link]]` cannot hold, such as
`a|b`, `a]] b` or `a [b`, or one that ends in a `\`. Brackets in pairs, as in
`a [b]`, are fine, unless the name ends in two of them, as in `a [[b]]`.

A link with a label in a table is written `[[Note\|label]]`, as a plain `|` would
end the cell. It leads to `Note`, and keeps the `\` when that is renamed.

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
taken from `CHANGELOG.md`: what is new, then fixes, then smaller changes.
`Escape` or "Close" puts it away, and ticking "Never show the changelog
again" first stops it for good. A first install shows nothing.

## The vault

The desktop app opens the last vault it was pointed at; the open folder at
the end of the buttons above the tree picks another directory, as does
"Open another vault…" in the menu on the tree's empty space. Failing that it reads
`NIB_VAULT`, and failing that `~/nib/notes` -- or `~/md/notes` if that is
where the vault still is, since this was called `md` until recently. External links open in the system
browser; the window is only ever the editor. Right clicking a note in the
tree can show it in the file manager, which a browser has no equivalent of.

What was just typed is saved in the old vault before another opens, with
another try at any save that failed before. If it still cannot be saved, nib
asks whether to open the other vault anyway, which loses it. Notes still being
deleted, moved or renamed are finished with first too, as they are before the
window closes, and a name being typed in the title is given to the note. A
question, menu or palette still open is closed, with nothing done. From then
until a note of the new vault is shown, the note takes no typing and the
shortcuts do nothing. The button stays in reach, for a vault that turns out too
big to wait for, or that cannot be read.

As nib starts, the editor takes no typing until a note is shown either, nor
once the note showing was closed or deleted, until the next one is shown. If the
vault or the note cannot be read, the status line says so. The shortcuts, the
tabs and the tree work meanwhile.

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
saying so in the status line. The notes written meanwhile move with it. One
whose name is taken in `/sdcard/nib/notes` by a different note gets a number
after its name. Shared storage refuses some characters in names, such as `?`
and `:`, and each becomes `_`; links to such a note are left as they were. What
is not saved yet is saved first. If that fails, the vault stays where it is,
and the app tries again the next time it comes back to the front. A name being
typed in the title is given to the note first too. During the move nib takes no
typing or taps, and a note asked for from the home screen is not made: ask
again once the status line says that the vault moved.

The same button is there on a phone too, and browses the filesystem in the app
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

A note with Windows line endings keeps them when nib saves it. One with both
kinds gets the kind it has more of. New notes, copies included, get plain ones.

A note is saved on its own half a second after typing stops. `Mod-R` or
`F5` reloads once that save is written, and asks about a clash first if
there is one. A name being typed in the title is given to the note first. The
note takes no typing from the key until the page is back. A reload from a
browser's own button cannot wait: the save is sent as the page goes, up to the
64 kB a browser lets through, and a clash then goes unasked.

Closing the app's window saves first too, with another try at any save that
failed before, and the window goes once that is done. If a save fails, it stays
open and the status line says why. It also waits for changes to the vault still
under way, such as notes being created, copied, deleted, moved or renamed, and
stays open when one of them fails. Asking it to close again, 2 to 15 seconds
after the first time, closes it without waiting any longer, and what was not
saved by then is lost.
