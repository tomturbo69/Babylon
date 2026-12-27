import { readFile } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Left out of a server build, see `useless_on_a_server` in crates/studio-build. */
const FOR_EYES_AND_EARS = /\.(png|jpe?g|webp|bmp|tga|gif|hdr|env|cube|ktx2?|dds|basis|mp3|ogg|wav|flac|m4a|mp4|webm)$/i
const TYPES: Record<string, string> = { json: 'application/json', gltf: 'model/gltf+json', glb: 'model/gltf-binary', js: 'text/javascript', wasm: 'application/wasm', txt: 'text/plain' }

/**
 * `fetch` that also answers `file:` addresses, but only for files of the game. A picture or sound that is not there comes back empty
 * instead of as an error, because nobody will look at it.
 */
export function fileFetch(folder: string, base: string, web: typeof fetch = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    const text = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = URL.canParse(text) ? new URL(text) : new URL(text, base)
    if (url.protocol !== 'file:') return web(input, init)
    url.search = url.hash = ''
    let file: string
    try { file = fileURLToPath(url) } catch { return new Response('', { status: 400 }) }
    const inside = relative(folder, file)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return new Response('', { status: 403, statusText: 'Not a file of the game' })
    try {
      return new Response(await readFile(file), { headers: { 'content-type': TYPES[/\.(\w+)$/.exec(file)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream' } })
    } catch (e) {
      if (FOR_EYES_AND_EARS.test(file)) return new Response(new Uint8Array(0))
      const missing = ['ENOENT', 'EISDIR', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
      return new Response('', { status: missing ? 404 : 500, statusText: missing ? 'Not found' : 'Cannot be read' })
    }
  }
}

/** The part of XMLHttpRequest that Babylon's loaders use, on top of `fetch`. */
export class FetchRequest extends EventTarget {
  static readonly DONE = 4
  readonly DONE = 4
  readyState = 0; status = 0; statusText = ''; responseType = ''; responseURL = ''
  response: unknown = null
  timeout = 0; withCredentials = false
  readonly upload = new EventTarget()
  onload: ((e: Event) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  onloadend: ((e: Event) => void) | null = null
  onreadystatechange: ((e: Event) => void) | null = null
  private method = 'GET'
  private url = ''
  private headers = new Headers()
  private answered: Headers | null = null
  private abortion = new AbortController()

  open(method: string, url: string): void {
    this.abortion = new AbortController()
    Object.assign(this, { method, url: String(url), headers: new Headers(), answered: null, status: 0, statusText: '', response: null })
    this.enter(1)
  }
  setRequestHeader(name: string, value: string): void { this.headers.append(name, value) }
  getResponseHeader(name: string): string | null { return this.answered?.get(name) ?? null }
  getAllResponseHeaders(): string { return [...(this.answered ?? [])].map(([k, v]) => `${k}: ${v}\r\n`).join('') }
  overrideMimeType(): void {}
  get responseText(): string { return typeof this.response === 'string' ? this.response : '' }
  abort(): void { this.abortion.abort() }
  send(body?: BodyInit | null): void {
    const { signal } = this.abortion
    void (async () => {
      let ok = true
      try {
        const r = await fetch(this.url, { method: this.method, headers: this.headers, body: body ?? null, signal })
        const { responseType: type } = this
        const data = type === 'arraybuffer' ? await r.arrayBuffer() : type === 'blob' ? await r.blob() : type === 'json' ? await r.json() as unknown : await r.text()
        if (signal.aborted) return
        this.answered = r.headers
        Object.assign(this, { status: r.status, statusText: r.statusText, responseURL: r.url || this.url, response: data })
      } catch { if (signal.aborted) return; ok = false }
      this.enter(4)
      this.tell(ok ? 'load' : 'error')
      this.tell('loadend')
    })()
  }
  private enter(state: number): void { this.readyState = state; this.tell('readystatechange') }
  private tell(type: 'load' | 'error' | 'loadend' | 'readystatechange'): void { const e = new Event(type); this.dispatchEvent(e); this[`on${type}`]?.call(this, e) }
}
