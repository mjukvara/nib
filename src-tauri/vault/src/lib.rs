//! Reading, writing and searching a directory of markdown notes.
//!
//! Knows nothing about Tauri or about HTTP: the same operations sit behind
//! the dev server and behind the desktop app, and this is where they live.

use std::borrow::Cow;
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Match {
    pub path: String,
    pub line: usize,
    pub text: String,
}

/// What the vault holds, from one walk of it: its notes and its folders, as
/// vault-relative paths with `/` separators, each sorted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Index {
    pub notes: Vec<String>,
    pub folders: Vec<String>,
}

/// An image file picked anywhere on the disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PickedImage {
    /// What the file is called.
    pub name: String,
    /// Where it is in the vault, with `/` separators, if it is in there.
    pub inside: Option<String>,
}

#[derive(Debug)]
pub enum Error {
    /// The path escaped the vault, or is not a note.
    Rejected(String),
    NotFound(String),
    /// The destination of a rename is already a note.
    Exists(String),
    /// The note changed underneath the writer since it was read.
    Conflict(String),
    /// A note or folder would be made by a name that `listed` leaves out.
    Unlisted(String),
    /// A note or folder would be given a name that no `[[link]]` can hold.
    Unlinkable(String),
    /// A file to be added is not of a kind that `image_type` knows.
    NotAnImage(String),
    Io(io::Error),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Rejected(path) => write!(f, "not a note in this vault: {path}"),
            Error::NotFound(path) => write!(f, "no such note: {path}"),
            Error::Exists(path) => write!(f, "a note is already called that: {path}"),
            Error::Conflict(path) => write!(f, "changed on disk since it was opened: {path}"),
            Error::Unlisted(name) if name.starts_with('.') => {
                write!(f, "nib does not list names that start with a dot, such as {name}")
            }
            Error::Unlisted(name) => write!(f, "nib does not list what is called {name}"),
            Error::Unlinkable(name) => {
                write!(f, "a link cannot hold the |, \\ or brackets in this name: {name}")
            }
            Error::NotAnImage(path) => write!(f, "nib cannot show this kind of image: {path}"),
            Error::Io(err) => write!(f, "{err}"),
        }
    }
}

impl From<io::Error> for Error {
    fn from(err: io::Error) -> Self {
        Error::Io(err)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// A vault: a directory, and the notes under it.
pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Resolve a vault-relative path, refusing anything that leaves the vault.
    ///
    /// The check is on the components rather than on the resolved path, so it
    /// does not depend on the file existing yet -- notes are created by being
    /// written, and a note being created is exactly when this matters.
    pub fn resolve(&self, relative: &str) -> Result<PathBuf> {
        let path = self.inside(relative)?;
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            return Err(Error::Rejected(relative.to_string()));
        }
        Ok(path)
    }

    /// Join a vault-relative path to the root, refusing an absolute one or
    /// one with anything but plain names in it: no `..`, no `.`, no prefix.
    fn inside(&self, relative: &str) -> Result<PathBuf> {
        let candidate = Path::new(relative);
        if candidate.is_absolute() {
            return Err(Error::Rejected(relative.to_string()));
        }
        for part in candidate.components() {
            match part {
                Component::Normal(_) => {}
                _ => return Err(Error::Rejected(relative.to_string())),
            }
        }
        Ok(self.root.join(candidate))
    }

    /// An image in the vault, for a note to show, and its media type.
    ///
    /// Only images: a note is text from anywhere, and what it can make the
    /// page load from the vault should be what it can show, not every file
    /// beside it. The type goes by the extension, as the note's link does.
    pub fn image(&self, relative: &str) -> Result<(Vec<u8>, &'static str)> {
        let path = self.inside(relative)?;
        let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        let Some(kind) = image_type(extension) else {
            return Err(Error::Rejected(relative.to_string()));
        };
        match fs::read(&path) {
            Ok(bytes) => Ok((bytes, kind)),
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                Err(Error::NotFound(relative.to_string()))
            }
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// Where an image to be added goes, refused unless `image` would read it
    /// back by that name.
    fn new_image(&self, relative: &str) -> Result<PathBuf> {
        let path = self.inside(relative)?;
        let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if image_type(extension).is_none() {
            return Err(Error::NotAnImage(relative.to_string()));
        }
        check_listed(relative)?;
        Ok(path)
    }

    /// The path an image can be added at without meeting a file: `relative`,
    /// or the first of `a 2.png`, `a 3.png` and so on that is free.
    pub fn free_image_path(&self, relative: &str) -> Result<String> {
        self.new_image(relative)?;
        let (stem, extension) = relative.rsplit_once('.').expect("an image has an extension");
        let mut free = relative.to_string();
        for copy in 2.. {
            // Not `exists`, which says no to a link that leads nowhere.
            match self.root.join(&free).symlink_metadata() {
                Ok(_) => free = format!("{stem} {copy}.{extension}"),
                Err(err) if err.kind() == io::ErrorKind::NotFound => break,
                Err(err) => return Err(Error::Io(err)),
            }
        }
        Ok(free)
    }

    /// Put a new image in the vault, for a note to show.
    ///
    /// Only by a name `image` would read back, and never over a file that is
    /// there: the name is taken first, in one step, and then given its bytes.
    pub fn add_image(&self, relative: &str, bytes: &[u8]) -> Result<()> {
        let path = self.new_image(relative)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        match fs::File::create_new(&path) {
            Ok(_) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                return Err(Error::Exists(relative.to_string()));
            }
            Err(err) => return Err(Error::Io(err)),
        }
        if let Err(err) = replace_atomically(&path, bytes) {
            let _ = fs::remove_file(&path);
            return Err(Error::Io(err));
        }
        Ok(())
    }

    /// What a note needs to know of the image file at `path`, an absolute
    /// path, to show it: one in the vault is linked to, any other is copied.
    pub fn picked_image(&self, path: &Path) -> Result<PickedImage> {
        let name = check_image(path)?;
        // As it was picked first: a folder in the vault can be a link to one
        // outside, which the resolved path would be in.
        let relative = match path.strip_prefix(&self.root) {
            Ok(relative) => Some(relative.to_path_buf()),
            Err(_) => {
                let (path, root) = (fs::canonicalize(path)?, fs::canonicalize(&self.root)?);
                path.strip_prefix(root).ok().map(Path::to_path_buf)
            }
        };
        let inside = relative.map(|relative| {
            let parts: Vec<_> = relative.iter().map(|part| part.to_string_lossy()).collect();
            parts.join("/")
        });
        Ok(PickedImage { name, inside })
    }

    /// Put a copy of the image file at `from`, an absolute path, in the vault,
    /// as `add_image` does.
    pub fn copy_image(&self, from: &Path, relative: &str) -> Result<()> {
        check_image(from)?;
        let bytes = fs::read(from)?;
        if bytes.is_empty() {
            return Err(Error::Io(io::Error::new(io::ErrorKind::InvalidData, "there is nothing in it")));
        }
        self.add_image(relative, &bytes)
    }

    /// Resolve a folder inside the vault.
    ///
    /// Like `resolve` without the extension, and the vault's own root is
    /// refused: it is not a folder this can be asked to make or remove.
    pub fn resolve_folder(&self, relative: &str) -> Result<PathBuf> {
        let candidate = Path::new(relative);
        if relative.trim().is_empty() || candidate.is_absolute() {
            return Err(Error::Rejected(relative.to_string()));
        }
        for part in candidate.components() {
            match part {
                Component::Normal(_) => {}
                _ => return Err(Error::Rejected(relative.to_string())),
            }
        }
        Ok(self.root.join(candidate))
    }

    pub fn create_folder(&self, relative: &str) -> Result<()> {
        let path = self.resolve_folder(relative)?;
        check_listed(relative)?;
        self.check_linkable(relative, None)?;
        if path.exists() {
            return Err(Error::Exists(relative.to_string()));
        }
        fs::create_dir_all(path)?;
        Ok(())
    }

    /// Remove a folder and everything under it.
    ///
    /// Recursive on purpose: a folder of notes is deleted as a folder, and
    /// emptying one by hand first is not a safety measure, only a chore.
    /// What makes it safe is being asked first, which is the caller's job.
    pub fn delete_folder(&self, relative: &str) -> Result<()> {
        let path = self.resolve_folder(relative)?;
        match fs::remove_dir_all(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// Rename a folder, and with it everything inside.
    ///
    /// One rename of the directory rather than one per note: it is a single
    /// step on the disk, so a folder is never left half moved. Refuses to
    /// replace anything already called that, and a folder put inside itself.
    pub fn rename_folder(&self, from: &str, to: &str) -> Result<()> {
        let source = self.resolve_folder(from)?;
        let destination = self.resolve_folder(to)?;
        if source == destination {
            return Ok(());
        }
        check_listed(to)?;
        self.check_linkable(to, Some(from))?;
        if !source.is_dir() {
            return Err(Error::NotFound(from.to_string()));
        }
        if destination.starts_with(&source) {
            return Err(Error::Rejected(to.to_string()));
        }
        if destination.symlink_metadata().is_ok() {
            if is_respelling(&source, &destination)? {
                return Ok(respell(&source, &destination)?);
            }
            return Err(Error::Exists(to.to_string()));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(source, destination)?;
        Ok(())
    }

    /// Refuse a path that gives a note or folder a name no link can hold, as
    /// `[[a|b]]` leads to `a`.
    ///
    /// Only for names that are new: a folder already there can be used whatever
    /// it is called, and what is moved can keep the name it has in `from`.
    fn check_linkable(&self, relative: &str, from: Option<&str>) -> Result<()> {
        let path = Path::new(relative);
        let kept = from.and_then(|from| Path::new(from).file_name());
        let mut at = self.root.clone();
        for part in path.components() {
            at.push(part);
            let name = part.as_os_str().to_string_lossy();
            if linkable(name.strip_suffix(".md").unwrap_or(&name)) || at.exists() {
                continue;
            }
            if at == self.root.join(path) && kept == Some(part.as_os_str()) {
                continue;
            }
            return Err(Error::Unlinkable(name.into_owned()));
        }
        Ok(())
    }

    /// A note's text, with every line break as `\n`, the one kind the editor
    /// counts in and gives back. `write` puts Windows' own back.
    ///
    /// One that is not there is `NotFound`, which is how a note to be made is
    /// opened, or `Unlisted` or `Unlinkable` when none can be made by its name.
    pub fn read(&self, relative: &str) -> Result<String> {
        Ok(with_newlines(self.read_as_is(relative)?))
    }

    fn read_as_is(&self, relative: &str) -> Result<String> {
        let path = self.resolve(relative)?;
        match fs::read_to_string(&path) {
            Ok(text) => Ok(text),
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                check_listed(relative)?;
                self.check_linkable(relative, None)?;
                Err(Error::NotFound(relative.to_string()))
            }
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// What the note looked like when it was last written to, as an opaque
    /// token. `None` when there is no such note.
    ///
    /// The modification time, the length and a hash of the file. Only the
    /// last two decide whether a note changed (see `same_text`): the time is
    /// there to be shown, since on a phone's FUSE `/sdcard` it can settle
    /// after the write that set it, and a time that moved on its own is not
    /// a change anyone made.
    pub fn stamp(&self, relative: &str) -> Result<Option<String>> {
        Ok(self.on_disk(relative)?.map(|there| there.stamp()))
    }

    fn on_disk(&self, relative: &str) -> Result<Option<OnDisk>> {
        let path = self.resolve(relative)?;
        let read = modified_millis(&path)
            .and_then(|modified| Ok(OnDisk { modified, bytes: fs::read(&path)? }));
        match read {
            Ok(there) => Ok(Some(there)),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// A note's text, and its stamp from the same reading, so that what the
    /// stamp says about the text is true of the text returned.
    pub fn read_stamped(&self, relative: &str) -> Result<(String, String)> {
        let path = self.resolve(relative)?;
        let modified = modified_millis(&path).unwrap_or(0);
        let text = self.read_as_is(relative)?;
        let stamp = stamp_of(modified, text.as_bytes());
        Ok((with_newlines(text), stamp))
    }

    /// Write a note, refusing if it changed since `expected` was taken.
    ///
    /// `expected` is what the writer last saw: `None` means it believed the
    /// note did not exist. Passing what `stamp` returned at the moment of
    /// reading is what makes an edit made elsewhere in between an error
    /// rather than something silently written over.
    pub fn write_if_unchanged(
        &self,
        relative: &str,
        text: &str,
        expected: Option<&str>,
    ) -> Result<String> {
        let there = self.on_disk(relative)?;
        if !same_text(there.as_ref().map(OnDisk::stamp).as_deref(), expected) {
            return Err(Error::Conflict(relative.to_string()));
        }
        // One already there is saved whatever it is called.
        if there.is_none() {
            check_listed(relative)?;
            self.check_linkable(relative, None)?;
        }
        self.write_over(there, relative, text)
    }

    /// Write a note whatever state it is in.
    pub fn write(&self, relative: &str, text: &str) -> Result<String> {
        self.write_over(self.on_disk(relative)?, relative, text)
    }

    /// Write a note with the line breaks of the one `there`, so that a change
    /// to one line of a note from Windows is not one to every line.
    fn write_over(&self, there: Option<OnDisk>, relative: &str, text: &str) -> Result<String> {
        let text = match there {
            Some(there) if there.has_windows_breaks() => Cow::Owned(text.replace('\n', "\r\n")),
            _ => Cow::Borrowed(text),
        };
        let path = self.resolve(relative)?;
        // A note in a folder that does not exist yet is how a folder gets made.
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let written = replace_atomically(&path, text.as_bytes())?;
        Ok(stamp_of(modified_millis(&written).unwrap_or(0), text.as_bytes()))
    }

    /// Remove a note. Missing is not an error: it is already gone.
    pub fn delete(&self, relative: &str) -> Result<()> {
        let path = self.resolve(relative)?;
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// Move a note, which is what renaming one is.
    ///
    /// Refuses to write over an existing note: a rename that silently
    /// replaced one would lose it with no way back.
    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let source = self.resolve(from)?;
        let destination = self.resolve(to)?;
        if source == destination {
            return Ok(());
        }
        check_listed(to)?;
        self.check_linkable(to, Some(from))?;
        if !source.exists() {
            return Err(Error::NotFound(from.to_string()));
        }
        if destination.exists() {
            if is_respelling(&source, &destination)? {
                return Ok(respell(&source, &destination)?);
            }
            return Err(Error::Exists(to.to_string()));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(source, destination)?;
        Ok(())
    }

    /// Whether the vault's directory has anything in it at all.
    ///
    /// Not the same question as `list()?.is_empty()`, and not the same cost:
    /// one `read_dir` rather than a walk of the tree. What asks is the demo
    /// note, at every start, and the answer has to come before the window
    /// can draw -- while the vault itself can be as big as whatever it was
    /// pointed at, up to the whole of a phone's storage.
    ///
    /// The narrower question is also the better one. A directory with things
    /// in it that are not notes belongs to something else, and is not
    /// somewhere to be writing a demo note into.
    pub fn is_empty(&self) -> Result<bool> {
        match fs::read_dir(&self.root) {
            Ok(mut entries) => Ok(entries.next().is_none()),
            // Not there yet, so nothing in it.
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(true),
            Err(err) => Err(Error::Io(err)),
        }
    }

    /// The notes and the folders together.
    ///
    /// One walk rather than one for each: on a phone's `/sdcard`, where
    /// every directory read goes through FUSE, a walk is what costs, and
    /// the tree wants both every time the vault is read again.
    pub fn index(&self) -> Result<Index> {
        let mut found = Index::default();
        walk_vault(&self.root, &mut found)?;
        found.notes.sort();
        found.folders.sort();
        Ok(found)
    }

    /// Every note in the vault, as vault-relative paths with `/` separators.
    pub fn list(&self) -> Result<Vec<String>> {
        Ok(self.index()?.notes)
    }

    /// Every folder in the vault, as vault-relative paths.
    ///
    /// Reported rather than inferred from where the notes are: a folder with
    /// nothing in it is still a folder, and one that could not be seen until
    /// something was written into it looks like a folder that was not made.
    pub fn folders(&self) -> Result<Vec<String>> {
        Ok(self.index()?.folders)
    }

    /// Notes containing `query`, with the line each match is on.
    ///
    /// Smart case, the way ripgrep means it: a query in all lower case
    /// ignores case, and one with a capital in it does not.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Match>> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let fold = !query.chars().any(char::is_uppercase);
        let needle = if fold { query.to_lowercase() } else { query.to_string() };

        let mut matches = Vec::new();
        for path in self.list()? {
            let Ok(text) = fs::read_to_string(self.root.join(&path)) else {
                continue;
            };
            for (index, line) in text.lines().enumerate() {
                let hay = if fold { line.to_lowercase() } else { line.to_string() };
                if hay.contains(&needle) {
                    matches.push(Match {
                        path: path.clone(),
                        line: index + 1,
                        text: line.chars().take(400).collect(),
                    });
                    if matches.len() >= limit {
                        return Ok(matches);
                    }
                }
            }
        }
        Ok(matches)
    }

    /// Every `[[wiki link]]` target and `#tag` in `notes`, as note ->
    /// targets and note -> tags.
    ///
    /// The notes are the caller's index rather than a walk of the vault's
    /// own: the front end has just read the index, and on a phone's
    /// `/sdcard` a second walk is seconds. Tags are read in the same pass,
    /// as reading every note is what costs. A note that has gone since, or
    /// a path that leaves the vault, has neither.
    pub fn links(&self, notes: &[String]) -> Result<Mentions> {
        let mut out = Mentions::default();
        for path in notes {
            let Ok(text) = self.read(path) else {
                continue;
            };
            let targets = wiki_targets(&text);
            if !targets.is_empty() {
                out.links.insert(path.clone(), targets);
            }
            let tags = tags_in(&text);
            if !tags.is_empty() {
                out.tags.insert(path.clone(), tags);
            }
        }
        Ok(out)
    }
}

/// What `Vault::links` reads from each note that has any.
#[derive(Debug, Default)]
pub struct Mentions {
    pub links: BTreeMap<String, Vec<String>>,
    pub tags: BTreeMap<String, Vec<String>>,
}

/// Whether `c` can be part of a tag's name.
fn tag_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-' || c == '/'
}

/// The `#tags` in `text`, without the `#`, each once, in the order met.
///
/// A tag is a `#` at the start of a line or after whitespace, followed by
/// letters, digits, `_`, `-` or `/`, with at least one that is not a digit,
/// so `#12` is an issue number rather than a tag. That leaves out a
/// heading's `# `, a URL's `#fragment` and `C#`. Fenced code blocks, inline
/// code and `[[links]]` are skipped, as the editor's parser skips them; an
/// indented code block is not recognised here. Checked against the cases in
/// `tags.txt`.
fn tags_in(text: &str) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in text.lines() {
        let trimmed = line.trim_start_matches(|c: char| c == ' ' || c == '>');
        let run = |mark: char| trimmed.chars().take_while(|&c| c == mark).count();
        if let Some((mark, length)) = fence {
            if run(mark) >= length && trimmed[run(mark)..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        // A backtick fence's info string has no backtick in it: ```` ```js``` ````
        // is a code span.
        let opens = |mark: char| run(mark) >= 3 && !(mark == '`' && trimmed[run(mark)..].contains('`'));
        if let Some(mark) = ['`', '~'].into_iter().find(|&mark| opens(mark)) {
            fence = Some((mark, run(mark)));
            continue;
        }

        let chars: Vec<char> = line.chars().collect();
        let mut index = 0;
        while index < chars.len() {
            if chars[index] == '`' {
                // A code span ends at the next run of as many backticks.
                let start = index;
                while index < chars.len() && chars[index] == '`' {
                    index += 1;
                }
                let ticks = index - start;
                let mut end = index;
                let mut closed = None;
                while end < chars.len() {
                    if chars[end] == '`' {
                        let from = end;
                        while end < chars.len() && chars[end] == '`' {
                            end += 1;
                        }
                        if end - from == ticks {
                            closed = Some(end);
                            break;
                        }
                    } else {
                        end += 1;
                    }
                }
                if let Some(after) = closed {
                    index = after;
                }
                continue;
            }
            if chars[index] == '[' && chars.get(index + 1) == Some(&'[') {
                // A wiki link takes its text, as in the editor: `[[Note #x]]` is a link.
                if let Some(close) = link_close(&chars, index + 2).filter(|&close| close > index + 2) {
                    index = close + 2;
                    continue;
                }
            }
            if chars[index] == '#' && (index == 0 || chars[index - 1].is_whitespace()) {
                let start = index + 1;
                let mut end = start;
                while end < chars.len() && tag_char(chars[end]) {
                    end += 1;
                }
                let name: String = chars[start..end].iter().collect();
                if name.chars().any(|c| !c.is_ascii_digit()) && !tags.contains(&name) {
                    tags.push(name);
                }
                index = end.max(start);
                continue;
            }
            index += 1;
        }
    }
    tags
}

/// Where the `]]` is that ends a wiki link whose text starts at `start`, if one
/// does on that line.
///
/// The first one, unless the text has a `[` still open and another `]` follows:
/// `[[a [b]]]` is a link to `a [b]`, while in `[see [[a]]]` the last `]` is not
/// the link's. As the editor reads them (`linkClose` in `src/wikilink.ts`), and
/// checked against the cases in `links.txt` there too.
fn link_close(chars: &[char], start: usize) -> Option<usize> {
    let mut open = 0;
    let mut index = start;
    while index + 1 < chars.len() {
        match chars[index] {
            '\n' => return None,
            '[' => open += 1,
            ']' if chars[index + 1] == ']' => {
                while open > 0 && chars.get(index + 2) == Some(&']') {
                    index += 1;
                    open -= 1;
                }
                return Some(index);
            }
            ']' if open > 0 => open -= 1,
            _ => {}
        }
        index += 1;
    }
    None
}

/// Whether a link to `name` leads to it wherever it is written, spaces around
/// the name aside: in brackets, where `[see [[a [b]]]` is a link to `a [b]`, and
/// with a label, where `[[a [[b]]|label]]` is one to `a [[b`, and `[[a\|label]]`
/// one to `a`.
fn linkable(name: &str) -> bool {
    !name.contains(['|', '[', ']', '\\'])
        || wiki_targets(&format!("[see [[{name}]]] [[{name}|label]]")) == [name.trim(); 2]
}

/// The targets of every `[[…]]` in `text`, taking the part before any `|`, or
/// before `\|`, as a table has to have it for the `|` not to end the cell.
fn wiki_targets(text: &str) -> Vec<String> {
    let bytes: Vec<char> = text.chars().collect();
    let mut targets = Vec::new();
    let mut index = 0;
    while index + 1 < bytes.len() {
        if bytes[index] != '[' || bytes[index + 1] != '[' {
            index += 1;
            continue;
        }
        let start = index + 2;
        if let Some(end) = link_close(&bytes, start).filter(|&end| end > start) {
            let inner: String = bytes[start..end].iter().collect();
            let target = match inner.split_once('|') {
                Some((target, _label)) => target.strip_suffix('\\').unwrap_or(target),
                None => &inner,
            };
            let target = target.trim().to_string();
            if !target.is_empty() {
                targets.push(target);
            }
            index = end + 2;
        } else {
            index = start;
        }
    }
    targets
}

/// Read a directory, or say that there is nothing here to read.
///
/// A vault is a directory other programs own too: a folder in it can be
/// gone by the time a walk reaches it, and on a phone it can be one nothing
/// is let into -- `/sdcard/Android/data` is refused even to an app holding
/// all-files access. Neither is a reason to abandon the listing of
/// everything else, so under the vault's own root both read as empty.
///
/// The root itself is the exception. A vault that cannot be read at all is
/// worth failing over, rather than showing as a vault with nothing in it
/// and inviting notes to be written into somewhere unreadable.
fn entries(root: &Path, dir: &Path) -> Result<Option<fs::ReadDir>> {
    match fs::read_dir(dir) {
        Ok(entries) => Ok(Some(entries)),
        // A vault directory that is not there yet is an empty one: writing
        // the first note into it is what makes it.
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) if dir != root => Ok(None),
        Err(err) => Err(Error::Io(err)),
    }
}

/// Whether something by this name is part of the vault, looked into and
/// listed.
///
/// Dotted names are not: `.git`, `.obsidian` and the lock and swap files
/// other editors write beside a note. Neither is `node_modules`, which a
/// vault opened on a project directory may hold thousands of notes in --
/// READMEs nobody wrote here -- and which would otherwise be walked on every
/// save. The dev server's vault leaves out the same names.
pub fn listed(name: &str) -> bool {
    !name.starts_with('.') && name != "node_modules"
}

/// Refuse a path that the walk would not come to, for a note or folder about to
/// be made there: it would be on the disk, and look deleted.
fn check_listed(relative: &str) -> Result<()> {
    for part in Path::new(relative).components() {
        let name = part.as_os_str().to_string_lossy();
        if !listed(&name) {
            return Err(Error::Unlisted(name.into_owned()));
        }
    }
    Ok(())
}

/// The name of the file at `path`, refused unless it is an image's.
fn check_image(path: &Path) -> Result<String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    match image_type(extension) {
        Some(_) => Ok(name),
        None => Err(Error::NotAnImage(name)),
    }
}

/// The media type of an image a note may show, by its extension. The dev
/// server's vault knows the same ones.
pub fn image_type(extension: &str) -> Option<&'static str> {
    Some(match extension.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => return None,
    })
}

/// The bytes that standard, padded base64 stands for, or None when it is not
/// that. How the page hands over an image, as its calls carry only text.
pub fn from_base64(text: &str) -> Option<Vec<u8>> {
    let text = text.as_bytes();
    if text.len() % 4 != 0 {
        return None;
    }
    let padding = text.iter().rev().take_while(|&&c| c == b'=').count();
    if padding > 2 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut held, mut bits) = (0u32, 0);
    for &c in &text[..text.len() - padding] {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        held = held << 6 | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
        }
    }
    Some(out)
}

/// Walk the vault from its root into `found`.
///
/// A folder that is a symlink is walked into, as a folder of the vault,
/// since that is what someone who linked a folder in means. A link to a
/// folder the walk is already inside -- the vault itself, or one above it --
/// would be walked again and again, so it is left out. `inside` holds the
/// resolved paths of the folders the walk is in, from the root down; only a
/// link costs a `canonicalize`, as a plain folder's resolved path is its
/// parent's and its name.
fn walk_vault(root: &Path, found: &mut Index) -> Result<()> {
    let resolved = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    walk(root, root, &mut vec![resolved], found)
}

fn walk(root: &Path, dir: &Path, inside: &mut Vec<PathBuf>, found: &mut Index) -> Result<()> {
    let Some(entries) = entries(root, dir)? else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if !listed(&name) {
            continue;
        }
        let path = entry.path();
        let is_dir = path.is_dir();
        if !is_dir && !name.ends_with(".md") {
            continue;
        }
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        if is_dir {
            let linked = entry.file_type().is_ok_and(|kind| kind.is_symlink());
            let resolved = if linked {
                let Ok(resolved) = fs::canonicalize(&path) else {
                    continue;
                };
                if inside.contains(&resolved) {
                    continue;
                }
                resolved
            } else {
                inside.last().map_or_else(|| path.clone(), |parent| parent.join(&name))
            };
            found.folders.push(relative);
            inside.push(resolved);
            let walked = walk(root, &path, inside, found);
            inside.pop();
            walked?;
        } else {
            found.notes.push(relative);
        }
    }
    Ok(())
}

/// The directories directly inside `dir`, by name.
///
/// Not a vault operation: nothing about it is vault-relative, and what it is
/// for is choosing which directory becomes the vault, before there is one to
/// be relative to. It lives here because it is the same `std::fs` the rest
/// of this file is made of, and because here it can be tested without
/// resolving Tauri.
///
/// Dotted names are left out, the way the walks above leave them out: a
/// vault is somewhere notes are kept, and `.git` and `.thumbnails` are not
/// that. Sorted ignoring case, unlike `list`, because this one is read by
/// someone looking for a name they already know -- capitals sorted first
/// would hide it halfway down a phone's storage.
pub fn subdirectories(dir: &Path) -> Result<Vec<String>> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        // `is_dir` follows symlinks, which is what makes `/sdcard` -- a
        // symlink on every Android there is -- somewhere to walk into
        // rather than an entry to skip.
        if !entry.path().is_dir() {
            continue;
        }
        found.push(name);
    }
    found.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| a.cmp(b)));
    Ok(found)
}

/// Whether a vault in `dir` could be written to.
///
/// Answered by writing rather than by reading the mode bits: what is being
/// asked is whether a note saved here would land, and a directory can refuse
/// that for reasons no mode bit shows -- a read-only mount, or Android's
/// scoped storage, which refuses the write while the listing above still
/// works. The probe is a dotted name, which neither walk above looks at.
pub fn writable(dir: &Path) -> bool {
    let probe = dir.join(".nib-writable");
    if fs::write(&probe, b"").is_err() {
        return false;
    }
    let _ = fs::remove_file(&probe);
    true
}

/// Move what is in the folder `from` to `into`, folders and all.
///
/// The two can be on different filesystems, so each file is copied, flushed
/// to the disk, and only then removed from `from`. The copy keeps the time
/// the file was last changed. Nothing in `into` is replaced: a name that is
/// taken there by another text gets a number, as a duplicated note does, and
/// one taken by the same text, as after a move that was cut short, is that
/// file already. Where `into` refuses some characters in names, as Android's
/// shared storage does, they become `_`. What cannot be moved stays where it is
/// and does not keep the rest from moving; the first such error is returned
/// once the rest has.
pub fn move_into(from: &Path, into: &Path) -> Result<()> {
    fs::create_dir_all(into)?;
    move_named(from, into, !takes_any_name(into), &mut HashSet::new())
}

/// What FAT has no room for in a name, and Android's shared storage refuses
/// whatever it is kept on, besides control characters. The app's own storage
/// takes them all.
const REFUSED: &[char] = &['"', '*', ':', '<', '>', '?', '\\', '|'];

/// Whether a file in `dir` can have any of `REFUSED` in its name.
///
/// Answered by trying, as `writable` does. A folder would not tell: Android
/// makes one of such a name, and then refuses every file in it.
fn takes_any_name(dir: &Path) -> bool {
    let probe = dir.join(format!(".nib-writable{}", REFUSED.iter().collect::<String>()));
    let taken = fs::write(&probe, b"").is_ok();
    let _ = fs::remove_file(&probe);
    taken
}

/// `name` with `_` for each character that `REFUSED` is about.
fn plain_name(name: &str) -> String {
    name.replace(|c: char| c.is_ascii_control() || REFUSED.contains(&c), "_")
}

/// `move_into`, with the names made plain when `plain`.
///
/// `placed` is where the notes moved so far are. Two names can become one,
/// and the second note is then not the first moved already, even when both
/// have the same text.
fn move_named(from: &Path, into: &Path, plain: bool, placed: &mut HashSet<PathBuf>) -> Result<()> {
    fs::create_dir_all(into)?;
    if let Some(parent) = into.parent() {
        flush_folder(parent);
    }
    let mut failed = None;
    let mut copied = Vec::new();
    for entry in fs::read_dir(from)? {
        let moved = entry.map_err(Error::Io).and_then(|entry| {
            let name = entry.file_name();
            // A save cut short leaves a dotted file, which is no one's note.
            if !listed(&name.to_string_lossy()) {
                return Ok(());
            }
            let source = entry.path();
            let target = match name.to_str() {
                Some(name) if plain => into.join(plain_name(name)),
                _ => into.join(&name),
            };
            if entry.file_type()?.is_dir() {
                move_named(&source, &target, plain, placed)?;
                // Refused while something unlisted is still in it.
                let _ = fs::remove_dir(&source);
                return Ok(());
            }
            let bytes = fs::read(&source)?;
            let (free, there) = free_for(&target, &bytes, placed)?;
            if !there {
                replace_atomically(&free, &bytes)?;
                // Best effort: a wrong time is not worth leaving a note behind.
                let _ = fs::metadata(&source)
                    .and_then(|meta| meta.modified())
                    .and_then(|time| fs::File::options().write(true).open(&free)?.set_modified(time));
            }
            placed.insert(free);
            copied.push(source);
            Ok(())
        });
        if let Err(err) = moved {
            failed.get_or_insert(err);
        }
    }
    // Once for the folder rather than for each file, since a flush is slow.
    if !copied.is_empty() {
        flush_folder(into);
    }
    for source in copied {
        if let Err(err) = fs::remove_file(&source) {
            failed.get_or_insert(err.into());
        }
    }
    failed.map_or(Ok(()), Err)
}

/// Flush the names in `dir` to the disk, so that a file just renamed into it
/// is still there after a power cut. Best effort: not every system can do it
/// for a folder.
fn flush_folder(dir: &Path) {
    let _ = fs::File::open(dir).and_then(|dir| dir.sync_all());
}

/// `path`, or the first of `name 2`, `name 3` beside it that is not taken.
/// Or one on the way there that holds `bytes` already and is not in `placed`,
/// with `true`.
fn free_for(path: &Path, bytes: &[u8], placed: &HashSet<PathBuf>) -> io::Result<(PathBuf, bool)> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let extension = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut candidate = path.to_path_buf();
    for n in 2.. {
        match fs::symlink_metadata(&candidate) {
            Err(err) if err.kind() == io::ErrorKind::NotFound => break,
            Err(err) => return Err(err),
            Ok(meta) if meta.is_file() && !placed.contains(&candidate) && fs::read(&candidate)? == bytes => {
                return Ok((candidate, true));
            }
            Ok(_) => candidate = path.with_file_name(format!("{stem} {n}{extension}")),
        }
    }
    Ok((candidate, false))
}

/// Put `bytes` in the file at `path` so that the file holds either all of
/// the old text or all of the new, never a part of either.
///
/// `fs::write` truncates the file and then writes it, so a crash or a power
/// loss in between leaves an empty or half-written note, and a sync client
/// watching the folder ships it. Instead the text goes to a dotted file
/// beside the note, which neither walk nor either watch looks at, is flushed
/// to the disk, and is renamed over the note. The replacement keeps the
/// note's permissions where the filesystem lets it.
///
/// On Windows the rename is refused while another program reads the note
/// without letting it be deleted, as Syncthing, indexers and virus scanners
/// do. The save tries again for a moment and then writes the note in place,
/// as it did before, rather than fail.
///
/// A note that is a symlink is written where it points, as `fs::write` did,
/// so the link stays a link. Returns the path that was written.
fn replace_atomically(path: &Path, bytes: &[u8]) -> io::Result<PathBuf> {
    let target = match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => match fs::canonicalize(path) {
            Ok(target) => target,
            // A link to nothing: writing through it makes what it points at.
            Err(_) => {
                fs::write(path, bytes)?;
                return Ok(path.to_path_buf());
            }
        },
        _ => path.to_path_buf(),
    };
    let name = target
        .file_name()
        .map_or_else(Default::default, |n| n.to_string_lossy().into_owned());
    let temporary = target.with_file_name(temporary_name(&name));
    let result = (|| {
        let mut file = fs::File::create(&temporary)?;
        io::Write::write_all(&mut file, bytes)?;
        if let Ok(meta) = fs::metadata(&target) {
            // Best effort: a storage layer that refuses it should not
            // refuse the save.
            let _ = file.set_permissions(meta.permissions());
        }
        file.sync_all()?;
        drop(file);
        rename_over(&temporary, &target, bytes)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map(|()| target)
}

/// The dotted file a save of the note called `name` writes first. Its length
/// does not grow with the note's, so a note whose name is near the limit can
/// still be saved. The process id keeps two programs saving the same note at
/// once (the app and a dev server on one vault) from sharing a file.
fn temporary_name(name: &str) -> String {
    let mut hasher = DefaultHasher::new();
    name.hash(&mut hasher);
    format!(".nib-save-{:016x}-{}", hasher.finish(), std::process::id())
}

#[cfg(not(windows))]
fn rename_over(temporary: &Path, target: &Path, _bytes: &[u8]) -> io::Result<()> {
    fs::rename(temporary, target)
}

#[cfg(windows)]
fn rename_over(temporary: &Path, target: &Path, bytes: &[u8]) -> io::Result<()> {
    for _ in 0..10 {
        match fs::rename(temporary, target) {
            Err(err) if err.kind() == io::ErrorKind::PermissionDenied => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            other => return other,
        }
    }
    fs::write(target, bytes)?;
    let _ = fs::remove_file(temporary);
    Ok(())
}

/// Whether `destination`, which is there, is only `source` found by another
/// spelling, since the storage ignores case: a phone's, a Mac's, Windows'.
///
/// Where case counts, a file found by a name is listed by that very name, and
/// is then another one. Storage can also tell apart letters that are one in
/// lower case here, so with two such names listed, which was found is not
/// known, and it is taken for another one too.
fn is_respelling(source: &Path, destination: &Path) -> io::Result<bool> {
    let lower = |name: &OsStr| name.to_string_lossy().to_lowercase();
    let (Some(parent), Some(old), Some(new)) =
        (destination.parent(), source.file_name(), destination.file_name())
    else {
        return Ok(false);
    };
    if source.parent() != Some(parent) || lower(old) != lower(new) {
        return Ok(false);
    }
    let mut alike = 0;
    for entry in fs::read_dir(parent)? {
        let name = entry?.file_name();
        if name == new {
            return Ok(false);
        }
        if lower(&name) == lower(new) {
            alike += 1;
        }
    }
    Ok(alike < 2)
}

/// Whether the folder that `path` is in lists it by exactly that name.
fn is_spelled(path: &Path) -> io::Result<bool> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Ok(false);
    };
    for entry in fs::read_dir(parent)? {
        if entry?.file_name() == name {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Rename `source` to `destination`, another spelling of the same name.
///
/// Linux takes the two for one file where a folder ignores case, and says that
/// it renamed it without doing anything. It then goes by way of another name,
/// and back to its old one if the second step fails.
fn respell(source: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(source, destination)?;
    if is_spelled(destination)? {
        return Ok(());
    }
    let name = source.file_name().unwrap_or_default().to_string_lossy();
    let between = source.with_file_name(temporary_name(&name));
    fs::rename(source, &between)?;
    fs::rename(&between, destination).inspect_err(|_| {
        let _ = fs::rename(&between, source);
    })
}

fn modified_millis(path: &Path) -> io::Result<u128> {
    Ok(fs::metadata(path)?
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|since| since.as_millis())
        .unwrap_or(0))
}

/// A note's file as it was read.
struct OnDisk {
    modified: u128,
    bytes: Vec<u8>,
}

impl OnDisk {
    fn stamp(&self) -> String {
        stamp_of(self.modified, &self.bytes)
    }

    /// Whether most of its line breaks are `\r\n`. A file with both kinds gets
    /// the one it has more of, which changes the fewest lines.
    fn has_windows_breaks(&self) -> bool {
        let breaks = self.bytes.iter().filter(|&&byte| byte == b'\n').count();
        let windows = self.bytes.windows(2).filter(|pair| pair == b"\r\n").count();
        windows * 2 > breaks
    }
}

/// `text` with `\r\n`, and a `\r` alone, as `\n`: all that the editor takes
/// for a line break.
fn with_newlines(text: String) -> String {
    if text.contains('\r') {
        text.replace("\r\n", "\n").replace('\r', "\n")
    } else {
        text
    }
}

/// `<modified>-<length>-<hash>`. The hash need not be stable across builds:
/// stamps live only as long as the window that holds them.
fn stamp_of(modified: u128, text: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{modified}-{}-{:016x}", text.len(), hasher.finish())
}

/// Whether two stamps describe the same text, whenever it was written.
fn same_text(a: Option<&str>, b: Option<&str>) -> bool {
    fn text(stamp: &str) -> &str {
        stamp.split_once('-').map_or(stamp, |(_, rest)| rest)
    }
    a.map(text) == b.map(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A vault in a fresh temporary directory, removed when the test ends.
    struct Fixture {
        vault: Vault,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!("nib-vault-test-{name}"));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Self { vault: Vault::new(root) }
        }

        fn put(&self, relative: &str, text: &str) {
            self.vault.write(relative, text).unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.vault.root());
        }
    }

    #[test]
    fn resolve_keeps_paths_inside_the_vault() {
        let f = Fixture::new("resolve");
        assert!(f.vault.resolve("note.md").is_ok());
        assert!(f.vault.resolve("folder/note.md").is_ok());

        for bad in ["../escape.md", "folder/../../escape.md", "/etc/passwd.md", "note.txt", ""] {
            assert!(f.vault.resolve(bad).is_err(), "should have refused {bad:?}");
        }
    }

    #[test]
    fn images_are_read_from_inside_the_vault_only() {
        let f = Fixture::new("image");
        fs::create_dir_all(f.vault.root().join("pics")).unwrap();
        fs::write(f.vault.root().join("pics/dot.PNG"), b"\x89PNG").unwrap();
        fs::write(f.vault.root().join("pics/notes.txt"), "not an image").unwrap();
        f.put("note.md", "a note");

        assert_eq!(f.vault.image("pics/dot.PNG").unwrap(), (b"\x89PNG".to_vec(), "image/png"));
        assert!(matches!(f.vault.image("pics/gone.jpg"), Err(Error::NotFound(_))));
        for bad in ["pics/notes.txt", "note.md", "../escape.png", "pics/../../escape.png", "/etc/x.png", ""] {
            assert!(matches!(f.vault.image(bad), Err(Error::Rejected(_))), "should have refused {bad:?}");
        }
    }

    #[test]
    fn an_image_is_added_beside_the_notes_and_replaces_nothing() {
        let f = Fixture::new("add-image");
        f.vault.add_image("trip/a.png", b"\x89PNG").unwrap();
        assert_eq!(f.vault.image("trip/a.png").unwrap(), (b"\x89PNG".to_vec(), "image/png"));

        assert!(matches!(f.vault.add_image("trip/a.png", b"other"), Err(Error::Exists(_))));
        assert_eq!(fs::read(f.vault.root().join("trip/a.png")).unwrap(), b"\x89PNG");
        // Nothing is left beside it, such as the file a save writes first.
        assert_eq!(fs::read_dir(f.vault.root().join("trip")).unwrap().count(), 1);

        for bad in ["../out.png", "/tmp/out.png"] {
            assert!(matches!(f.vault.add_image(bad, b"x"), Err(Error::Rejected(_))), "should have refused {bad:?}");
        }
        for bad in ["note.md", "run.sh", "photo.heic", ""] {
            assert!(matches!(f.vault.add_image(bad, b"x"), Err(Error::NotAnImage(_))), "should have refused {bad:?}");
        }
        assert!(matches!(f.vault.add_image(".git/a.png", b"x"), Err(Error::Unlisted(_))));
    }

    #[test]
    fn an_image_whose_name_is_taken_gets_the_next_free_one() {
        let f = Fixture::new("free-image");
        assert_eq!(f.vault.free_image_path("trip/a.b.jpg").unwrap(), "trip/a.b.jpg");
        for expected in ["trip/a.b.jpg", "trip/a.b 2.jpg", "trip/a.b 3.jpg"] {
            let free = f.vault.free_image_path("trip/a.b.jpg").unwrap();
            assert_eq!(free, expected);
            f.vault.add_image(&free, b"x").unwrap();
        }
        assert_eq!(f.vault.free_image_path("a.b.jpg").unwrap(), "a.b.jpg");

        assert!(matches!(f.vault.free_image_path("../a.png"), Err(Error::Rejected(_))));
        assert!(matches!(f.vault.free_image_path("trip/a.heic"), Err(Error::NotAnImage(_))));
        assert!(matches!(f.vault.free_image_path(".a.png"), Err(Error::Unlisted(_))));
    }

    #[test]
    fn a_picked_image_is_told_to_be_in_the_vault_or_not() {
        let f = Fixture::new("picked-image");
        let outside = Fixture::new("picked-image-outside");
        f.vault.add_image("trip/a.PNG", b"x").unwrap();
        outside.vault.add_image("b.png", b"y").unwrap();
        let (root, elsewhere) = (f.vault.root(), outside.vault.root());
        let picked = |path: PathBuf| f.vault.picked_image(&path).unwrap();
        let image = |name: &str, inside: Option<&str>| PickedImage {
            name: name.to_string(),
            inside: inside.map(str::to_string),
        };

        assert_eq!(picked(root.join("trip/a.PNG")), image("a.PNG", Some("trip/a.PNG")));
        assert_eq!(picked(elsewhere.join("b.png")), image("b.png", None));
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            // A folder of the vault that is really elsewhere, and the vault
            // come to by another way than the one it was opened by.
            symlink(elsewhere, root.join("linked")).unwrap();
            assert_eq!(picked(root.join("linked/b.png")), image("b.png", Some("linked/b.png")));
            symlink(root, elsewhere.join("vault")).unwrap();
            assert_eq!(picked(elsewhere.join("vault/trip/a.PNG")), image("a.PNG", Some("trip/a.PNG")));
        }
        assert!(matches!(f.vault.picked_image(&elsewhere.join("b.heic")), Err(Error::NotAnImage(_))));
        assert!(matches!(f.vault.picked_image(&elsewhere.join("gone.png")), Err(Error::Io(_))));
    }

    #[test]
    fn a_picked_image_is_copied_whole_and_replaces_nothing() {
        let f = Fixture::new("copy-image");
        let outside = Fixture::new("copy-image-outside");
        outside.vault.add_image("b.png", b"\x89PNG").unwrap();
        outside.put("secret.md", "not an image");
        let from = outside.vault.root().join("b.png");

        f.vault.copy_image(&from, "trip/b.png").unwrap();
        assert_eq!(f.vault.image("trip/b.png").unwrap().0, b"\x89PNG");
        assert_eq!(fs::read(&from).unwrap(), b"\x89PNG");

        assert!(matches!(f.vault.copy_image(&from, "trip/b.png"), Err(Error::Exists(_))));
        let empty = outside.vault.root().join("empty.png");
        fs::write(&empty, "").unwrap();
        assert!(matches!(f.vault.copy_image(&empty, "empty.png"), Err(Error::Io(_))));
        assert!(!f.vault.root().join("empty.png").exists());
        let secret = outside.vault.root().join("secret.md");
        assert!(matches!(f.vault.copy_image(&secret, "secret.png"), Err(Error::NotAnImage(_))));
    }

    #[test]
    fn base64_is_read_back_as_the_bytes_it_was_made_of() {
        for (text, bytes) in
            [("", &b""[..]), ("Zg==", b"f"), ("Zm8=", b"fo"), ("Zm9v", b"foo"), ("iVBOR/8=", b"\x89PNG\xff")]
        {
            assert_eq!(from_base64(text).as_deref(), Some(bytes), "{text}");
        }
        for bad in ["Zg", "Zg=", "Z===", "Zm9v\n", "Zm-v", "Z=9v"] {
            assert_eq!(from_base64(bad), None, "{bad}");
        }
    }

    #[test]
    fn writing_a_note_creates_its_folder() {
        let f = Fixture::new("write");
        f.put("deep/inside/note.md", "hello");
        assert_eq!(f.vault.read("deep/inside/note.md").unwrap(), "hello");
    }

    #[test]
    fn reading_a_missing_note_is_not_found() {
        let f = Fixture::new("missing");
        assert!(matches!(f.vault.read("nope.md"), Err(Error::NotFound(_))));
    }

    #[test]
    fn list_walks_subdirectories_and_skips_dotfiles() {
        let f = Fixture::new("list");
        f.put("b.md", "");
        f.put("a.md", "");
        f.put("sub/c.md", "");
        fs::create_dir_all(f.vault.root().join(".hidden")).unwrap();
        fs::write(f.vault.root().join(".hidden/x.md"), "").unwrap();
        fs::write(f.vault.root().join("not-a-note.txt"), "").unwrap();

        assert_eq!(f.vault.list().unwrap(), vec!["a.md", "b.md", "sub/c.md"]);
    }

    #[test]
    fn node_modules_is_not_part_of_the_vault() {
        let f = Fixture::new("node-modules");
        f.put("a.md", "a needle, see [[b]]\n");
        f.put("sub/b.md", "");
        for dir in ["node_modules/pkg", "sub/node_modules/pkg"] {
            fs::create_dir_all(f.vault.root().join(dir)).unwrap();
            fs::write(f.vault.root().join(dir).join("README.md"), "a needle, see [[a]]\n").unwrap();
        }

        assert_eq!(f.vault.list().unwrap(), vec!["a.md", "sub/b.md"]);
        assert_eq!(f.vault.folders().unwrap(), vec!["sub"]);
        let hits: Vec<String> = f.vault.search("needle", 10).unwrap().into_iter().map(|m| m.path).collect();
        assert_eq!(hits, vec!["a.md"]);
        let notes = f.vault.list().unwrap();
        assert_eq!(f.vault.links(&notes).unwrap().links.keys().collect::<Vec<_>>(), vec!["a.md"]);
    }

    #[test]
    fn nothing_is_made_by_a_name_that_is_not_listed() {
        let f = Fixture::new("unlisted");
        f.put("a.md", "body");
        f.vault.create_folder("sub").unwrap();
        let unlisted = |made: Result<()>| assert!(matches!(made, Err(Error::Unlisted(_))), "{made:?}");

        for note in [".env.md", "...later.md", ".git/a.md", "sub/.b/c.md", "node_modules/a.md"] {
            unlisted(f.vault.rename("a.md", note));
            unlisted(f.vault.write_if_unchanged(note, "", None).map(drop));
            // Opened by a link, it would be made once something is typed.
            unlisted(f.vault.read(note).map(drop));
        }
        for folder in [".env", "sub/.b", "node_modules", "sub/node_modules/pkg"] {
            unlisted(f.vault.create_folder(folder));
            unlisted(f.vault.rename_folder("sub", folder));
        }

        let made: Vec<_> = fs::read_dir(f.vault.root()).unwrap().map(|entry| entry.unwrap().file_name()).collect();
        assert_eq!(made.len(), 2, "{made:?}");
        assert_eq!(f.vault.read("a.md").unwrap(), "body");
        // Only a folder by that very name is left out.
        f.vault.rename("a.md", "node_modules.md").unwrap();
        assert_eq!(f.vault.list().unwrap(), vec!["node_modules.md"]);
    }

    #[test]
    fn nothing_is_given_a_name_that_no_link_can_hold() {
        let f = Fixture::new("unlinkable");
        f.put("a.md", "body");
        f.vault.create_folder("sub").unwrap();
        let unlinkable = |made: Result<()>| assert!(matches!(made, Err(Error::Unlinkable(_))), "{made:?}");

        for name in ["a|b", "|", "x]] y", "a]", "a [b", "a [[b]]", "a [b [c]]", "a [[b]] c", "sub/a|b", "a|b/c"] {
            let note = format!("{name}.md");
            unlinkable(f.vault.rename("a.md", &note));
            unlinkable(f.vault.write_if_unchanged(&note, "", None).map(drop));
            unlinkable(f.vault.read(&note).map(drop));
            unlinkable(f.vault.create_folder(name));
            unlinkable(f.vault.rename_folder("sub", name));
        }
        assert_eq!(f.vault.list().unwrap(), vec!["a.md"]);
        assert_eq!(f.vault.folders().unwrap(), vec!["sub"]);

        // Brackets that a link can hold are no reason to refuse.
        let mut from = "a.md".to_string();
        for name in ["a [b]", "[b] a", "a] b", "a [b] [c]"] {
            let to = format!("{name}.md");
            f.vault.rename(&from, &to).unwrap();
            f.put("link.md", &format!("[see [[{name}]]] and [[{name}|label]]"));
            assert_eq!(f.vault.links(&["link.md".into()]).unwrap().links["link.md"], [name, name]);
            from = to;
        }
    }

    // Windows takes a `\` for a folder's.
    #[cfg(unix)]
    #[test]
    fn a_backslash_at_the_end_of_a_name_is_refused() {
        let f = Fixture::new("backslash");
        f.put("a.md", "body");
        assert!(matches!(f.vault.rename("a.md", "a\\.md"), Err(Error::Unlinkable(_))));
    }

    // Windows takes no `|` in a name.
    #[cfg(unix)]
    #[test]
    fn a_name_no_link_can_hold_can_stay() {
        let f = Fixture::new("unlinkable-there");
        fs::create_dir(f.vault.root().join("x|y")).unwrap();
        fs::write(f.vault.root().join("x|y/a|b.md"), "body").unwrap();

        f.vault.write_if_unchanged("x|y/new.md", "", None).unwrap();
        f.vault.rename("x|y/new.md", "x|y/newer.md").unwrap();
        f.vault.rename("x|y/a|b.md", "a|b.md").unwrap();
        f.vault.rename_folder("x|y", "sub/x|y").unwrap();
        f.vault.rename("a|b.md", "a.md").unwrap();
        assert_eq!(f.vault.list().unwrap(), vec!["a.md", "sub/x|y/newer.md"]);
    }

    #[test]
    fn links_are_read_as_the_shared_cases_say() {
        for case in include_str!("../links.txt").lines().filter(|line| !line.starts_with("//")) {
            let (text, expected) = case.split_once(" =>").expect("a case is `text => targets`");
            let expected: Vec<&str> = expected.split(';').map(str::trim).filter(|target| !target.is_empty()).collect();
            assert_eq!(wiki_targets(text), expected, "in {text:?}");
        }
    }

    #[test]
    fn a_note_that_is_there_is_kept_whatever_it_is_called() {
        let f = Fixture::new("unlisted-there");
        fs::create_dir_all(f.vault.root().join(".github")).unwrap();
        fs::write(f.vault.root().join(".github/README.md"), "before").unwrap();

        let (text, stamp) = f.vault.read_stamped(".github/README.md").unwrap();
        assert_eq!(text, "before");
        f.vault.write_if_unchanged(".github/README.md", "after", Some(&stamp)).unwrap();
        // And can be given a name that is listed.
        f.vault.rename(".github/README.md", "README.md").unwrap();
        assert_eq!(f.vault.read("README.md").unwrap(), "after");
    }

    #[test]
    fn search_finds_lines_in_subdirectories() {
        let f = Fixture::new("search");
        f.put("a.md", "nothing here\nthe needle is here\n");
        f.put("sub/b.md", "also a needle\n");

        let hits = f.vault.search("needle", 10).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0], Match { path: "a.md".into(), line: 2, text: "the needle is here".into() });
        assert_eq!(hits[1].path, "sub/b.md");
    }

    #[test]
    fn search_lists_hits_by_path() {
        // The browser check expects `x-c.md` before `x/b.md` too.
        let f = Fixture::new("order");
        f.put("x/b.md", "needle\n");
        f.put("x-c.md", "needle\nneedle\n");
        f.put("a.md", "needle\n");

        let hits = f.vault.search("needle", 10).unwrap();
        let order: Vec<_> = hits.iter().map(|hit| (hit.path.as_str(), hit.line)).collect();
        assert_eq!(order, [("a.md", 1), ("x-c.md", 1), ("x-c.md", 2), ("x/b.md", 1)]);
    }

    #[test]
    fn search_is_smart_about_case() {
        let f = Fixture::new("case");
        f.put("a.md", "Needle\nneedle\n");

        // All lower case: case is ignored.
        assert_eq!(f.vault.search("needle", 10).unwrap().len(), 2);
        // A capital in the query means it is meant.
        let exact = f.vault.search("Needle", 10).unwrap();
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0].line, 1);
    }

    #[test]
    fn search_respects_its_limit_and_ignores_an_empty_query() {
        let f = Fixture::new("limit");
        f.put("a.md", "x\nx\nx\nx\n");
        assert_eq!(f.vault.search("x", 2).unwrap().len(), 2);
        assert!(f.vault.search("   ", 10).unwrap().is_empty());
    }

    #[test]
    fn rename_moves_a_note_and_makes_its_folder() {
        let f = Fixture::new("rename");
        f.put("old.md", "body");

        f.vault.rename("old.md", "folder/new.md").unwrap();
        assert_eq!(f.vault.read("folder/new.md").unwrap(), "body");
        assert!(matches!(f.vault.read("old.md"), Err(Error::NotFound(_))));
    }

    #[test]
    fn rename_refuses_to_replace_a_note() {
        let f = Fixture::new("rename-clash");
        f.put("a.md", "first");
        f.put("b.md", "second");

        assert!(matches!(f.vault.rename("a.md", "b.md"), Err(Error::Exists(_))));
        assert_eq!(f.vault.read("a.md").unwrap(), "first");
        assert_eq!(f.vault.read("b.md").unwrap(), "second");
    }

    #[test]
    fn renaming_a_note_to_itself_does_nothing() {
        let f = Fixture::new("rename-same");
        f.put("a.md", "body");
        f.vault.rename("a.md", "a.md").unwrap();
        assert_eq!(f.vault.read("a.md").unwrap(), "body");
    }

    /// Whether the filesystem the tests run on takes two spellings of a name
    /// for one, as a Mac's and Windows' do by default and Linux's does not.
    fn ignores_case(f: &Fixture) -> bool {
        fs::write(f.vault.root().join(".Probe"), "").unwrap();
        f.vault.root().join(".probe").exists()
    }

    #[test]
    fn a_note_can_be_renamed_by_case_alone() {
        let f = Fixture::new("rename-case");
        f.put("Shelf/Todo.md", "body");

        f.vault.rename("Shelf/Todo.md", "Shelf/todo.md").unwrap();
        assert_eq!(f.vault.list().unwrap(), vec!["Shelf/todo.md"]);
        assert_eq!(f.vault.read("Shelf/todo.md").unwrap(), "body");
        let left = fs::read_dir(f.vault.root().join("Shelf")).unwrap().count();
        assert_eq!(left, 1, "something was left beside the note");
    }

    #[test]
    fn a_folder_can_be_renamed_by_case_alone() {
        let f = Fixture::new("folder-rename-case");
        f.put("Shelf/one.md", "a");
        f.put("Shelf/deeper/two.md", "b");

        f.vault.rename_folder("Shelf", "shelf").unwrap();
        assert_eq!(f.vault.list().unwrap(), vec!["shelf/deeper/two.md", "shelf/one.md"]);
        assert_eq!(f.vault.folders().unwrap(), vec!["shelf", "shelf/deeper"]);
        assert_eq!(f.vault.read("shelf/deeper/two.md").unwrap(), "b");
        let left = fs::read_dir(f.vault.root()).unwrap().count();
        assert_eq!(left, 1, "something was left beside the folder");
    }

    #[test]
    fn rename_refuses_another_note_whatever_its_case() {
        let f = Fixture::new("rename-case-clash");
        f.put("Todo.md", "first");
        f.put("other.md", "second");

        if ignores_case(&f) {
            assert!(matches!(f.vault.rename("other.md", "todo.md"), Err(Error::Exists(_))));
        } else {
            f.put("todo.md", "third");
            assert!(matches!(f.vault.rename("Todo.md", "todo.md"), Err(Error::Exists(_))));
            assert_eq!(f.vault.read("todo.md").unwrap(), "third");
        }
        assert_eq!(f.vault.read("Todo.md").unwrap(), "first");
        assert_eq!(f.vault.read("other.md").unwrap(), "second");
    }

    #[test]
    fn two_names_alike_but_for_case_are_not_taken_for_one() {
        let f = Fixture::new("respelling-two");
        let at = |name: &str| f.vault.root().join(name);
        f.put("Todo.md", "first");
        assert!(is_respelling(&at("Todo.md"), &at("todo.md")).unwrap());

        if !ignores_case(&f) {
            f.put("TODO.md", "second");
            assert!(!is_respelling(&at("Todo.md"), &at("todo.md")).unwrap());
        }
    }

    #[test]
    fn rename_folder_refuses_another_folder_whatever_its_case() {
        let f = Fixture::new("folder-rename-case-clash");
        f.put("Shelf/one.md", "a");
        f.put("rack/two.md", "b");

        if ignores_case(&f) {
            assert!(matches!(f.vault.rename_folder("rack", "shelf"), Err(Error::Exists(_))));
        } else {
            f.vault.create_folder("shelf").unwrap();
            assert!(matches!(f.vault.rename_folder("Shelf", "shelf"), Err(Error::Exists(_))));
        }
        assert_eq!(f.vault.list().unwrap(), vec!["Shelf/one.md", "rack/two.md"]);
    }

    #[test]
    fn rename_stays_inside_the_vault() {
        let f = Fixture::new("rename-escape");
        f.put("a.md", "body");
        assert!(f.vault.rename("a.md", "../escaped.md").is_err());
        assert!(f.vault.rename("../escaped.md", "b.md").is_err());
    }

    /// What a reader holding the note open sees across a save says how the
    /// save was made: written in place, it would see the new text or none.
    #[cfg(unix)]
    #[test]
    fn a_save_replaces_the_note_rather_than_rewriting_it() {
        let f = Fixture::new("atomic");
        f.put("a.md", "old text");
        let mut held = fs::File::open(f.vault.root().join("a.md")).unwrap();

        f.put("a.md", "new text, longer");

        let mut seen = String::new();
        io::Read::read_to_string(&mut held, &mut seen).unwrap();
        assert_eq!(seen, "old text");
        assert_eq!(f.vault.read("a.md").unwrap(), "new text, longer");
        let left: Vec<_> = fs::read_dir(f.vault.root())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left, ["a.md"]);
    }

    #[test]
    fn a_save_that_fails_leaves_the_note_as_it_was() {
        let f = Fixture::new("atomic-fail");
        f.put("a.md", "kept");
        // Something already sits where the new text would be written first.
        let blocker = temporary_name("a.md");
        fs::create_dir(f.vault.root().join(&blocker)).unwrap();

        assert!(f.vault.write("a.md", "lost").is_err());
        assert_eq!(f.vault.read("a.md").unwrap(), "kept");
    }

    #[test]
    fn a_note_with_a_name_near_the_limit_can_be_saved() {
        let f = Fixture::new("atomic-long");
        let name = format!("{}.md", "a".repeat(247));
        f.put(&name, "one");
        f.put(&name, "two");
        assert_eq!(f.vault.read(&name).unwrap(), "two");
    }

    /// How Syncthing and many virus scanners read a file: other programs may
    /// read and write it but not delete it, which also refuses a rename over
    /// it.
    #[cfg(windows)]
    #[test]
    fn a_save_lands_while_another_program_reads_the_note() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        const FILE_SHARE_WRITE: u32 = 2;
        let f = Fixture::new("atomic-shared");
        f.put("a.md", "old text");
        let held = fs::File::options()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .open(f.vault.root().join("a.md"))
            .unwrap();

        f.put("a.md", "new text, longer");

        assert_eq!(f.vault.read("a.md").unwrap(), "new text, longer");
        drop(held);
        let left: Vec<_> = fs::read_dir(f.vault.root())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left, ["a.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_save_keeps_the_notes_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::new("atomic-mode");
        f.put("a.md", "one");
        let path = f.vault.root().join("a.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();

        f.put("a.md", "two");

        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn a_save_writes_through_a_symlinked_note() {
        let f = Fixture::new("atomic-link");
        f.put("real.md", "one");
        std::os::unix::fs::symlink("real.md", f.vault.root().join("link.md")).unwrap();

        f.put("link.md", "two");

        let link = f.vault.root().join("link.md");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(f.vault.read("real.md").unwrap(), "two");
    }

    #[test]
    fn a_stamp_changes_when_the_note_does() {
        let f = Fixture::new("stamp");
        assert_eq!(f.vault.stamp("absent.md").unwrap(), None);

        f.put("a.md", "one");
        let first = f.vault.stamp("a.md").unwrap().unwrap();
        // Same length, different content, and on a filesystem with coarse
        // times the same time too: the length alone would miss this.
        f.put("a.md", "two");
        assert_ne!(f.vault.stamp("a.md").unwrap().unwrap(), first);
    }

    #[test]
    fn a_time_that_moves_on_its_own_is_not_a_clash() {
        let f = Fixture::new("settled");
        let saved = f.vault.write("a.md", "as saved").unwrap();

        // What a phone's FUSE `/sdcard` can do: the time settles after the
        // write, with the text untouched.
        let file = fs::File::options().write(true).open(f.vault.resolve("a.md").unwrap()).unwrap();
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000)).unwrap();
        drop(file);
        let settled = f.vault.stamp("a.md").unwrap().unwrap();
        assert_ne!(settled, saved, "the stamp still carries the time to show");

        f.vault.write_if_unchanged("a.md", "typed after", Some(&saved)).unwrap();
        assert_eq!(f.vault.read("a.md").unwrap(), "typed after");
    }

    #[test]
    fn a_note_read_with_its_stamp_can_be_written_back() {
        let f = Fixture::new("read-stamped");
        f.put("a.md", "on disk");
        let (text, stamp) = f.vault.read_stamped("a.md").unwrap();
        assert_eq!(text, "on disk");
        assert_eq!(Some(stamp.clone()), f.vault.stamp("a.md").unwrap());
        f.vault.write_if_unchanged("a.md", "mine", Some(&stamp)).unwrap();
        assert!(matches!(f.vault.read_stamped("absent.md"), Err(Error::NotFound(_))));
    }

    #[test]
    fn a_note_keeps_its_windows_line_breaks() {
        let f = Fixture::new("windows-breaks");
        let file = f.vault.root().join("a.md");
        let raw = || fs::read_to_string(&file).unwrap();
        fs::write(&file, "one\r\ntwo\r\n").unwrap();

        let (text, stamp) = f.vault.read_stamped("a.md").unwrap();
        assert_eq!(text, "one\ntwo\n");
        let stamp = f.vault.write_if_unchanged("a.md", "one\ntwo\nthree\n", Some(&stamp)).unwrap();
        assert_eq!(raw(), "one\r\ntwo\r\nthree\r\n");
        // The stamp is of the file, not of the text as it was handed over.
        f.vault.write_if_unchanged("a.md", "one\n", Some(&stamp)).unwrap();
        assert_eq!(raw(), "one\r\n");
        f.vault.write("a.md", "whatever\nis there\n").unwrap();
        assert_eq!(raw(), "whatever\r\nis there\r\n");
    }

    #[test]
    fn a_note_with_both_kinds_of_line_break_gets_the_one_it_has_more_of() {
        let f = Fixture::new("mixed-breaks");
        let file = f.vault.root().join("a.md");
        for (before, after) in [
            ("a\r\nb\r\nc\n", "x\r\ny\r\n"),
            ("a\r\nb\nc\n", "x\ny\n"),
            ("a\rb", "x\ny\n"),
            ("no break", "x\ny\n"),
        ] {
            fs::write(&file, before).unwrap();
            assert!(!f.vault.read("a.md").unwrap().contains('\r'));
            f.vault.write("a.md", "x\ny\n").unwrap();
            assert_eq!(fs::read_to_string(&file).unwrap(), after, "over {before:?}");
        }
    }

    #[test]
    fn writing_over_a_note_that_moved_on_is_refused() {
        let f = Fixture::new("conflict");
        f.put("a.md", "as it was read");
        let seen = f.vault.stamp("a.md").unwrap();

        // Unchanged since: the write goes through and returns the new stamp.
        let after = f.vault.write_if_unchanged("a.md", "mine", seen.as_deref()).unwrap();
        assert_eq!(f.vault.read("a.md").unwrap(), "mine");

        // Something else writes to it.
        f.put("a.md", "theirs");

        // Now the stale stamp is refused, and nothing is lost.
        let refused = f.vault.write_if_unchanged("a.md", "mine again", Some(&after));
        assert!(matches!(refused, Err(Error::Conflict(_))));
        assert_eq!(f.vault.read("a.md").unwrap(), "theirs");
    }

    #[test]
    fn creating_a_note_expects_it_to_be_absent() {
        let f = Fixture::new("create");
        // Nothing there, and the writer believed so.
        f.vault.write_if_unchanged("new.md", "body", None).unwrap();
        assert_eq!(f.vault.read("new.md").unwrap(), "body");

        // Believing it absent when it is not is the same conflict.
        assert!(matches!(
            f.vault.write_if_unchanged("new.md", "again", None),
            Err(Error::Conflict(_))
        ));
    }

    #[test]
    fn folders_are_made_and_removed_with_what_is_in_them() {
        let f = Fixture::new("folders");
        f.vault.create_folder("shelf").unwrap();
        f.put("shelf/one.md", "a");
        f.put("shelf/deeper/two.md", "b");

        assert_eq!(f.vault.list().unwrap(), vec!["shelf/deeper/two.md", "shelf/one.md"]);

        f.vault.delete_folder("shelf").unwrap();
        assert!(f.vault.list().unwrap().is_empty());
        // Already gone is what was asked for.
        f.vault.delete_folder("shelf").unwrap();
    }

    #[test]
    fn renaming_a_folder_takes_what_is_in_it() {
        let f = Fixture::new("folder-rename");
        f.put("shelf/one.md", "a");
        f.put("shelf/deeper/two.md", "b");
        f.vault.create_folder("shelf/empty").unwrap();

        f.vault.rename_folder("shelf", "rack").unwrap();
        assert_eq!(f.vault.list().unwrap(), vec!["rack/deeper/two.md", "rack/one.md"]);
        assert_eq!(f.vault.folders().unwrap(), vec!["rack", "rack/deeper", "rack/empty"]);
        assert_eq!(f.vault.read("rack/deeper/two.md").unwrap(), "b");
    }

    #[test]
    fn renaming_a_folder_refuses_a_name_that_is_taken() {
        let f = Fixture::new("folder-rename-taken");
        f.put("shelf/one.md", "a");
        f.put("rack/two.md", "b");
        fs::write(f.vault.root().join("loose"), "").unwrap();

        assert!(matches!(f.vault.rename_folder("shelf", "rack"), Err(Error::Exists(_))));
        assert!(matches!(f.vault.rename_folder("shelf", "loose"), Err(Error::Exists(_))));
        assert!(matches!(f.vault.rename_folder("gone", "elsewhere"), Err(Error::NotFound(_))));
        assert!(f.vault.rename_folder("shelf", "shelf/inner").is_err());
        assert!(f.vault.rename_folder("shelf", "../outside").is_err());
        assert!(f.vault.rename_folder("", "rack2").is_err());
        assert_eq!(f.vault.list().unwrap(), vec!["rack/two.md", "shelf/one.md"]);
    }

    #[test]
    fn folders_are_listed_even_with_nothing_in_them() {
        let f = Fixture::new("folder-list");
        f.vault.create_folder("empty").unwrap();
        f.vault.create_folder("holds/deeper").unwrap();
        f.put("holds/deeper/note.md", "");
        f.put("loose.md", "");
        fs::create_dir_all(f.vault.root().join(".hidden")).unwrap();

        assert_eq!(f.vault.folders().unwrap(), vec!["empty", "holds", "holds/deeper"]);
    }

    #[test]
    fn the_index_holds_the_notes_and_the_folders() {
        let f = Fixture::new("index");
        f.vault.create_folder("empty").unwrap();
        f.put("b.md", "");
        f.put("holds/deeper/note.md", "");
        f.put("holds/a.md", "");
        fs::create_dir_all(f.vault.root().join(".hidden")).unwrap();
        fs::write(f.vault.root().join(".hidden/x.md"), "").unwrap();
        fs::write(f.vault.root().join("holds/not-a-note.txt"), "").unwrap();

        let index = f.vault.index().unwrap();
        assert_eq!(index.notes, vec!["b.md", "holds/a.md", "holds/deeper/note.md"]);
        assert_eq!(index.folders, vec!["empty", "holds", "holds/deeper"]);
        assert_eq!(index.notes, f.vault.list().unwrap());
        assert_eq!(index.folders, f.vault.folders().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_linked_to_one_it_is_inside_is_not_walked_again() {
        let f = Fixture::new("link-loop");
        f.put("top.md", "");
        f.put("holds/note.md", "");
        std::os::unix::fs::symlink("..", f.vault.root().join("holds/up")).unwrap();
        std::os::unix::fs::symlink(".", f.vault.root().join("here")).unwrap();

        let index = f.vault.index().unwrap();
        assert_eq!(index.notes, vec!["holds/note.md", "top.md"]);
        assert_eq!(index.folders, vec!["holds"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_is_still_part_of_the_vault() {
        let f = Fixture::new("link-folder");
        let elsewhere = std::env::temp_dir().join("nib-vault-test-link-folder-elsewhere");
        let _ = fs::remove_dir_all(&elsewhere);
        fs::create_dir_all(elsewhere.join("deeper")).unwrap();
        fs::write(elsewhere.join("deeper/note.md"), "").unwrap();
        // A link back into the vault from the folder linked to: the walk
        // went through a link to get here, and has to see the loop anyway.
        std::os::unix::fs::symlink(f.vault.root(), elsewhere.join("vault")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, f.vault.root().join("linked")).unwrap();
        f.put("top.md", "");

        let index = f.vault.index().unwrap();
        let _ = fs::remove_dir_all(&elsewhere);
        assert_eq!(index.notes, vec!["linked/deeper/note.md", "top.md"]);
        assert_eq!(index.folders, vec!["linked", "linked/deeper"]);
    }

    /// A junction is the link Windows lets anyone make, without the right
    /// to make symlinks.
    #[cfg(windows)]
    #[test]
    fn a_junction_back_into_the_vault_is_not_walked_again() {
        let f = Fixture::new("junction-loop");
        f.put("top.md", "");
        f.put("holds/note.md", "");
        let junction = f.vault.root().join("holds").join("up");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(f.vault.root())
            .status()
            .unwrap();
        assert!(made.success());

        let index = f.vault.index();
        // Removed before the fixture's `remove_dir_all` can go through it.
        fs::remove_dir(&junction).unwrap();
        let index = index.unwrap();
        assert_eq!(index.notes, vec!["holds/note.md", "top.md"]);
        assert_eq!(index.folders, vec!["holds"]);
    }

    #[test]
    fn making_a_folder_that_is_there_is_refused() {
        let f = Fixture::new("folder-exists");
        f.vault.create_folder("shelf").unwrap();
        assert!(matches!(f.vault.create_folder("shelf"), Err(Error::Exists(_))));
    }

    #[test]
    fn folder_paths_stay_inside_the_vault_and_spare_its_root() {
        let f = Fixture::new("folder-escape");
        for bad in ["..", "../outside", "/tmp", "shelf/../..", "", "   "] {
            assert!(f.vault.resolve_folder(bad).is_err(), "should have refused {bad:?}");
        }
        // The root is not a folder the vault can be asked to remove.
        assert!(f.vault.delete_folder("").is_err());
    }

    #[test]
    fn delete_removes_a_note_and_forgives_a_missing_one() {
        let f = Fixture::new("delete");
        f.put("gone.md", "body");

        f.vault.delete("gone.md").unwrap();
        assert!(matches!(f.vault.read("gone.md"), Err(Error::NotFound(_))));
        // Deleting what is not there has already achieved what was asked.
        f.vault.delete("gone.md").unwrap();
    }

    #[test]
    fn delete_stays_inside_the_vault() {
        let f = Fixture::new("delete-escape");
        assert!(f.vault.delete("../outside.md").is_err());
        assert!(f.vault.delete("/etc/hosts.md").is_err());
    }

    #[test]
    fn links_takes_the_target_before_the_pipe() {
        let f = Fixture::new("links");
        f.put("a.md", "see [[Other]] and [[Note|some alias]] and [[]] and [[unclosed\n");
        f.put("b.md", "no links here\n");

        let links = f.vault.links(&f.vault.list().unwrap()).unwrap().links;
        assert_eq!(links.get("a.md").unwrap(), &vec!["Other".to_string(), "Note".to_string()]);
        assert!(!links.contains_key("b.md"), "a note with no links should not appear");
    }

    #[test]
    fn tags_are_read_with_the_links() {
        let f = Fixture::new("tags");
        f.put(
            "a.md",
            "# Heading #inside\n\
             #first, then #two-part/sub and #first again.\n\
             not#glued, C# and #12 are not tags, nor is https://x.org/#frag\n\
             `#code` and ``a ` #still code`` but #after-code is\n\
             ```\n#fenced\n```\n\
             > ~~~ md\n> #quoted-fence\n> ~~~\n\
             - #in-a-list 2026\n\
             #dag\u{e5}r\n",
        );
        f.put("b.md", "no tags, # just a heading\n");

        let tags = f.vault.links(&f.vault.list().unwrap()).unwrap().tags;
        assert_eq!(
            tags.get("a.md").unwrap(),
            &["inside", "first", "two-part/sub", "after-code", "in-a-list", "dag\u{e5}r"].map(String::from).to_vec(),
        );
        assert!(!tags.contains_key("b.md"), "a note with no tags should not appear");
    }

    #[test]
    fn tags_are_read_as_the_shared_cases_say() {
        for case in include_str!("../tags.txt").lines().filter(|line| !line.starts_with("//")) {
            let (text, expected) = case.split_once(" =>").expect("a case is `text => tags`");
            let expected: Vec<String> = expected.split_whitespace().map(String::from).collect();
            assert_eq!(tags_in(&text.replace("\\n", "\n")), expected, "in {text:?}");
        }
    }

    #[test]
    fn links_are_read_from_the_notes_asked_for_only() {
        let f = Fixture::new("links-asked");
        f.put("a.md", "see [[A target]]\n");
        f.put("sub/b.md", "see [[B target]]\n");
        // Beside the vault, where a path with `..` in it would reach.
        // Removed on drop, so a failing test does not leave it behind.
        struct Outside(std::path::PathBuf);
        impl Drop for Outside {
            fn drop(&mut self) {
                let _ = fs::remove_file(&self.0);
            }
        }
        let outside = Outside(f.vault.root().with_extension("md"));
        fs::write(&outside.0, "see [[Outside]]\n").unwrap();

        let asked = ["sub/b.md", "gone.md", "../nib-vault-test-links-asked.md"].map(String::from);
        let links = f.vault.links(&asked).unwrap().links;
        assert_eq!(links.keys().collect::<Vec<_>>(), vec!["sub/b.md"]);
        assert_eq!(links["sub/b.md"], vec!["B target".to_string()]);
    }

    #[test]
    fn subdirectories_are_the_folders_one_level_down() {
        let f = Fixture::new("browse");
        let root = f.vault.root().to_path_buf();
        fs::create_dir_all(root.join("Beta/inside")).unwrap();
        fs::create_dir_all(root.join("alpha")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("note.md"), "a note is not a folder").unwrap();

        // Case-insensitively sorted, one level deep, and nothing dotted.
        assert_eq!(subdirectories(&root).unwrap(), vec!["alpha".to_string(), "Beta".to_string()]);
        assert_eq!(subdirectories(&root.join("Beta")).unwrap(), vec!["inside".to_string()]);
    }

    #[test]
    fn subdirectories_says_why_it_could_not_look() {
        let f = Fixture::new("browse-missing");
        // A directory that is not there is an error rather than an empty
        // listing: the picker has to say so, not draw an empty folder.
        let err = subdirectories(&f.vault.root().join("nowhere")).unwrap_err();
        assert!(matches!(err, Error::Io(_)), "expected the io error, got {err:?}");
    }

    #[test]
    fn writable_answers_for_a_directory_that_is_not_there() {
        let f = Fixture::new("writable");
        assert!(writable(f.vault.root()));
        assert!(!writable(&f.vault.root().join("nowhere")));
        // The probe cleans up after itself: a vault is not left with a file
        // in it that nobody wrote.
        assert!(f.vault.list().unwrap().is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn a_folder_that_cannot_be_read_is_not_the_end_of_the_vault() {
        use std::os::unix::fs::PermissionsExt;

        let f = Fixture::new("unreadable");
        f.put("top.md", "readable");
        f.put("deep/note.md", "also readable");
        let shut = f.vault.root().join("shut");
        fs::create_dir_all(shut.join("inside")).unwrap();
        fs::set_permissions(&shut, fs::Permissions::from_mode(0o000)).unwrap();

        // What `/sdcard/Android/data` is on a phone: a directory inside the
        // vault that nothing is let into. The rest of the vault still lists.
        let notes = f.vault.list().unwrap();
        assert_eq!(notes, vec!["deep/note.md".to_string(), "top.md".to_string()]);
        assert_eq!(f.vault.folders().unwrap(), vec!["deep".to_string(), "shut".to_string()]);

        // Put it back, or the fixture cannot clean up after itself.
        fs::set_permissions(&shut, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn a_vault_that_cannot_be_read_at_all_says_so() {
        let f = Fixture::new("gone");
        let missing = Vault::new(f.vault.root().join("nowhere"));
        // Not there is not an error: the first note written makes it.
        assert!(missing.list().unwrap().is_empty());
        assert!(missing.is_empty().unwrap());
    }

    #[test]
    fn moving_a_vault_takes_its_notes_and_folders_along() {
        let from = Fixture::new("move-from");
        let into = Fixture::new("move-into");
        from.put("a.md", "a");
        from.put("sub/deep/b.md", "b");
        from.vault.create_folder("empty").unwrap();
        fs::write(from.vault.root().join("sub/pic.png"), [0, 255]).unwrap();
        into.put("sub/c.md", "c");
        let written = UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000);
        let note = fs::File::options().write(true).open(from.vault.root().join("a.md")).unwrap();
        note.set_modified(written).unwrap();
        drop(note);

        move_into(from.vault.root(), into.vault.root()).unwrap();
        let moved = fs::metadata(into.vault.root().join("a.md")).unwrap();
        assert_eq!(moved.modified().unwrap(), written, "not edited by being moved");
        assert_eq!(into.vault.list().unwrap(), ["a.md", "sub/c.md", "sub/deep/b.md"]);
        assert_eq!(into.vault.read("sub/deep/b.md").unwrap(), "b");
        assert_eq!(fs::read(into.vault.root().join("sub/pic.png")).unwrap(), [0, 255]);
        assert_eq!(into.vault.folders().unwrap(), ["empty", "sub", "sub/deep"]);
        assert!(from.vault.is_empty().unwrap(), "nothing is left behind");
    }

    #[test]
    fn moving_a_vault_replaces_nothing() {
        let from = Fixture::new("move-clash-from");
        let into = Fixture::new("move-clash-into");
        for (name, mine, theirs) in [("same", "x", "x"), ("other", "mine", "theirs"), ("twice", "new", "old")] {
            from.put(&format!("{name}.md"), mine);
            into.put(&format!("{name}.md"), theirs);
        }
        into.put("twice 2.md", "older");

        move_into(from.vault.root(), into.vault.root()).unwrap();
        assert_eq!(
            into.vault.list().unwrap(),
            ["other 2.md", "other.md", "same.md", "twice 2.md", "twice 3.md", "twice.md"],
        );
        assert_eq!(into.vault.read("other.md").unwrap(), "theirs");
        assert_eq!(into.vault.read("other 2.md").unwrap(), "mine");
        assert_eq!(into.vault.read("twice 3.md").unwrap(), "new");
        assert!(from.vault.is_empty().unwrap());
    }

    // Windows has no such names to move.
    #[cfg(unix)]
    #[test]
    fn moving_a_vault_changes_the_names_the_new_place_refuses() {
        let from = Fixture::new("move-names-from");
        let into = Fixture::new("move-names-into");
        from.put("Why?.md", "why");
        from.put("a: b/at 12:30.md", "half past");
        from.put("plain.md", "plain");
        into.put("Why_.md", "another");

        move_named(from.vault.root(), into.vault.root(), true, &mut HashSet::new()).unwrap();
        assert_eq!(into.vault.list().unwrap(), ["Why_ 2.md", "Why_.md", "a_ b/at 12_30.md", "plain.md"]);
        assert_eq!(into.vault.read("Why_ 2.md").unwrap(), "why");
        assert_eq!(into.vault.read("Why_.md").unwrap(), "another");
        assert_eq!(into.vault.read("a_ b/at 12_30.md").unwrap(), "half past");
        assert!(from.vault.is_empty().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn moving_a_vault_keeps_notes_whose_names_become_one_apart() {
        let into = Fixture::new("move-apart-into");
        // The second time as after a move cut short before it removed anything.
        for round in ["move-apart-from", "move-apart-again"] {
            let from = Fixture::new(round);
            for name in ["Why?.md", "Why:.md", "a?/b.md", "a:/b.md", "c\u{7f}.md"] {
                from.put(name, "");
            }
            move_named(from.vault.root(), into.vault.root(), true, &mut HashSet::new()).unwrap();
            assert_eq!(into.vault.list().unwrap(), ["Why_ 2.md", "Why_.md", "a_/b 2.md", "a_/b.md", "c_.md"]);
            assert!(from.vault.is_empty().unwrap());
        }
    }

    #[cfg(unix)]
    #[test]
    fn moving_a_vault_keeps_the_names_the_new_place_takes() {
        let from = Fixture::new("move-kept-from");
        let into = Fixture::new("move-kept-into");
        from.put("Why?.md", "why");

        move_into(from.vault.root(), into.vault.root()).unwrap();
        assert_eq!(into.vault.list().unwrap(), ["Why?.md"]);
        assert_eq!(fs::read_dir(into.vault.root()).unwrap().count(), 1, "nothing else is left there");
    }

    #[test]
    fn what_cannot_be_moved_stays_and_the_rest_moves() {
        let from = Fixture::new("move-stuck-from");
        let into = Fixture::new("move-stuck-into");
        from.put("a.md", "a");
        from.put("taken/b.md", "b");
        from.put("z.md", "z");
        // A file where a folder has to go.
        fs::write(into.vault.root().join("taken"), "").unwrap();

        assert!(move_into(from.vault.root(), into.vault.root()).is_err());
        assert_eq!(into.vault.list().unwrap(), ["a.md", "z.md"]);
        assert_eq!(from.vault.list().unwrap(), ["taken/b.md"]);
    }

    #[test]
    fn is_empty_asks_about_the_directory_rather_than_the_notes() {
        let f = Fixture::new("empty");
        assert!(f.vault.is_empty().unwrap());

        // Anything at all counts, note or not: a directory with something
        // else's files in it is not a vault waiting for a demo note.
        fs::write(f.vault.root().join("photo.jpg"), b"not a note").unwrap();
        assert!(!f.vault.is_empty().unwrap());
        assert!(f.vault.list().unwrap().is_empty());
    }
}
