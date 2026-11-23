//! How a line of markdown is drawn when the cursor is not on it.
//!
//! Slint's `TextInput`, the only element that gets the input method and the
//! Android keyboard, draws its whole text in one style, and `StyledText`,
//! which has styled spans, is read-only and has no headings, task lists,
//! images or tables. So the prototype draws a note one line at a time: the
//! line with the cursor is a `TextInput` holding the raw markdown, and every
//! other line is drawn from what this module makes of it. The block syntax
//! (heading marks, list and task markers) is taken off here and drawn by the
//! UI; the inline syntax is left for `StyledText::from_markdown`.

/// What kind of line it is, as the UI draws it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Paragraph,
    /// `#` to `######`, with its level.
    Heading(u8),
    Bullet,
    /// `- [ ]` or `- [x]`.
    Task { done: bool },
    /// A fenced code line, or a fence, drawn as it is.
    Code,
    Blank,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    /// How the line is drawn.
    pub kind: Kind,
    /// Leading spaces of a list item, so that nesting shows.
    pub indent: usize,
    /// What is left for inline markdown, with the block syntax taken off.
    pub inline: String,
}

/// Splits a note into lines, keeping code fences apart so that nothing inside
/// one is read as markdown.
pub fn parse(note: &str) -> Vec<Line> {
    let mut fenced = false;
    note.split('\n')
        .map(|raw| {
            let fence = raw.trim_start().starts_with("```");
            let line = if fenced || fence {
                Line { kind: Kind::Code, indent: 0, inline: raw.to_string() }
            } else {
                line(raw)
            };
            if fence {
                fenced = !fenced;
            }
            line
        })
        .collect()
}

/// One line outside a code fence.
pub fn line(raw: &str) -> Line {
    let trimmed = raw.trim_start_matches(' ');
    let indent = raw.len() - trimmed.len();
    if trimmed.is_empty() {
        return Line { kind: Kind::Blank, indent: 0, inline: String::new() };
    }
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&hashes) && indent < 4 {
        let rest = &trimmed[hashes..];
        if rest.is_empty() || rest.starts_with(' ') {
            return Line {
                kind: Kind::Heading(hashes as u8),
                indent: 0,
                inline: rest.trim().to_string(),
            };
        }
    }
    for marker in ["- ", "* ", "+ "] {
        if let Some(rest) = trimmed.strip_prefix(marker) {
            for (task, done) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] {
                if let Some(text) = rest.strip_prefix(task) {
                    return Line { kind: Kind::Task { done }, indent, inline: text.to_string() };
                }
            }
            return Line { kind: Kind::Bullet, indent, inline: rest.to_string() };
        }
    }
    // Ordered list items and everything else keep their text: a paragraph
    // line beginning "1. " would be read as a list by `from_markdown`, which
    // numbers it itself, the same as the source.
    Line { kind: Kind::Paragraph, indent: 0, inline: raw.trim().to_string() }
}

/// Flips a task line's box in the raw text, keeping everything else.
pub fn toggle_task(raw: &str) -> Option<String> {
    let trimmed = raw.trim_start_matches(' ');
    let indent = raw.len() - trimmed.len();
    let marker = ["- ", "* ", "+ "].into_iter().find(|m| trimmed.starts_with(m))?;
    let rest = &trimmed[marker.len()..];
    let flipped = match rest.get(..3)? {
        "[ ]" => "[x]",
        "[x]" | "[X]" => "[ ]",
        _ => return None,
    };
    Some(format!("{}{}{}{}", &raw[..indent], marker, flipped, &rest[3..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_lose_their_marks() {
        assert_eq!(line("## Lists").kind, Kind::Heading(2));
        assert_eq!(line("## Lists").inline, "Lists");
        assert_eq!(line("#hashtag").kind, Kind::Paragraph);
        assert_eq!(line("####### seven").kind, Kind::Paragraph);
    }

    #[test]
    fn list_items_keep_their_nesting() {
        let item = line("  - [x] One **done**");
        assert_eq!(item.kind, Kind::Task { done: true });
        assert_eq!(item.indent, 2);
        assert_eq!(item.inline, "One **done**");
        assert_eq!(line("- A bullet").kind, Kind::Bullet);
    }

    #[test]
    fn code_fences_are_not_markdown() {
        let lines = parse("```\n# not a heading\n```\n# heading");
        let kinds: Vec<Kind> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, [Kind::Code, Kind::Code, Kind::Code, Kind::Heading(1)]);
    }

    #[test]
    fn a_task_toggles_in_place() {
        assert_eq!(toggle_task("  - [ ] Milk").as_deref(), Some("  - [x] Milk"));
        assert_eq!(toggle_task("- [X] Milk").as_deref(), Some("- [ ] Milk"));
        assert_eq!(toggle_task("- Milk"), None);
    }

    #[test]
    fn the_demo_note_parses_to_one_line_each() {
        let demo = include_str!("../../src-tauri/demo.md");
        assert_eq!(parse(demo).len(), demo.split('\n').count());
    }
}
