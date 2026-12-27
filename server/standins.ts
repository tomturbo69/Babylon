import { FetchRequest } from './files'

/**
 * Harmless stand-ins for what a browser has and a server lacks. Scripts are written for players: they make labels, play sounds and store
 * settings. None of that means anything here, but it must not stop the part of a script that does.
 */

type Bag = Record<PropertyKey, unknown>
/** Any property, call or `new` gives another one of these; as a number it is 0, as a text empty, as a list without entries. */
export function anything(known: Bag = {}): any {
  let result: unknown
  const again = () => (result ??= anything())
  return new Proxy(function () {} as unknown as Bag, {
    get(_, key) {
      if (Object.hasOwn(known, key)) return known[key]
      // Not a promise, or `await` would wait forever.
      if (key === 'then') return undefined
      if (key === Symbol.toPrimitive) return (hint: string) => (hint === 'string' ? '' : 0)
      if (key === Symbol.iterator) return function* () { /* nothing */ }
      if (key === 'length') return 0
      if (key === 'toString') return () => ''
      if (key === 'valueOf') return () => 0
      if (typeof key === 'symbol') return undefined
      return known[key] = anything()
    },
    set(_, key, value) { known[key] = value; return true },
    has: (_, key) => Object.hasOwn(known, key),
    apply: again,
    construct: () => again() as object,
  })
}

type Handler = ((e: Event) => void) | null | undefined
const NOWHERE = { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
const pixels = (width: number, height: number) => ({ width, height, colorSpace: 'srgb', data: new Uint8ClampedArray(Math.max(0, Math.floor(width) * Math.floor(height) * 4)) })
const style = () => new Proxy({ setProperty(this: Bag, k: string, v: string) { this[k] = v }, getPropertyValue(this: Bag, k: string) { return this[k] ?? '' }, removeProperty(this: Bag, k: string) { delete this[k]; return '' } } as Bag, { get: (t, k) => t[k] ?? '' })

class Target extends EventTarget {
  override dispatchEvent(e: Event): boolean {
    const done = super.dispatchEvent(e)
    ;((this as unknown as Bag)[`on${e.type}`] as Handler)?.call(this, e)
    return done
  }
}

/** Keeps its children and attributes, so that code which walks through them comes to an end. */
class Element extends Target {
  readonly tagName: string
  readonly nodeName: string
  readonly nodeType: number = 1
  id = ''; value = ''; title = ''; type = ''; name = ''; href = ''
  checked = false; disabled = false; hidden = false; tabIndex = -1; isContentEditable = false; isConnected = true
  volume = 1; currentTime = 0; duration = 0; paused = true; muted = false; loop = false
  width = 300; height = 150; clientWidth = 0; clientHeight = 0; offsetWidth = 0; offsetHeight = 0; offsetLeft = 0; offsetTop = 0; scrollTop = 0; scrollLeft = 0; scrollHeight = 0; scrollWidth = 0
  readonly complete = true; readonly naturalWidth = 1; readonly naturalHeight = 1
  readonly style = style()
  readonly dataset: Record<string, string> = {}
  readonly childNodes: Element[] = []
  parentNode: Element | null = null
  private readonly names = new Set<string>()
  private readonly attributes = new Map<string, string>()
  private readonly found = new Map<string, Element>()
  private html = ''
  private text = ''
  private source = ''
  private context: unknown

  constructor(tag = 'div') { super(); this.tagName = this.nodeName = tag.toUpperCase() }

  get className(): string { return [...this.names].join(' ') }
  set className(v: string) { this.names.clear(); for (const n of String(v).split(/\s+/)) if (n) this.names.add(n) }
  get classList() {
    const { names } = this
    return {
      add: (...n: string[]) => { for (const x of n) names.add(x) }, remove: (...n: string[]) => { for (const x of n) names.delete(x) }, contains: (n: string) => names.has(n),
      toggle: (n: string, on = !names.has(n)) => { if (on) names.add(n); else names.delete(n); return on }, replace: (a: string, b: string) => { const had = names.delete(a); if (had) names.add(b); return had },
    }
  }
  get children(): Element[] { return this.childNodes.filter(c => c.nodeType === 1) }
  get childElementCount(): number { return this.children.length }
  get firstChild(): Element | null { return this.childNodes[0] ?? null }
  get lastChild(): Element | null { return this.childNodes.at(-1) ?? null }
  get firstElementChild(): Element | null { return this.children[0] ?? null }
  get lastElementChild(): Element | null { return this.children.at(-1) ?? null }
  get parentElement(): Element | null { return this.parentNode }
  get nextSibling(): Element | null { const all = this.parentNode?.childNodes; return all?.[all.indexOf(this) + 1] ?? null }
  get previousSibling(): Element | null { const all = this.parentNode?.childNodes; return all?.[all.indexOf(this) - 1] ?? null }
  get nextElementSibling(): Element | null { return this.nextSibling }
  get previousElementSibling(): Element | null { return this.previousSibling }
  get ownerDocument(): unknown { return (globalThis as unknown as Bag).document }
  get content(): Element { return this }
  get options(): Element[] { return this.children }

  get textContent(): string { return this.text }
  set textContent(v: string) { this.replaceChildren(); this.text = String(v ?? '') }
  get innerText(): string { return this.text }
  set innerText(v: string) { this.textContent = v }
  get innerHTML(): string { return this.html }
  set innerHTML(v: string) { this.replaceChildren(); this.html = String(v) }
  get outerHTML(): string { return this.html }
  /** Pictures and sounds report at once that they are there, so nobody waits for them. */
  get src(): string { return this.source }
  set src(v: string) { this.source = String(v); if (v) setTimeout(() => { for (const type of ['loadeddata', 'canplay', 'canplaythrough', 'load']) this.dispatchEvent(new Event(type)) }) }

  appendChild<T extends Element>(c: T): T { this.append(c); return c }
  append(...all: (Element | string)[]): void { this.insert(this.childNodes.length, all) }
  prepend(...all: (Element | string)[]): void { this.insert(0, all) }
  insertBefore<T extends Element>(c: T, before: Element | null): T { const at = before ? this.childNodes.indexOf(before) : -1; this.insert(at < 0 ? this.childNodes.length : at, [c]); return c }
  after(...all: (Element | string)[]): void { const p = this.parentNode; p?.insert(p.childNodes.indexOf(this) + 1, all) }
  before(...all: (Element | string)[]): void { const p = this.parentNode; p?.insert(p.childNodes.indexOf(this), all) }
  private insert(at: number, all: (Element | string)[]): void {
    for (const c of all) {
      if (typeof c === 'string') { this.text += c; continue }
      // What a fragment holds moves out of it.
      for (const one of c.nodeType === 11 ? [...c.childNodes] : [c]) {
        const had = this.childNodes.indexOf(one)
        one.remove()
        if (had >= 0 && had < at) at--
        this.childNodes.splice(at++, 0, one)
        one.parentNode = this
      }
    }
  }
  removeChild<T extends Element>(c: T): T { if (c.parentNode === this) c.remove(); return c }
  replaceChild<T extends Element>(next: Element, c: T): T { this.insertBefore(next, c); return this.removeChild(c) }
  replaceWith(...all: (Element | string)[]): void { this.before(...all); this.remove() }
  replaceChildren(...all: (Element | string)[]): void { for (const c of this.childNodes.splice(0)) c.parentNode = null; this.found.clear(); this.html = this.text = ''; this.append(...all) }
  remove(): void { const all = this.parentNode?.childNodes, at = all?.indexOf(this) ?? -1; if (at >= 0) all!.splice(at, 1); this.parentNode = null }
  contains(e: Element | null): boolean { for (let n = e; n; n = n.parentNode) if (n === this) return true; return false }
  hasChildNodes(): boolean { return this.childNodes.length > 0 }
  insertAdjacentHTML(_where: string, html: string): void { this.html += html }
  insertAdjacentElement(where: string, e: Element): Element { if (where === 'afterbegin') this.prepend(e); else if (where === 'beforeend') this.append(e); else if (where === 'beforebegin') this.before(e); else this.after(e); return e }
  insertAdjacentText(): void {}
  cloneNode(): Element { return new Element(this.tagName) }

  setAttribute(name: string, value: string): void { this.attributes.set(name, String(value)); if (name === 'id') this.id = String(value); if (name === 'class') this.className = value }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null }
  hasAttribute(name: string): boolean { return this.attributes.has(name) }
  removeAttribute(name: string): void { this.attributes.delete(name) }
  toggleAttribute(name: string, on = !this.attributes.has(name)): boolean { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); return on }

  /** Understands `tag`, `#id`, `.class` and combinations of them; of a path only the last part. */
  matches(selector: string): boolean {
    return selector.split(',').some(s => {
      const last = s.trim().split(/[\s>+~]+/).at(-1) ?? '', parts = last.match(/^[\w-]+|[#.][\w-]+/g)
      return !!parts && parts.join('') === last && parts.every(p => (p[0] === '#' ? this.id === p.slice(1) : p[0] === '.' ? this.names.has(p.slice(1)) : this.tagName === p.toUpperCase()))
    })
  }
  closest(selector: string): Element | null { for (let n: Element | null = this; n; n = n.parentNode) if (n.matches(selector)) return n; return null }
  querySelectorAll(selector: string): Element[] { return this.childNodes.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]) }
  querySelector(selector: string): Element | null {
    const there = this.querySelectorAll(selector)[0]
    if (there) return there
    // What was written as HTML is not taken apart; whoever asks for a piece of it gets one.
    const from = this.withHtml()
    if (!from) return null
    let e = from.found.get(selector)
    if (!e) from.found.set(selector, e = new Element())
    return e
  }
  private withHtml(): Element | null { if (this.html) return this; for (const c of this.childNodes) { const e = c.withHtml(); if (e) return e } return null }
  getElementsByClassName(name: string): Element[] { return this.querySelectorAll(`.${name}`) }
  getElementsByTagName(name: string): Element[] { return this.querySelectorAll(name) }

  getBoundingClientRect() { return { ...NOWHERE, toJSON: () => NOWHERE } }
  getClientRects(): unknown[] { return [] }
  focus(): void {}
  blur(): void {}
  click(): void {}
  select(): void {}
  scrollTo(): void {}
  scrollBy(): void {}
  scrollIntoView(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean { return false }
  async requestPointerLock(): Promise<void> {}
  async requestFullscreen(): Promise<void> {}
  animate(): unknown { return anything({ finished: Promise.resolve() }) }
  getAnimations(): unknown[] { return [] }
  attachShadow(): Element { return new Element() }
  showModal(): void {}
  show(): void {}
  close(): void {}
  async play(): Promise<void> {}
  pause(): void {}
  load(): void {}
  canPlayType(): string { return '' }
  getContext(kind: string): unknown {
    if (kind !== '2d') return null
    return this.context ??= anything({ canvas: this, measureText: () => ({ width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0 }), getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h), createImageData: (w: number, h: number) => pixels(w, h) })
  }
  toDataURL(): string { return 'data:,' }
  toBlob(done: (b: Blob | null) => void): void { setTimeout(() => done(null)) }
  async convertToBlob(): Promise<Blob> { return new Blob([]) }
  transferToImageBitmap(): unknown { return picture(this.width, this.height) }
  captureStream(): unknown { return anything() }
}
const picture = (width: number, height: number) => ({ width, height, close() {} })
class Other extends Element { override readonly nodeType: number; constructor(tag: string, type: number) { super(tag); this.nodeType = type } }
class Canvas extends Element { constructor(width = 300, height = 150) { super('canvas'); this.width = width; this.height = height } }

class Document extends Element {
  override readonly nodeType = 9
  readonly documentElement = new Element('html'); readonly head = new Element('head'); readonly body = new Element('body')
  readonly visibilityState = 'visible'; readonly readyState = 'complete'; readonly pointerLockElement = null; readonly fullscreenElement = null; readonly currentScript = null; readonly referrer = ''
  cookie = ''
  readonly fonts = { ready: Promise.resolve(), status: 'loaded', load: async () => [], check: () => true, add() {}, delete() {}, clear() {}, forEach() {} }
  constructor(readonly baseURI: string, canvas: Element) {
    super('#document')
    this.append(this.documentElement)
    this.documentElement.append(this.head, this.body)
    canvas.id = 'game'
    this.body.append(canvas)
  }
  get activeElement(): Element { return this.body }
  createElement(tag: string): Element { return tag.toLowerCase() === 'canvas' ? new Canvas() : new Element(tag) }
  createElementNS(_: string, tag: string): Element { return this.createElement(tag) }
  createTextNode(text: string): Element { const e = new Other('#text', 3); e.textContent = text; return e }
  createComment(): Element { return new Other('#comment', 8) }
  createDocumentFragment(): Element { return new Other('#document-fragment', 11) }
  createEvent(): Event { return new Event('') }
  getElementById(id: string): Element | null { return this.querySelector(`#${id}`) }
  exitPointerLock(): void {}
  async exitFullscreen(): Promise<void> {}
  execCommand(): boolean { return false }
  hasFocus(): boolean { return true }
  elementFromPoint(): Element | null { return null }
}

class Storage {
  private readonly items = new Map<string, string>()
  get length(): number { return this.items.size }
  key(n: number): string | null { return [...this.items.keys()][n] ?? null }
  getItem(k: string): string | null { return this.items.get(String(k)) ?? null }
  setItem(k: string, v: string): void { this.items.set(String(k), String(v)) }
  removeItem(k: string): void { this.items.delete(String(k)) }
  clear(): void { this.items.clear() }
}
class AudioStandIn {
  constructor() {
    const empty = () => ({ length: 0, duration: 0, sampleRate: 48000, numberOfChannels: 0, getChannelData: () => new Float32Array(0), copyToChannel() {}, copyFromChannel() {} })
    return anything({ state: 'suspended', currentTime: 0, sampleRate: 48000, resume: async () => {}, suspend: async () => {}, close: async () => {}, addEventListener() {}, removeEventListener() {}, decodeAudioData: async () => empty(), createBuffer: empty }) as AudioStandIn
  }
}
class Watcher { observe(): void {} unobserve(): void {} disconnect(): void {} takeRecords(): unknown[] { return [] } }
class InputEvent extends Event { constructor(type: string, init: EventInit & Bag = {}) { super(type, init); for (const [k, v] of Object.entries(init)) if (!(k in this)) (this as unknown as Bag)[k] = v } }

/** `base`: the folder that relative addresses start from. Returns the canvas of the game. */
export function installStandIns(base: string): HTMLCanvasElement {
  const canvas = new Canvas(1280, 720), events = new Target(), document = new Document(base, canvas)
  Object.assign(canvas, { clientWidth: 1280, clientHeight: 720 })
  const address = new URL('http://localhost/'), later = (fn: (t: number) => void) => Number(setTimeout(() => fn(performance.now()), 16))
  const names: Bag = {
    window: globalThis, self: globalThis, parent: globalThis, top: globalThis, document,
    location: { href: address.href, origin: address.origin, protocol: address.protocol, host: address.host, hostname: address.hostname, port: '', pathname: '/', search: '', hash: '', assign() {}, replace() {}, reload() {}, toString: () => address.href },
    history: { length: 1, state: null, pushState() {}, replaceState() {}, back() {}, forward() {}, go() {} },
    screen: { width: 1280, height: 720, availWidth: 1280, availHeight: 720, colorDepth: 24, orientation: { type: 'landscape-primary', angle: 0, lock: async () => {}, unlock() {}, addEventListener() {}, removeEventListener() {} } },
    navigator: {
      userAgent: `Node.js/${process.versions.node}`, language: 'en', languages: ['en'], platform: process.platform, onLine: true, maxTouchPoints: 0, hardwareConcurrency: 1, getGamepads: () => [], vibrate: () => false, sendBeacon: () => false,
      clipboard: { writeText: async () => {}, readText: async () => '' }, permissions: { query: async () => ({ state: 'denied', addEventListener() {} }) },
    },
    innerWidth: 1280, innerHeight: 720, outerWidth: 1280, outerHeight: 720, devicePixelRatio: 1, scrollX: 0, scrollY: 0,
    localStorage: new Storage(), sessionStorage: new Storage(),
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
    requestAnimationFrame: later, cancelAnimationFrame: (id: number) => clearTimeout(id), requestIdleCallback: later, cancelIdleCallback: (id: number) => clearTimeout(id),
    matchMedia: (media: string) => Object.assign(new Target(), { media, matches: false, addListener() {}, removeListener() {} }), getComputedStyle: () => style(), getSelection: () => null,
    alert() {}, confirm: () => false, prompt: () => null, open: () => null, focus() {}, blur() {}, print() {}, scrollTo() {},
    Node: Element, Element, HTMLElement: Element, SVGElement: Element, HTMLDivElement: Element, HTMLInputElement: class extends Element {}, HTMLTextAreaElement: class extends Element {}, HTMLSelectElement: class extends Element {}, HTMLButtonElement: Element, HTMLMediaElement: Element,
    HTMLAudioElement: class extends Element {}, HTMLVideoElement: class extends Element {}, HTMLImageElement: class extends Element {}, HTMLCanvasElement: Canvas, OffscreenCanvas: Canvas, Document,
    Image: class extends Element { constructor() { super('img') } }, Audio: class extends Element { constructor(src = '') { super('audio'); this.src = src } }, Path2D: anything(), DOMParser: class { parseFromString() { return new Document(base, new Canvas()) } },
    createImageBitmap: async (from: { width?: number; height?: number }, o?: { resizeWidth?: number; resizeHeight?: number } | number) => (typeof o === 'object' ? picture(o.resizeWidth ?? from.width ?? 1, o.resizeHeight ?? from.height ?? 1) : picture(from.width ?? 1, from.height ?? 1)),
    AudioContext: AudioStandIn, webkitAudioContext: AudioStandIn, OfflineAudioContext: AudioStandIn, speechSynthesis: anything(), SpeechSynthesisUtterance: class {},
    ResizeObserver: Watcher, MutationObserver: Watcher, IntersectionObserver: Watcher,
    UIEvent: InputEvent, KeyboardEvent: InputEvent, MouseEvent: InputEvent, PointerEvent: InputEvent, WheelEvent: InputEvent, TouchEvent: InputEvent, FocusEvent: InputEvent, GamepadEvent: InputEvent,
    FontFace: class { async load() { return this } }, CSS: { supports: () => false, escape: (s: string) => s }, XMLHttpRequest: FetchRequest,
  }
  for (const [name, value] of Object.entries(names)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: false })
  return canvas as unknown as HTMLCanvasElement
}
