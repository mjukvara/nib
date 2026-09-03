export const sample = `# Live preview

Move the cursor into any styled text and the **markdown syntax reappears**.
Move it away and the syntax hides again. That is the whole trick.

Try it on *emphasis*, on **strong emphasis**, on ~~strikethrough~~, and on
\`inline code\`. Notice that arrow keys step *over* the hidden markers instead
of getting stuck inside them.

## Links

An [inline link](https://codemirror.net) collapses to just its text.
A [[wiki link]] collapses to its target — that one is a custom Lezer
extension, about 30 lines in \`src/wikilink.ts\`.

### Blockquotes

> The quote marker hides per line, and reveals when the cursor is on that line.
> Put the cursor here to see it.

### Code blocks

Fences stay visible on purpose — hiding them is a widget problem, not a
decoration problem, and widgets are the next step.

\`\`\`ts
const hide = Decoration.replace({})
\`\`\`

#### Lists

- Bullets stay visible, the way Obsidian keeps them
- Nested syntax still works: **bold inside a list**
  - and deeper

1. Ordered lists too
2. Second item

---

That is roughly 150 lines of editor. Everything else is a notes app.
`
