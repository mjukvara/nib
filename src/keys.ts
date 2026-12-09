/**
 * How a key is named where nib shows it, such as in a button's tooltip.
 *
 * Bindings are written `Mod-D`, as CodeMirror's keymaps are, and `Mod` is
 * Cmd on macOS and Ctrl elsewhere. On macOS a tooltip says `Cmd-D`, since
 * `Mod` is not a key on its keyboard; elsewhere it keeps saying `Mod-D`, as
 * `docs/using.md` does.
 */

/** Whether this is macOS, by the same test CodeMirror's keymaps use. */
export const mac = /Mac/.test(navigator.platform)

/** `binding` as this platform names it: `Mod-Shift-B` is `Cmd-Shift-B` on macOS. */
export function keys(binding: string): string {
  return mac ? binding.replace(/\bMod-/g, "Cmd-") : binding
}
