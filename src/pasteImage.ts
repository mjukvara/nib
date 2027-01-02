import { dayAndSecond } from "./daily"
import { byMiddleClick } from "./middle"

/** The kinds of image a note can show that a paste can bring, and what their files are called. */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
}

/** A pasted image: a file to be, or only where on the web it is. */
export type PastedImage = { extension: string; bytes: Promise<Blob> } | { address: string }

let lastStem = ""
let sameStem = 1

/** A file name for an image pasted `when`: the date and time, and a number for a second one within the second. */
export function imageName(when: Date, extension: string): string {
  const stem = dayAndSecond(when)
  sameStem = stem === lastStem ? sameStem + 1 : 1
  lastStem = stem
  return `${stem}${sameStem > 1 ? `-${sameStem}` : ""}.${extension}`
}

/**
 * The markdown that shows the image at `url`, which goes in `<…>` where it
 * would otherwise end early. Backticks in the two would make code of what is
 * between them.
 */
export function imageMarkdown(url: string, text = ""): string {
  const address = url.replaceAll("`", "%60")
  return `![${text.replace(/[[\]\\`]/g, "\\$&")}](${/[\s()]/.test(address) ? `<${address}>` : address})`
}

/**
 * What a file picked in the page's file field is called in the vault: its own
 * name, made safe.
 */
export function pickedName({ name: given, type, size }: { name: string; type: string; size: number }): string {
  // Android's photo picker gives a photo's number for its name.
  const number = /^(\d+)\.\w+$/.exec(given)?.[1]
  const safe = safeName((number && window.nibAndroid?.photoName?.(Number(number), size)) || given)
  if (/[^.]\.\w+$/.test(safe)) return safe
  const extension = EXTENSIONS[type]
  return extension ? `${safe || "image"}.${extension}` : safe
}

/** `name` without what a link to the file, or a file system it may be synced to, cannot hold. */
export const safeName = (name: string): string =>
  name
    .replace(/[\x00-\x1f\x7f"*/:<>?\\|[\]#%]/g, "-")
    // The vault lists no name that starts with a dot.
    .replace(/^[.\s]+/, "")
    .trim()

/**
 * Ask for an image with the system's own picker, or null when none is picked.
 * To be called as a button is pressed, or the browser refuses.
 *
 * The page's file field rather than a command of the shell: Android hands the
 * app a `content://` address and no path, and its WebView reads that and the
 * file's name by itself.
 */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const field = document.createElement("input")
    field.type = "file"
    field.accept = "image/*"
    field.addEventListener("change", () => resolve(field.files?.[0] ?? null))
    field.addEventListener("cancel", () => resolve(null))
    field.click()
  })
}

/**
 * Hand the images pasted into `content` to `paste`, and leave every other
 * paste to the editor.
 *
 * Text wins where there is any: a spreadsheet's cells come with a picture of
 * themselves.
 *
 * WebKitGTK, which the app runs in on Linux, tells the page nothing of an
 * image: the event has no files, and no types either. But it does put the
 * image into an editable element by itself. So when a paste has nothing the
 * editor could use, it is let through into one out of sight, and what lands
 * there is read back. The content policy allows `blob:` images for this.
 * Not on Android, where the event had the file for each image tried, and the
 * keyboard would go and come back with the focus: `hasSilentImages` says which
 * it is.
 *
 * To be called after `pasteOnlyWhereClicked`, whose refusals come first.
 */
export function onImagePaste(
  content: HTMLElement,
  { hasSilentImages, paste, refocus }: {
    hasSilentImages: boolean
    paste: (image: PastedImage) => void
    refocus: () => void
  },
) {
  window.addEventListener(
    "paste",
    (event) => {
      const data = event.clipboardData
      if (!data || !(event.target instanceof Node) || !content.contains(event.target)) return
      if (data.getData("text/plain") || data.getData("text/uri-list")) return

      // Several when they were copied in a file manager.
      const files = [...data.files].filter(({ type }) => type in EXTENSIONS)
      if (files.length > 0) {
        event.preventDefault()
        event.stopImmediatePropagation()
        for (const file of files) paste({ extension: EXTENSIONS[file.type]!, bytes: Promise.resolve(file) })
        return
      }

      // Only a real paste goes on to put something in the element, and a middle
      // click pastes what is selected, which is never an image.
      if (!hasSilentImages || !event.isTrusted || byMiddleClick()) return
      event.stopImmediatePropagation()
      const catcher = document.createElement("div")
      catcher.contentEditable = "true"
      catcher.style.cssText = "position: fixed; top: 0; left: -9999px"
      document.body.append(catcher)
      catcher.focus({ preventScroll: true })
      setTimeout(() => {
        const image = catcher.querySelector("img")
        catcher.remove()
        refocus()
        if (image) void readBack(image).then((read) => read && paste(read))
      })
    },
    true,
  )
}

/** The image the browser pasted, or null when it does not load. */
async function readBack(image: HTMLImageElement): Promise<PastedImage | null> {
  // Copied in a browser, it comes as the page had it, and the policy keeps
  // the app from fetching it.
  if (/^https?:/i.test(image.src)) return { address: image.src }
  try {
    await image.decode()
  } catch {
    return null
  }
  const canvas = document.createElement("canvas")
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext("2d")!.drawImage(image, 0, 0)
  const bytes = new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("it is too large"))), "image/png"),
  )
  return { extension: "png", bytes }
}
