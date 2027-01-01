//! The vault, for the dev server: one operation per line on stdin, one JSON
//! answer per line on stdout, in the order asked.
//!
//! The dev server keeps its HTTP routes and its watcher and hands the rest
//! to this, so the browser checks test the vault the app ships rather than a
//! second one written for the browser. Std only, like the crate: a request
//! is plain fields, which needs no parser, and an answer is JSON, which
//! needs only writing.
//!
//! A request is its fields joined by tabs, each with `\` written `\\`, a tab
//! `\t`, a newline `\n` and a carriage return `\r`, so that a note's text is
//! one field and a request is one line. The first field is the operation:
//!
//! ```text
//! index                          {"notes":[...],"folders":[...]}
//! read <note>                    {"text":"...","stamp":"..."}
//! write <note> <text>            "<stamp>"
//! write-if <note> <stamp> <text> "<stamp>", where `none` expects no note
//! delete <note>                  null
//! rename <from> <to>             null
//! create-folder <folder>         null
//! delete-folder <folder>         null
//! rename-folder <from> <to>      null
//! search <query> <limit>         [{"path":"...","line":1,"text":"..."}]
//! links <note>...                {"links":{...},"tags":{...}}
//! image <path>                   {"type":"image/png","data":"<base64>"}
//! add-image <path> <base64>      null
//! free-image-path <path>         "<path>"
//! ```
//!
//! The answer is `{"ok":<value>}`, or `{"error":"<kind>","message":"..."}`
//! with the kind one of `rejected`, `not-found`, `exists`, `conflict`,
//! `unlisted`, `unlinkable`, `io` and `bad-request`.

use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};

use nib_vault::{Error, Vault};

fn main() {
    let Some(root) = std::env::args_os().nth(1) else {
        eprintln!("usage: nib-vault <vault directory>");
        std::process::exit(2);
    };
    let vault = Vault::new(root);
    let stdin = io::stdin().lock();
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    for line in stdin.split(b'\n') {
        let Ok(line) = line else { break };
        let answer = answer(&vault, &line);
        // The dev server is gone when its end of the pipe is.
        if writeln!(stdout, "{answer}").and_then(|()| stdout.flush()).is_err() {
            break;
        }
    }
}

/// The answer to one request line, as one line of JSON.
fn answer(vault: &Vault, line: &[u8]) -> String {
    let Ok(line) = std::str::from_utf8(line) else {
        return failure("bad-request", "not UTF-8");
    };
    let fields: Option<Vec<String>> = line.split('\t').map(unescape).collect();
    let Some(fields) = fields else {
        return failure("bad-request", "bad escape");
    };
    match run(vault, &fields) {
        Some(Ok(value)) => format!("{{\"ok\":{value}}}"),
        Some(Err(err)) => failure(kind(&err), &err.to_string()),
        None => failure("bad-request", &format!("not an operation, or the wrong fields for it: {}", fields[0])),
    }
}

/// Do what `fields` asks, with the answer as JSON, or None when it is not an
/// operation this knows, or has the wrong fields for it.
fn run(vault: &Vault, fields: &[String]) -> Option<nib_vault::Result<String>> {
    let args: Vec<&str> = fields.iter().map(String::as_str).collect();
    Some(match args.as_slice() {
        ["index"] => vault.index().map(|index| {
            format!("{{\"notes\":{},\"folders\":{}}}", strings(&index.notes), strings(&index.folders))
        }),
        ["read", note] => vault
            .read_stamped(note)
            .map(|(text, stamp)| format!("{{\"text\":{},\"stamp\":{}}}", string(&text), string(&stamp))),
        ["write", note, text] => vault.write(note, text).map(|stamp| string(&stamp)),
        ["write-if", note, expected, text] => {
            let expected = (*expected != "none").then_some(*expected);
            vault.write_if_unchanged(note, text, expected).map(|stamp| string(&stamp))
        }
        ["delete", note] => vault.delete(note).map(|()| "null".into()),
        ["rename", from, to] => vault.rename(from, to).map(|()| "null".into()),
        ["create-folder", folder] => vault.create_folder(folder).map(|()| "null".into()),
        ["delete-folder", folder] => vault.delete_folder(folder).map(|()| "null".into()),
        ["rename-folder", from, to] => vault.rename_folder(from, to).map(|()| "null".into()),
        ["search", query, limit] => {
            let limit = limit.parse().ok()?;
            vault.search(query, limit).map(|hits| {
                let hits: Vec<String> = hits
                    .iter()
                    .map(|hit| {
                        format!(
                            "{{\"path\":{},\"line\":{},\"text\":{}}}",
                            string(&hit.path),
                            hit.line,
                            string(&hit.text)
                        )
                    })
                    .collect();
                format!("[{}]", hits.join(","))
            })
        }
        ["links", notes @ ..] => {
            let notes: Vec<String> = notes.iter().map(|note| note.to_string()).collect();
            vault
                .links(&notes)
                .map(|found| format!("{{\"links\":{},\"tags\":{}}}", map(&found.links), map(&found.tags)))
        }
        ["image", path] => vault
            .image(path)
            .map(|(bytes, kind)| format!("{{\"type\":{},\"data\":\"{}\"}}", string(kind), base64(&bytes))),
        ["add-image", path, data] => {
            let bytes = nib_vault::from_base64(data)?;
            vault.add_image(path, &bytes).map(|()| "null".into())
        }
        ["free-image-path", path] => vault.free_image_path(path).map(|free| string(&free)),
        _ => return None,
    })
}

fn kind(err: &Error) -> &'static str {
    match err {
        Error::Rejected(_) => "rejected",
        Error::NotFound(_) => "not-found",
        Error::Exists(_) => "exists",
        Error::Conflict(_) => "conflict",
        Error::Unlisted(_) => "unlisted",
        Error::Unlinkable(_) => "unlinkable",
        Error::NotAnImage(_) => "not-an-image",
        Error::Io(_) => "io",
    }
}

fn failure(kind: &str, message: &str) -> String {
    format!("{{\"error\":{},\"message\":{}}}", string(kind), string(message))
}

/// A field as it was before the dev server escaped it, or None for an
/// escape it never writes.
fn unescape(field: &str) -> Option<String> {
    let mut out = String::with_capacity(field.len());
    let mut chars = field.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        out.push(match chars.next()? {
            '\\' => '\\',
            't' => '\t',
            'n' => '\n',
            'r' => '\r',
            _ => return None,
        });
    }
    Some(out)
}

/// `text` as a JSON string.
fn string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn strings(items: &[String]) -> String {
    let items: Vec<String> = items.iter().map(|item| string(item)).collect();
    format!("[{}]", items.join(","))
}

fn map(entries: &BTreeMap<String, Vec<String>>) -> String {
    let entries: Vec<String> =
        entries.iter().map(|(key, values)| format!("{}:{}", string(key), strings(values))).collect();
    format!("{{{}}}", entries.join(","))
}

/// Standard base64, padded, as `Buffer.from(data, "base64")` reads it.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, &b)| n | (b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault(name: &str) -> Vault {
        let root = std::env::temp_dir().join(format!("nib-vault-helper-test-{name}"));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Vault::new(root)
    }

    fn ask(vault: &Vault, fields: &[&str]) -> String {
        let line: Vec<String> = fields
            .iter()
            .map(|f| f.replace('\\', "\\\\").replace('\t', "\\t").replace('\n', "\\n").replace('\r', "\\r"))
            .collect();
        answer(vault, line.join("\t").as_bytes())
    }

    #[test]
    fn a_note_written_with_tabs_and_newlines_reads_back_the_same() {
        let v = vault("roundtrip");
        let text = "a\tb\nc\\n \"quoted\"\r\n\u{1}";
        assert!(ask(&v, &["write", "x/note.md", text]).starts_with("{\"ok\":\""));
        assert_eq!(fs::read_to_string(v.root().join("x/note.md")).unwrap(), text);
        // But for its line breaks, which are read as the editor counts them.
        let read = ask(&v, &["read", "x/note.md"]);
        assert!(read.starts_with(r#"{"ok":{"text":"a\tb\nc\\n \"quoted\"\n\u0001","stamp":""#), "{read}");
        let _ = fs::remove_dir_all(v.root());
    }

    #[test]
    fn errors_name_their_kind() {
        let v = vault("errors");
        assert!(ask(&v, &["read", "gone.md"]).starts_with(r#"{"error":"not-found""#));
        assert!(ask(&v, &["read", "../out.md"]).starts_with(r#"{"error":"rejected""#));
        assert!(ask(&v, &["write-if", "new.md", "none", "first"]).starts_with(r#"{"ok":"#));
        assert!(ask(&v, &["write-if", "new.md", "none", "again"]).starts_with(r#"{"error":"conflict""#));
        assert!(ask(&v, &["create-folder", "f"]).starts_with(r#"{"ok":null"#));
        assert!(ask(&v, &["create-folder", "f"]).starts_with(r#"{"error":"exists""#));
        assert!(ask(&v, &["unknown"]).starts_with(r#"{"error":"bad-request""#));
        assert!(ask(&v, &["read"]).starts_with(r#"{"error":"bad-request""#));
        assert!(answer(&v, b"read\tbad\\escape.md").starts_with(r#"{"error":"bad-request""#));
        let _ = fs::remove_dir_all(v.root());
    }

    #[test]
    fn index_search_and_links_answer_in_json() {
        let v = vault("json");
        ask(&v, &["write", "a.md", "see [[b]] #tag"]);
        ask(&v, &["write", "f/b.md", "nothing"]);
        assert_eq!(ask(&v, &["index"]), r#"{"ok":{"notes":["a.md","f/b.md"],"folders":["f"]}}"#);
        assert_eq!(ask(&v, &["search", "see", "200"]), r#"{"ok":[{"path":"a.md","line":1,"text":"see [[b]] #tag"}]}"#);
        assert_eq!(ask(&v, &["links", "a.md", "f/b.md"]), r#"{"ok":{"links":{"a.md":["b"]},"tags":{"a.md":["tag"]}}}"#);
        assert_eq!(ask(&v, &["links"]), r#"{"ok":{"links":{},"tags":{}}}"#);
        let _ = fs::remove_dir_all(v.root());
    }

    #[test]
    fn base64_matches_the_standard_alphabet_and_padding() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"\x89PNG\xff"), "iVBOR/8=");
    }
}
