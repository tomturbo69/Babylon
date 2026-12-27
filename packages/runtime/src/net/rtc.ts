import type { NetTransport, NetTransportEvents, RelayTransport } from './transport'

const LOOSE = 0, FIRM = 1, SEEN = 2
/** Larger messages than this do not fit through every data channel; they take the way over the relay. */
const MOST = 60000
const TRIES = 3
/** Bytes that may wait for a message that was overtaken, or for being confirmed. Nobody honest comes near it. */
const HELD = 16 << 20
/** What keeping a message costs beside its content. */
const EACH = 200
const OFFERS = 5
/** So long a direct connection may be silent, in milliseconds. */
const SILENCE = 2500

interface Way {
  connection: RTCPeerConnection | null; firm: RTCDataChannel | null; loose: RTCDataChannel | null; tries: number; again: ReturnType<typeof setTimeout> | null
  /** Candidates that came before the description they belong to. */
  early: RTCIceCandidateInit[]
  /** Number of the last reliable message sent and delivered, and what has not been confirmed. */
  sent: number; got: number; unseen: { seq: number; data: Uint8Array; /** Went over the direct connection, which may lose it. */ direct: boolean }[]; waiting: number; ahead: Map<number, Uint8Array>; held: number; owed: number
  /** New connections they may still ask for, and since when that is counted. */
  offers: number; offered: number
}

/**
 * A room of equals: messages go directly from player to player (WebRTC) where that works, and over the relay where it does not. Reliable
 * messages are numbered, so none is lost or overtaken when the way changes in the middle of the game.
 */
export class DirectTransport implements NetTransport {
  private readonly ways = new Map<number, Way>()
  private events: NetTransportEvents | null = null
  private readonly timer: ReturnType<typeof setInterval>
  private over = false
  /** Those who are not listened to any more. */
  private readonly shut = new Set<number>()

  constructor(private readonly relay: RelayTransport, private readonly iceServers: readonly string[], private readonly possible = typeof RTCPeerConnection !== 'undefined') {
    this.timer = setInterval(() => { for (const [id, w] of this.ways) if (w.owed) this.confirm(id, w) }, 200)
    ;(this.timer as { unref?: () => void }).unref?.()
    // Whoever comes later makes the offer.
    for (const id of relay.peers) { this.way(id); this.offer(id) }
    relay.listenSignals((from, data) => { void this.signal(from, data).catch(() => this.lose(from)) })
  }
  get id(): number { return this.relay.id }
  get host(): number { return this.relay.host }
  get room(): string { return this.relay.room }
  get max(): number { return this.relay.max }
  get meta(): Record<string, unknown> { return this.relay.meta }
  get peers(): ReadonlySet<number> { return this.relay.peers }
  readonly mesh = true
  alive(): void { this.relay.alive() }
  direct(id: number): boolean { return this.ways.get(id)?.firm?.readyState === 'open' }
  kick(id: number, reason: string): void { this.relay.kick(id, reason) }
  update(room: { open?: boolean; listed?: boolean; meta?: Record<string, unknown> }): void { this.relay.update(room) }

  listen(events: NetTransportEvents): void {
    this.events = events
    this.relay.listen({
      peer: id => { this.way(id); events.peer(id) },
      left: id => { this.forget(id); if (!this.shut.delete(id)) events.left(id) },
      host: id => events.host(id),
      data: (from, data) => this.receive(from, data),
      closed: (code, message) => { this.stop(); events.closed(code, message) },
    })
  }
  close(): void { this.stop(); this.relay.close() }
  private stop(): void {
    this.over = true
    clearInterval(this.timer)
    for (const id of [...this.ways.keys()]) this.forget(id)
  }

  private way(id: number): Way {
    let w = this.ways.get(id)
    if (!w) this.ways.set(id, w = { connection: null, firm: null, loose: null, tries: 0, again: null, early: [], sent: 0, got: 0, unseen: [], waiting: 0, ahead: new Map(), held: 0, owed: 0, offers: OFFERS, offered: performance.now() })
    return w
  }
  private forget(id: number): void {
    const w = this.ways.get(id)
    if (!w) return
    this.ways.delete(id)
    if (w.again) clearTimeout(w.again)
    w.connection?.close()
  }

  // --- Messages ---------------------------------------------------------------------------------------------------------------
  send(to: number, reliable: boolean, data: Uint8Array): void {
    if (to === 0) { for (const id of this.relay.peers) this.send(id, reliable, data); return }
    if (this.shut.has(to)) return
    const w = this.way(to)
    if (!reliable) {
      const out = new Uint8Array(data.length + 1)
      out[0] = LOOSE; out.set(data, 1)
      if (w.loose?.readyState === 'open') { if (w.loose.bufferedAmount < 64 * 1024) this.push(w.loose, out) } else this.relay.send(to, false, out)
      return
    }
    const out = numbered(FIRM, ++w.sent, data)
    const direct = w.firm?.readyState === 'open' && out.length <= MOST && this.push(w.firm, out)
    w.unseen.push({ seq: w.sent, data: out, direct })
    if ((w.waiting += out.length + EACH) > HELD) { this.turnAway(to); return }
    if (!direct) this.relay.send(to, true, out)
  }
  private push(channel: RTCDataChannel, data: Uint8Array): boolean { try { channel.send(data as Uint8Array<ArrayBuffer>); return true } catch { return false } }
  /** Whoever confirms nothing or leaves out what everything else waits for is not playing. For this side they have left. */
  private turnAway(id: number): void { this.shut.add(id); this.forget(id); this.events?.left(id) }
  private receive(from: number, data: Uint8Array): void {
    if (this.over || !data.length || this.shut.has(from)) return
    const kind = data[0]
    if (kind === LOOSE) { this.events?.data(from, data.subarray(1)); return }
    if (data.length < 5) return
    const w = this.way(from), seq = new DataView(data.buffer, data.byteOffset).getUint32(1, true)
    if (kind === SEEN) {
      let n = 0
      while (n < w.unseen.length && w.unseen[n]!.seq <= seq) w.waiting -= w.unseen[n++]!.data.length + EACH
      if (n) w.unseen.splice(0, n)
      return
    }
    if (kind !== FIRM || seq <= w.got) { w.owed++; return }
    // Overtaken on the other way: it has to wait for those before it.
    if (seq > w.got + 1) {
      if (w.ahead.has(seq)) return
      w.ahead.set(seq, data.slice(5))
      // Leaving one out would block the way for good.
      if ((w.held += data.length + EACH) > HELD) this.turnAway(from)
      return
    }
    w.got = seq
    this.events?.data(from, data.subarray(5))
    for (let next = w.ahead.get(w.got + 1); next; next = w.ahead.get(w.got + 1)) { w.ahead.delete(++w.got); w.held -= next.length + 5 + EACH; this.events?.data(from, next) }
    if (++w.owed >= 32) this.confirm(from, w)
  }
  private confirm(id: number, w: Way): void {
    w.owed = 0
    const out = numbered(SEEN, w.got, new Uint8Array(0))
    if (w.firm?.readyState === 'open' && this.push(w.firm, out)) return
    this.relay.send(id, true, out)
  }

  // --- Direct connections --------------------------------------------------------------------------------------------------------
  private connect(id: number): Way & { connection: RTCPeerConnection } {
    const w = this.way(id), connection = new RTCPeerConnection({ iceServers: this.iceServers.filter(Boolean).map(ice) })
    const before = w.connection
    Object.assign(w, { connection, firm: null, loose: null, early: [] })
    // The other side has noticed the end of the old one first.
    if (before) { before.close(); this.resend(id, w) }
    connection.onicecandidate = e => { if (e.candidate) this.relay.signal(id, { candidate: e.candidate.toJSON() }) }
    connection.onconnectionstatechange = () => {
      if (w.connection !== connection) return
      if (/failed|closed/.test(connection.connectionState)) this.lose(id)
      // It may come back, but nobody should stand still until the browser gives up, which takes half a minute.
      else if (connection.connectionState === 'disconnected') setTimeout(() => { if (w.connection === connection && connection.connectionState === 'disconnected') this.lose(id) }, SILENCE)
    }
    connection.ondatachannel = e => this.adopt(id, w, e.channel)
    return w as Way & { connection: RTCPeerConnection }
  }
  private adopt(id: number, w: Way, channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer'
    if (channel.label === 'firm') w.firm = channel; else w.loose = channel
    channel.onmessage = e => { if (e.data instanceof ArrayBuffer) this.receive(id, new Uint8Array(e.data)) }
    channel.onopen = () => { w.tries = 0 }
    channel.onclose = () => { if (w.firm === channel) this.lose(id) }
  }
  private offer(id: number): void {
    if (!this.possible || this.over) return
    void (async () => {
      const w = this.connect(id), { connection } = w
      this.adopt(id, w, connection.createDataChannel('firm'))
      this.adopt(id, w, connection.createDataChannel('loose', { ordered: false, maxRetransmits: 0 }))
      await connection.setLocalDescription(await connection.createOffer())
      this.relay.signal(id, { description: connection.localDescription })
    })().catch(() => this.lose(id))
  }
  private async signal(from: number, data: unknown): Promise<void> {
    if (!this.possible || this.over || this.shut.has(from) || typeof data !== 'object' || data === null) return
    const { description, candidate } = data as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }
    if (description?.type === 'offer') {
      const now = performance.now(), known = this.way(from)
      known.offers = Math.min(OFFERS, known.offers + (now - known.offered) / 3000)
      known.offered = now
      // It is always the one who came later who asks, and not without end.
      if (from < this.id || known.offers < 1) return
      known.offers--
      const w = this.connect(from), { connection } = w
      await connection.setRemoteDescription(description)
      for (const c of w.early.splice(0)) await connection.addIceCandidate(c)
      await connection.setLocalDescription(await connection.createAnswer())
      this.relay.signal(from, { description: connection.localDescription })
      return
    }
    const w = this.ways.get(from), connection = w?.connection
    if (!w || !connection) return
    if (description?.type === 'answer') {
      await connection.setRemoteDescription(description)
      for (const c of w.early.splice(0)) await connection.addIceCandidate(c)
    } else if (candidate) { if (connection.remoteDescription) await connection.addIceCandidate(candidate); else if (w.early.length < 100) w.early.push(candidate) }
  }
  /** Only what the connection took with it: the relay loses nothing. */
  private resend(id: number, w: Way): void { for (const m of w.unseen) if (m.direct) { m.direct = false; this.relay.send(id, true, m.data) } }
  /** The direct way is gone: what may have been lost goes over the relay, and a while later there is another attempt. */
  private lose(id: number): void {
    const w = this.ways.get(id)
    if (!w?.connection || this.over) return
    const { connection } = w
    Object.assign(w, { connection: null, firm: null, loose: null })
    connection.close()
    this.resend(id, w)
    if (this.id < id || w.tries++ >= TRIES || w.again) return
    w.again = setTimeout(() => { w.again = null; if (this.ways.get(id) === w && !w.connection) this.offer(id) }, 4000 * w.tries)
  }
}

function numbered(kind: number, seq: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 5)
  out[0] = kind
  new DataView(out.buffer).setUint32(1, seq, true)
  out.set(data, 5)
  return out
}
/** `turn:host:port|user|password` carries the credentials along. */
function ice(server: string): RTCIceServer {
  const [urls, username, credential] = server.split('|') as [string, string?, string?]
  return username ? { urls, username, credential } : { urls }
}
