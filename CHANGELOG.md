# Changelog

What changed in nib, newest first, under the day the change was made. A
change adds its line here in the same commit, so the file on a branch
describes what is on that branch, and a change dropped from it takes its
line along. A day lists what is new first, then fixes, then smaller changes,
the last two under headings of their own. Days up to v2026.12.5 have no heading
for fixes, and list them with what was new.

Each release has a heading with its tag and date, above the days of the changes
it brought. `release.yml` adds it on `next` once the release is published, so
what is above the newest one is in no release yet. A day whose changes went into
two releases is under both.

## 2027-01-02

- A photo or another image on the phone can be put into a note, with the new button for it
  over the keyboard. Android's own picker opens, and the image is copied beside the note
  under its own name, such as `IMG_20270101_120000.jpg`, with a number when that is taken.
- An image file can be put into a note on the desktop, with *Insert image…* in the `Mod-O`
  palette: type "image" to find it. The image is copied beside the note under its own name,
  or linked to where it is when it is in the vault already. The palette on the phone has it
  too.

## 2026-12-31

- An image can be pasted into a note on the desktop. It is saved beside the note, named by
  the date and time, such as `2026-12-31-155305.png`, and drawn once the cursor leaves its
  line. On Linux, an image copied in a web browser can come as its address alone, and is
  then linked to there and not saved.
- An image can be pasted into a note on the phone too, with *Paste* in the menu of a long
  press. It is saved beside the note as a PNG.

### Fixes

- A markdown link such as `[x](Pantry.md)` opens the note beside the one it is in, as
  other editors do. It was looked for at the top of the vault, so an empty note opened
  instead. `/Pantry.md` is the one at the top. Links with `%20`, `<…>` or a `#heading`
  work too.
- A name that a `[[link]]` cannot hold, such as "a|b" or "a]] b", is refused for a note
  or folder, and the status line says why. Renaming a note to one broke every link to it.
- A link to a note with brackets at the end of its name, such as `[[a [b]]]`, leads to
  that note. It was read as one to "a [b".
- Tab and Shift-Tab in a list indented with tabs, as Obsidian and others write them,
  move an item one level and keep the tabs. Tab left the item at its level, with a mix
  of tabs and spaces before it, and Shift-Tab could take it out two levels.
- Moving an item of a bullet list in or out leaves the numbers of a numbered list right
  below it as they are. They were counted on from the bullets, so "1." could become "3.".
- A note with Windows line endings keeps them when it is edited. The first letter typed
  changed every line of the file, as Git or a sync sees it.
- Another program making a note with Windows line endings shorter no longer risks its
  change. The old text could stay on screen, and typing then wrote it over the new one
  without asking.
- An empty cell in a table keeps its place. It was left out, so the cells after it were
  drawn one column too far left, under the wrong heading. A click in a cell, empty or
  not, now always puts the cursor in that cell.
- A table written without a `|` at the ends of its lines has its columns aligned as its
  row of dashes says.
- An address in a table, such as `https://example.org`, is shown, as a link. The cell
  looked empty until the cursor was in the table.
- A link whose text is an address, such as `[https://a.org](https://b.org)`, shows that
  text and opens the address it leads to. It was not shown at all.
- A link with a label in a table, written `[[Note\|label]]` as Obsidian does, leads to
  the note and follows it when it is renamed. It was read as one to "Note\".

## 2026-12-30

### Fixes

- The question before a folder is deleted says that everything in it goes, not only
  its notes. A folder of images was asked about as if it were empty.
- A name that starts with a dot, such as ".env notes" or "...later", is refused for a
  note or folder, and the status line says why. It was given, and the note was then
  missing from the tree, search and links, as if it had been deleted.
- Find and replace in a note take a backslash as it is typed. Finding `C:\new` or
  `\theta` said "no matches" in a note that had it, and replacing with `C:\new` put a
  line break in the note.

### Smaller changes

- Find in a note tells capitals from small letters when a letter such as Ö or Å is the
  capital typed, as search in all notes does.

## 2026-12-29

### Fixes

- A note opened right after another was deleted stays open. nib could switch to a
  third note a moment later, and what was being typed went into that one.

### Smaller changes

- A title corrected before nib is done giving the note the first one is now kept. It
  was refused, and had to be typed again.
- A note or folder can be renamed by changing only capitals, as from "todo" to
  "Todo", on a phone, a Mac and Windows too. It was refused as taken there.
- This file has a heading for each release, above the changes it brought, and the
  page of a release on GitHub links to its own.
- The list of what changed after an update, and the page of a release on GitHub,
  give what is new first, then fixes. The list in nib is no longer split by day.

## 2026-12-28

### Fixes

- Renaming or moving a note no longer makes the links to it lead to another note
  that has the same name. Such a link now gets the note's path, as in
  `[[Projects/Home]]`, and still just its name when no other note has it.

### Smaller changes

- A note or folder made in a folder that is still being deleted no longer goes
  with it. It is made once the delete is done, and the new note stays open.
- A note or folder made in a folder that is still being renamed or moved is made
  in the folder's new place. It could bring the old folder back.
- A note or folder moved into a folder that is still being renamed or moved goes to
  the folder's new place too, instead of bringing the old folder back.
- A note or folder can be renamed or moved out of a folder that is still being
  renamed or moved, once that is done. It was refused as not found, or the links
  to it by path were left with the old one.
- Links stay right when several notes or folders are renamed or moved in quick
  succession. Each is now done, links included, before the next.
- Notes moved out of a folder just before that is deleted are out of it by then. If
  the move had to wait, they could be deleted with the folder.

## 2026-12-27

### Smaller changes

- Deleting a folder no longer leaves a note open that was renamed in it a moment
  ago, where typing brought the note and the folder back. A note that comes into
  the folder after the question, such as by a move still under way, is no longer
  deleted with it unasked: the folder then stays, and the status line says why.
- In Chromium on a desktop, Enter right after opening a note halfway through a word
  composed with an input method no longer breaks the line twice, and continues a list.

## 2026-12-26

### Smaller changes

- Typing right after *Load theirs* no longer goes into the text being given up,
  where it was lost when the note was read. The note takes no typing until the
  text from disk shows, a moment later.
- What is typed after F5 or Ctrl-R no longer goes into a page that is about to
  go, where it was lost. The note takes no typing from the key until the page is
  back. A name being typed in the title is given to the note first, and links
  still being updated after a rename are waited for.
- F5 right after deleting the note you were in no longer shows it again, empty,
  when the page is slow to load.
- Typing in a note while another one is given its name is no longer lost. That
  could happen in a note not made yet, or one that another program had just
  removed. The note takes no typing until the rename is done or refused.
- Renaming or moving a folder takes along a note in it that was itself renamed,
  moved there or made a moment ago. nib went on writing such a note in the old
  folder, so that typing in it asked whose text to keep, and keeping yours left
  a second copy there.

## 2026-12-25

### Smaller changes

- Duplicating a note that was renamed a moment ago makes the copy also when that
  has to wait for a slow save. nib could say that the old name "is not there any
  more", and make none. Whatever is picked in a note's menu now also finds the
  note when it is renamed while the menu, the question before a delete or the
  list of folders is open.
- F5 right after deleting the note you were in shows the note you had open
  before it. It could show an empty note by the deleted one's name, and typing
  there made that note anew.
- What another program writes to a note while nib is refused a new name for it, or
  for its folder, shows. The note kept its old text on screen until it changed
  again, and typing in it asked whose text to keep.

## 2026-12-24

### Fixes

- A note opened again while it is still being renamed or moved shows its text. On
  a slow disk it could show empty, and if you typed there and answered *Keep
  mine*, all that was in the note was replaced. Going back to a note just renamed
  shows it under its new name too.
- Going back or forward to a note that was renamed or moved since shows that
  note. A while after the rename, it showed an empty note by the old name, and
  typing there made a second note.

### Smaller changes

- Typing right after closing a tab no longer goes into the text of the note just
  closed, where it was saved nowhere. The editor takes no typing until the next
  note shows, a moment later.
- Undo after renaming a note takes back a link to it that you had typed as a
  whole. The new name stayed behind as loose text. A link you had taken out
  before the rename comes back with the new name, not the old one.
- Duplicating a note while it is still being renamed copies its text. The copy
  could come out empty. A copy also no longer replaces a note that another
  program has just made under the name the copy would get.
- A click on a tab, or on its close button, works right after changing the note's
  name in the title. The click renamed the note and did nothing else.
- A note that another program writes to just as you open it shows what was
  written. It could show the text from before, and typing there then asked whose
  text to keep.

## 2026-12-22

- On Fedora, Debian and Ubuntu, nib can be installed with `dnf` or `apt`, and is
  then updated with the rest of the system. The README's *Install* section has
  the commands.

### Smaller changes

- What you type in a note while nib updates the links in it, after another note
  or a folder is renamed, is kept. A save that landed just then was written over,
  and the text went from the editor too. A note in another tab also keeps its
  undo when a link in it is updated.
- When the links to a renamed note or folder could not be updated, nib keeps
  saying so. The new name took the place of that message at once.

# v2026.12.5 (2026-12-22)

## 2026-12-22

- What you type in a note while it is being renamed or moved stays in that
  note. Finding the links to it can take seconds, and what was typed meanwhile
  was saved under the old name: nib asked whose text to keep, or left a second
  note under that name. The same went for a note in a folder being renamed. A
  note typed in while it is being deleted no longer asks either.
- A note moved or renamed to the name of an empty one you have open, such as
  one opened from a link to a note that was not there, shows its own text. The
  empty one stayed on screen, and typing in it wrote over the note you moved.

### Smaller changes

- Today's note opens when asked for again just after it was made. Until nib had
  read the whole vault again, the second press gave an error, "changed on disk
  since it was opened". The same went for any note just made, here or by another
  program, and asked for as a new one.
- Going back to a note before the next one has been read shows what another
  program changed in it meanwhile. It showed the text from before.
- A note just renamed, deleted or made no longer goes back to how it was in the
  tree when nib had been slow to read the vault. An older read that came in late
  replaced a newer one, and the old name then opened an empty note.

## 2026-12-21

- Another note opens without waiting for what you typed in the last one to be
  saved. With a busy disk, or a phone's storage, a save can take seconds, and
  switching notes waited for it. What you type in the next note is saved after
  it, and each note keeps its own text.
- A new note, and today's on the first press of the day, opens as soon as it is
  written, without waiting for nib to read the whole vault again. With a busy
  disk that took seconds; on a phone it always could. The note shows in the
  tree, and links to it as found, a moment later.
- On Android, nib takes no typing or taps while it moves the notes to shared
  storage, which it does once, when it is first given access to all files. What
  was typed, renamed or deleted just then could end up in another note, which
  had the note's name there already. A note asked for from the home screen
  meanwhile is not made, and has to be asked for again.
- On Android, notes with a `?`, a `:` or the like in their name, or in their
  folder's, now move to shared storage with the others, with `_` in its place.
  Shared storage refuses such names, so the notes stayed in the app's own
  storage, out of sight. Those left there move the next time nib starts.
- A click no longer lands some rows above or below where it was pressed after a
  turn of the wheel. The note could be drawn a few rows from where it really
  was, and stayed so until the next turn. Seen on Linux, where the note is now
  put right as soon as the wheel has come to rest; a Mac may have had the same.
- The cursor no longer goes behind the bars at the top of the window when it is
  taken up a note, such as with the up arrow, Page Up or Ctrl-Home. The note
  scrolled only until the line was at the window's edge, which the tabs and the
  note's path cover.

### Smaller changes

- Closing the window while a change to the vault is under way, such as notes
  being deleted, moved or renamed, stays open when that change fails, so its
  error is seen. Asked again, it closes.
- On Android, what is typed just after "Keep mine", for a note that was changed
  somewhere else, goes where the cursor was. The letters could land at the start
  of the note. The same went for the button that shows and hides the tree, on a
  tablet or a phone held sideways.
- On Android, going to the top of a note with the keyboard up no longer moves
  the whole window down by the height of the status bar, and the bar of typing
  keys stays put when the note is scrolled after it.

## 2026-12-20

- When another vault cannot be read, the note of the old one takes no typing
  any more, as it was saved nowhere. The status line says what went wrong, and
  another vault, or another note in the tree, can be opened instead.
- When nib starts and cannot read the vault, or the note it starts with, the
  empty editor takes no typing any more, as it was saved nowhere. The status
  line says what went wrong.
- A note that was closed or deleted takes no typing any more while the next one
  is read, or when that one cannot be read. Its text stayed in the editor, and
  what was typed there was saved nowhere.
- Opening another vault while notes are being deleted, moved or renamed waits
  until that is done. The rest of it was done in the new vault, where a note of
  the same name could be deleted. Closing the window waits for it too.
- Opening another vault closes a question, menu or palette that is still open,
  with nothing done. A "Delete?" asked about a note of the old vault could
  delete the new one's note of the same name. A name being typed in the title
  renames the note in the old vault, where it could rename the new one's.

### Smaller changes

- The page of each release on GitHub lists its important changes, where it only
  linked to this file.
- After opening another vault, the status line keeps saying which vault is now
  open, where the note's name could cover it.

## 2026-12-18

- A nib downloaded for macOS should no longer be called damaged. The app is now
  signed, though not with an Apple certificate, so the first time it is opened
  macOS still says it could not verify nib, and *Open Anyway* in *System
  Settings* opens it.

# v2026.12.4 (2026-12-18)

## 2026-12-18

- A tap on a tag or a link follows it whenever the note is not being typed in.
  On a phone, one at the very start of a note just opened, or one the cursor
  was left at before the keyboard went down, put the cursor in it and raised
  the keyboard instead. While typing, a tap on the one the cursor is at still
  puts the cursor in it, to edit it.

## 2026-12-17

- Find in the note can be read in dark mode: its bar was near white, with light
  text in it. In both modes the bar is the note's own colour now, its count and
  buttons stand out more, and matches are in the selection's blue, not yellow
  and orange.
- While another vault opens, the note takes no typing until one of the new
  vault is shown, and the status line says what is being opened. What was typed
  in that moment could end up in the new vault, or be lost.
- On Android, what could not be saved, or was typed just before, is no longer
  lost or asked about when the notes move to `/sdcard/nib/notes`. nib saves it
  first, and the notes stay where they are until it can.
- Opening another vault saves what you just typed first, in the vault you typed
  it in. It could go to the new vault instead, or be lost if a save had failed.
  If it cannot be saved, nib asks before it leaves the vault.
- Closing the desktop app saves what you just typed first. What was typed in
  the last half second, or while a save was still under way, was lost. If the
  save fails, the window stays open and says so; closing it again a few seconds
  later closes it anyway.
- The list of tags you get while typing one comes up also far down a long note
  just opened, or on a slow machine, such as a phone. It stayed away until the
  next letter, and one already showing could close.
- Bold, italic and the other marks come off again, and Mod-Enter follows a
  link, also far down a long note just opened, or on a slow machine. `Mod-B` in
  bold text put more asterisks in, and `Mod-Enter` added a line.
- One Ctrl-X cuts one line with WebKitGTK 2.54 on a slow or busy machine too.
  When nib took more than half a second over the first cut, the line after
  went with it.
- A tap or click on a tag in the list you get while typing one picks it right
  after a letter too. For a moment after each letter it did nothing, longer in a
  long note just opened.

## 2026-12-16

- On Android, notes written before nib was given all-files access move to
  `/sdcard/nib/notes` once it is. They stayed in the app's own storage, where
  nib no longer showed them and uninstalling deletes them. Notes left there
  earlier move the next time nib starts, if `/sdcard/nib/notes` is the vault
  it opens.
- A note you left scrolled away from its cursor opens at the lines you were
  reading, also after going to another note and back. In a long note whose
  lines wrap, or with images, it opened at another part.
- A note opened where you left it stays there when an image above what you see
  loads late. The image pushed the text and the cursor down, and often out of
  the window.
- The cursor stays in sight when an image above it loads after you jump to it,
  such as with Ctrl-End or from a search hit. The image pushed it down, and
  often out of the window. Once you scroll, click or press another key, the
  note stays where you put it.
- Find opened while a note is still opening goes on in that note, with what
  you typed. It closed when the note arrived, and the rest of what you typed
  went into the note. And Rename in the tree's menu leaves you where you are
  if you go to another field before the note is there.
- A title being edited renames the note it belongs to, also when another note
  is opened before you are done. It gave its name to the note just opened. And
  the title and the tree's filter keep the keyboard when you go to them while
  a note is still opening, where the rest of what you typed went into the note.
  A title you are editing stays above the new note until you leave it.
  Rename in the tree's menu waits for a note still opening, too.
- On macOS, nib's shortcuts are on Cmd alone, and Ctrl with a letter is left
  to the system's own editing keys. Ctrl-D deleted a character and then opened
  today's note as well, and Ctrl-B, F, H, N and O did two things too. The tabs
  stay on Ctrl-Tab.
- Enter in a list, a checklist or a quote goes on with it also far down a long
  note just opened, or on a slow machine. Now and then it only broke the line.
  Backspace right after a list or quote mark takes the whole mark there, too,
  not one character of it.
- A question or search opened while a note is still opening keeps the
  keyboard. The note took it once it was there, and the name you were typing
  for a new note went into its text. Dismissing a question, such as the one
  for a new note or the one before deleting, now puts the cursor back in the
  note.
- Back and forward stay in the vault that is open. After switching vaults
  they went on to the notes of the vault before, opened as empty notes in the
  new one. Each switch now starts the history again.
- The list of notes and tags offered while you type a link or a tag can be
  read in dark mode. It has nib's own colours now, in light mode too.
- On a phone, the bar along the top comes back whenever the note is at its
  top. After scrolling down it could stay away, with nothing left to scroll,
  when most of the note was deleted or a search went to its first lines.

## 2026-12-15

- Typing on while another note opens no longer loses text. What you typed
  could be lost, and the note being opened could be written over with the text
  of the one before it. It is now saved to the note you typed it in.
- When you open two notes in quick succession, the last one is the one that
  shows, also when the first takes longer to read.
- On Android, an Enter is no longer lost when nib updates the editor at that
  moment, as it does just after a save.
- Typing on while a save is slow to finish, as on a phone's storage, no
  longer asks whether to keep your change or the one on disk when both are
  yours. One save waits for the one before it.
- nib no longer now and then stays at "loading…" when it starts, until it
  is closed and opened again. Seen on Android.

## 2026-12-14

- On Android, the bar with bold and the rest goes with the keyboard: back
  puts both away, and a tap into the note brings both back. It used to stay
  at the bottom of the screen while the note kept the cursor.

# v2026.12.3 (2026-12-14)

## 2026-12-14

- On Android, find in the note stays below the status bar when the note is
  scrolled down, where it can be read and closed. It used to slide up under
  the clock, its ✕ out of reach.

## 2026-12-13

- On Android, back closes what is open first, as Escape does: search, the
  palette, a menu or question, find in the note, and the tree's drawer.
  Only with nothing open does it go back to the note before, or leave nib.
  It used to change the note behind an open panel, or close nib.
- On a touch screen, search, the open-note palette and the pickers built on
  it, such as moving a note or a tag's notes, have a ✕ that closes them. A phone has no Escape, and with the keyboard up and a list of hits
  there was little outside the panel to tap, so search could not be left.

## 2026-12-12

- On Android, the bar of typing keys keeps up with the finger while the
  note is swiped with the keyboard up, instead of trailing it a little.

# v2026.12.2 (2026-12-12)

## 2026-12-12

- The start of a note shown while a link is hovered is in the note's font,
  rather than the browser's default serif.
- A release has a plain `.exe` for Windows beside the installer, which runs
  nib without installing it. It needs the WebView2 runtime that Windows 10
  and 11 carry, and keeps what it remembers where the installed nib does.
- On Android, a test build, from CI or made by hand, installs beside a
  released nib instead of having to replace it. It is called "nib test" and
  its icon says TEST. Its settings, tabs and all-files access are its own,
  but with that access both apps open the same notes. A test build from
  before this still has to be uninstalled once to install a release.
- `Mod-I` makes only what is selected italic, or with nothing selected
  starts italics at the cursor. It took the whole paragraph.
- On Android, the bar of typing keys stays on the keyboard while the note
  scrolls. Scrolling down took it up the screen with the text, by as much as
  the keyboard's height.

# v2026.12.1 (2026-12-12)

## 2026-12-12

- The installed desktop app has the webview's inspector, on `Ctrl-Shift-I`,
  or `Cmd-Option-I` on macOS, so that a bug can be looked into where it
  shows up. The phone's app does not.
- nib can be installed on Android with Obtainium, which then offers each new
  release as an update. The README's *Install* section says how, and has a QR
  code that opens Obtainium on the phone with nib's address filled in.

## 2026-12-11

- Moving or renaming a note or a folder keeps the tabs of its notes. A tab
  behind the one showing could close when nib read the vault again during
  the move.

# v2026.12.0 (2026-12-11)

## 2026-12-11

- A release has a file for every platform: an AppImage, a `deb` and an
  `rpm` for Linux, an `.exe` installer for Windows, a `.dmg` for Apple
  silicon Macs, and the APK for Android. The README's *Install* section lists
  them, and says how to open the unsigned ones on Windows and macOS the first
  time.
- A click puts the cursor on the line it was pressed on. When the click
  brought back hidden markup above the pointer, such as a code block's fence
  line, the slight move of a hand during the click could select up to the
  line that had moved under the pointer instead. The pointer now has to move
  more than 5 pixels before a press selects.

## 2026-12-10

- `Mod-[` and `Mod-]` only go back and forward through the notes. In a note,
  they also dedented or indented the line the cursor was on, such as a nested
  list item; `Tab` and `Shift-Tab` do that.

## 2026-12-09

- On macOS, the tooltips that name a key say `Cmd` where they said `Mod`,
  such as "Today's note (Cmd-D)".
- On macOS, `Option-Left` and `Option-Right` move by word, and with `Shift`
  select by word, as everywhere else there. nib took them for going back
  and forward through the notes and for moving tabs; going back and forward
  is `Cmd-[` and `Cmd-]` there. `Mod-Shift-PageUp` and `Mod-Shift-PageDown`
  carry the tab showing along the strip, on every system.

## 2026-12-07

- In the app, a button at the end of the row along the top of the tree
  opens another vault, on the desktop as on a phone. It was only in the menu
  on the tree's empty space, and a tree long enough to fill its panel has
  none: on a phone, "Linked from" sits right under the last row.

## 2026-11-30

- The window loads about a quarter less JavaScript before it shows a note
  (180 kB compressed, from 246 kB). HTML written in a note is no longer
  coloured as HTML and `<` no longer offers tag names; a fenced `html` block
  is still coloured.
- Tab and Shift-Tab on a selection of only blank lines leave the cursor in
  the note. Before, the key moved focus out of the editor.

## 2026-11-29

- A middle press beside or below the note scrolls it, as Firefox's autoscroll
  does: a marker shows where it was pressed, and the note goes faster the
  further the pointer moves from it. Letting go after moving stops it, and so
  does the next click or `Escape` after a click in place. A middle click in the
  text still pastes.
- The `Mod-O` palette lists folders too, once something is typed. Picking
  one opens the tree at it and leaves the palette open.

## 2026-11-27

- `Mod-R` and `F5` save the note before reloading, so typing from the
  last half second is no longer lost. A reload from the browser's own button
  sends the save as the page goes.
- In the desktop and phone app, an image from an `https:` address, such as
  `![](https://example.org/a.png)`, is shown, as it already was on the dev
  server. The app's content policy only let images from the vault through.
  An `http:` address is still refused.

## 2026-11-26

- Rename in a note's menu, on a note that is not open, puts the cursor in
  its title once the note is shown, however long it takes to read. It used
  to wait a fixed 150ms, and on a slow phone the note arriving afterwards
  took the cursor back to the editor.
- In the app, a save, an open or a rename no longer waits for a slow vault
  operation already under way, such as reading every note for the backlinks
  or a search, to finish first. Each one now works on the disk on its own.
- Opening a note, switching tabs and opening the palette no longer read the
  whole vault again and every note in it, which took seconds on a phone's
  storage. The tree, the palette and the backlinks already follow every
  change to the vault as it happens, so they stay as current as before.
- A vault holding a symlink to a folder it is inside, such as a link to the
  vault itself or to the folder above it, no longer makes nib read it again
  and again until the system refuses the path, which hung the first listing
  and listed its notes many times over. A linked folder is still shown with
  the notes in it; only a link back to a folder already being read is left
  out.
- A note is saved by writing a hidden file beside it and renaming that over
  the note, so a crash or power loss in the middle of a save leaves the note
  as it was rather than empty or cut short, and a sync client never sees a
  half-written note. A save takes about 2 ms longer, off the editor's
  thread. On Windows, a save that lands while another program is reading the
  note, as Syncthing and virus scanners do, writes it in place as before.

## 2026-11-22

- A folder can be dragged onto another folder in the tree to move it there,
  or below the tree to the vault's root. Its notes, their tabs and the links
  that name them by path follow, as they do when a folder is renamed.

## 2026-11-21

- Ctrl-X cuts one line again with WebKitGTK 2.54, which sends the cut
  twice for one press, so cutting an empty line, or a line with nothing
  selected, took the line after it as well.

## 2026-11-20

- On an Android screen wide enough for the file tree beside the note, such
  as a tablet or a phone held sideways, the bar on the keyboard starts at
  the tree's edge, so Bold, Italic and the keys beside them are no longer
  hidden under the tree.

## 2026-11-19

- On a phone, picking a link or a tag from the list while the keyboard is
  still composing the name keeps it: the next word typed no longer
  replaces part of it. Bold, the other buttons on the bar and Undo keep a
  word that is still being composed in the same way.

## 2026-11-18

- The first start after an update shows what changed since nib last
  started, from this `CHANGELOG.md`, once. Closing it skips it, and
  "Never show the changelog again" turns it off. A new install shows
  nothing.
- In the browser, nib keeps noticing changes made in the vault after a
  folder is deleted while the vault is being read, or cannot be read at all.
- On a phone, the path bar and the tree's button slide away while a finger
  scrolls the note down, and come back as soon as it scrolls up, or near
  the top. Opening a note shows them again.
- Typing a `#` and the start of a tag offers the tags already in other
  notes, most used first with how many notes have each, and picking one
  completes it. A tag typed in full offers nothing more, so `Enter` after
  it breaks the line.
- `Mod-Shift-D` opens today's note in a new tab, keeping the note that was
  showing in its own.
- On the desktop, the path bar has a button for today's note at its right
  end, the same as `Mod-D`. The phone's other buttons stay on the phone.
- `Mod-click` on a note in the tree opens it in a new tab, as on a link,
  so a touchpad without a middle button can. Notes are selected with
  `Alt-click` instead, and `Shift-click` still takes a range.
- A new note or folder can go in another folder than the one it is asked
  in: the folder named in the question is a button that picks another in
  the palette, keeping the name typed.

## 2026-11-16

- In the Android app, the keyboard no longer writes part of the note
  shown before into the one just opened in its place, as a tap after
  opening a note from a shortcut could.

## 2026-11-15

- A middle click on a link in a note opens it in a new tab without
  pasting the primary selection into the note it opens.
- Hovering a `[[link]]` shows the start of the note it names, without
  opening it. A link to a note not written yet shows nothing, and a phone,
  which has no hover, shows nothing either.
- The Android app opens find in the note from a button beside search
  along the top, and the find and replace panel's buttons are big enough
  for a thumb.
- In the Android app's open notes, the recently closed ones sit below a
  rule under *Recently closed*, on shorter, outlined tiles, so they are
  not taken for open notes.
- On Android, the list of notes to link to shows above the line while the
  keyboard is up, instead of not at all near the end of a note or behind
  the keyboard elsewhere.
- The Android app's bar on the keyboard starts a `[text](address)` link,
  putting a selected address or text in its place, and writes down the
  date and time, as `2026-11-15 06:40`.
- The Android app's bar on the keyboard makes lines headings, list items
  or tasks with a box, and takes them back to plain text. The heading key
  steps through `#`, `##` and `###` before going back.
- The Android app's bar on the keyboard also starts a `[[link]]`, offering
  the notes to link to, and indents and outdents a line or a list item as
  Tab and Shift-Tab do. On a narrow screen its keys scroll sideways, with
  undo and redo kept at the right end.
- A folder's menu renames the folder. The notes in it keep their tabs,
  places and history, and links that name them by path follow.

## 2026-11-14

- A `#tag` in a note is drawn as a link, and following it, with a click or
  a tap, lists the notes that have that tag in the palette.
- At most eight tabs stay open: opening one more closes the tab looked at
  longest ago, unless it is pinned. A tab's menu pins and unpins it, and a
  pin is kept across restarts.
- The Android app's tab overview also shows, under *Recent*, the notes
  looked at lately and since closed, so a closed note is one tap away.
- The Android app counts its open notes in a square at the right of the
  path bar instead of drawing a strip of tabs, and tapping it shows every
  open note as a tile with the start of its text, to open or close.
- On a phone whose webview shrinks the visible page for the keyboard, typing
  no longer scrolls the line a keyboard's height up, under the tabs: it stays
  right above the bar on the keyboard.

## 2026-11-13

- `Mod-H`, or the arrow at the left of the find panel, replaces in the
  note: `Enter` replaces the match the cursor is on and moves to the next,
  `Mod-Enter` replaces every match, and one undo takes either back.
- On a phone, bold, italic, strikethrough, code, undo and redo are in a bar
  on top of the keyboard while the cursor is in the note, instead of in the
  bar under the tabs, and the marks are there with nothing selected too.
  Typing at the bottom of a note keeps the line above the keyboard.
- On a phone, a note's menu in the tree has "Add to home screen", where the
  launcher can pin shortcuts. Tapping the pinned note opens it in nib; if it
  has been renamed or deleted since, nib says so instead.

## 2026-11-10

- On a phone, a long press on nib's icon offers today's note, a new note and
  search. Picking one while nib is open keeps its tabs.

## 2026-11-07

- On a phone, the bar along the top has undo and redo buttons, greyed out
  when there is nothing to undo or redo, and leaving the keyboard down.
  While text is selected, the bold, italic, strikethrough and code buttons
  take the place of today's note, the palette and search.
- On a touch screen, opening a note no longer brings up the keyboard: it
  waits for a tap in the text. A new note and today's note still put the
  cursor in them, ready to type.
- On a touch screen, the buttons along the top and in the file tree are
  44px across, big enough for a thumb, with larger icons, and the tabs and
  the path bar are taller to hold them.
- On a phone, the note no longer shows through the strip behind the status
  bar, above the tabs, when it is scrolled.

## 2026-11-05

- Holding a dragged note near the top or bottom of the file tree scrolls the
  tree, so a folder off screen can be reached.

## 2026-11-03

- Notes in the file tree show the regular cursor rather than a hand.

## 2026-10-31

- Dragging notes in the file tree shows a label beside the pointer with
  the note's name, or how many notes go when a selection is dragged. The
  desktop app on Linux showed nothing there at all.

## 2026-10-25

- The file tree is a panel of its own, a shade off the page, with larger
  rows, folder icons in place of the `▸` carets, and notes in a quieter
  colour than the one open, which is marked by a fill rather than in bold
  blue. A row of buttons along its top makes a note or a folder beside the
  one open, and brings out the filter, which is otherwise put away and
  stays under the buttons when the tree scrolls; Escape in an empty filter
  puts it away again. The vault's name is no longer above the tree, since
  the path already starts with it, and on the desktop "Open another
  vault…" is in the menu on the tree's empty space.

## 2026-10-21

- Search in a browser lists its hits in the same order every time, by path
  as the desktop app does. Before, the same query could list the notes in
  a different order on each search.
- Saving a note no longer reads the whole vault again. A change to a note's
  text, nib's own save or another program's, rereads only that note and its
  links; the vault is walked again only when notes or folders come, go or
  move. On a phone's storage that walk took seconds after every save.

## 2026-10-20

- Images stored in the vault show in the note, on the desktop, on Android
  and in a browser. `![](photo.png)` is found beside the note, in its own
  folder, and `![](/photo.png)` at the top of the vault. Before, nothing
  served a vault's files to the page, so only images from the web or
  written inline showed. Only images are served, and only from inside the
  vault.
- nib is licensed under the GPL, version 3 or later. The text is in
  `LICENSE`, and `package.json` and both crates name it.

## 2026-10-19

- Finding the backlinks no longer walks the vault's directories again: the
  links are read from the notes the tree has just listed. Reading the vault
  after every change is now one walk, where it was three.
- Reading the vault's notes and folders, at start and after every change to
  the vault, is one walk of its directories instead of two. On a phone's
  `/sdcard` each walk can take seconds.
- Saving no longer asks whether to keep yours or theirs when only a note's
  modification time changed and its text did not. A phone's `/sdcard` can
  settle the time after a save, and the next save took that for an edit
  made somewhere else. Whether a note changed is now decided by its length
  and a hash of its text; the time is still what the path shows.

## 2026-10-18

- A vault with a `node_modules` folder in it, such as one opened on a
  project directory, no longer lists, searches or links through the notes
  inside it, and an install there no longer makes the desktop app read the
  vault again. The desktop app used to walk all of it on every save. The
  browser's dev server already left it out of the tree, but searched it.

## 2026-10-17

- The welcome note in an empty vault goes through the keys and the tree, and
  its `Mod-B`, which is bold, is `Mod-Shift-B` for the tree.
- The desktop app zooms with `Mod-+` and `Mod--`, in the steps a browser
  takes from half size to three times, and `Mod-0` goes back to full size.
  The level is kept for the next start.

## 2026-10-16

- Renaming a note updates the links pointing at it even when the vault was
  being read again at that moment, as it is just after a save. Before, the
  links could be left naming the old note.
- The menu on a note in the tree moves it to a folder picked in the palette,
  and the menu on a selected note moves every selected note there.

## 2026-10-15

- Dragging a selected note onto a folder moves every selected note there.
- Notes in the tree can be selected with `Mod-click` and `Shift-click`, as in
  a file manager, and the menu on a selected note deletes them all after one
  question. `Mod-click` on a tree row used to open the note in a new tab;
  a middle click still does.

## 2026-10-14

- A release made from a version tag has the phone's APK attached as well,
  signed with a key of nib's own. It does not install over an APK signed with
  the debug key, so moving to the released APK means uninstalling the old one
  first. The notes in `/sdcard/nib/notes` stay, but nib asks for access to
  all files again, and its settings start over.

## 2026-10-13

- A save that landed while nib was reading the note again after a change in
  the vault no longer looks like an edit made somewhere else. Before, nib
  could put the older text back over what had been typed since, and the next
  save then asked about a clash that never happened.

## 2026-10-12

- A release on GitHub has a `deb` and an `rpm` for Linux.
- A middle click on a note in the tree, the palette or search opens it
  without pasting the primary selection into it, and closing a tab or
  clicking beside the note no longer pastes either. A middle click in the
  note, or in a text field, still pastes there.

## 2026-10-11

- A pointer resting on the palette or the search list no longer takes the
  highlight back while Up and Down move it. Only moving the pointer onto a
  row highlights that row.

## 2026-10-10

- On the desktop, links open and "Show in file manager" works through the
  system's own `xdg-open` and `gdbus` (`explorer` on Windows) rather than
  Tauri's opener plugin, which leaves 44 crates out of the Linux build.
  The phone still opens links through the plugin.
- The path along the top ends with when the note last changed on disk:
  "edited 8:20 AM" today, "edited Oct 9" earlier in the year, "edited
  Mar 7, 2024" before that, with the full date on hover. It is hidden in a
  window 700px wide or narrower, a phone held upright among them.
- Enter at the end of a checklist item adds the next item on the next line,
  not two rows down, and Enter on an empty item ends the list.

## 2026-10-08

- Drag the sidebar's edge to make the file tree wider or narrower, between
  160px and half the window; a double click on the edge puts it back.
- The mouse's side buttons go back and forward one note a press, not three.
- A middle click on a tab's × closes it, as one on its name already did.

## 2026-10-07

- Typing and moving the cursor in a long note rebuild only the tables, rules
  and code fences they can reach, instead of walking the whole note.
- The backlinks find notes through a map of their names, instead of
  searching the notes for every link, which took seconds a redraw in a
  large vault.

## 2026-09-26

- `Mod-D` opens today's note, `Daily/YYYY-MM-DD.md`, and the phone has a
  button for it.

## 2026-09-22

- `Mod-Enter` in the new note dialog makes the note in a new tab and keeps
  the one showing.

## 2026-09-12

- `Mod-F` finds within the note.
- A field above the tree filters it.
- Drag a tab along the strip, or press `Alt-Shift-Left`/`Right`, to move
  it.
- Closing a tab with a middle click no longer pastes into the note.
- The phone has a vault picker of its own.
- Reopening the app into a vault on a phone no longer waits on two walks of
  the vault before the window answers.
- Coming back to a note puts the caret where it was more reliably.

## 2026-09-10

- `Mod-B` is bold and `Mod-I` italic; the file tree moved to `Mod-Shift-B`.
- On the phone, the path bar has buttons for the palette and search, and
  for bold and the rest while text is selected. Every note opened there
  takes a tab of its own.
- The phone's vault is `/sdcard/nib/notes`, where a sync client can reach
  it.
- A long press on the tree no longer selects the text under it.
- The folder the path bar points at stays marked when the tree repaints.

## 2026-09-09

- nib runs on Android, with a layout that fits a phone and a tree a thumb
  can use.
- The note's path is shown under the tabs.
- The vault's reads and writes run off the window's thread, so a slow disk
  no longer stops the window.
- A watchdog records what the window was doing when it froze, for
  `__stalls()`.

## 2026-09-08

- The vault is watched, so notes changed, added or moved outside the app
  show up.
- `Mod-N` writes a new note, offered in the folder of the note showing.

## 2026-09-07

- Tab indents ordinary text, at the cursor when nothing is selected.
- Clicking the page beside or below the note puts the cursor in it.
- The window is named after the note being edited.
- `install.sh` builds and installs nib on Linux from a clone.

## 2026-09-06

- Folders can be made and removed, and show in the tree, empty or not.
- Move a note by dragging it into a folder.
- A new note is written as soon as it is asked for.
- The desktop app bundles for Windows, as an installer.

## 2026-09-05

- The project is called nib.
- nib refuses to write over a note that changed on disk, and asks which
  version to keep.
- Go back and forward through the notes opened, in the app as in a browser.
- No AppImage is built.

## 2026-09-04

- A desktop app, through Tauri, with the vault in Rust. It opens a vault
  from anywhere and remembers it, and opens external links in the system
  browser.
- Notes open in tabs: from links, the tree, the palette and search with
  `Mod-click` or a middle click, and in the palette and search with
  `Mod-Enter`. `Ctrl-W` closes one, `Ctrl-Tab` and `Ctrl-PageUp`/`PageDown`
  cycle them, and the open notes are remembered per vault.
- A file tree down the side, with a button to show and hide it. It keeps its
  scroll position and reveals the open note.
- An open-note palette on `Mod-O`, which ranks recently opened notes higher
  and highlights the row under the pointer as well as the keyboard's.
- Search across the vault on `Mod-Shift-F`, and the notes linking to the
  open one, listed under the tree.
- The note's name is shown above it, and editing it renames the note and
  repoints the links to it.
- Right click a note in the tree to duplicate, rename, delete or show it in
  the file manager.
- Links follow on a plain click, and open in a new tab on a middle click.
  Bare URLs are links too.
- Each note reopens where the caret was left.
- Tab nests list items by four spaces, and indents plain lines only as part
  of a selection. Enter on an empty item leaves a list level, and ordered
  lists renumber when an item changes level.
- Wiki links show their alias, table cells render inline markup, fenced
  blocks show their language, and list bullets are muted.
- The line the cursor is on is no longer painted, and the selection is
  easier to see.
- The fonts are Adwaita Sans and Adwaita Mono.

## 2026-09-03

- A markdown editor with live preview: syntax is hidden until the cursor
  reaches it. It edits notes on disk and saves as you type.
- Tables, rules, images and code fences render in place, and the arrow keys
  land on them.
- Task markers are checkboxes, and a completed task is greyed out on every
  line.
- Code in fenced blocks is highlighted.
- Wiki links resolve, complete after `[[` and open; one to a note not yet
  written is dimmed.
