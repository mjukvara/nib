import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { EditorState } from "@codemirror/state"
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
} from "@codemirror/view"
import { livePreview } from "./livePreview"
import { sample } from "./sample"
import { wikiLink } from "./wikilink"

const state = EditorState.create({
  doc: sample,
  extensions: [
    history(),
    drawSelection(),
    highlightActiveLine(),
    EditorView.lineWrapping,
    // `base` matters: the default is plain CommonMark, without GFM strikethrough
    // or task lists. This also installs markdownKeymap, which gives list
    // continuation on Enter for free.
    markdown({ base: markdownLanguage, extensions: [wikiLink] }),
    livePreview,
    keymap.of([...defaultKeymap, ...historyKeymap]),
  ],
})

new EditorView({ state, parent: document.querySelector("#app")! })
