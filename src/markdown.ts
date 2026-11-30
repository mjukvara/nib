import { markdownKeymap, markdownLanguage, pasteURLAsLink } from "@codemirror/lang-markdown"
import { Language, LanguageDescription, LanguageSupport, ParseContext } from "@codemirror/language"
import { Prec } from "@codemirror/state"
import { keymap } from "@codemirror/view"
import { parseCode, type MarkdownConfig, type MarkdownParser } from "@lezer/markdown"

/**
 * Markdown as nib edits it: GFM, with `extensions` added to the parser and
 * fenced code parsed in whichever of `codeLanguages` its info string names.
 *
 * This is lang-markdown's `markdown()` without HTML. That function parses
 * HTML in the prose with lang-html, which brings the JavaScript and CSS
 * parsers along for `<script>` and `<style>`: about a third of the bundle
 * the window loads before it shows anything. nib draws HTML in a note as the
 * text it is, so that parse only coloured its tags and offered tag names
 * after `<`. A fenced `html` block still gets its colours,
 * from `codeLanguages`, which loads its language when one is first met.
 *
 * Referring to `markdown()` at all keeps all of that, and
 * `@codemirror/language-data` does, to colour a fenced `markdown` block, so
 * `vite.config.ts` points that one import at this module's `markdown` below.
 *
 * The language is built on `markdownLanguage`'s own data facet, as
 * `markdown()` builds it, so lang-markdown's commands, which ask whether
 * `markdownLanguage` is active, still find it. Folding a section under its
 * heading is left out with the HTML: nib folds nothing.
 */
export function noteMarkdown(
  config: { codeLanguages?: readonly LanguageDescription[]; extensions?: MarkdownConfig[] } = {},
): LanguageSupport {
  const { codeLanguages = [], extensions = [] } = config
  const codeParser = (info: string) => {
    // As markdown() does: the first word of the info string names it.
    const found = LanguageDescription.matchLanguageName(codeLanguages, /\S*/.exec(info)![0], true)
    if (!found) return null
    return found.support ? found.support.language.parser : ParseContext.getSkippingParser(found.load())
  }
  const base = markdownLanguage.parser as MarkdownParser
  const parser = base.configure([...extensions, parseCode({ codeParser })])
  return new LanguageSupport(new Language(markdownLanguage.data, parser, [], "markdown"), [
    Prec.high(keymap.of(markdownKeymap)),
    pasteURLAsLink,
  ])
}

/**
 * What `@codemirror/language-data` gets for a fenced `markdown` block in
 * place of lang-markdown's `markdown()`: GFM without HTML, with no wiki
 * links or tags, and nothing coloured in the fences inside it.
 */
export function markdown(): LanguageSupport {
  return noteMarkdown()
}
