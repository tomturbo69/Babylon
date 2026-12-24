/** File URIs. The server writes `file:///c%3A/x`, Rust `file:///C:/x`; everything here uses `file:///c:/x`. */
export function canonicalUri(uri: string): string {
  if (!uri.startsWith('file://')) return uri
  const slash = uri.indexOf('/', 7)
  if (slash < 0) return uri
  let path: string
  try { path = decodeURIComponent(uri.slice(slash)) } catch { return uri }
  path = path.replace(/^\/([A-Za-z]):/, (_m, drive: string) => `/${drive.toLowerCase()}:`)
  return uri.slice(0, slash) + path.split('/').map((part, i) => i === 1 && /^[a-z]:$/.test(part) ? part : encodeURIComponent(part)).join('/')
}
/** Canonicalises every file URI in a raw JSON-RPC message, including the keys of a WorkspaceEdit. */
export const canonicalizeMessage = (json: string): string => json.includes('"file://') ? json.replace(/"file:\/\/[^"\\]*"/g, m => `"${canonicalUri(m.slice(1, -1))}"`) : json

export const joinUri = (rootUri: string, path: string): string => `${canonicalUri(rootUri).replace(/\/$/, '')}/${path.split('/').map(encodeURIComponent).join('/')}`

/** Project-relative path, or the absolute path of a file outside the project. */
export function pathOfUri(rootUri: string, uri: string): { path: string; external: boolean } | null {
  const full = canonicalUri(uri)
  if (!full.startsWith('file://')) return null
  const root = `${canonicalUri(rootUri).replace(/\/$/, '')}/`
  const windows = /^file:\/\/\/[a-z]:/.test(root)
  const inside = windows ? full.toLowerCase().startsWith(root.toLowerCase()) : full.startsWith(root)
  if (inside) return { path: decodeURIComponent(full.slice(root.length)), external: false }
  const absolute = decodeURIComponent(full.slice(7))
  return { path: absolute.replace(/^\/([a-z]:)/, '$1'), external: true }
}
