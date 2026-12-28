import type { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Behaviour, Entity } from '../behaviour'
import type { NetworkSettings } from '../types'
import { serverUrl, type NetProgram } from './launch'
import { NetObject, type NetKind, type Prediction } from './object'
import { NetError, listRooms, openTransport, type NetTransport } from './transport'
import { RELAY_LIMITS, RELAY_OVERHEAD, type RoomInfo } from './relay'
import { codecOf, NetReader, NetWriter, type NetFields, type NetPose } from './wire'

/** `offline`: alone. `host`: plays and decides for everyone. `server`: decides without playing. `client`: plays on a server. `peer`: plays among equals. */
export type NetRole = 'offline' | 'host' | 'server' | 'client' | 'peer'
/** Whom a message is for: a player by id, `server` = whoever decides, `owner` = the player who controls the object. */
export type NetTarget = number | 'server' | 'owner' | 'all' | 'others'
/** Where a method runs that is called with `rpc`, and who may call it. By default anybody may call the server and the owner; only owner and server may call everyone. */
export type NetRpc = NetTarget | { to: NetTarget; from?: 'anyone' | 'owner' | 'server' }

export interface NetPlayer {
  readonly id: number
  /** What the player told about themselves when joining, such as a name. */
  info: Record<string, unknown>
  readonly isLocal: boolean
  readonly isHost: boolean
  /** Seconds for a message there and back. */
  rtt: number
  /** Where the player looks from. */
  view: { x: number; y: number; z: number } | null
}
export interface NetHostOptions {
  /** Server that brings the players together. Default: that of the project settings; without one, the desktop build opens a server for the local network. */
  url?: string
  room?: string
  /** 'server': the host decides, everyone talks to it. 'peer': everyone decides about what is theirs and talks to everyone. Default: project settings. */
  topology?: 'server' | 'peer'
  maxPlayers?: number
  password?: string
  /** Whether the room shows up in `rooms()`. */
  listed?: boolean
  meta?: Record<string, unknown>
  /** About this player. */
  info?: Record<string, unknown>
  /** True for a server without a player of its own. */
  dedicated?: boolean
}
/** `url`: address of the server; `192.168.0.5` is enough for a game that somebody hosts in the local network. */
export interface NetJoinOptions { url?: string; room?: string; password?: string; info?: Record<string, unknown> }
/** What the game was started with: the command line of the desktop build, the address of a web page, or the editor. */
export interface NetLaunch { role: 'host' | 'server' | 'client'; url?: string; room?: string; topology?: 'server' | 'peer'; password?: string; info?: Record<string, unknown>; maxPlayers?: number; meta?: Record<string, unknown>; /** This computer is the server, even if the project settings name another. */ own?: boolean }

export interface NetEventMap {
  /** Connected; everyone who is already there follows as `playerJoined`. */ connected: []
  /** Not connected any more. `code` is 'left' if this side wanted it. */ disconnected: [code: string, message: string]
  /** The connection that the game was started with could not be made. Whoever calls `host` or `join` hears of it there. */ failed: [code: string, message: string]
  playerJoined: [player: NetPlayer]
  playerLeft: [player: NetPlayer]
  /** Somebody else decides now. */ hostChanged: [player: number]
  /** A shared value has changed. */ state: [key: string, value: unknown]
  spawned: [object: NetObject]
  removed: [object: NetObject]
  ownerChanged: [object: NetObject, before: number]
}
export interface NetStats { /** Bytes per second. */ in: number; out: number; /** Messages per second. */ messagesIn: number; messagesOut: number; /** Seconds. */ rtt: number; /** Share of unreliable messages that did not arrive, 0 to 1. */ loss: number; objects: number; players: number }

/** @internal What the session needs from the game around it. World provides it. */
export interface NetWorld {
  readonly app: string
  readonly version: string
  readonly settings: NetworkSettings
  /** Where a program that can open a server itself has opened one. */
  readonly scenePath: string
  openScene(path: string): void
  log(level: 'info' | 'warn' | 'error', message: string, source?: { path?: string; entityId?: string }): void
}
/** @internal A running scene. PlaySession provides it. */
export interface NetStage {
  instantiate(path: string, position?: { x: number; y: number; z: number }, prepare?: (e: Entity) => void): Promise<Entity>
  destroy(id: string): void
  behaviours(id: string): readonly Behaviour[]
  /** Hands the body over to the network, or back to the physics. */
  drive(id: string, remote: boolean, pose: NetPose | null): void
  /** Exact place and speed of a simulated body, not smoothed for display. */
  motion(id: string, out: NetPose): boolean
  /** Seconds that have passed since the latest step of the physics. */
  rest(): number
  /** Puts a body somewhere else at once. */
  teleport(id: string, pose: NetPose, keepSmooth: boolean): void
}

const PROTOCOL = 1
const enum M { Hello = 1, Welcome, Player, Ready, Spawn, Despawn, Owner, Request, Denied, Call, Event, State, Scene, Snapshot, Ping, Pong, Input, /** For somebody who has missed something: a thing by its number, 0 = everything that is shared. */ Ask, /** Among equals: what belongs to whom, as the host knows it. */ Owners, /** Several things of the scene that were removed. */ Gone }
/** Addresses beside the ids of players. */
const TO = { all: 0xffff, others: 0xfffe, owner: 0xfffd, server: 0xfffc } as const
/** Messages that may overtake others. */
const LOOSE: ReadonlySet<number> = new Set([M.Snapshot, M.Ping, M.Pong, M.Input])
const PACKET = 1150
/** Things a client may have at the same time on somebody else's server, and somebody in a room of equals here. */
const MOST_CLIENT_OBJECTS = 512, MOST_PEER_OBJECTS = 4096
/** Bytes a player may tell about themselves. The host repeats them to everyone who comes later. */
const MOST_INFO = 2048
/** The relay throws out whoever sends more than this at once. */
const MOST_MESSAGE = 256 * 1024 - 64
/** Bytes per second that a player may make the host send to others, and at once. */
const CAUSED = 1 << 19, CAUSED_AT_ONCE = 4 << 20
/** How often somebody may ask for everything again at once; one more every second. */
const ANSWERS = 5
/** Seconds until everyone has to have introduced themselves. */
const INTRODUCTION = 10
const FAULTS = 25
/** A frame that took so many seconds has let messages wait. */
const STALL = 0.15
/** Calls kept for something that is still loading. */
const MOST_WAITING = 256
/** Seconds for which a message is kept that is only believed or understood once another one has arrived, and how many of them. */
const PATIENCE = 5, MOST_EARLY = 256
/** Messages kept while this side is loading a scene. */
const MOST_HELD = 1024
/** Seconds in which a player may still remove what was given to somebody else, because they had not heard of it yet. */
const LATE = 5
/** Stands for the names of all shared values. */
const ALL_KEYS = '\0all'
/** Steps for which the input of a player is repeated when nothing arrives. */
const REPEAT = 12

interface Account { left: number; at: number }
interface Known { /** Everything up to here has arrived. */ acked: number; sent: number; at: number; input: number }
interface Link {
  /** Up to which change they know what belongs to whom, how often they will still be told, and when next. */ deeds: number; tables: number; /** How many removed things of the scene they were told about. */ goneTold: number; tableAt: number
  /** What was in their latest list but does not exist here, or the other way round; the same for the one that is coming in, and all that is in it. */ lacking: Set<number>; missing: Set<number>; listed: Set<number>
  id: number; seq: number; packets: Map<number, { list: [NetObject, number][]; at: number }>; known: Map<number, Known>
  top: number; bits: number; heard: boolean; owe: boolean; scene: number; faults: number; since: number; /** When they were last ready for the scene. */ readyAt: number; /** The latest delays, there and back. */ trips: number[]; credit: Account; served: Account; /** A scene somebody is ready for, but gets only when their account allows it. */ later: number; answers: Account; /** When they last asked for everything. */ asked: number; /** Until when they are not told about the host's things, because they will ask for them. */ mute: number; /** The other side of the connection is a server that nobody plays on. */ dedicated: boolean; /** Bytes sent beyond the budget, below zero. */ debt: number; pinged: number; sentAt: number
  lost: number; arrived: number
}

/**
 * The network side of a game: `this.net` in every script. Without a connection everything belongs to the player, so the same scripts work
 * alone and together.
 */
export class NetSession {
  role: NetRole = 'offline'
  /** This player's id, 0 when alone. */
  id = 0
  /** Who decides. */
  hostId = 0
  /** Code of the room, to be given to friends. */
  room = ''
  topology: 'server' | 'peer' = 'server'
  /** Where others reach a game that this computer hosts, to be passed on to friends. Empty if they meet on another server. */
  addresses: string[] = []
  /** @internal */
  program: NetProgram | null = null
  /** How the game was started, for scripts that want to connect in their own way. */
  launch: NetLaunch | null = null
  readonly players = new Map<number, NetPlayer>()
  readonly objects = new Map<number, NetObject>()
  /** Player whose call is being carried out. */
  sender = 0
  /** Decides who may come in. Return a text to refuse with. Only asked where the decision is made. */
  onJoin: ((info: Record<string, unknown>, id: number) => string | void) | null = null
  /** On a server: whether a client may create this kind of object. Default: no, except for prefabs and kinds with `authority: 'owner'` when `clientObjects` is on in the project settings. */
  onSpawn: ((kind: string, player: number, data: unknown) => boolean) | null = null
  /** On a server: whether a message from one client to others is passed on. */
  onRelay: ((name: string, player: number, data: unknown) => boolean) | null = null
  /** For tests with a bad connection: seconds of delay and variation, and share of unreliable messages to lose. */
  readonly simulate = { latency: 0, jitter: 0, loss: 0 }

  private transport: NetTransport | null = null
  private info: Record<string, unknown> = {}
  private stage: NetStage | null = null
  private readonly links = new Map<number, Link>()
  private readonly kinds = new Map<string, NetKind>()
  private readonly byEntity = new Map<string, NetObject>()
  private readonly byTarget = new Map<object, NetObject>()
  private readonly shared = new Map<string, unknown>()
  /** What the others were told last. A script may change its own object and set it again. */
  private readonly told = new Map<string, string>()
  private readonly listeners = new Map<string, Set<(...args: any[]) => void>>()
  private readonly receivers = new Map<string, Set<(data: any, from: number) => void>>()
  /** What has been removed from this scene for good, and from the one that is still being loaded. */
  private gone = new Set<number>()
  /** The same in the order in which it happened, so that others are only told what is new. */
  private goneLog: number[] = []
  /** `told`: whoever knows it already. */
  private isGone(id: number, told: Iterable<Link> = []): void {
    if (this.gone.has(id)) return
    this.gone.add(id)
    const n = this.goneLog.push(id)
    for (const l of told) if (l.goneTold === n - 1) l.goneTold = n
  }
  private goneNext: Set<number> | null = null
  /** Another scene has been called for, and the old one is still here. */
  private leaving = false
  /** The scene the host is in, while it is not the one that runs here. */
  private wanted = ''
  /** Counts attempts to connect, so that one that was given up ends quietly. */
  private attempt = 0
  private disposed = false
  private inbox: { from: number; data: Uint8Array | (() => void); at: number }[] = []
  /** Messages for things or owners that this side does not know of yet, by object. */
  private readonly early = new Map<number, { from: number; data: Uint8Array; until: number; refuse?: () => void }[]>()
  /** Calls and messages that came while this side was loading the scene they are for. */
  private held: { from: number; data: Uint8Array }[] = []
  private replaying = false
  /** Players who have left. Word of what they were given can come later than that. */
  private readonly departed = new Set<number>()
  /** `connected` has been told; before that nobody hears of the players one by one. */
  private announced = false
  /** What the relay still lets through, reckoned as it does it. */
  private readonly purse: Account = { left: RELAY_LIMITS.burst, at: 0 }
  private readonly blamed = new Set<string>()
  /** When the latest message arrives that must not overtake others. */
  private queued = 0
  private counter = 0
  private version = 0
  private sceneNumber = 0
  private sceneHere = -1
  private lastSend = 0
  private lastUpdate = 0
  private offset = 0
  private clockSamples: { rtt: number; offset: number }[] = []
  private arrival: { resolve(): void; reject(e: Error): void } | null = null
  private viewOf: (() => { x: number; y: number; z: number } | null) | null = null
  private readonly count = { in: 0, out: 0, messagesIn: 0, messagesOut: 0, since: 0 }
  private rate = { in: 0, out: 0, messagesIn: 0, messagesOut: 0 }
  private readonly writer = new NetWriter(2048)
  private readonly part = new NetWriter(512)

  /** @internal */
  constructor(private readonly world: NetWorld, private readonly now: () => number = () => performance.now() / 1000) {}

  // --- State -------------------------------------------------------------------------------------------------------------------
  get online(): boolean { return this.role !== 'offline' }
  /** Whether this side decides about whatever belongs to nobody in particular. True when alone. */
  get isHost(): boolean { return this.id === this.hostId }
  /** A server that nobody plays on. */
  get isDedicated(): boolean { return this.role === 'server' }
  /** Seconds on a clock that is the same for everyone in the game. */
  get time(): number { return this.now() + this.offset }
  private stamped = 0
  /**
   * The time to be written on news. The shared clock is set back now and then, above all shortly after joining, and clocks can be coarse:
   * what comes later would look older than what was said before, and nobody would believe it.
   */
  private stamp(): number {
    const { time, stamped } = this
    return this.stamped = time > stamped || stamped - time > 5 ? time : stamped + 1e-6
  }
  get player(): NetPlayer | null { return this.players.get(this.id) ?? null }
  get settings(): NetworkSettings { return this.world.settings }
  get stats(): NetStats {
    const links = [...this.links.values()], all = links.reduce((n, l) => n + l.lost + l.arrived, 0)
    return { ...this.rate, rtt: this.delayOf(this.hostId) || Math.max(0, ...[...this.players.values()].map(p => p.rtt)), loss: all ? links.reduce((n, l) => n + l.lost, 0) / all : 0, objects: this.objects.size, players: this.players.size }
  }
  /** Seconds to a member of the room and back. A server that nobody plays on is no player, but has one too. */
  private delayOf(id: number): number { const t = this.links.get(id)?.trips; return t?.length ? [...t].sort((a, b) => a - b)[t.length >> 1]! : 0 }
  /** Whether messages to a player go there directly instead of over the server. */
  isDirect(player: number): boolean { return this.transport?.direct?.(player) ?? false }
  /** @internal */
  isMe(player: number): boolean { return (player || this.hostId) === this.id }

  on<K extends keyof NetEventMap>(event: K, fn: (...args: NetEventMap[K]) => void): () => void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, set = new Set())
    set.add(fn)
    return () => { set.delete(fn) }
  }
  private emit<K extends keyof NetEventMap>(event: K, ...args: NetEventMap[K]): void { for (const fn of [...(this.listeners.get(event) ?? [])]) this.guard(() => fn(...args)) }
  /** @internal One faulty listener must not stop the connection. */
  guard<R>(fn: () => R): R | undefined {
    try { return fn() } catch (e) { this.world.log('error', `Network: ${e instanceof Error ? `${e.message}${at(e)}` : String(e)}`); return undefined }
  }
  /** From where this player sees the game. Decides what is worth sending to them. Default: the active camera. */
  setView(view: (() => { x: number; y: number; z: number } | null) | null): void { this.viewOf = view }

  // --- Coming and going -------------------------------------------------------------------------------------------------------------
  /** Whether others can connect to this computer without another server. True in desktop builds, false on web pages. */
  get canOpenServer(): boolean { return this.program !== null }
  /** Opens a game for others. Resolves with the code of the room. */
  async host(o: NetHostOptions = {}): Promise<string> {
    this.free()
    const turn = ++this.attempt, s = this.settings, { launch } = this, start = launch && launch.role !== 'client' ? launch : null
    // A script may be faster than the start of the program: it still opens the room that others were told to come to.
    if (start && !this.launched) o = { ...o, room: o.room ?? start.room, password: o.password ?? start.password, topology: o.topology ?? start.topology, dedicated: o.dedicated ?? start.role === 'server', info: { ...start.info, ...o.info } }
    this.launched = true
    const mesh = (o.topology ?? s.topology) === 'peer'
    // Whoever was started to join a friend does not open a game of their own on that friend's computer.
    let url = o.url || (start || !this.program ? launch?.url : '') || (start?.own ? '' : s.server)
    if (!url && this.program) {
      this.opening = true
      try {
        const { program } = this, open = await program.openServer(s.port)
        if (turn !== this.attempt) { if (!this.busy) program.closeServer(); throw given() }
        url = open.url
        this.ownServer = true
        this.addresses = open.addresses
      } finally { if (turn === this.attempt) this.opening = false }
    }
    try { return await this.openRoom({ ...o, url }, mesh, turn) } catch (e) { if (turn === this.attempt) this.closeServer(); throw e }
  }
  private ownServer = false
  private closeServer(): void { if (this.ownServer) { this.ownServer = false; this.addresses = []; this.program?.closeServer() } }
  private opening = false
  /** @internal Connected, or about to be. */
  get busy(): boolean { return !!this.transport || this.connecting || this.opening }
  private free(): void {
    if (this.disposed) throw new NetError('closed', 'The game has ended')
    if (this.busy) throw new NetError('busy', 'Already connected. Call net.leave() first.')
  }
  /** @internal What the program was started for has been done. */
  launched = false
  private async openRoom(o: NetHostOptions, mesh: boolean, turn: number): Promise<string> {
    const s = this.settings
    await this.connect({ url: o.url, room: o.room, password: o.password, info: o.info }, { create: true, mesh, max: (o.maxPlayers ?? s.maxPlayers) + (o.dedicated ? 1 : 0), meta: { ...o.meta }, listed: o.listed, dedicated: o.dedicated }, turn)
    if (turn !== this.attempt) throw given()
    this.role = o.dedicated ? 'server' : mesh ? 'peer' : 'host'
    this.offset = 0
    this.sceneNumber = 1
    if (this.sceneHere >= 0) this.sceneHere = 1
    this.begin()
    if (o.dedicated) this.players.delete(this.id)
    this.announced = true
    this.emit('connected')
    return this.room
  }
  /** Joins somebody's game. Resolves once this side knows what is going on there. Without a room, the server must have exactly one. */
  async join(o: NetJoinOptions = {}): Promise<void> {
    const start = this.launch?.role === 'client' && !this.launched ? this.launch : null
    if (start && !o.url) o = { ...o, room: o.room ?? start.room, password: o.password ?? start.password, info: { ...start.info, ...o.info } }
    this.launched = true
    this.free()
    const turn = ++this.attempt
    await this.connect(o, { create: false, mesh: false, max: 0 }, turn)
    if (turn !== this.attempt) throw given()
    this.role = this.topology === 'peer' ? 'peer' : 'client'
    const { transport } = this
    const welcome = new Promise<void>((resolve, reject) => { this.arrival = { resolve, reject } })
    this.begin()
    const timer = setTimeout(() => this.end('timeout', 'The host does not answer', false), 15000)
    try { await welcome } finally { clearTimeout(timer) }
    if (this.transport !== transport) throw new NetError('left', 'The connection was closed')
    this.announced = true
    this.emit('connected')
    for (const p of [...this.players.values()]) if (!p.isLocal) this.emit('playerJoined', p)
  }
  /** Rooms that are open for this game. */
  rooms(url = this.address()): Promise<RoomInfo[]> { return listRooms(serverUrl(url, this.settings.port), this.world.app) }
  /** Leaves the game. Whatever others own disappears, everything else belongs to this player again. */
  leave(): void {
    // Also gives up an attempt that is still under way.
    this.attempt++
    this.connecting = this.opening = false
    if (this.transport) this.end('left', 'You have left the game', true); else this.closeServer()
  }
  /** @internal */
  startFailed(e: unknown): void { const { code = 'failed', message = String(e) } = e as Partial<NetError>; if (code !== 'left') this.emit('failed', code, message) }
  /** @internal The world is taken apart. */
  dispose(): void { this.disposed = true; this.leave() }
  /** Removes a player. Only the host can. */
  kick(player: number, reason = ''): void { if (this.isHost) this.transport?.kick(player, reason) }
  /** Changes what others see of the room, or closes it to newcomers. Only the host can. */
  updateRoom(room: { open?: boolean; listed?: boolean; meta?: Record<string, unknown> }): void { if (this.isHost) this.transport?.update(room) }

  private address(): string { return this.launch?.url || this.settings.server || 'local:' }
  private async connect(o: NetJoinOptions, more: { create: boolean; mesh: boolean; max: number; meta?: Record<string, unknown>; listed?: boolean; dedicated?: boolean }, turn: number): Promise<void> {
    this.connecting = true
    try {
      const { iceServers, direct } = this.settings
      const t = await openTransport({ url: serverUrl(o.url || this.address(), this.settings.port), app: this.world.app, room: o.room, password: o.password, iceServers, direct, ...more })
      if (turn !== this.attempt) { t.close(); throw given() }
      this.transport = t
      this.id = t.id; this.hostId = t.host; this.room = t.room; this.topology = t.mesh ? 'peer' : 'server'
      this.info = { ...o.info }
    } finally { if (turn === this.attempt) this.connecting = false }
  }
  private connecting = false

  /** From playing alone to playing together. */
  private begin(): void {
    const t = this.transport!
    this.links.clear(); this.shared.clear(); this.told.clear(); this.players.clear()
    this.goneNext = null
    this.stamped = 0; this.inbox = []; this.queued = 0; this.clockSamples = []
    this.held = []; this.early.clear(); this.departed.clear(); this.settled = this.leaves = 0; this.announced = false
    Object.assign(this.purse, { left: RELAY_LIMITS.burst, at: this.now() })
    this.counter = 0
    // What the server decides about cannot come along from a game somebody played alone.
    if (!this.isHost) for (const o of [...this.objects.values()]) if (!o.inScene && o.options.authority === 'server') this.drop(o, true)
    // What a script made while it was alone keeps its number only on the host.
    for (const o of [...this.objects.values()]) if (!o.inScene) { this.objects.delete(o.id); const id = this.newId(); Object.assign(o, { id }); this.objects.set(id, o); o.owner = this.id }
    this.addPlayer(this.id, this.info)
    t.listen({
      // Clients of a server have nothing to do with each other.
      peer: id => { this.departed.delete(id); if (t.mesh || this.isHost) this.link(id) },
      left: id => this.inOrder(id, () => this.left(id)),
      host: id => this.inOrder(id, () => this.newHost(id)),
      data: (from, data) => { this.count.in += data.length; this.count.messagesIn++; this.receiveLater(from, data) },
      closed: (code, message) => { if (this.arrival) this.end(code, message, true); else this.inOrder(0, () => this.end(code, message, true)) },
    })
    for (const id of t.peers) if (t.mesh || t.host === this.id || id === t.host) this.greet(this.link(id))
    for (const o of this.objects.values()) { o.forget(); this.settle(o) }
  }
  private receiveLater(from: number, data: Uint8Array): void {
    let at = this.now() + this.delayed()
    if (!LOOSE.has(data[0]!)) this.queued = at = Math.max(at, this.queued)
    this.inbox.push({ from, data: data.slice(), at })
  }
  /** Somebody going does not make undone what they have said before: that is still waiting to be read. */
  private inOrder(from: number, happen: () => void): void {
    if (this.inbox.some(m => typeof m.data === 'function' || !LOOSE.has(m.data[0]!))) this.inbox.push({ from, data: happen, at: this.queued = Math.max(this.now(), this.queued) }); else happen()
  }
  private greet(l: Link): void { this.sendTo(l.id, w => w.u8(M.Hello).u8(PROTOCOL).string(this.world.version).value(this.info).u8(this.isDedicated ? 1 : 0)) }

  private end(code: string, message: string, joined: boolean): void {
    const { transport, arrival } = this
    if (!transport) return
    this.transport = null
    this.arrival = null
    transport.close()
    this.closeServer()
    const me = this.id
    this.links.clear()
    this.goneNext = null
    this.inbox = []; this.held = []; this.early.clear(); this.announced = false
    const mine: [NetObject, number][] = []
    // Things of others go, things of this player stay as if nothing had happened.
    for (const o of [...this.objects.values()]) {
      if (!o.inScene && o.owner !== me) { this.drop(o, true); continue }
      if (o.owner !== 0) mine.push([o, o.owner])
      o.owner = 0
    }
    this.role = 'offline'; this.id = this.hostId = 0; this.room = ''
    this.offset = 0
    this.players.clear()
    // The next game counts its owners from the beginning, too.
    for (const o of this.objects.values()) { o.forget(); o.former.clear(); Object.assign(o, { claim: null, epoch: 0, vacant: 0, orphaned: 0, handed: false }); this.settle(o) }
    // Only now is it true for everyone who asks that nobody else decides any more.
    for (const [o, before] of mine) if (!o.removed) this.owned(o, before)
    if (arrival) arrival.reject(new NetError(code, message)); else if (joined) this.emit('disconnected', code, message)
  }

  private link(id: number): Link {
    let l = this.links.get(id)
    if (!l) this.links.set(id, l = { id, seq: 0, packets: new Map(), known: new Map(), top: 0, bits: 0, heard: false, owe: false, scene: -1, faults: 0, since: this.now(), readyAt: -Infinity, trips: [], credit: { left: CAUSED_AT_ONCE, at: this.now() }, served: { left: CAUSED_AT_ONCE, at: this.now() }, later: -1, answers: { left: ANSWERS, at: this.now() }, asked: -Infinity, mute: 0, deeds: -1, tables: 0, goneTold: 0, tableAt: 0, lacking: new Set(), missing: new Set(), listed: new Set(), dedicated: false, debt: 0, pinged: 0, sentAt: 0, lost: 0, arrived: 0 })
    return l
  }
  private addPlayer(id: number, info: Record<string, unknown>): NetPlayer {
    const net = this
    const player: NetPlayer = { id, info, rtt: 0, view: null, get isLocal() { return id === net.id }, get isHost() { return id === net.hostId } }
    this.players.set(id, player)
    return player
  }
  private left(id: number): void {
    // Clients hear it from the host, in order with everything else.
    if (this.role === 'client') return
    this.links.delete(id)
    this.departed.add(id)
    this.deeds++
    const player = this.players.get(id)
    this.players.delete(id)
    if (this.topology === 'server') this.toAll(w => w.u8(M.Player).u16(id).u8(0))
    for (const o of [...this.objects.values()]) if (o.owner === id) this.abandon(o)
    if (player && this.announced) this.emit('playerLeft', player)
  }
  /** Its owner is gone. */
  private abandon(o: NetObject): void {
    if (o.options.ownerLeft === 'destroy' && !o.inScene) {
      if (this.topology === 'server') this.remove(o, true); else this.drop(o, true)
      return
    }
    // Handed over with the last breath: the new owner has said so already.
    const { claim } = o
    if (claim && claim.epoch === ((o.epoch + 1) & 255) && this.links.has(claim.owner)) { this.take(o, claim); return }
    // Everyone comes to the same result by themselves.
    this.setOwner(o, 0, (o.epoch + 1) & 255)
    o.vacant = this.now() + 10
    if (this.isHost) { if (this.topology === 'server') this.tellOwner(o) } else o.orphaned = this.now() + 5
  }
  private newHost(id: number): void {
    const before = this.hostId
    if (before === id) return
    const held = new Set([...this.objects.values()].filter(o => o.isAuthority))
    this.hostId = id
    this.deeds++
    const { arrival } = this
    if (this.isHost) {
      // The host has left before it could greet somebody.
      if (arrival) {
        this.sceneNumber = Math.max(1, this.sceneNumber)
        if (this.sceneHere >= 0) { this.sceneHere = this.sceneNumber; this.tellReady() }
        this.arrival = null
        arrival.resolve()
      }
      for (const l of this.links.values()) {
        if (this.players.has(l.id)) this.greetBack(l)
        // They ask for everything as soon as they hear of the new host. Telling them before that would be telling them twice.
        l.mute = this.now() - l.asked < PATIENCE ? 0 : this.now() + 3
      }
    } else {
      const l = this.link(id)
      // What the new host has said may have been quicker than this news.
      if (arrival) this.greet(l); else this.sendTo(id, w => w.u8(M.Ask).u32(0))
    }
    for (const o of [...this.objects.values()]) {
      if (o.owner !== 0 && o.options.authority === 'owner') continue
      this.arriveAt(o)
      o.forget()
      this.settle(o)
      if (!this.isHost) { o.orphaned = this.now() + 5; continue }
      o.orphaned = 0
      if (!held.has(o)) this.newHere(o)
    }
    for (const o of [...this.objects.values()]) if (o.isAuthority && !held.has(o) && !o.removed) this.owned(o, o.owner)
    this.emit('hostChanged', id)
  }

  // --- Shared values -----------------------------------------------------------------------------------------------------------------
  /** A value that is the same for everyone, for instance the score or the weather. Also survives a change of host. */
  getState<V = unknown>(key: string): V | undefined { return this.shared.get(key) as V | undefined }
  /** Only the host can set shared values. */
  setState(key: string, value: unknown): void {
    if (key === ALL_KEYS) { this.world.log('warn', 'This name is not possible for a shared value'); return }
    if (!this.isHost) { this.world.log('warn', `Only the host can set the shared value "${key}"`); return }
    const text = JSON.stringify(value) ?? ''
    if (this.shared.has(key) && this.told.get(key) === text) return
    this.shared.set(key, value); this.told.set(key, text)
    this.toAll(w => w.u8(M.State).string(key).value(value))
    this.emit('state', key, value)
  }

  // --- Messages -----------------------------------------------------------------------------------------------------------------------
  /** Sends a message to others; they get it with `receive`. It always arrives, in order, unless `reliable` is false. */
  send(name: string, data?: unknown, to: NetTarget = 'others', reliable = true): void {
    const target = to === 'owner' ? TO.server : typeof to === 'number' ? to : TO[to]
    if (target === this.id || target === TO.all || (target === TO.server && this.isHost)) this.deliver(name, data, this.id)
    if (target === this.id || !this.online) return
    const write = (w: NetWriter) => w.u8(M.Event).u16(this.id).u16(target).u8(reliable ? 1 : 0).string(name).value(data)
    for (const id of this.route(target)) this.sendTo(id, write, reliable)
  }
  /** Listens to messages of this name. Returns a function that ends it. */
  receive<D = any>(name: string, fn: (data: D, from: number) => void): () => void {
    let set = this.receivers.get(name)
    if (!set) this.receivers.set(name, set = new Set())
    set.add(fn)
    return () => { set.delete(fn) }
  }
  private deliver(name: string, data: unknown, from: number): void {
    const before = this.sender
    this.sender = from
    for (const fn of [...(this.receivers.get(name) ?? [])]) this.guard(() => fn(data, from))
    this.sender = before
  }
  /** Whom to hand a message for `target`. Clients have only the server to talk to. */
  private route(target: number): number[] {
    if (this.role === 'client') return target === this.id ? [] : [this.hostId]
    if (target === TO.all || target === TO.others) return this.company()
    const id = target === TO.server ? this.hostId : target
    return id !== this.id && this.links.has(id) ? [id] : []
  }

  /** Whether a member of the room has been let into the game. */
  private met(id: number): boolean { return this.role === 'client' || id === this.hostId || this.players.has(id) }
  private company(): number[] { return [...this.links.keys()].filter(id => this.met(id)) }
  private spend(a: Account, amount: number, rate: number, most: number): boolean {
    const now = this.now()
    a.left = Math.min(most, a.left + (now - a.at) * rate) - amount
    a.at = now
    return a.left >= 0
  }
  /** Puts what a player makes the host send to others on their account. False: they have to stop. */
  private charge(l: Link, bytes: number): boolean { return this.spend(l.credit, bytes, CAUSED, CAUSED_AT_ONCE) }
  /** What they are told themselves goes on another account: much of it others have caused, and that must not silence anybody. */
  private serve(l: Link, bytes: number): boolean { return this.spend(l.served, bytes, CAUSED, CAUSED_AT_ONCE) }

  // --- Things -------------------------------------------------------------------------------------------------------------------------
  /** Describes a kind of object that scripts create themselves with `create`. Everyone must register the same kinds. */
  register<T extends object>(kind: string, definition: NetKind<T>): () => void {
    this.kinds.set(kind, definition)
    return () => { if (this.kinds.get(kind) === definition) this.kinds.delete(kind) }
  }
  /**
   * Makes something of a registered kind known to everyone. `target` holds its fields. With a `key`, nothing is created elsewhere:
   * everyone calls this for a thing they all have, and equal keys are the same thing. It belongs to the host at first.
   */
  create<T extends object>(kind: string, target: T, o: { data?: unknown; entity?: Entity; node?: TransformNode; owner?: number; key?: string } = {}): NetObject<T> {
    const definition = this.kinds.get(kind)
    if (!definition) throw new Error(`net.register("${kind}", …) has to come first`)
    if (o.key === undefined && definition.options?.authority === 'server') this.onlyHost(kind)
    const id = o.key === undefined ? this.newId() : keyed(`${kind} ${o.key}`)
    if (this.objects.has(id)) throw new Error(`There is already a "${kind}" called "${o.key}"`)
    const object = new NetObject<T>(this, id, kind, definition, definition.options ?? {})
    object.owner = this.recipient(o.owner ?? (o.key === undefined ? this.id : 0), definition.options?.ownerLeft)
    object.data = o.data ?? null
    this.bind(object, target, o.entity ?? null, o.node ?? o.entity?.node ?? null)
    if (object.owner && object.owner !== this.id) object.handed = true
    // What the host makes anew is there again.
    if (this.isHost) this.gone.delete(id)
    this.add(object)
    if (this.gone.has(id)) this.drop(object, true)
    // The others may have told about it before it was here.
    else if (o.key !== undefined && this.sceneHere >= 0 && this.online) for (const to of this.role === 'client' ? [this.hostId] : this.company()) this.sendTo(to, w => w.u8(M.Ask).u32(id))
    return object
  }
  /** Creates a prefab with a network component for everyone. The host may make it for another player with `owner`. */
  async spawn(prefab: string, o: { position?: { x: number; y: number; z: number }; owner?: number; data?: unknown; prepare?: (e: Entity) => void } = {}): Promise<Entity> {
    if (!this.stage) throw new Error('Nothing can be created before the scene runs')
    if (o.owner !== undefined && o.owner !== this.id && !this.isHost) throw new Error('Only the host can create things for others')
    const { stage } = this
    return stage.instantiate(prefab, o.position, e => {
      const network = e.def.components.network
      if (!network) throw new Error(`${prefab} needs a network component to be created for everyone`)
      if (network.authority === 'server') this.onlyHost(prefab)
      // Only now, because the player may have joined a game while the prefab was loading.
      const object = new NetObject<any>(this, this.newId(), prefab, {}, network)
      object.owner = this.recipient(o.owner ?? this.id, network.ownerLeft)
      object.data = o.data ?? null
      object.handed = object.owner !== this.id && object.owner !== 0
      this.attach(object, e)
      o.prepare?.(e)
      this.add(object)
    })
  }
  /** Whoever something is made for may have left while it was loading: then the same happens as if they had left a moment later. */
  private recipient(owner: number, ownerLeft: 'destroy' | 'keep' | undefined): number {
    if (!owner || owner === this.id || !this.online || this.players.has(owner)) return owner
    if (ownerLeft === 'keep') return 0
    throw new Error(`Player ${owner} is not in the game`)
  }
  private onlyHost(what: string): void { if (this.online && !this.isHost) throw new Error(`The server decides about "${what}", so only the host can create it. Ask for it with a message or a call.`) }
  /** The networked object of an entity, or of the target given to `create`. */
  objectOf(of: Entity | object): NetObject | null { return this.byEntity.get((of as Entity).id) ?? this.byTarget.get(of) ?? null }
  /** @internal */
  ofEntity(id: string): NetObject | null { return this.byEntity.get(id) ?? null }

  private newId(): number {
    // The first half says who made it, so nobody has to ask for a number.
    do { this.counter = (this.counter + 1) & 0xffff } while (this.objects.has((((this.id & 0x7fff) << 16) | this.counter) >>> 0))
    return (((this.id & 0x7fff) << 16) | this.counter) >>> 0
  }
  private add(o: NetObject): void {
    if (o.removed) return
    this.objects.set(o.id, o)
    this.settle(o)
    if (o.isAuthority || o.handed) o.collect(this.time, () => ++this.version)
    this.emit('spawned', o)
  }
  private bind(o: NetObject, target: object | null, entity: Entity | null, node: TransformNode | null): void {
    o.target = target; o.entity = entity; o.node = node
    if (entity) this.byEntity.set(entity.id, o)
    if (target) this.byTarget.set(target, o)
  }
  /** Connects an entity with its object: fields and calls belong to its scripts. */
  private attach(o: NetObject, e: Entity): void {
    const scripts = this.stage!.behaviours(e.id), owners = new Map<string, Behaviour>()
    const fields: NetFields = {}
    for (const b of scripts) for (const [name, spec] of Object.entries((b.constructor as { synced?: NetFields }).synced ?? {})) {
      if (owners.has(name)) { this.world.log('error', `"${name}" is synced by two scripts of "${e.name}"`, { entityId: e.id }); continue }
      owners.set(name, b); fields[name] = spec
      if (!(name in b)) this.blame(b, `"${name}" is in \`static synced\`, but the script has no such field with a value`)
    }
    for (const b of scripts) for (const name of Object.keys((b.constructor as { rpcs?: object }).rpcs ?? {})) if (typeof (b as unknown as Record<string, unknown>)[name] !== 'function') this.blame(b, `"${name}" is in \`static rpcs\`, but the script has no such method`)
    o.describe(fields)
    // One object that stands for all scripts.
    const target = {}
    for (const [name, b] of owners) Object.defineProperty(target, name, { get: () => (b as unknown as Record<string, unknown>)[name], set: v => { (b as unknown as Record<string, unknown>)[name] = v }, enumerable: true })
    ;(o.definition as NetKind).changed = (_, name) => owners.get(name)?.onSynced?.(name)
    ;(o.definition as NetKind).owned = () => { for (const b of scripts) b.onOwnerChanged?.() }
    ;(o.definition as NetKind).allow = (_, player) => scripts.every(b => b.onOwnershipRequest?.(player) ?? true)
    this.bind(o, target, e, e.node)
    if (o.options.predict) o.driver = this.prediction(scripts)
  }
  /** A mistake in a script, told once. */
  private blame(b: Behaviour, what: string): void {
    const { path } = b as unknown as { path?: string }, text = `${b.constructor.name || 'A script'}: ${what}`
    if (this.blamed.has(text)) return
    this.blamed.add(text)
    this.world.log('warn', text, { path, entityId: b.entity?.id })
  }
  /** @internal A field holds something that cannot be sent. Everything else goes on. */
  unsendable(o: NetObject, field: string, e: unknown): void {
    const text = `"${field}" of "${o.entity?.name ?? o.kind}" cannot be sent: ${e instanceof Error ? e.message : String(e)}`
    if (this.blamed.has(text) || this.blamed.size > 500) return
    this.blamed.add(text)
    this.world.log('error', text, o.entity ? { entityId: o.entity.id } : undefined)
  }
  private prediction(scripts: readonly Behaviour[]): Prediction | null {
    const b = scripts.find(s => s.onNetStep), spec = (b?.constructor as { input?: NetFields } | undefined)?.input
    if (!b || !spec) return null
    return {
      names: Object.keys(spec), codecs: Object.values(spec).map(s => codecOf(s).codec), history: [], queue: [], seq: 0, told: 0, done: 0, last: null, idle: 0, filling: true,
      collect: () => this.guard(() => b.onNetInput?.()) as Record<string, unknown> ?? null, step: (input, dt) => { this.guard(() => b.onNetStep!(input, dt)) },
    }
  }
  /** Tells physics and scripts who moves it from now on. */
  private settle(o: NetObject): void {
    const drives = o.isAuthority || (!!o.driver && o.isMine), remote = !drives
    if (o.remote === remote) return
    o.remote = remote
    this.restart(o)
    if (o.entity) this.stage?.drive(o.entity.id, remote, remote ? null : o.pose)
  }

  /** Whoever steers next begins to count anew. */
  private restart(o: NetObject): void { if (o.driver) Object.assign(o.driver, { history: [], queue: [], seq: 0, told: 0, done: 0, last: null, idle: 0, filling: true }) }

  /** @internal Something with a network component has appeared in the scene. */
  entityReady(e: Entity): void {
    const network = e.def.components.network
    if (!network || this.byEntity.has(e.id) || !this.stage) return
    // Copies of prefabs are networked only by `spawn`.
    if (!this.sceneEntities.has(e.id)) return
    const id = keyed(e.id)
    if (this.gone.has(id)) { this.stage.destroy(e.id); return }
    if (this.objects.has(id)) { this.world.log('error', `"${e.name}" cannot be told apart from another object of the scene. Duplicate it and delete the original.`, { entityId: e.id }); return }
    const o = new NetObject<any>(this, id, '', {}, network)
    this.guard(() => this.attach(o, e))
    this.add(o)
  }
  /** @internal */
  entityGone(id: string): void { const o = this.byEntity.get(id); if (o && !o.removed) this.remove(o) }
  private sceneEntities = new Set<string>()
  /** @internal The scene begins; `ids` belong to it from the start. */
  enter(stage: NetStage, ids: Iterable<string>): void {
    this.stage = stage
    this.sceneEntities = new Set(ids)
    this.gone = this.goneNext ?? new Set()
    this.goneLog = [...this.gone]
    for (const l of this.links.values()) l.goneTold = 0
    this.goneNext = null
    this.leaving = false
  }
  /** @internal All entities of the scene have their scripts. */
  entered(): void {
    // The host has gone on to another one meanwhile; that is loaded next.
    if (this.wanted && this.wanted !== this.world.scenePath) return
    this.wanted = ''
    this.sceneHere = this.sceneNumber
    this.tellReady()
  }
  /** @internal The scene ends. */
  exit(stage: NetStage): void {
    if (this.stage !== stage) return
    for (const o of [...this.objects.values()]) this.drop(o, false)
    this.objects.clear(); this.byEntity.clear(); this.byTarget.clear(); this.newcomers.clear()
    for (const l of this.links.values()) { l.known.clear(); l.packets.clear() }
    this.stage = null
    this.sceneHere = -1
  }
  /** @internal Whether a script of this player may change the scene. */
  sceneAllowed(path: string): boolean {
    if (!this.online || this.isHost) return true
    this.world.log('warn', `The host decides about the scene; ${path} is not loaded.`)
    return false
  }
  /** @internal The file of another scene is there: everybody goes on to it. Returns whether the game may load it now. */
  sceneWanted(path: string): boolean {
    if (!this.sceneAllowed(path)) return false
    if (!this.online) return true
    this.sceneNumber++
    this.wanted = path
    this.leaving = true
    this.keepHeld()
    this.forgetEarly()
    this.toAll(w => w.u8(M.Scene).varint(this.sceneNumber).string(path))
    return true
  }
  private follow(number: number, path: string): void {
    this.sceneNumber = number
    this.sceneHere = -1
    this.keepHeld()
    this.wanted = path
    this.leaving = true
    this.goneNext = new Set()
    this.forgetEarly()
    this.world.openScene(path)
  }
  /** The things of a scene have the same numbers in the next one. What somebody says who is not there yet, or not any more, is about others. */
  private elsewhere(l: Link): boolean { return !this.fromHost(l) && l.scene !== this.sceneNumber }
  /** Calls were for the things of a scene that does not come here any more. Messages are for the player. */
  private keepHeld(): void { this.held = this.held.filter(m => m.data[0] === M.Event) }
  private forgetEarly(): void {
    for (const [id, list] of this.early) {
      const rest = list.filter(m => this.links.get(m.from)?.scene === this.sceneNumber)
      if (rest.length) this.early.set(id, rest); else this.early.delete(id)
    }
  }
  private tellReady(): void { for (const l of this.links.values()) this.sendTo(l.id, w => w.u8(M.Ready).varint(this.sceneHere)) }

  /** @internal Removes it for everyone, if this side decides. */
  remove(o: NetObject, force = false): void {
    if (o.removed) return
    if (!force && this.online && !o.isAuthority && !(this.isHost && this.topology === 'server')) { this.world.log('warn', `Only its owner can remove "${o.entity?.name ?? o.kind}"`); return }
    const last = this.leaving && o.inScene
    if (o.inScene && !last) this.isGone(o.id, this.links.values())
    for (const l of this.links.values()) if (!last && (l.known.delete(o.id) || o.inScene || this.role === 'client' || o.fresh > this.now())) this.sendTo(l.id, w => w.u8(M.Despawn).u32(o.id).u8(1))
    this.drop(o, true)
  }
  /** Removes it here. */
  private drop(o: NetObject, destroy: boolean): void {
    if (o.removed) return
    o.removed = true
    this.objects.delete(o.id)
    if (o.target) this.byTarget.delete(o.target)
    for (const l of this.links.values()) l.known.delete(o.id)
    this.answer(o, false)
    if (o.entity) {
      this.byEntity.delete(o.entity.id)
      if (destroy && !this.kinds.has(o.kind)) this.stage?.destroy(o.entity.id)
      // A script may go on using it for something else.
      else if (o.remote) { o.remote = false; this.stage?.drive(o.entity.id, false, o.pose) }
    }
    this.guard(() => o.definition.remove?.(o))
    this.emit('removed', o)
  }

  // --- Who controls what ----------------------------------------------------------------------------------------------------------------
  /** @internal */
  request(o: NetObject): Promise<boolean> {
    if (o.isMine) return Promise.resolve(true)
    return new Promise(resolve => {
      o.requests.push(resolve)
      if (o.requests.length > 1) return
      const judge = this.topology === 'server' ? this.hostId : o.holder
      if (judge === this.id) { this.judge(o, this.id); return }
      this.sendTo(judge, w => w.u8(M.Request).u32(o.id))
      // The one who decides may have left meanwhile.
      o.asking = setTimeout(() => this.answer(o, o.isMine), 3000)
    })
  }
  private answer(o: NetObject, granted: boolean): void {
    clearTimeout(o.asking)
    for (const done of o.requests.splice(0)) done(granted)
  }
  private judge(o: NetObject, player: number): void {
    const { transfer } = o.options
    const yes = transfer === 'free' || (transfer === 'request' && (this.guard(() => o.definition.allow?.(o, player) ?? true) ?? false))
    if (yes) { this.give(o, player); return }
    if (player === this.id) this.answer(o, false)
    else this.sendTo(player, w => w.u8(M.Denied).u32(o.id))
  }
  /** @internal */
  give(o: NetObject, player: number): void {
    if (!(this.topology === 'server' ? this.isHost : o.isAuthority)) { this.world.log('warn', 'Only the owner or the host can hand something over'); return }
    if (o.owner === player) return
    if (player && player !== this.id && this.online && !this.players.has(player)) { this.world.log('warn', `Player ${player} is not in the game`); return }
    const before = o.owner, l = this.links.get(player)
    // What has changed just now, or is still under way, would be lost: only the new owner speaks from now on.
    if (o.isAuthority && !o.raw) o.collect(this.time, () => ++this.version)
    if (l?.known.has(o.id) && this.met(player) && l.scene === this.sceneNumber && this.sceneHere === this.sceneNumber) this.introduce(l, o)
    // Whoever takes over has to know the thing, even if it is far away from them.
    o.handed = player !== 0 && player !== this.id && !this.links.get(player)?.known.has(o.id)
    this.setOwner(o, player, (o.epoch + 1) & 255)
    this.tellOwner(o, before)
  }
  private tellOwner(o: NetObject, before = 0): void { for (const l of this.links.values()) if (l.known.has(o.id) || o.inScene || l.id === o.owner || l.id === before) this.sendTo(l.id, w => w.u8(M.Owner).u32(o.id).u16(o.owner).u8(o.epoch)) }
  private setOwner(o: NetObject, owner: number, epoch: number): void {
    const before = o.owner, held = o.isAuthority, { holder } = o
    if (epoch !== o.epoch) this.restart(o)
    this.deeds++
    o.owner = owner; o.epoch = epoch; o.orphaned = o.vacant = 0; o.claim = null; o.leash = -1
    if (owner === this.id) o.handed = false
    // Only another one who moves it counts on a clock of their own.
    if (o.holder !== holder) {
      o.former.set(holder, this.now() + LATE)
      // Whoever has just moved it a last time does not know that it did not count.
      const l = this.links.get(holder)
      if (this.topology === 'server' && this.isHost && l?.known.has(o.id) && l.scene === this.sceneNumber) this.introduce(l, o)
      // Others go on watching it on its way, instead of seeing it jump to where it was last heard of and wait there.
      if (o.place && !o.raw && !o.isAuthority && !o.rests && (held || (o.remote && o.sampled))) o.turn(held ? this.time : 0, this.time)
      else { this.arriveAt(o); o.forget() }
    }
    this.settle(o)
    if (!held && o.isAuthority) this.adopt(o)
    if (o.isMine) this.answer(o, true)
    if (before !== owner) this.owned(o, before)
    this.catchUp(o.id)
  }
  /**
   * Somebody else speaks for it from now on, and what has arrived but was still to be shown would not be told again. A new owner goes on from
   * what they see if it moves; something at rest would stay where it is not any more.
   */
  private arriveAt(o: NetObject): void {
    if (!o.remote || o.raw || !o.sampled) return
    const stay = o.isAuthority && !o.rests
    o.finish(stay)
    if (stay) return
    if (o.entity) this.stage?.teleport(o.entity.id, o.pose, true)
  }
  /** Keeps a message until the one arrives that explains it. */
  private postpone(id: number, from: number, data: Uint8Array, refuse?: () => void): void {
    let list = this.early.get(id), n = 0
    for (const l of this.early.values()) n += l.length
    if (n >= MOST_EARLY) { refuse?.(); return }
    if (!list) this.early.set(id, list = [])
    list.push({ from, data, refuse, until: this.now() + PATIENCE })
  }
  /** Something is known now, or belongs to somebody else: what they have said about it already counts from now on. */
  private catchUp(id: number): void {
    const list = this.early.get(id), o = this.objects.get(id)
    if (!list || !o) return
    const i = list.findIndex(m => m.from === o.holder || m.from === this.hostId)
    if (i < 0) return
    const [m] = list.splice(i, 1)
    if (!list.length) this.early.delete(id)
    this.handle(m!.from, m!.data)
    this.catchUp(id)
  }
  private owned(o: NetObject, before: number): void { this.guard(() => o.definition.owned?.(o)); this.emit('ownerChanged', o, before) }
  /** This side speaks for it from now on, without knowing who has heard of it. */
  private adopt(o: NetObject): void {
    o.orphaned = 0
    if (this.topology === 'server' && !this.isHost) return
    if (this.topology !== 'peer') return
    // Told as it is here, and not first as it was with the one before.
    if (!o.raw) o.collect(this.time, () => ++this.version)
    // The next snapshots introduce it, as fast as the relay takes it. Whoever sees it only because it was nearer before has to hear of it once more.
    this.newHere(o)
  }
  /** This side did not speak for it so far, and does not know who has it. */
  private newHere(o: NetObject): void {
    for (const l of this.links.values()) l.known.delete(o.id)
    o.fresh = this.now() + 5
    o.farTold.clear()
  }

  // --- Calls ------------------------------------------------------------------------------------------------------------------------------
  /** @internal */
  call(o: NetObject, method: string, args: unknown[]): void {
    const rule = this.ruleOf(o, method)
    if (!rule) { this.world.log('error', `"${method}" cannot be called over the network: it is missing in \`static rpcs\``); return }
    const target = this.targetOf(o, rule.to)
    if (target === this.id || target === TO.all || (target === TO.server && this.isHost)) this.invoke(o, method, args, this.id)
    if (!this.online || target === this.id) return
    const write = (w: NetWriter) => w.u8(M.Call).u16(this.id).u16(target).u32(o.id).string(method).value(args)
    for (const id of this.route(target)) { this.acquaint(id, o); this.sendTo(id, write) }
  }
  /** How many had left when things were last compared twice, and once. */
  private settled = 0; private leaves = 0
  /** Changes of owner and of players so far. */
  private deeds = 0
  /**
   * Among equals, news of different players come in different order, or not at all if somebody leaves meanwhile. So the host tells what belongs
   * to whom, twice after each change, and whoever knows better says so.
   */
  private compare(l: Link, now: number): void {
    if (l.scene !== this.sceneNumber || this.sceneHere !== this.sceneNumber || !this.met(l.id)) return
    if (l.deeds !== this.deeds || l.goneTold !== this.goneLog.length) { l.deeds = this.deeds; if (!l.tables) l.tableAt = Math.max(l.tableAt, now + 1); l.tables = 2 }
    if (!l.tables || now < l.tableAt || this.allowance() < RELAY_LIMITS.burst / 2) return
    l.tables--; l.tableAt = now + 3
    this.tellOwners(l, [...this.objects.values()].filter(o => !o.inScene || o.owner || o.epoch))
    this.tellGone(l, l.goneTold)
  }
  private tellOwners(l: Link, list: NetObject[]): void {
    for (let i = 0; i < list.length || !i; i += 500) this.sendTo(l.id, w => { w.u8(M.Owners).varint(this.sceneNumber).u8(i + 500 < list.length ? 0 : 1); for (const o of list.slice(i, i + 500)) w.u32(o.id).u16(o.owner).u8(o.epoch).u8(o.options.range ? 1 : 0) })
  }
  private compared(l: Link, r: NetReader): void {
    if (this.role !== 'peer' && !(this.isHost && this.topology === 'peer')) return
    const number = r.varint(), last = r.u8() === 1, fromHost = this.fromHost(l), better: NetObject[] = []
    if (number !== this.sceneNumber || this.sceneHere !== number || !(fromHost || this.isHost) || (!fromHost && !this.serve(l, r.left))) return
    const seen = new Set<number>(), gone: number[] = []
    while (r.left) {
      const id = r.u32(), owner = r.u16(), epoch = r.u8(), ranged = r.u8() === 1, o = this.objects.get(id)
      if (seen.has(id)) continue
      seen.add(id)
      if (fromHost) l.listed.add(id)
      if (!o) {
        if (!fromHost && this.gone.has(id)) gone.push(id)
        if (!fromHost || id >= 0x80000000 || this.departed.has(owner)) continue
        // It may still be on its way. If it is missing the next time as well, it is not.
        if (!l.lacking.has(id)) l.missing.add(id)
        else if (owner === this.id) for (const k of this.links.values()) this.sendTo(k.id, w => w.u8(M.Despawn).u32(id).u8(1))
        else if (!ranged) this.sendTo(owner || l.id, w => w.u8(M.Ask).u32(id))
        continue
      }
      if (owner === o.owner && epoch === o.epoch) { if (this.isMe(o.holder) || this.links.has(o.holder)) o.orphaned = 0; continue }
      // Given away by somebody who has left: some have heard that, for the others it was without an owner.
      const same = epoch === o.epoch, right = newer(epoch, o.epoch) || (same ? owner !== 0 && (fromHost || !o.owner) : fromHost && untouched(o))
      if (!right) { if (fromHost) better.push(o); continue }
      if (!fromHost && !this.serve(l, 128)) break
      const { claim } = o
      if (claim && claim.owner === owner && claim.epoch === epoch) this.take(o, claim)
      else {
        const held = o.isAuthority
        this.setOwner(o, owner, epoch)
        if (o.removed) continue
        // What was said about it so far counted for nothing: at the others what came from here, or here what came from them.
        if (!o.isAuthority) this.sendTo(o.holder, w => w.u8(M.Ask).u32(o.id)); else if (held) this.adopt(o)
      }
      if (!o.removed && o.owner === owner && owner && !this.isMe(owner) && !this.links.has(owner)) this.abandon(o)
    }
    if (fromHost && last) {
      // The host has nothing to say about these: it has missed something, or this side has.
      // It does not know what is out of its sight. That is only asked about after somebody has left.
      const left = this.departed.size !== this.settled
      for (const o of this.objects.values()) {
        if (l.listed.has(o.id) || o.isAuthority || o.raw) continue
        if (o.inScene) { if (o.owner || o.epoch) better.push(o); continue }
        if (o.options.range && !left) continue
        if (!l.lacking.has(o.id)) { l.missing.add(o.id); continue }
        this.sendTo(o.holder, w => w.u8(M.Owner).u32(o.id).u16(o.owner).u8(o.epoch))
        this.sendTo(o.holder, w => w.u8(M.Ask).u32(o.id))
      }
      if (left && this.leaves === this.departed.size) this.settled = this.leaves
      this.leaves = this.departed.size
      for (const o of this.objects.values()) if (o.inScene && o.isAuthority && !l.listed.has(o.id) && (o.owner || o.epoch)) better.push(o)
      l.lacking = l.missing; l.missing = new Set(); l.listed.clear()
    }
    if (better.length) this.tellOwners(l, better)
    this.sendGone(l, gone)
    // Somebody who has left since may have removed something, and the host has not heard that.
    if (fromHost && last) this.tellGone(l, l.goneTold)
  }
  /** Whoever is to carry out a call has to know the object first, even if it was only made just now. */
  private acquaint(id: number, o: NetObject): void {
    const l = this.links.get(id)
    if (!l || o.raw || o.inScene || l.known.has(o.id) || !this.met(id) || l.scene !== this.sceneNumber || this.sceneHere !== this.sceneNumber || !(this.speaksFor(o, l) ? this.relevant(o, l, false) : this.presents(o, l))) return
    if (o.isAuthority) o.collect(this.time, () => ++this.version)
    this.introduce(l, o)
    o.handed = false
  }
  private targetOf(o: NetObject, to: NetTarget): number { return to === 'owner' ? (o.owner || TO.server) : typeof to === 'number' ? to : TO[to] }
  private ruleOf(o: NetObject, method: string): { to: NetTarget; from: 'anyone' | 'owner' | 'server' } | null {
    const lists = o.entity && !this.kinds.has(o.kind) ? this.stage?.behaviours(o.entity.id).map(b => (b.constructor as { rpcs?: Record<string, NetRpc> }).rpcs) ?? [] : [o.definition.rpcs]
    const rule = lists.find(l => l && Object.hasOwn(l, method))?.[method]
    if (rule === undefined) return null
    const { to, from } = typeof rule === 'object' ? rule : { to: rule, from: undefined }
    return { to, from: from ?? (to === 'server' || to === 'owner' ? 'anyone' : 'owner') }
  }
  private invoke(o: NetObject, method: string, args: unknown[], from: number): void {
    const on = o.entity && !this.kinds.has(o.kind) ? this.stage?.behaviours(o.entity.id).find(b => { const l = (b.constructor as { rpcs?: Record<string, NetRpc> }).rpcs; return l && Object.hasOwn(l, method) }) : o.target
    const fn = (on as Record<string, unknown> | null | undefined)?.[method]
    if (typeof fn !== 'function') return
    const before = this.sender
    this.sender = from
    this.guard(() => { const r = fn.apply(on, args) as unknown; if (r instanceof Promise) r.catch(e => this.guard(() => { throw e })) })
    this.sender = before
  }

  // --- Every frame --------------------------------------------------------------------------------------------------------------------------
  /** @internal Before the scripts: takes in what has arrived and moves what others control. */
  update(): void {
    if (!this.online) return
    const now = this.now()
    if (this.held.length && !this.wanted) {
      const { held } = this
      this.held = []
      this.replaying = true
      for (const m of held) this.handle(m.from, m.data)
      this.replaying = false
    }
    for (const [id, list] of this.early) {
      const rest = list.filter(m => m.until > now)
      if (rest.length === list.length) continue
      for (const m of list) if (m.until <= now) m.refuse?.()
      if (rest.length) this.early.set(id, rest); else this.early.delete(id)
    }
    if (this.inbox.length) {
      // Messages that came in while others are being handled wait for the next frame.
      const ready = this.inbox.filter(m => m.at <= now)
      if (ready.length) { this.inbox = this.inbox.filter(m => m.at > now); for (const m of ready.sort((a, b) => a.at - b.at)) { if (!this.transport) break; if (typeof m.data === 'function') m.data(); else this.handle(m.from, m.data) } }
    }
    if (!this.online) return
    const time = this.time, gap = 1 / this.settings.sendRate, least = this.settings.interpolation, dt = now - this.lastUpdate
    if (dt > STALL) this.behind = now + 0.1
    this.lastUpdate = now
    for (const o of this.objects.values()) {
      if (o.orphaned && now > o.orphaned && !o.inScene) { this.drop(o, true); continue }
      if (!o.sampled || o.raw) continue
      const rate = o.options.rate ? Math.max(gap, 1 / o.options.rate) : gap
      // Only the movement is predicted.
      if (o.driver && o.isMine && !o.isAuthority) { o.show(o.playAt(time - o.delay(rate, least), dt), true); continue }
      if (!o.remote) continue
      const { pose } = o, x = pose.x, y = pose.y, z = pose.z
      const jumped = o.show(o.playAt(time - o.delay(rate, least), dt))
      if (!o.entity) continue
      // After a pause it can be far away from where it was. On its way there it must not sweep everything aside.
      const far = Math.hypot(pose.x - x, pose.y - y, pose.z - z) > 1.5 + 3 * Math.min(0.1, dt) * Math.hypot(pose.vx, pose.vy, pose.vz)
      if (jumped || far) this.stage?.teleport(o.entity.id, o.pose, false)
    }
  }
  /** @internal After the scripts: sends what has changed. `idle`: the game itself stands still. */
  flush(): void {
    if (!this.online) return
    this.transport?.alive?.()
    for (const o of this.newcomers) {
      if (o.raw && !o.removed) continue
      this.newcomers.delete(o)
      const { waiting } = o
      o.waiting = null
      if (waiting && !o.removed) for (const run of waiting) this.guard(() => run(o))
    }
    const now = this.now(), { sendRate } = this.settings
    if (now - this.count.since >= 1) {
      const s = this.count.since ? now - this.count.since : 1, { in: i, out, messagesIn, messagesOut } = this.count
      this.rate = { in: i / s, out: out / s, messagesIn: messagesIn / s, messagesOut: messagesOut / s }
      Object.assign(this.count, { in: 0, out: 0, messagesIn: 0, messagesOut: 0, since: now })
    }
    for (const l of this.links.values()) if (now - l.pinged > (this.clockSamples.length < 6 && l.id === this.hostId ? 0.15 : 0.5)) { l.pinged = now; this.sendTo(l.id, w => w.u8(M.Ping).f64(now), false) }
    // A member of the room who never says who they are would only take up a place.
    if (this.isHost) for (const l of this.links.values()) if (now - l.since > INTRODUCTION && !this.players.has(l.id)) { l.since = Infinity; this.kick(l.id, 'You have not introduced yourself') }
    for (const l of this.links.values()) if (l.later >= 0 && this.serve(l, 0)) this.ready(l, l.later)
    // Clients that have removed what is not theirs get it back, but not as often as they like.
    if (this.isHost && this.topology === 'server') for (const l of this.links.values()) for (const id of l.lacking) { if (!this.serve(l, 64)) break; l.lacking.delete(id); l.known.delete(id) }
    if (this.isHost && this.topology === 'peer') for (const l of this.links.values()) this.compare(l, now)
    // A little early is better than a whole frame late.
    if (now - this.lastSend >= 1 / sendRate - 0.004) {
      this.lastSend = Math.max(this.lastSend + 1 / sendRate, now - 1 / sendRate)
      const time = this.stamp()
      for (const o of this.objects.values()) if (o.isAuthority) o.collect(time, () => ++this.version)
      this.sendInputs()
      const view = this.view()
      if (this.player) this.player.view = view
      for (const l of this.links.values()) if (this.met(l.id)) this.snapshot(l, now, time, view)
    }
  }
  private view(): { x: number; y: number; z: number } | null { return this.isDedicated ? null : this.guard(() => this.viewOf?.() ?? this.camera?.() ?? null) ?? null }
  /** @internal */
  camera: (() => { x: number; y: number; z: number } | null) | null = null

  /** Whether this side has to tell a member about an object. */
  private speaksFor(o: NetObject, l: Link): boolean {
    if (this.topology === 'server') return this.isHost ? o.holder !== l.id : o.isAuthority
    return o.isAuthority
  }
  /** It belongs to them, but was made here or handed over while it was out of their sight. */
  private presents(o: NetObject, l: Link): boolean { return o.holder === l.id && (this.topology === 'server' ? this.isHost : o.handed) }
  private relevant(o: NetObject, l: Link, known: boolean): boolean {
    const { range } = o.options
    // A server has to know everything.
    if (!range || o.inScene || o.owner === l.id || !this.isHost && this.topology === 'server') return true
    const view = this.players.get(l.id)?.view
    if (!view) return known
    const p = o.pose, d = Math.hypot(p.x - view.x, p.y - view.y, p.z - view.z)
    // Not back and forth at the border.
    return d < (known ? range * 1.15 : range)
  }
  private introduce(l: Link, o: NetObject): void {
    if (o.raw) return
    const version = o.newest(), time = this.stamp()
    const before = this.count.out
    this.sendTo(l.id, w => {
      w.u8(M.Spawn).u32(o.id).u16(o.owner).u8(o.epoch).u16(o.schema).f64(time).string(o.kind).value(o.data)
      const at = w.length
      if (!o.write(w, -1, time)) { w.rewind(at); w.varint(0).u8(0) }
    })
    l.known.set(o.id, { acked: version, sent: version, at: this.now(), input: 0 })
    if (this.isHost) this.serve(l, this.count.out - before)
  }
  private snapshot(l: Link, now: number, time: number, view: { x: number; y: number; z: number } | null): void {
    const due: { o: NetObject; k: Known; rank: number }[] = [], rtt = this.delayOf(l.id) || 0.1, quiet = l.mute > now
    if (l.scene === this.sceneNumber && this.sceneHere === this.sceneNumber) for (const o of this.objects.values()) {
      if (o.raw) continue
      if (!this.speaksFor(o, l)) {
        if (!l.known.has(o.id) && this.presents(o, l)) { this.introduce(l, o); o.handed = false }
        continue
      }
      let k = l.known.get(o.id)
      const near = this.relevant(o, l, !!k || o.fresh > now)
      // Somebody may have gone away from it just when it changed hands: the one before does not tell them any more. A little later, so that they know who has it.
      if (!near && !k && o.fresh > now && o.fresh - 3 < now && !o.farTold.has(l.id)) { o.farTold.add(l.id); this.sendTo(l.id, w => w.u8(M.Despawn).u32(o.id).u8(0)) }
      if (!near) { if (k) { l.known.delete(o.id); this.sendTo(l.id, w => w.u8(M.Despawn).u32(o.id).u8(0)) } continue }
      if (!k) {
        // What is too much for the relay now is told a little later. Nobody may be thrown out for it.
        if (!(quiet && o.owner !== this.id) && this.allowance() > RELAY_LIMITS.burst / 2) this.introduce(l, o)
        continue
      }
      const newest = o.newest(), input = o.driver && o.owner === l.id ? o.driver.done : 0
      if (newest <= k.acked && input === k.input) continue
      const waited = now - k.at
      // Known to be under way: only once more if it does not seem to arrive.
      if (newest <= k.sent && input === k.input && waited < rtt * 1.5 + 2 / this.settings.sendRate) continue
      let pause = o.options.rate ? 1 / o.options.rate : 0
      if (o.options.range && o.owner !== l.id) { const v = this.players.get(l.id)?.view; if (v) { const d = Math.hypot(o.pose.x - v.x, o.pose.z - v.z) / o.options.range; pause = Math.max(pause, d > 0.75 ? 3 / this.settings.sendRate : d > 0.45 ? 2 / this.settings.sendRate : 0) } }
      if (waited < pause - 0.01) continue
      due.push({ o, k, rank: waited * (o.owner === l.id ? 8 : 1) })
    }
    if (!due.length && !l.owe && now - l.sentAt < 0.25) return
    due.sort((a, b) => b.rank - a.rank)
    // The last message may be too much; the next ones make up for it.
    let left = this.budget(l.id) / this.settings.sendRate + l.debt, n = 0
    l.debt = Math.min(0, left)
    if (left <= 0) return
    do {
      const w = this.writer, list: [NetObject, number][] = []
      w.rewind(0)
      l.seq = (l.seq + 1) & 0xffff
      w.u8(M.Snapshot).u16(l.seq).u16(l.top).u32(l.bits).u8((view ? 1 : 0) | (l.heard ? 2 : 0)).f64(time)
      if (view) w.f32(view.x).f32(view.y).f32(view.z)
      for (; n < due.length; n++) {
        const { o, k } = due[n]!, p = this.part, input = o.driver && o.owner === l.id ? o.driver.done : -1
        p.rewind(0)
        p.u8(input >= 0 ? 1 : 0)
        if (input >= 0) { p.u32(input); k.input = input }
        if (!o.write(p, input >= 0 ? Math.min(k.acked, o.newest() - 1) : k.acked, time)) p.varint(0).u8(0)
        if (list.length && w.length + p.length + 7 > PACKET) break
        w.u32(o.id).u8(o.epoch).varint(p.length).raw(p.done())
        const newest = o.newest()
        list.push([o, newest])
        k.sent = newest; k.at = now
      }
      l.packets.set(l.seq, { list, at: now })
      const data = w.done()
      left -= data.length + RELAY_OVERHEAD
      this.post(l.id, false, data)
    } while (n < due.length && left > 0)
    l.debt = Math.min(0, left)
    l.owe = false; l.sentAt = now
    // Whatever is not confirmed after this long has been lost; it is sent again because `acked` has not moved.
    for (const [seq, p] of l.packets) { if (now - p.at < 2) break; l.packets.delete(seq); l.lost++ }
    if (l.lost + l.arrived > 400) { l.lost /= 2; l.arrived /= 2 }
  }

  /** Bytes per second for a member. Among equals the relay counts what a player sends to all the others together. */
  private budget(id: number): number {
    const { maxBytes } = this.settings
    if (this.topology !== 'peer' || this.isHost || this.isDirect(id)) return maxBytes
    let relayed = 0
    for (const other of this.links.keys()) if (!this.isDirect(other)) relayed++
    return Math.min(maxBytes, RELAY_LIMITS.rate * 0.75 / Math.max(1, relayed))
  }
  /** Bytes the relay would still take from this side at once. */
  private allowance(): number {
    // The host may say as much to each as others may to one.
    const share = this.isHost ? this.links.size + 1 : 1, now = this.now()
    this.purse.left = Math.min(RELAY_LIMITS.burst * share, this.purse.left + (now - this.purse.at) * RELAY_LIMITS.rate * share)
    this.purse.at = now
    return this.purse.left
  }

  // --- Prediction -----------------------------------------------------------------------------------------------------------------------------
  /** @internal Before each step of the physics. */
  fixed(dt: number): void {
    for (const o of this.objects.values()) {
      const d = o.driver
      if (!d) continue
      if (o.isMine) {
        const input = d.collect()
        if (!input) continue
        if (!o.isAuthority) { d.seq++; d.history.push({ seq: d.seq, input: { ...input }, pose: null }); if (d.history.length > 240) d.history.shift() }
        d.step(input, dt)
      } else if (o.isAuthority) {
        // A small stock evens out irregular arrivals; a large one is only delay.
        if (d.filling && d.queue.length < 2) { if (d.last) d.step(d.last, dt); continue }
        d.filling = false
        // As many come together as there are steps between two messages.
        const batch = 1 / (this.settings.sendRate * dt), keep = batch > 4 ? Math.ceil(batch) + 3 : 3
        if (d.queue.length > Math.max(8, batch * 2)) d.queue.splice(0, d.queue.length - keep)
        const next = d.queue.shift()
        if (next) { d.last = next.input; d.done = next.seq; d.idle = 0 } else if (++d.idle > REPEAT) { d.last = null; d.filling = true }
        if (d.last) d.step(d.last, dt)
      }
    }
  }
  /** @internal After each step. */
  stepped(): void {
    for (const o of this.objects.values()) {
      const last = o.driver && !o.isAuthority && o.isMine ? o.driver.history.at(-1) : undefined
      if (last && !last.pose) { last.pose = { ...o.pose }; this.motion(o, o.node!.position, o.node!.rotationQuaternion, last.pose) }
    }
  }
  private sendInputs(): void {
    for (const o of this.objects.values()) {
      const d = o.driver
      if (!d || !o.isMine || o.isAuthority || !d.history.length) continue
      // Each one several times, since a lost one could not be made up for.
      const fresh = d.seq - d.told, list = d.history.slice(-Math.min(240, Math.max(10, fresh + Math.min(40, fresh * 2))))
      d.told = d.seq
      this.sendTo(this.hostId, w => {
        w.u8(M.Input).u32(o.id).u8(o.epoch).u32(list[0]!.seq).u8(list.length)
        for (const h of list) d.names.forEach((n, i) => d.codecs[i]!.write(w, h.input[n]))
      }, false)
    }
  }
  /** The host has carried out this player's input up to `seq` and got there. */
  private correct(o: NetObject, seq: number, truth: NetPose): void {
    const d = o.driver!, k = d.history.findIndex(h => h.seq === seq), then = d.history[k]?.pose
    if (k >= 0) d.history.splice(0, k)
    if (!then || !o.node || !o.entity) return
    const warped = truth.warp !== then.warp
    if (warped) { o.warps = o.pose.warp = truth.warp; for (const h of d.history) if (h.pose) h.pose.warp = truth.warp }
    const dx = truth.x - then.x, dy = truth.y - then.y, dz = truth.z - then.z, off = Math.hypot(dx, dy, dz)
    const dvx = truth.vx - then.vx, dvy = truth.vy - then.vy, dvz = truth.vz - then.vz
    if (off < 0.02 && Math.hypot(dvx, dvy, dvz) < 0.1) return
    // Small errors are taken back bit by bit, large ones at once.
    const share = off > 2.5 || warped ? 1 : 0.18
    const pose = { ...o.pose }
    this.motion(o, o.node.position, o.node.rotationQuaternion, pose)
    pose.x += dx * share; pose.y += dy * share; pose.z += dz * share
    pose.vx += dvx * share; pose.vy += dvy * share; pose.vz += dvz * share
    if (share === 1) { pose.qx = truth.qx; pose.qy = truth.qy; pose.qz = truth.qz; pose.qw = truth.qw }
    this.stage?.teleport(o.entity.id, pose, share < 1)
    for (const h of d.history) if (h.pose) { h.pose.x += dx * share; h.pose.y += dy * share; h.pose.z += dz * share; h.pose.vx += dvx * share; h.pose.vy += dvy * share; h.pose.vz += dvz * share }
  }
  /** @internal Seconds since the latest whole step of the physics. */
  rest(): number { return this.stage?.rest() ?? 0 }
  /** @internal */
  motion(o: NetObject, p: Vector3, q: Quaternion | null, out: NetPose): void {
    if (o.entity && this.stage?.motion(o.entity.id, out)) { if (o.driver) return } else {
      const now = this.now(), dt = now - (this.lastLook.get(o) ?? 0)
      // Without a body, the speed follows from the way covered.
      if (dt > 0.001) { const jump = dt > 0.5; out.vx = jump ? 0 : (p.x - out.x) / dt; out.vy = jump ? 0 : (p.y - out.y) / dt; out.vz = jump ? 0 : (p.z - out.z) / dt; this.lastLook.set(o, now) }
      if (Math.hypot(out.vx, out.vy, out.vz) > 400) out.vx = out.vy = out.vz = 0
    }
    out.x = p.x; out.y = p.y; out.z = p.z
    if (q) { out.qx = q.x; out.qy = q.y; out.qz = q.z; out.qw = q.w } else if (o.node) {
      const { x, y, z } = o.node.rotation, a = Math.sin(x / 2), b = Math.cos(x / 2), c = Math.sin(y / 2), d = Math.cos(y / 2), e = Math.sin(z / 2), f = Math.cos(z / 2)
      out.qx = d * a * f + c * b * e; out.qy = c * b * f - d * a * e; out.qz = d * b * e - c * a * f; out.qw = d * b * f + c * a * e
    }
    if (o.options.transform === 'position') { out.qx = out.qy = out.qz = 0; out.qw = 1 }
  }
  /** Made by others, and not yet through their first frame here. */
  private readonly newcomers = new Set<NetObject>()
  private readonly lastLook = new WeakMap<NetObject, number>()
  /** @internal */
  turn(node: TransformNode, p: NetPose): void {
    const q = node.rotationQuaternion
    if (q) q.copyFromFloats(p.qx, p.qy, p.qz, p.qw)
    else {
      const { qx: x, qy: y, qz: z, qw: w } = p
      node.rotation.copyFromFloats(Math.asin(Math.max(-1, Math.min(1, 2 * (w * x - y * z)))), Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)), Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)))
    }
  }

  // --- Sending ------------------------------------------------------------------------------------------------------------------------------------
  private delayed(): number { const { latency, jitter } = this.simulate; return latency + jitter * Math.random() }
  private sendTo(id: number, write: (w: NetWriter) => unknown, reliable = true): void {
    const w = new NetWriter(128)
    write(w)
    this.post(id, reliable, w.done())
  }
  private toAll(write: (w: NetWriter) => unknown): void { for (const id of this.company()) this.sendTo(id, write) }
  private post(to: number, reliable: boolean, data: Uint8Array): void {
    // Better one message less than being thrown out by the relay, which would end the game for everyone.
    if (data.length > MOST_MESSAGE) { this.world.log('error', `Network: a message of ${Math.round(data.length / 1024)} KB is too big and was not sent`); return }
    this.count.out += data.length; this.count.messagesOut++
    if (!reliable && this.simulate.loss && Math.random() < this.simulate.loss) return
    if (!this.isDirect(to)) { this.allowance(); this.purse.left -= data.length + 3 + RELAY_OVERHEAD }
    this.transport?.send(to, reliable, data)
  }

  // --- Receiving ----------------------------------------------------------------------------------------------------------------------------------
  private handle(from: number, data: Uint8Array): void {
    const l = this.links.get(from)
    // Left while the message was waiting, or a stranger.
    if (!l || !this.transport) return
    try { this.read(l, new NetReader(data), data) } catch (e) {
      l.faults++
      if (l.faults === 1) this.world.log('warn', `Network: a message from player ${from} could not be understood (${e instanceof Error ? e.message : String(e)})`)
      if (l.faults > FAULTS && this.isHost) this.kick(from, 'Your messages cannot be understood')
    }
  }
  /** Whether a message about the whole game comes from somebody who may say so. */
  private fromHost(l: Link): boolean { return l.id === this.hostId }

  private read(l: Link, r: NetReader, data: Uint8Array): void {
    const kind = r.u8() as M, server = this.topology === 'server' && this.isHost
    // Nobody is heard before they have introduced themselves.
    if (kind !== M.Hello && kind !== M.Welcome && kind !== M.Ping && kind !== M.Pong && kind !== M.Ready && kind !== M.Scene && !this.met(l.id)) return
    // Whoever is quicker may already talk about a scene that is still being loaded here. Only what is said once has to be kept.
    if (this.wanted && !this.arrival && (kind === M.Call || (kind === M.Event && data[5] === 1))) { if (this.held.length < MOST_HELD) this.held.push({ from: l.id, data }); return }
    switch (kind) {
      case M.Hello: this.hello(l, r); return
      case M.Welcome: if (this.fromHost(l)) this.welcome(l, r); return
      case M.Player: {
        if (!this.fromHost(l)) return
        const id = r.u16()
        if (r.u8()) { const p = this.addPlayer(id, record(r.value())); if (this.announced) this.emit('playerJoined', p) }
        else { const p = this.players.get(id); this.players.delete(id); if (p && this.announced) this.emit('playerLeft', p) }
        return
      }
      case M.Ready: {
        const scene = r.varint()
        if (server && l.scene === scene) return
        // Everything is told anew then, so not again and again.
        if (this.isHost && !this.serve(l, 64)) { l.later = scene; return }
        this.ready(l, scene)
        return
      }
      case M.Ask: {
        const id = r.u32()
        if (!id) l.asked = this.now()
        if (this.isHost && !this.serve(l, 64)) return
        if (id) {
          l.known.delete(id)
          const o = this.objects.get(id)
          if (o) this.tellHolder(l, o)
          // It has gone, and they have not heard that.
          else if (this.topology === 'peer' && id < 0x80000000 && l.scene === this.sceneNumber && this.sceneHere === this.sceneNumber) this.sendTo(l.id, w => w.u8(M.Despawn).u32(id).u8(1))
          return
        }
        // Only a new host among equals is asked for everything.
        if (!this.isHost || server || !this.spend(l.answers, 1, 1, ANSWERS)) return
        l.known.clear(); l.mute = 0
        this.tellShared(l)
        // What only the one before had told some of them is not there for the others.
        this.sendTo(l.id, w => w.u8(M.State).string(ALL_KEYS).value([...this.shared.keys()]))
        if (l.scene !== this.sceneNumber) this.sendTo(l.id, w => w.u8(M.Scene).varint(this.sceneNumber).string(this.wanted || this.world.scenePath))
        return
      }
      case M.Scene: {
        const number = r.varint(), path = r.string()
        // It is said again to whoever seems to have missed it.
        if (this.fromHost(l) && !this.isHost && (number !== this.sceneNumber || path !== (this.wanted || this.world.scenePath))) this.follow(number, path)
        return
      }
      case M.Spawn: this.spawned(l, r); return
      case M.Despawn: this.despawned(l, r.u32(), r.u8() === 1, data); return
      case M.Gone: while (r.left) { const id = r.u32(); this.despawned(l, id, true, new NetWriter().u8(M.Despawn).u32(id).u8(1).done().slice()) } return
      case M.Owner: {
        const o = this.objects.get(r.u32()), owner = r.u16(), epoch = r.u8()
        if (!o || server || this.elsewhere(l)) return
        // It was given to this player by somebody whose leaving was quicker news.
        if (this.role === 'peer' && owner === this.id && !o.owner && epoch === o.epoch && o.vacant > this.now()) { this.setOwner(o, owner, epoch); return }
        if (o.holder !== l.id && !this.fromHost(l)) { if (this.role === 'peer' && newer(epoch, o.epoch)) this.postpone(o.id, l.id, data); return }
        // Among equals an old message can come after a newer one of somebody else.
        if (this.role !== 'client' && !newer(epoch, o.epoch) && !(this.fromHost(l) && (untouched(o) || (epoch === o.epoch && !o.isMine)))) return
        const { claim } = o
        if (claim && claim.owner === owner && claim.epoch === epoch) this.take(o, claim); else this.setOwner(o, owner, epoch)
        // Whoever gave it away had not heard yet that they are gone.
        if (!o.removed && o.owner === owner && this.role === 'peer' && this.departed.has(owner)) this.abandon(o)
        if (o.removed) return
        // Whoever has only just come does not know yet whose word counts, and would not have believed it.
        for (const k of this.links.values()) if (k !== l && this.now() - k.readyAt < 5) this.tellHolder(k, o)
        return
      }
      case M.Owners: this.compared(l, r); return
      case M.Request: { const o = this.objects.get(r.u32()); if (!o || !(server || o.isAuthority)) return; /* Everybody hears of it, and two get the whole thing. Whoever asks too often gets no answer, which also is one. */ if (o.owner === l.id || this.charge(l, 100 * this.links.size + 400)) this.judge(o, l.id); return }
      case M.Denied: { const o = this.objects.get(r.u32()); if (o) this.answer(o, false); return }
      case M.Call: this.called(l, r, server, data); return
      case M.Event: {
        let from = r.u16(); const to = r.u16(), reliable = r.u8() === 1, name = r.string(), value = r.value()
        // Only a server may speak in the name of others.
        if (this.role !== 'client') from = l.id
        const here = to === this.id || to === TO.all || to === TO.others || (to === TO.server && this.isHost)
        if (server && to !== this.id && to !== TO.server && !this.charge(l, (r.size + 16) * this.route(to).length)) throw new RangeError('Too much for others')
        if (server && to !== this.id && to !== TO.server && (this.guard(() => this.onRelay?.(name, from, value) ?? true) ?? false)) {
          const write = (w: NetWriter) => w.u8(M.Event).u16(from).u16(to).u8(reliable ? 1 : 0).string(name).value(value)
          for (const id of this.route(to)) if (id !== from) this.sendTo(id, write, reliable)
        } else if (server && to !== this.id && to !== TO.server) return
        if (here) this.deliver(name, value, from)
        return
      }
      case M.State: { if (!this.fromHost(l)) return; const key = r.string(), value = r.value(); if (key === ALL_KEYS) { this.onlyThese(value); return } const text = JSON.stringify(value) ?? '', same = this.shared.has(key) && this.told.get(key) === text; this.shared.set(key, value); this.told.set(key, text); if (!same && !this.arrival) this.emit('state', key, value); return }
      case M.Snapshot: this.snapshotFrom(l, r, server); return
      case M.Ping: { const t = r.f64(); this.sendTo(l.id, w => w.u8(M.Pong).f64(t).f64(this.time), false); return }
      case M.Pong: this.pong(l, r.f64(), r.f64()); return
      case M.Input: this.input(l, r); return
      default: throw new RangeError('The message is of an unknown kind')
    }
  }

  private despawned(l: Link, id: number, forGood: boolean, data: Uint8Array): void {
    const o = this.objects.get(id), server = this.topology === 'server' && this.isHost
    if (this.elsewhere(l)) return
    if (this.isHost && this.topology === 'peer' && id >= 0x80000000 && forGood && !this.gone.has(id) && o?.isAuthority) { this.remove(o); return }
    if (forGood && id >= 0x80000000 && this.fromHost(l)) {
      // The list for a newcomer comes ahead of the welcome, which says for which scene it is.
      if (this.arrival) { (this.goneNext ??= new Set()).add(id); return }
      this.goneNext?.add(id)
    }
    if (!o) { if (forGood && id >= 0x80000000 && this.fromHost(l)) this.isGone(id, [l]); else if (forGood && this.role === 'peer' && id < 0x80000000) this.postpone(id, l.id, data); return }
    if (o.holder !== l.id && !this.fromHost(l)) {
      // They had not heard yet that it belongs to somebody else. For them it is gone, so it is for everyone.
      const late = server && this.now() < (o.former.get(l.id) ?? 0)
      // It may have become theirs, and only the one who had it has not said so yet.
      if (!late && forGood && this.role === 'peer') this.postpone(id, l.id, data)
      // Whoever has removed something that is not theirs gets it back.
      if (!late) { if (server) l.lacking.add(id); return }
    }
    if (server) this.remove(o, true); else { if (o.inScene && forGood) this.isGone(id, [l]); this.drop(o, true) }
  }
  private ready(l: Link, scene: number): void {
    l.scene = scene; l.later = -1; l.known.clear()
    if (!this.isHost) return
    // The one who called for this scene, or for the next one, is not there any more.
    if (scene !== this.sceneNumber) { if (this.topology === 'peer') this.sendTo(l.id, w => w.u8(M.Scene).varint(this.sceneNumber).string(this.wanted || this.world.scenePath)); return }
    l.readyAt = this.now()
    const before = this.count.out
    // What has happened to the things of the scene while somebody was still loading it. Their new owners are not believed without the host.
    for (const o of this.objects.values()) this.tellHolder(l, o)
    this.tellGone(l)
    this.serve(l, this.count.out - before)
  }
  /** Among equals: the host confirms who has a thing of the scene. */
  private tellHolder(l: Link, o: NetObject): void { if (this.isHost && this.topology === 'peer' && o.inScene && !o.isAuthority && (o.owner || o.epoch)) this.sendTo(l.id, w => w.u8(M.Owner).u32(o.id).u16(o.owner).u8(o.epoch)) }

  private hello(l: Link, r: NetReader): void {
    const protocol = r.u8(), version = r.string(), from = r.left, said = record(r.value()), info = from - r.left > MOST_INFO || !canList(said) ? {} : said
    l.dedicated = r.left > 0 && r.u8() === 1 && this.fromHost(l)
    const known = this.players.get(l.id)
    // The host has judged what it was told first.
    if (known) { if (!this.isHost) known.info = info; else if (this.spend(l.answers, 1, 1, ANSWERS)) this.greetBack(l); if (this.sceneHere >= 0) this.sendTo(l.id, w => w.u8(M.Ready).varint(this.sceneHere)); return }
    if (this.isHost) {
      const refusal = protocol !== PROTOCOL || version !== this.world.version ? `This game needs version ${this.world.version}` : this.guard(() => this.onJoin?.(info, l.id) ?? '') ?? 'The host could not decide'
      if (refusal) { this.kick(l.id, refusal); return }
    }
    const player = l.dedicated ? null : this.addPlayer(l.id, info)
    if (this.isHost) {
      this.greetBack(l)
      if (this.topology === 'server') for (const id of this.links.keys()) if (id !== l.id && this.players.has(id)) this.sendTo(id, w => w.u8(M.Player).u16(l.id).u8(1).value(info))
    }
    if (this.sceneHere >= 0) this.sendTo(l.id, w => w.u8(M.Ready).varint(this.sceneHere))
    // Among equals everybody introduces themselves to everybody; whoever was there first answers.
    if (this.topology === 'peer' && l.id > this.id) this.greet(l)
    if (player && this.announced) this.emit('playerJoined', player)
  }
  /** Tells a newcomer how things are. What is shared goes ahead in messages of its own, since together it could be too big. */
  private greetBack(l: Link): void {
    const before = this.count.out
    this.tellShared(l)
    const everyone = [...this.players.values()].filter(p => p.id !== l.id).map(p => ({ id: p.id, info: p.info }))
    this.sendTo(l.id, w => w.u8(M.Welcome).f64(this.time).varint(this.sceneNumber).string(this.wanted || this.world.scenePath).value(everyone))
    this.serve(l, this.count.out - before)
  }
  private tellShared(l: Link): void {
    for (const [key, value] of this.shared) this.sendTo(l.id, w => w.u8(M.State).string(key).value(value))
    this.tellGone(l)
  }
  private onlyThese(keys: unknown): void {
    if (Array.isArray(keys)) for (const key of [...this.shared.keys()]) if (!keys.includes(key)) { this.shared.delete(key); this.told.delete(key); this.emit('state', key, undefined) }
  }
  private tellGone(l: Link, since = 0): void {
    // What was removed from a scene that is ending says nothing about the next one, even if that is the same scene again.
    const ids = this.leaving ? [...this.goneNext ?? []] : this.goneLog.slice(since).filter(id => this.gone.has(id))
    if (!this.leaving) l.goneTold = this.goneLog.length
    this.sendGone(l, ids)
  }
  private sendGone(l: Link, ids: number[]): void {
    for (let i = 0; i < ids.length; i += 1000) this.sendTo(l.id, w => { w.u8(M.Gone); for (const id of ids.slice(i, i + 1000)) w.u32(id) })
  }
  private welcome(l: Link, r: NetReader): void {
    if (!this.arrival) return
    const time = r.f64(), scene = r.varint(), path = r.string(), players = r.value() as { id: number; info: unknown }[], gone = this.goneNext ?? new Set<number>()
    this.offset = time - this.now()
    for (const p of players) if (p.id !== this.id && !this.players.has(p.id)) this.addPlayer(p.id, record(p.info))
    this.goneNext = null
    this.link(l.id)
    // Something was removed here while the player was alone, and is still there for everyone else: only the whole scene brings it back.
    const missing = [...this.sceneEntities].some(e => { const id = keyed(e); return this.gone.has(id) && !gone.has(id) })
    if (path && (path !== this.world.scenePath || missing)) { this.follow(scene, path); this.goneNext = gone }
    else {
      this.gone = gone; this.goneLog = [...gone]
      for (const k of this.links.values()) k.goneTold = k === l ? gone.size : 0
      for (const id of gone) { const o = this.objects.get(id); if (o) this.drop(o, true) }
      this.sceneNumber = scene; if (this.sceneHere >= 0) { this.sceneHere = scene; this.tellReady() } }
    this.arrival.resolve()
    this.arrival = null
    for (const [k, v] of this.shared) this.emit('state', k, v)
  }

  private pong(l: Link, sent: number, theirs: number): void {
    const now = this.now(), rtt = now - sent, player = this.players.get(l.id)
    if (!(rtt >= 0 && rtt < 10)) return
    // The one in the middle: an answer that only waited because one of the two pages was busy says nothing about the way.
    l.trips.push(rtt)
    if (l.trips.length > 7) l.trips.shift()
    if (player) player.rtt = this.delayOf(l.id)
    if (l.id !== this.hostId || this.isHost) return
    this.clockSamples.push({ rtt, offset: theirs + rtt / 2 - now })
    if (this.clockSamples.length > 12) this.clockSamples.shift()
    // The quickest answer was held up least and says it best.
    const { offset } = this.clockSamples.reduce((a, b) => (b.rtt < a.rtt ? b : a)), off = offset - this.offset
    this.offset += Math.abs(off) > 0.2 || this.clockSamples.length < 4 ? off : Math.max(-0.01, Math.min(0.01, off * 0.2))
  }

  private spawned(l: Link, r: NetReader): void {
    const id = r.u32(), owner = r.u16(), epoch = r.u8(), schema = r.u16(), sent = r.f64(), kind = r.string(), data = r.value(), rest = r.raw(r.left)
    // One of the two is still in another scene.
    if (l.scene !== this.sceneNumber || this.sceneHere !== this.sceneNumber) return
    const server = this.topology === 'server' && this.isHost, known = this.objects.get(id), judge = server ? l.id : 0
    if (!Number.isFinite(sent)) throw new RangeError('The time is not a number')
    // A clock that is ahead would block everything that comes later. An old message is nothing bad: this page may have stood still while loading,
    // and it comes only once.
    const time = Math.min(sent, this.time + 1)
    if (known) {
      if (server) { if (known.holder !== l.id) return; l.known.set(id, { acked: 0, sent: 0, at: 0, input: 0 }) }
      else if (this.role === 'client') { if (owner !== known.owner || epoch !== known.epoch) this.setOwner(known, owner, epoch) }
      else if (known.holder !== l.id && !this.fromHost(l)) {
        // Saying that something is one's own is not enough. Whoever had it has to confirm it, unless they have just left.
        if (owner !== l.id || !newer(epoch, known.epoch) && !untouched(known) && !(known.vacant > this.now() && epoch === known.epoch)) return
        const claim = { owner, epoch, rest: rest.slice(), time, schema }
        if (known.vacant > this.now()) this.take(known, claim); else if (!known.isAuthority) known.claim = claim
        return
      } else if (owner !== known.owner || epoch !== known.epoch) {
        if (known.isMine && known.owner && known.sampled || !newer(epoch, known.epoch) && !untouched(known)) return
        this.setOwner(known, owner, epoch)
      }
      known.orphaned = 0
      if (known.raw) { known.raw = rest.slice(); known.sampled = time } else if (!known.isAuthority) this.apply(known, rest, time, schema, judge)
      return
    }
    if (id >= 0x80000000) return // Its own copy of the scene is still loading, or has lost it.
    if (server) {
      const definition = this.kinds.get(kind)
      if (id >>> 16 !== (l.id & 0x7fff) || owner !== l.id) throw new RangeError('The player may not create this')
      const usual = this.settings.clientObjects && (definition ? (definition.options?.authority ?? 'owner') === 'owner' : /^Assets\/.+\.prefab\.json$/.test(kind))
      if (this.madeBy(l.id) >= MOST_CLIENT_OBJECTS || !this.charge(l, 256 + (r.size + 16) * (this.company().length - 1)) || !(this.guard(() => this.onSpawn?.(kind, l.id, data) ?? usual) ?? false)) {
        // It has to disappear where it was made, too.
        this.sendTo(l.id, w => w.u8(M.Despawn).u32(id).u8(1))
        return
      }
      l.known.set(id, { acked: 0, sent: 0, at: 0, input: 0 })
    } else if (this.role !== 'client') {
      // Somebody's own, a present for this player, or something of the host's that a new host tells about before it is known as one.
      if (!this.fromHost(l) && owner !== l.id && owner !== this.id && (owner !== 0 || this.isHost)) return
      if (this.madeBy(l.id) >= MOST_PEER_OBJECTS) return
    }
    this.make(id, owner, epoch, schema, time, kind, data, rest.slice(), l.id)
    this.catchUp(id)
    const made = this.objects.get(id)
    if (made && owner === this.id) made.fresh = this.now() + 5
    if (made && this.role !== 'client' && owner === 0 && !this.fromHost(l)) made.orphaned = this.now() + 5
  }
  /** How many things somebody has told this computer about that still exist. */
  private madeBy(player: number): number { let n = 0; for (const o of this.objects.values()) if (o.from === player && !o.inScene) n++; return n }
  /** Lets somebody have what they have announced as theirs. */
  private take(o: NetObject, c: NonNullable<NetObject['claim']>): void {
    this.setOwner(o, c.owner, c.epoch)
    if (o.removed || o.owner !== c.owner) return
    if (o.raw) { o.raw = c.rest; o.sampled = c.time } else if (!o.isAuthority) this.apply(o, c.rest, c.time, c.schema, 0)
  }
  private make(id: number, owner: number, epoch: number, schema: number, time: number, kind: string, data: unknown, raw: Uint8Array, from: number): void {
    const definition = this.kinds.get(kind)
    if (!definition && !/^Assets\/.+\.prefab\.json$/.test(kind)) { this.world.log('warn', `Network: nobody has registered the kind "${kind}"`); return }
    const { stage } = this
    if (!stage) return
    const arrive = (o: NetObject) => {
      if (o.removed) return
      const { raw: first } = o
      o.raw = null
      o.remote = false
      this.settle(o)
      const server = this.topology === 'server' && this.isHost
      if (first && !this.apply(o, first, o.sampled || time, schema, server ? from : 0) && server) { this.remove(o, true); return }
      if (o.node && o.fields.length) { o.show(o.sampled); if (o.entity) stage.teleport(o.entity.id, o.pose, false) }
      this.emit('spawned', o)
    }
    if (definition) {
      const o = new NetObject<any>(this, id, kind, definition, definition.options ?? {})
      Object.assign(o, { owner, epoch, data, raw, from, waiting: [] })
      this.objects.set(id, o)
      this.newcomers.add(o)
      const use = (b: { target: object; entity?: Entity; node?: TransformNode } | null | undefined) => {
        if (!b || o.removed) { if (!b && !o.removed) this.bind(o, {}, null, null); if (o.removed) return } else this.bind(o, b.target, b.entity ?? null, b.node ?? b.entity?.node ?? null)
        arrive(o)
      }
      const made = definition.create ? this.guard(() => definition.create!(o)) : { target: {} }
      if (made instanceof Promise) made.then(use, e => { this.guard(() => { throw e }); use(null) }); else use(made)
      return
    }
    const place = new NetObject<any>(this, id, kind, {}, {})
    // Its options are in the prefab; until that is there, a placeholder keeps the number and the latest message.
    Object.assign(place, { owner, epoch, data, raw, from, waiting: [] })
    this.objects.set(id, place)
    const at = firstPlace(raw)
    stage.instantiate(kind, at, e => {
      if (place.removed || !e.def.components.network) return
      const o = new NetObject<any>(this, id, kind, {}, e.def.components.network)
      Object.assign(o, { owner: place.owner, epoch: place.epoch, data, raw: place.raw, sampled: place.sampled, from, orphaned: place.orphaned, claim: place.claim, vacant: place.vacant, fresh: place.fresh, waiting: place.waiting })
      this.objects.set(id, o)
      this.newcomers.add(o)
      place.removed = true
      this.attach(o, e)
      arrive(o)
    }).then(e => {
      // Removed while it was loading, or without a network component here.
      if (this.byEntity.has(e.id)) return
      stage.destroy(e.id)
      if (this.objects.get(id) === place) this.drop(place, false)
    }).catch(e => { this.world.log('error', `Network: ${kind} could not be created: ${e instanceof Error ? e.message : String(e)}`); if (this.objects.get(id)?.raw) this.objects.delete(id) })
  }
  /** Until when messages come out of a queue that built up while this page stood still. They say nothing about the connection. */
  private behind = 0
  private get fresh(): boolean { const now = this.now(); return now - this.lastUpdate < STALL && now > this.behind }
  private gap(o: NetObject): number { return Math.max(1 / this.settings.sendRate, o.options.rate ? 1 / o.options.rate : 0) }
  /** `player`: whose word a server has to judge. Returns whether it was believed. */
  private apply(o: NetObject, data: Uint8Array, time: number, schema: number, player: number): boolean {
    if (schema !== o.schema) { this.world.log('error', `Network: "${o.entity?.name ?? o.kind}" has other fields here than on the other side; are the scripts the same?`, o.entity ? { entityId: o.entity.id } : undefined); return true }
    let fine = true
    o.read(new NetReader(data), time, this.time, this.gap(o), ++this.version, false, player ? v => (fine = this.believe(o, v, player)) : undefined)
    return fine
  }

  private snapshotFrom(l: Link, r: NetReader, server: boolean): void {
    const seq = r.u16(), ack = r.u16(), bits = r.u32(), flags = r.u8(), time = r.f64()
    if (flags & 1) { const view = { x: r.f32(), y: r.f32(), z: r.f32() }, p = this.players.get(l.id); if (p) p.view = view }
    if (flags & 2) for (let i = 0; i < 33; i++) {
      if (i && !((bits >>> (i - 1)) & 1)) continue
      const s = (ack - i) & 0xffff, p = l.packets.get(s)
      if (!p) continue
      l.packets.delete(s); l.arrived++
      for (const [o, version] of p.list) { const k = l.known.get(o.id); if (k && version > k.acked) k.acked = version }
    }
    // Far ahead of the clock means a broken or dishonest clock; it would block everything that comes later.
    if (Math.abs(time - this.time) > 5) return
    let complete = true
    while (r.left) {
      const id = r.u32(), epoch = r.u8(), body = new NetReader(r.blob()), o = this.objects.get(id)
      if (!o || o.raw || o.epoch !== epoch || (server ? o.holder !== l.id : o.isAuthority)) {
        // Not known yet, or not any more: without a confirmation it will come again. What is missing in this scene does not come that way.
        if (o ? !o.isAuthority || o.epoch !== epoch : id < 0x80000000) complete = false
        continue
      }
      if (!server && l.id !== o.holder && !this.fromHost(l)) continue
      o.orphaned = 0
      const input = body.u8() ? body.u32() : -1
      if (input >= 0 && o.driver && o.isMine) {
        o.read(body, time, this.time, this.gap(o), ++this.version, this.fresh)
        const p = o.place?.value as NetPose | undefined
        if (p) this.correct(o, input, p)
        continue
      }
      o.read(body, time, this.time, this.gap(o), ++this.version, this.fresh, server ? v => this.believe(o, v, l.id) : undefined)
    }
    if (!complete) return
    l.owe = true
    const ahead = (seq - l.top) & 0xffff
    if (!l.heard) { l.heard = true; l.top = seq; l.bits = 0 }
    else if (ahead && ahead < 0x8000) { l.bits = ahead > 32 ? 0 : (((ahead === 32 ? 0 : l.bits << ahead) | (1 << (ahead - 1))) >>> 0); l.top = seq }
    else if (ahead) { const back = (l.top - seq) & 0xffff; if (back <= 32) l.bits = (l.bits | (1 << (back - 1))) >>> 0 }
  }
  /** A server's look at what a client says about its own things. */
  private believe(o: NetObject, values: Record<string, unknown>, player: number): boolean {
    const p = values.pose as NetPose | undefined, before = o.place?.value as NetPose | undefined, { maxSpeed } = o.options
    if (p && before && maxSpeed) {
      const now = this.now(), dt = now - (this.lastLook.get(o) ?? now), way = Math.hypot(p.x - before.x, p.y - before.y, p.z - before.z)
      this.lastLook.set(o, now)
      // Way is saved up with time, since messages come in bunches now and then, but never more than for a second and a half.
      o.leash = Math.min(maxSpeed * 1.5, (o.leash < 0 ? maxSpeed : o.leash) + maxSpeed * dt)
      // Announced jumps are let through; `check` can look at them.
      if (p.warp === before.warp) {
        // Only the place is refused. Everything else in the message is still true, and would not be told again.
        if (way > o.leash + 0.1) { this.reset(o, player, before); delete values.pose } else o.leash = Math.max(0, o.leash - way)
      }
    }
    return this.guard(() => o.definition.check?.(o, values, player) ?? true) ?? false
  }
  /** Puts a client's thing back to where the server saw it last. */
  private reset(o: NetObject, player: number, to: NetPose): void { this.sendTo(player, w => w.u8(M.Call).u16(this.id).u16(player).u32(o.id).string('\0place').value([to.x, to.y, to.z])) }

  private called(l: Link, r: NetReader, server: boolean, data: Uint8Array): void {
    const from = r.u16(), to = r.u16(), id = r.u32(), o = this.objects.get(id), method = r.string(), args = r.value()
    if (!Array.isArray(args)) throw new RangeError('A call without a list of arguments')
    // It was made in the same moment and is told about next.
    if (!o) { if (this.replaying) this.postpone(id, l.id, data); return }
    const run = (o: NetObject) => this.carryOut(l, o, this.role === 'client' ? from : l.id, to, method, args, r.size, server, data)
    // Its scripts are still loading, or have not begun yet.
    if (o.waiting) { if (o.waiting.length < MOST_WAITING) o.waiting.push(run) } else run(o)
  }
  private carryOut(l: Link, o: NetObject, from: number, to: number, method: string, args: unknown[], size: number, server: boolean, data: Uint8Array): void {
    if (method === '\0place') {
      if (this.role !== 'client' || !o.isMine || !o.node) return
      const [x, y, z] = args.map(Number) as [number, number, number]
      Object.assign(o.pose, { x, y, z, vx: 0, vy: 0, vz: 0 })
      o.node.position.copyFromFloats(x, y, z)
      if (o.entity) this.stage?.teleport(o.entity.id, o.pose, false)
      return
    }
    const rule = this.ruleOf(o, method)
    if (this.role !== 'client') {
      const may = rule && (rule.from === 'anyone' || from === this.hostId || (rule.from === 'owner' && (from === o.owner || from === o.holder)))
      if (!may) {
        const refuse = () => this.world.log('warn', `Network: player ${from} may not call "${method}"`)
        // Perhaps it has just become theirs, and only the one who had it has not said so yet.
        if (rule?.from === 'owner' && this.role === 'peer' && o.epoch !== o.refused) this.postpone(o.id, l.id, data, () => { o.refused = o.epoch; refuse() }); else refuse()
        return
      }
    }
    if (!rule) return
    // Whom it is for is not up to whoever sends it.
    if (this.role !== 'client') to = this.targetOf(o, rule.to)
    if (server && to !== TO.server && to !== this.id) {
      if (!this.charge(l, (size + 16) * this.route(to).length)) throw new RangeError('Too much for others')
      const write = (w: NetWriter) => w.u8(M.Call).u16(from).u16(to).u32(o.id).string(method).value(args)
      // It may have become theirs while the call was under way.
      for (const other of this.route(to)) if (other !== from || to === from) { this.acquaint(other, o); this.sendTo(other, write) }
    }
    if (to === this.id || to === TO.all || to === TO.others || (to === TO.server && this.isHost)) this.invoke(o, method, args, from)
  }

  private input(l: Link, r: NetReader): void {
    const o = this.objects.get(r.u32()), epoch = r.u8(), d = o?.driver
    // Late input of an earlier turn would block that of this one.
    if (!o || !d || o.owner !== l.id || !o.isAuthority || o.epoch !== epoch) return
    const first = r.u32(), n = r.u8()
    for (let i = 0; i < n; i++) {
      const input: Record<string, unknown> = {}
      d.names.forEach((name, k) => { input[name] = d.codecs[k]!.read(r) })
      const seq = first + i
      if (seq > (d.queue.at(-1)?.seq ?? d.done) && d.queue.length < 240) d.queue.push({ seq, input })
    }
  }
}

/** Everybody's is told to newcomers in one list, which makes it a little deeper. */
const canList = (info: unknown): boolean => { try { new NetWriter().value([{ info }]); return true } catch { return false } }
const given = () => new NetError('left', 'The connection was given up')
/** Nothing has been heard of it since the scene began. */
const untouched = (o: NetObject): boolean => !o.owner && !o.epoch && !o.sampled
/** Whether a change of owner came after another one. The numbers begin again after 255. */
const newer = (a: number, b: number): boolean => a !== b && ((a - b) & 255) < 128
/** The same number on every computer. */
function keyed(key: string): number {
  let id = 0x811c9dc5
  for (const c of key) id = Math.imul(id ^ c.codePointAt(0)!, 0x01000193)
  return (id | 0x80000000) >>> 0
}
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {})
const at = (e: Error): string => { const m = /(Assets\/[^?#()\n]+?\.[jt]s)(?:\.js)?(?:\?[^\s:)]*)?:(\d+)/.exec(e.stack ?? ''); return m ? ` (${m[1]}:${m[2]})` : '' }
/** Where something new will stand, so that it does not first appear at the origin. */
function firstPlace(raw: Uint8Array): { x: number; y: number; z: number } | undefined {
  try {
    const r = new NetReader(raw), mask = r.varint()
    r.u8()
    if (!(mask & 1)) return undefined
    r.u16()
    return { x: r.f32(), y: r.f32(), z: r.f32() }
  } catch { return undefined }
}
