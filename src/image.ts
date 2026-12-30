import { Facet } from "@codemirror/state"

/**
 * What an image's URL in a note loads from. Supplied by the shell, which
 * knows the note and where the vault's files are served; the default
 * leaves the URL as written.
 */
export const imageSource = Facet.define<(url: string) => string, (url: string) => string>({
  combine: (sources) => sources[0] ?? ((url) => url),
})
