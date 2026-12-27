/**
 * The meeting point of a network game: rooms, and passing messages between those in a room. It knows nothing about the game. Pure logic
 * without sockets, so it runs in a dedicated server, in tests and in the page itself. `crates/studio-relay` is the same in Rust; the
 * protocol is described in docs/NETWORKING.md.
 */
export const RELAY_VERSION = 1

/** One end of a connection. Text frames are control messages, binary ones data. */
export interface RelaySocket {
  send(data: string | Uint8Array): void
  close(code?: number, reason?: string): void
  /** Bytes waiting to be sent. Unreliable messages are dropped instead of queueing up. */
  readonly buffered?: number
}
export interface RelayLimits {
  /** Bytes of one message. */ message: number
  /** Rooms, and members of one room. */ rooms: number; members: number
  /** Bytes per second a member may send on average, and at once. */ rate: number; burst: number
  /** Bytes waiting for a member above which unreliable messages to them are dropped, and above which they are disconnected. */ slow: number; stuck: number
}
export const RELAY_LIMITS: RelayLimits = { message: 256 * 1024, rooms: 1000, members: 64, rate: 1 << 20, burst: 4 << 20, slow: 64 * 1024, stuck: 8 << 20 }

/** What a room tells to those who look for one. */
export interface RoomInfo { room: string; players: number; max: number; meta: Record<string, unknown>; /** Needs a password. */ locked: boolean }

interface Room { code: string; app: string; host: number; members: Map<number, Member>; next: number; max: number; mesh: boolean; open: boolean; listed: boolean; password: string; meta: Record<string, unknown>; /** The host only decides and does not play. */ dedicated: boolean }
interface Member { socket: RelaySocket; room: Room | null; id: number; tokens: number; seen: number; heard: number }

/** Without 0, O, 1, I and L, which people mix up when they read a code aloud. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const code = (): string => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => LETTERS[b % LETTERS.length]).join('')
const RELIABLE = 0
/** What a message costs besides its bytes, and again for everyone it is passed on to: tiny ones make just as much work. */
export const RELAY_OVERHEAD = 64
/** Numbers of members; objects of a game carry them in 15 bits. After the last one the first is given out again. */
const MOST_NUMBERS = 0x7fff

export class Relay {
  private readonly rooms = new Map<string, Room>()
  private readonly members = new Set<Member>()
  readonly limits: RelayLimits
  constructor(limits: Partial<RelayLimits> = {}, private readonly now: () => number = () => performance.now()) { this.limits = { ...RELAY_LIMITS, ...limits } }

  get stats(): { rooms: number; members: number } { return { rooms: this.rooms.size, members: this.members.size } }

  /** Takes in a new connection. Hand its messages to `receive` and tell when it is `closed`. */
  connect(socket: RelaySocket): { receive(data: string | Uint8Array): void; closed(): void } {
    const now = this.now(), member: Member = { socket, room: null, id: 0, tokens: this.limits.burst, seen: now, heard: now }
    this.members.add(member)
    return {
      receive: data => { if (this.members.has(member)) this.receive(member, data) },
      closed: () => this.remove(member),
    }
  }
  /** Drops connections that have been silent for so many milliseconds. Call it now and then. */
  sweep(silence = 30000): void { const now = this.now(); for (const m of [...this.members]) if (now - m.heard > silence) this.drop(m, 'timeout', 'No sign of life') }

  private receive(m: Member, data: string | Uint8Array): void {
    // A host talks to everyone in turn, and may say as much to each as others may to one.
    const { limits } = this, now = this.now(), size = data.length, share = m.room?.host === m.id ? m.room.members.size : 1
    m.tokens = Math.min(limits.burst * share, m.tokens + (now - m.seen) / 1000 * limits.rate * share) - size - RELAY_OVERHEAD
    m.seen = m.heard = now
    if (size > limits.message) { this.drop(m, 'too-big', 'The message is too big'); return }
    if (m.tokens < 0) { this.drop(m, 'too-much', 'Too many messages'); return }
    if (typeof data !== 'string') { this.forward(m, data); return }
    let message: Record<string, unknown>
    try { message = JSON.parse(data) as Record<string, unknown>; if (typeof message !== 'object' || message === null) throw new Error() } catch { this.drop(m, 'invalid', 'Not a message of this protocol'); return }
    this.control(m, message)
  }

  /** `[u16 to][u8 channel][…]` becomes `[u16 from][u8 channel][…]`. 0 = everyone else in the room. */
  private forward(m: Member, data: Uint8Array): void {
    const { room } = m
    if (!room || data.length < 3) return
    const to = data[0]! | (data[1]! << 8), reliable = data[2] === RELIABLE, out = data.slice()
    out[0] = m.id & 255; out[1] = m.id >> 8
    // Only the host talks to everyone in a room with a server.
    if (to === 0) {
      if (!room.mesh && m.id !== room.host) return
      m.tokens -= RELAY_OVERHEAD * (room.members.size - 1)
      if (m.tokens < 0) { this.drop(m, 'too-much', 'Too many messages'); return }
      for (const other of room.members.values()) if (other !== m) this.pass(other, out, reliable)
      return
    }
    const other = room.members.get(to)
    if (other && other !== m && (room.mesh || m.id === room.host || to === room.host)) this.pass(other, out, reliable)
  }
  private pass(m: Member, data: Uint8Array, reliable: boolean): void {
    const waiting = m.socket.buffered ?? 0
    if (waiting > this.limits.stuck) { this.drop(m, 'too-slow', 'The connection is too slow'); return }
    if (reliable || waiting < this.limits.slow) this.write(m, data)
  }
  private write(m: Member, data: string | Uint8Array): void { try { m.socket.send(data) } catch { /* it reports its end itself */ } }
  /** Answers count as well: whoever asks without ever reading would fill the memory. */
  private tell(m: Member, message: object): void { this.answer(m, JSON.stringify(message)) }
  private answer(m: Member, message: string): void {
    if (!this.members.has(m)) return
    if ((m.socket.buffered ?? 0) > this.limits.stuck) this.drop(m, 'too-slow', 'The connection is too slow'); else this.write(m, message)
  }

  private control(m: Member, q: Record<string, unknown>): void {
    const { room } = m, host = !!room && room.host === m.id
    switch (q.t) {
      case 'ping': this.tell(m, { t: 'pong', n: q.n }); return
      case 'list': {
        // A short question with a long answer: the answer is on the account of whoever asks.
        const answer = JSON.stringify({ t: 'rooms', rooms: this.list(text(q.app, 64)) })
        m.tokens -= answer.length
        this.answer(m, answer)
        return
      }
      case 'join': if (!room) this.join(m, q); return
      case 'signal': {
        const to = room?.mesh ? room.members.get(Number(q.to)) : undefined
        if (to) this.tell(to, { t: 'signal', from: m.id, data: q.data })
        return
      }
      case 'update':
        if (!host) return
        if (typeof q.open === 'boolean') room.open = q.open
        if (typeof q.listed === 'boolean') room.listed = q.listed
        if (q.meta !== undefined) room.meta = meta(q.meta)
        return
      case 'kick': {
        const other = host ? room.members.get(Number(q.id)) : undefined
        if (other && other !== m) this.drop(other, 'kicked', text(q.reason, 200) || 'Removed by the host')
        return
      }
      default: // A newer version may say more; what is not understood is passed over.
    }
  }

  list(app: string): RoomInfo[] {
    return [...this.rooms.values()].filter(r => r.app === app && r.listed && r.open).slice(0, 200).map(r => ({ room: r.code, players: r.members.size - +r.dedicated, max: r.max - +r.dedicated, meta: r.meta, locked: r.password !== '' }))
  }

  private join(m: Member, q: Record<string, unknown>): void {
    const refuse = (why: string, message: string) => this.drop(m, why, message)
    if (q.v !== RELAY_VERSION) return refuse('version', 'The server speaks another version of the protocol')
    const app = text(q.app, 64), wanted = text(q.room, 32).toUpperCase(), key = (c: string) => `${app}\n${c}`
    let room = this.rooms.get(key(wanted))
    if (q.create === true) {
      if (room) return refuse('taken', 'There is already a room with this name')
      if (this.rooms.size >= this.limits.rooms) return refuse('full', 'The server has no more rooms')
      let name = wanted
      while (!name || this.rooms.has(key(name))) name = code()
      room = { code: name, app, host: 0, members: new Map(), next: 1, max: Math.min(this.limits.members, MOST_NUMBERS, Math.max(1, Math.floor(Number(q.max)) || 8)), mesh: q.mesh === true, open: true, listed: q.listed !== false, password: text(q.password, 64), meta: meta(q.meta), dedicated: q.dedicated === true }
      this.rooms.set(key(name), room)
    } else {
      // Without a name, the only room there is: a server for one game.
      if (!wanted) { const all = [...this.rooms.values()].filter(r => r.app === app); if (all.length === 1) room = all[0] }
      if (!room) return refuse('no-room', wanted ? 'There is no room with this name' : 'Which room?')
      if (room.password && room.password !== text(q.password, 64)) return refuse('password', 'The password is wrong')
      if (!room.open) return refuse('closed', 'The room is closed')
      if (room.members.size >= room.max) return refuse('full', 'The room is full')
    }
    m.room = room
    // The one that has been free for longest, so that nobody is taken for somebody who has just left.
    do { m.id = room.next; room.next = room.next % MOST_NUMBERS + 1 } while (room.members.has(m.id))
    const others = [...room.members.values()]
    room.members.set(m.id, m)
    if (!room.host) room.host = m.id
    // Even if much is waiting for them already. The next message shows it, in the right order for the others.
    this.write(m, JSON.stringify({ t: 'welcome', v: RELAY_VERSION, id: m.id, room: room.code, host: room.host, mesh: room.mesh, max: room.max, peers: others.map(o => o.id), meta: room.meta }))
    for (const o of others) this.tell(o, { t: 'peer', id: m.id })
  }

  /** Ends all games. */
  closeRooms(message = 'The game has ended'): void { for (const r of [...this.rooms.values()]) this.close(r, message) }

  private drop(m: Member, why: string, message: string): void {
    this.write(m, JSON.stringify({ t: 'error', code: why, message }))
    this.remove(m)
    m.socket.close(4000, why)
  }
  private remove(m: Member): void {
    if (!this.members.delete(m)) return
    const { room } = m
    m.room = null
    if (!room) return
    room.members.delete(m.id)
    if (room.host === m.id && !room.mesh) {
      // Without its server the game is over.
      this.close(room, 'The host has left')
      return
    }
    for (const o of [...room.members.values()]) this.tell(o, { t: 'left', id: m.id })
    if (!room.members.size) { this.rooms.delete(`${room.app}\n${room.code}`); return }
    if (room.host === m.id) {
      room.host = Math.min(...room.members.keys())
      room.dedicated = false
      for (const o of room.members.values()) this.tell(o, { t: 'host', id: room.host })
    }
  }
  private close(room: Room, message: string): void {
    this.rooms.delete(`${room.app}\n${room.code}`)
    for (const o of [...room.members.values()]) { room.members.delete(o.id); o.room = null; this.drop(o, 'closed', message) }
  }
}

const text = (v: unknown, most: number): string => (typeof v === 'string' ? v.trim().slice(0, most) : '')
function meta(v: unknown): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  return JSON.stringify(v).length <= 2048 ? v as Record<string, unknown> : {}
}
