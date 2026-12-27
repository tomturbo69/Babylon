import { describe, expect, it, vi } from 'vitest'
import { Relay, type RelayLimits } from '../src/net/relay'
import { DirectTransport } from '../src/net/rtc'
import { RelayTransport, type NetSocket, type NetTransportEvents } from '../src/net/transport'

/** Somebody at the relay whose line can be blocked. */
function guest(relay: Relay) {
  const g = { got: [] as Record<string, unknown>[], buffered: 0, ended: '', say: (m: object) => end.receive(JSON.stringify(m)), raw: (d: Uint8Array) => end.receive(d), leave: () => end.closed() }
  const end = relay.connect({ send: d => { if (typeof d === 'string') g.got.push(JSON.parse(d) as Record<string, unknown>) }, close: (_c, why) => { g.ended = why ?? '' }, get buffered() { return g.buffered } })
  return g
}
const open = (limits: Partial<RelayLimits> = {}) => new Relay(limits, () => 0)
const join = { t: 'join', v: 1, app: 'a', room: 'R' }

describe('the relay', () => {
  it('does not pile up answers for those who never read them', () => {
    const relay = open({ stuck: 1000 }), g = guest(relay)
    g.say({ t: 'ping', n: 1 })
    expect(g.got).toEqual([{ t: 'pong', n: 1 }])
    g.buffered = 1001
    g.say({ t: 'ping', n: 2 })
    expect(g.ended).toBe('too-slow')
    expect(relay.stats.members).toBe(0)
  })
  it('counts long answers to short questions', () => {
    const relay = open({ burst: 4000 }), host = guest(relay), g = guest(relay)
    host.say({ ...join, create: true, meta: { about: 'x'.repeat(900) } })
    for (let i = 0; i < 8; i++) g.say({ t: 'list', app: 'a' })
    expect(g.ended).toBe('too-much')
    expect(g.got.filter(m => m.t === 'rooms').length).toBeLessThan(6)
  })
  it('lets a host say as much to each player as each of them may say', () => {
    let now = 0
    const relay = new Relay({ burst: 1000, rate: 1000 }, () => now), host = guest(relay)
    host.say({ ...join, create: true, max: 9 })
    const all = Array.from({ length: 4 }, () => { const g = guest(relay); g.say(join); return g })
    now = 60_000
    for (let i = 0; i < 25; i++) host.say({ t: 'ping', n: i, fill: 'x'.repeat(100) })
    expect(host.ended).toBe('')
    for (let i = 0; i < 25; i++) all[0]!.say({ t: 'ping', n: i, fill: 'x'.repeat(100) })
    expect(all[0]!.ended).toBe('too-much')
  })
  it('counts tiny messages, and for everyone they go to', () => {
    const relay = open({ burst: 100_000, members: 30 }), a = guest(relay)
    a.say({ ...join, create: true, mesh: true, max: 30 })
    const others = Array.from({ length: 29 }, () => { const g = guest(relay); g.say(join); return g })
    let passed = 0
    const tiny = relay.connect({ send: d => { if (typeof d !== 'string') passed++ }, close: () => {} })
    for (const g of [others[28]!]) { g.ended = ''; g.leave() }
    tiny.receive(JSON.stringify(join))
    for (let i = 0; i < 1000; i++) others[0]!.raw(new Uint8Array([0, 0, 1]))
    expect(others[0]!.ended).toBe('too-much')
    expect(passed).toBeGreaterThan(20)
    expect(passed).toBeLessThan(60)
  })
  it('gives out numbers again, the one that has been free for longest first', () => {
    const relay = open(), host = guest(relay)
    host.say({ ...join, create: true })
    const stays = guest(relay); stays.say(join)
    let last = 0
    for (let i = 0; i < 33_000; i++) { const g = guest(relay); g.say(join); last = Number(g.got[0]!.id); if (i === 0) expect(last).toBe(3); g.leave() }
    expect(last).toBe(33_002 - 0x7fff + 2)
    expect(relay.stats).toEqual({ rooms: 1, members: 2 })
  })
  it('leaves no ghost of somebody who is too slow already when they enter', () => {
    const relay = open({ stuck: 1000 }), host = guest(relay), g = guest(relay)
    host.say({ ...join, create: true })
    g.buffered = 1001
    g.say(join); g.say({ t: 'ping' })
    expect(g.ended).toBe('too-slow')
    expect(host.got.slice(1)).toEqual([{ t: 'peer', id: 2 }, { t: 'left', id: 2 }])
  })
  it('does not count a server that does not play', () => {
    const relay = open(), host = guest(relay), g = guest(relay)
    host.say({ ...join, create: true, max: 5, dedicated: true })
    expect(relay.list('a')).toMatchObject([{ players: 0, max: 4 }])
    g.say(join)
    expect(relay.list('a')).toMatchObject([{ players: 1, max: 4 }])
  })
  it('tells everybody else when several are thrown out at once', () => {
    const relay = open({ stuck: 1000 }), [a, b, c, d] = [guest(relay), guest(relay), guest(relay), guest(relay)]
    a.say({ ...join, create: true, mesh: true })
    for (const g of [b, c, d]) g.say(join)
    // The news that the first has left cannot be brought to the second either.
    b.buffered = a.buffered = 1001
    a.say({ t: 'ping' })
    expect([a.ended, b.ended, c.ended, d.ended]).toEqual(['too-slow', 'too-slow', '', ''])
    expect(c.got.filter(m => m.t === 'left').map(m => m.id).sort()).toEqual([1, 2])
    expect(c.got.filter(m => m.t === 'host').at(-1)).toEqual({ t: 'host', id: 3 })
    expect(relay.stats).toEqual({ rooms: 1, members: 2 })
  })
})

describe('the way between two players', () => {
  /** Player 2 without direct connections; `arrive` is what comes from player 1. */
  function far() {
    let events!: NetTransportEvents
    const relay = { peers: new Set([1]), id: 2, listenSignals() {}, listen(e: NetTransportEvents) { events = e }, send() {}, alive() {}, close() {} } as unknown as RelayTransport
    const got: number[] = [], left: number[] = [], t = new DirectTransport(relay, [], false)
    t.listen({ peer() {}, left: id => left.push(id), host() {}, closed() {}, data: (_from, d) => got.push(new DataView(d.buffer, d.byteOffset).getUint32(0, true)) })
    const arrive = (seq: number, size = 4) => { const m = new Uint8Array(5 + size), v = new DataView(m.buffer); m[0] = 1; v.setUint32(1, seq, true); v.setUint32(5, seq, true); events.data(1, m) }
    return { t, got, left, arrive, gone: () => events.left(1) }
  }
  it('loses nothing when thousands of messages overtake one', () => {
    const { t, got, arrive } = far()
    for (let n = 2; n <= 9000; n++) arrive(n)
    expect(got).toEqual([])
    arrive(1)
    expect(got).toEqual(Array.from({ length: 9000 }, (_, i) => i + 1))
    t.close()
  })
  it('turns away whoever fills the memory', () => {
    const { t, got, left, arrive, gone } = far()
    for (let n = 2; n < 40; n++) arrive(n, 1 << 20)
    expect(left).toEqual([1])
    arrive(1)
    gone()
    expect([got, left]).toEqual([[], [1]])
    t.close()
  })
})

describe('the way to the relay', () => {
  it('ends when nothing comes from there any more', async () => {
    vi.useFakeTimers()
    try {
      const sent: unknown[] = [], ends: string[] = [], socket: NetSocket = { send: d => { sent.push(d) }, close: () => {}, buffered: 0, onMessage: () => {}, onClose: () => {} }
      const joining = RelayTransport.join(socket, { url: '', app: 'a', create: false, mesh: false, max: 2 } as never)
      socket.onMessage('{"t":"welcome","id":2,"host":1,"room":"R","peers":[1]}')
      const t = await joining
      t.listen({ peer() {}, left() {}, host() {}, data() {}, closed: code => { ends.push(code) } })
      for (let i = 0; i < 10; i++) { await vi.advanceTimersByTimeAsync(8000); socket.onMessage('{"t":"pong"}') }
      expect(ends).toEqual([])
      await vi.advanceTimersByTimeAsync(30_000)
      expect(ends).toEqual([])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(ends).toEqual(['lost'])
      expect(sent.length).toBeLessThan(18)
    } finally { vi.useRealTimers() }
  })
})
