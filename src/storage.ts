/**
 * Per-vault browser storage.
 *
 * Notes are addressed by a path relative to their vault, so two vaults can
 * hold a `TODO.md` that has nothing to do with each other. Keys carry the
 * vault so one vault's cursor positions and history do not surface in
 * another's.
 */

/**
 * Keys keep the `md:` prefix the app was named for.
 *
 * Renaming them would be tidier and would orphan every remembered cursor
 * position, tab and expanded folder, which is a worse trade than a prefix
 * that no longer matches.
 */
let namespace = "default"

export function setStorageNamespace(vault: string) {
  namespace = vault || "default"
}

export function vaultKey(kind: string, rest?: string): string {
  return `md:${namespace}:${kind}${rest === undefined ? "" : `:${rest}`}`
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode, or the quota is full. Not worth failing over.
  }
}
