import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { languages } from "@codemirror/language-data"
import { syntaxHighlighting } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
} from "@codemirror/view"
import { codeHighlighting } from "./highlight"
import { livePreview } from "./livePreview"
import { loadNote, saveNote } from "./vault"
import { wikiLink } from "./wikilink"

const SAVE_DEBOUNCE_MS = 500

const note = decodeURIComponent(location.hash.slice(1)) || "TODO.md"
const statusEl = document.querySelector<HTMLElement>("#status")!

function status(text: string, state: "idle" | "pending" | "error" = "idle") {
  statusEl.textContent = text
  statusEl.dataset.state = state
}

let saveTimer: ReturnType<typeof setTimeout> | undefined

function scheduleSave(text: string) {
  status("unsaved", "pending")
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    try {
      await saveNote(note, text)
      status(`saved ${new Date().toLocaleTimeString()}`)
    } catch (err) {
      status(String(err), "error")
    }
  }, SAVE_DEBOUNCE_MS)
}

const autosave = EditorView.updateListener.of((update) => {
  if (update.docChanged) scheduleSave(update.state.doc.toString())
})

async function main() {
  let doc: string
  try {
    doc = await loadNote(note)
  } catch (err) {
    status(String(err), "error")
    return
  }

  const state = EditorState.create({
    doc,
    extensions: [
      history(),
      drawSelection(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      // `base` matters: the default is plain CommonMark, without GFM
      // strikethrough or task lists. This also installs markdownKeymap, which
      // gives list continuation on Enter for free.
      // `codeLanguages` is lazily imported per language, so this costs a
      // network round trip on first use rather than bundle size up front.
      markdown({
        base: markdownLanguage,
        codeLanguages: languages,
        extensions: [wikiLink],
      }),
      syntaxHighlighting(codeHighlighting),
      livePreview,
      autosave,
      keymap.of([...defaultKeymap, ...historyKeymap]),
    ],
  })

  const view = new EditorView({ state, parent: document.querySelector("#app")! })
  view.focus()
  status(note)
}

main()
