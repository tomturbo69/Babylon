import { Relay, RELAY_VERSION, type RelaySocket, type RoomInfo } from './relay'
import { DirectTransport } from './rtc'

/** How to reach a game. */
export interface NetConnectOptions {
  /** `ws://host:port`, `wss://…`, `local:` for this page only, or an address of a transport of your own. */
  url: string
  /** Games only ever meet others of the same name. */
  app: string
  /** Name of the room, case does not matter. Missing: a new code when creating, the only room of the server when joining. */
  room?: string
  create: boolean
  /** Members at most, the host included. */
  max: number
  /** The host does not play and is not counted when others look for a room. */
  dedicated?: boolean
  /** Everyone talks to everyone, and the room survives its host. */
  mesh: boolean
  /** Shown to those who look for a room. */
  meta?: Record<string, unknown>
  listed?: boolean
  password?: string
  /** STUN and TURN servers for direct connections between players. */
  iceServers?: string[]
  /** False: players never connect directly, everything takes the way over the server. */
  direct?: boolean
  /** Seconds to wait for an answer. */
  timeout?: number
}
export interface NetTransportEvents {
  peer(id: number): void
  left(id: number): void
  /** Somebody else is the host now. */
  host(id: number): void
  data(from: number, data: Uint8Array): void
  closed(code: string, message: string): void
}
/** A place in a room and the way to everyone else in it. */
export interface NetTransport {
  readonly id: number
  readonly host: number
  readonly room: string
  readonly mesh: boolean
  readonly max: number
  readonly peers: ReadonlySet<number>
  readonly meta: Record<string, unknown>
  /** Starts the flow of events; what has happened since connecting comes first. */
  listen(events: NetTransportEvents): void
  /** 0 = everyone. What is not `reliable` may get lost or arrive in another order, but never waits for anything. */
  send(to: number, reliable: boolean, data: Uint8Array): void
  kick(id: number, reason: string): void
  update(room: { open?: boolean; listed?: boolean; meta?: Record<string, unknown> }): void
  close(): void
  /** Whether messages to a member take the short way. */
  direct?(id: number): boolean
  /** Called with every frame. Browsers all but stop the timers of hidden pages. */
  alive?(): void
}
export type NetTransportFactory = (options: NetConnectOptions) => Promise<NetTransport>

/** Why a connection could not be made or has ended. `code` is meant for programs: 'no-room', 'full', 'password', 'closed', 'kicked', 'version', 'unreachable', 'timeout' and others. */
export class NetError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'NetError' }
}

const factories = new Map<string, NetTransportFactory>()
/** Adds another way to connect, for addresses that begin with `scheme:`, for example a service of a game shop. */
export function registerNetTransport(scheme: string, factory: NetTransportFactory): void { factories.set(scheme.replace(/:$/, '').toLowerCase(), factory) }
const factoryOf = (url: string): NetTransportFactory | undefined => factories.get(/^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? '')
/** @internal */
export const hasTransport = (url: string): boolean => !!factoryOf(url)
/** @internal */
export function openTransport(options: NetConnectOptions): Promise<NetTransport> {
  const factory = factoryOf(options.url)
  if (!factory) return Promise.reject(new NetError('address', `"${options.url}" is not an address of a game server. It should look like ws://192.168.1.20:7777`))
  return factory(options)
}

/** What a transport over a relay needs of a connection. */
export interface NetSocket {
  send(data: string | Uint8Array): void
  close(): void
  readonly buffered: number
  onMessage: (data: string | Uint8Array) => void
  onClose: (reason: string) => void
}

const HEAD = 3
/** Members of a room at a relay, see relay.ts. */
export class RelayTransport implements NetTransport {
  readonly peers = new Set<number>()
  id = 0; host = 0; room = ''; mesh = false; max = 0
  meta: Record<string, unknown> = {}
  private events: NetTransportEvents | null = null
  private early: ((e: NetTransportEvents) => void)[] = []
  private over = false
  private beat: ReturnType<typeof setInterval> | undefined
  private readonly signals: [number, unknown][] = []
  private onSignal: (from: number, data: unknown) => void = (from, data) => { this.signals.push([from, data]) }
  /** @internal Messages for setting up direct connections. */
  listenSignals(fn: (from: number, data: unknown) => void): void { this.onSignal = fn; for (const s of this.signals.splice(0)) fn(...s) }

  private constructor(private readonly socket: NetSocket) {}

  static join(socket: NetSocket, o: NetConnectOptions): Promise<RelayTransport> {
    const t = new RelayTransport(socket)
    return new Promise((resolve, reject) => {
      const fail = (e: NetError) => { clearTimeout(timer); t.over = true; socket.onMessage = () => {}; socket.onClose = () => {}; socket.close(); reject(e) }
      const timer = setTimeout(() => fail(new NetError('timeout', 'The game server does not answer')), (o.timeout ?? 10) * 1000)
      socket.onClose = () => fail(new NetError('unreachable', 'The game server has closed the connection'))
      socket.onMessage = data => {
        const m = parse(data)
        if (m?.t === 'error') { fail(new NetError(String(m.code), String(m.message))); return }
        if (m?.t !== 'welcome') return
        clearTimeout(timer)
        Object.assign(t, { id: m.id, host: m.host, room: m.room, mesh: m.mesh === true, max: m.max, meta: m.meta ?? {} })
        for (const p of m.peers as number[]) t.peers.add(p)
        socket.onMessage = d => t.receive(d)
        socket.onClose = () => t.end('lost', 'The connection to the game server was lost')
        // The relay drops whoever is silent, for instance a player who is alone and has nobody to talk to.
        t.beat = setInterval(() => t.alive(), 8000)
        ;(t.beat as { unref?: () => void }).unref?.()
        resolve(t)
      }
      socket.send(JSON.stringify({ t: 'join', v: RELAY_VERSION, app: o.app, room: o.room ?? '', create: o.create, max: o.max, mesh: o.mesh, meta: o.meta ?? {}, listed: o.listed ?? true, password: o.password ?? '', dedicated: o.dedicated ?? false }))
    })
  }

  listen(events: NetTransportEvents): void { this.events = events; for (const e of this.early.splice(0)) e(events) }
  private emit(fn: (e: NetTransportEvents) => void): void { if (this.events) fn(this.events); else this.early.push(fn) }

  /** Pings sent since anything arrived. Not a time, since a page in the background or a computer asleep loses track of it. */
  private unanswered = 0
  private receive(data: string | Uint8Array): void {
    if (this.over) return
    this.unanswered = 0
    if (typeof data !== 'string') {
      if (data.length >= HEAD) { const from = data[0]! | (data[1]! << 8), body = data.subarray(HEAD); this.emit(e => e.data(from, body)) }
      return
    }
    const m = parse(data), id = Number(m?.id)
    switch (m?.t) {
      case 'peer': this.peers.add(id); this.emit(e => e.peer(id)); return
      case 'left': this.peers.delete(id); this.emit(e => e.left(id)); return
      case 'host': this.host = id; this.emit(e => e.host(id)); return
      case 'signal': this.onSignal(Number(m.from), m.data); return
      case 'error': this.end(String(m.code), String(m.message)); return
      default:
    }
  }
  private pinged = 0
  alive(): void {
    const now = performance.now()
    if (this.over || now - this.pinged < 7900) return
    this.pinged = now
    // Without power or network, the other side cannot even close the connection.
    if (this.unanswered++ >= 4) { this.end('lost', 'The connection to the game server was lost'); return }
    this.socket.send('{"t":"ping"}')
  }
  private end(code: string, message: string): void {
    if (this.over) return
    this.over = true
    clearInterval(this.beat)
    this.socket.close()
    this.emit(e => e.closed(code, message))
  }

  send(to: number, reliable: boolean, data: Uint8Array): void {
    // A queue that grows would only make everything later.
    if (this.over || (!reliable && this.socket.buffered > 64 * 1024)) return
    const out = new Uint8Array(data.length + HEAD)
    out[0] = to & 255; out[1] = to >> 8; out[2] = reliable ? 0 : 1
    out.set(data, HEAD)
    this.socket.send(out)
  }
  signal(to: number, data: unknown): void { this.control({ t: 'signal', to, data }) }
  kick(id: number, reason: string): void { this.control({ t: 'kick', id, reason }) }
  update(room: { open?: boolean; listed?: boolean; meta?: Record<string, unknown> }): void { this.control({ t: 'update', ...room }) }
  private control(message: object): void { if (!this.over) this.socket.send(JSON.stringify(message)) }
  close(): void { this.over = true; clearInterval(this.beat); this.socket.onClose = () => {}; this.socket.close() }
}
function parse(data: string | Uint8Array): Record<string, unknown> | null {
  if (typeof data !== 'string') return null
  try { return JSON.parse(data) as Record<string, unknown> } catch { return null }
}

/** @internal */
export function openWebSocket(url: string, timeout = 10): Promise<NetSocket> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket
    try { ws = new WebSocket(url) } catch { reject(new NetError('address', `"${url}" is not an address of a game server`)); return }
    ws.binaryType = 'arraybuffer'
    const waiting: (string | Uint8Array)[] = []
    const socket: NetSocket = {
      send: data => { if (ws.readyState === WebSocket.OPEN) ws.send(data as string | Uint8Array<ArrayBuffer>) },
      close: () => ws.close(),
      get buffered() { return ws.bufferedAmount },
      onMessage: data => { waiting.push(data) }, onClose: () => {},
    }
    const timer = setTimeout(() => { ws.onopen = ws.onclose = null; ws.close(); reject(new NetError('timeout', `Nobody answers at ${url}`)) }, timeout * 1000)
    ws.onopen = () => {
      clearTimeout(timer)
      ws.onclose = e => socket.onClose(e.reason)
      resolve(socket)
    }
    ws.onclose = () => { clearTimeout(timer); reject(new NetError('unreachable', `No game server can be reached at ${url}`)) }
    ws.onmessage = e => socket.onMessage(typeof e.data === 'string' ? e.data : new Uint8Array(e.data as ArrayBuffer))
  })
}

/** Rooms of this server for this game. */
export async function listRooms(url: string, app: string, timeout = 5): Promise<RoomInfo[]> {
  const socket = url.startsWith('local:') ? memorySocket(localRelay(url)) : await openWebSocket(url, timeout)
  try {
    return await new Promise<RoomInfo[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new NetError('timeout', 'The game server does not answer')), timeout * 1000)
      socket.onClose = () => { clearTimeout(timer); reject(new NetError('unreachable', 'The game server has closed the connection')) }
      socket.onMessage = data => { const m = parse(data); if (m?.t === 'rooms') { clearTimeout(timer); resolve(m.rooms as RoomInfo[]) } }
      socket.send(JSON.stringify({ t: 'list', app }))
    })
  } finally { socket.onClose = () => {}; socket.close() }
}

/** A connection within the page. Messages arrive a moment later, as they do over a real network. */
export function memorySocket(relay: Relay): NetSocket {
  let open = true
  const later = (fn: () => void) => queueMicrotask(fn)
  const socket: NetSocket = {
    send: data => { const d = typeof data === 'string' ? data : data.slice(); later(() => { if (open) end.receive(d) }) },
    close: () => { if (open) { open = false; later(() => end.closed()) } },
    buffered: 0, onMessage: () => {}, onClose: () => {},
  }
  const far: RelaySocket = {
    send: data => { const d = typeof data === 'string' ? data : data.slice(); later(() => { if (open) socket.onMessage(d) }) },
    close: (_code, reason) => later(() => { if (open) { open = false; socket.onClose(reason ?? '') } }),
  }
  const end = relay.connect(far)
  return socket
}
const relays = new Map<string, Relay>()
/** The relay inside this page that `local:` and `local:name` stand for. A dedicated server opens the same one to the outside. */
export function localRelay(url = 'local:'): Relay {
  let relay = relays.get(url)
  if (!relay) relays.set(url, relay = new Relay())
  return relay
}

// Everyone in a room of equals numbers their messages in the same way, whether or not they can connect directly.
const finish = (t: RelayTransport, o: NetConnectOptions): NetTransport => (t.mesh ? new DirectTransport(t, o.iceServers ?? [], o.direct !== false && !o.url.startsWith('local:') && typeof RTCPeerConnection !== 'undefined') : t)
registerNetTransport('local', async o => finish(await RelayTransport.join(memorySocket(localRelay(o.url)), o), o))
const overSocket: NetTransportFactory = async o => finish(await RelayTransport.join(await openWebSocket(o.url, o.timeout), o), o)
registerNetTransport('ws', overSocket)
registerNetTransport('wss', overSocket)
