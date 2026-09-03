import { HighlightStyle } from "@codemirror/language"
import { tags as t } from "@lezer/highlight"

/**
 * Colours for code inside fenced blocks only.
 *
 * Markdown's own tags are left alone deliberately -- headings, emphasis and
 * links get their appearance from the live-preview classes, and a general
 * highlight style would fight them.
 */
export const codeHighlighting = HighlightStyle.define([
  {
    tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.definitionKeyword, t.operatorKeyword],
    color: "var(--code-keyword)",
  },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--code-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--code-function)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--code-property)" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: "var(--code-punctuation)" },
  { tag: [t.escape, t.meta], color: "var(--code-meta)" },
])
