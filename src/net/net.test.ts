import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { NetWorld } from '@studio/runtime/net/session'
import type { World } from '@studio/runtime'

const seen = vi.hoisted(() => ({ calls: [] as string[], sent: [] as { to: string; event: string; payload: any }[], listeners: new Map<string, (e: { payload: any }) => void>(), port: 5001, fail: false, slow: 0 }))
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async (to: string, event: string, payload: unknown) => { seen.sent.push({ to, event, payload: JSON.parse(JSON.stringify(payload)) }) },
  listen: async (event: string, fn: (e: { payload: unknown }) => void) => { seen.listeners.set(event, fn); return () => { seen.listeners.delete(event) } },
}))
vi.mock('@/lib/backend', () => ({ errorMessage: String, backend: {
  openNetServer: async (port: number) => { seen.calls.push(`open ${port}`); return { url: `ws://127.0.0.1:${seen.port}`, addresses: [`127.0.0.1:${seen.port}`] } },
  closeNetServer: async () => { seen.calls.push('close') },
  openPlayerWindow: async (player: number, index: number, count: number) => { if (seen.fail) throw new Error('no window'); seen.calls.push(`window ${player} ${index}/${count}`) },
  closePlayerWindows: async () => { await new Promise(r => setTimeout(r, seen.slow)); seen.calls.push('close windows') },
} }))
vi.mock('@/stores/project', () => ({ project: { info: { settings: { name: 'Demo', network: {} } } }, onFilesChanged: () => () => {} }))
const logs = vi.hoisted(() => [] as string[])
vi.mock('@/stores/ui', () => ({ log: (level: string, message: string) => { logs.push(`${level}: ${message}`) }, reportError: (context: string, e: unknown) => { logs.push(`${context}: ${String(e)}`) }, toast: () => {} }))

const { gather, guestsOf, party, readChoice, simulate, startParties } = await import('./party')
const { describeSession, networkPanel, watchSession } = await import('./panel')
const { PLAYER_EVENTS, playerLabel, playerOfLabel } = await import('./share')
const { NetSession } = await import('@studio/runtime/net/session')
const { completeNetworkSettings, defaultScene } = await import('@studio/runtime/defaults')
const { toolPanels } = await import('@/windows/panels')

const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 2)) }
const world: NetWorld = { app: 'Demo', version: '1', settings: completeNetworkSettings(null), scenePath: 'a', openScene() {}, log() {} }
const start = defaultScene()
const running = (online = true) => ({ net: { online } }) as unknown as World
beforeEach(async () => { await settle(); Object.assign(seen, { calls: [], sent: [], fail: false, slow: 0 }); logs.length = 0; Object.assign(party, { players: 1, role: 'host' }); Object.assign(simulate, { latency: 0, jitter: 0, loss: 0 }) })

describe('choosing the players', () => {
  it('remembers only sensible choices', () => {
    expect(readChoice('{"players":3,"role":"server"}')).toEqual({ players: 3, role: 'server' })
    for (const bad of [null, '', '{', 'null', '5', '{"players":9,"role":"x"}', '{"players":1.5}']) expect(readChoice(bad)).toEqual({ players: 1, role: 'host' })
  })
  it('counts the main window as a player unless it is only the server', () => { expect([guestsOf(1, 'host'), guestsOf(3, 'host'), guestsOf(2, 'server')]).toEqual([[], [2, 3], [1, 2]]) })
  it('recognises the windows of players', () => {
    expect(playerOfLabel(playerLabel(2))).toBe(2)
    for (const other of ['main', 'tool-network', 'tool-player-', 'tool-player-0', 'tool-player-x']) expect(playerOfLabel(other)).toBeNull()
  })
})

describe('playing with several players', () => {
  it('leaves a single player alone, but lets scripts open a server', async () => {
    const p = await gather()
    expect([p.launch, p.guests, seen.calls]).toEqual([null, [], []])
    expect(await p.program.openServer(7777)).toEqual({ url: 'ws://127.0.0.1:5001', addresses: ['127.0.0.1:5001'] })
    p.program.closeServer(); p.end(); await settle()
    expect(seen.calls).toEqual(['open 7777', 'close'])
  })
  it('invites the others once the room is open, and takes everything away at the end', async () => {
    const off = await startParties(() => {})
    party.players = 3
    const p = await gather()
    expect(seen.calls).toEqual(['open 0', 'window 2 0/2', 'window 3 1/2'])
    expect(p.launch).toMatchObject({ role: 'host', url: 'ws://127.0.0.1:5001', info: { name: 'Player 1' } })
    const say = (event: string, payload: unknown) => seen.listeners.get(event)!({ payload })
    say(PLAYER_EVENTS.hello, 2); expect(seen.sent).toEqual([])
    const host = running(false), invited = p.invite(host, start, 'Assets/Scenes/A.scene.json', 'http://x/', () => false)
    await settle(); expect(seen.sent).toEqual([])
    ;(host.net as { online: boolean }).online = true
    await invited
    expect(seen.sent).toHaveLength(1)
    expect(seen.sent[0]).toMatchObject({ to: 'tool-player-2', event: PLAYER_EVENTS.start, payload: { doc: start, path: 'Assets/Scenes/A.scene.json', launch: { role: 'client', room: p.launch!.room, password: p.launch!.password, info: { name: 'Player 2' } } } })
    say(PLAYER_EVENTS.hello, 3); say(PLAYER_EVENTS.hello, 7)
    expect(seen.sent.map(s => s.to)).toEqual(['tool-player-2', 'tool-player-3'])
    simulate.latency = 0.1; await nextTick()
    expect(seen.sent.at(-1)).toMatchObject({ to: 'tool-player-3', event: PLAYER_EVENTS.simulate, payload: { latency: 0.1 } })
    p.pause(true); expect(seen.sent.at(-1)).toMatchObject({ event: PLAYER_EVENTS.pause, payload: true })
    say(PLAYER_EVENTS.log, { player: 2, level: 'warn', message: 'hm' }); expect(logs).toEqual(['warn: Player 2: hm'])
    p.program.closeServer(); await settle(); expect(seen.calls).not.toContain('close')
    p.end(); p.end(); await settle()
    expect(seen.calls.slice(3)).toEqual(['close windows', 'close'])
    say(PLAYER_EVENTS.hello, 2); expect(seen.sent.at(-1)!.event).toBe(PLAYER_EVENTS.pause)
    off()
  })
  it('does not let the end of one game close the windows of the next', async () => {
    party.players = 2; seen.slow = 20
    const first = await gather(); first.end()
    const second = await gather()
    expect(seen.calls).toEqual(['open 0', 'window 2 0/1', 'close windows', 'close', 'open 0', 'window 2 0/1'])
    second.end()
  })
  it('ends a game that was stopped while it was loading before the next one begins', async () => {
    party.players = 2; seen.slow = 20
    const first = await gather(), second = await gather()
    first.end(); await settle()
    expect(seen.calls).toEqual(['open 0', 'window 2 0/1', 'close windows', 'close', 'open 0', 'window 2 0/1'])
    second.end(); await settle(); seen.calls.length = 0
    // Even sooner: the first has not opened anything yet.
    const [third, fourth] = await Promise.all([gather(), gather()])
    third.end(); await settle()
    expect(seen.calls).toEqual(['open 0', 'close windows', 'close', 'open 0', 'window 2 0/1'])
    fourth.end()
  })
  it('makes the main window a server for everybody else', async () => {
    Object.assign(party, { players: 1, role: 'server' })
    const p = await gather()
    expect(p.launch).toMatchObject({ role: 'server', topology: 'server' }); expect(p.guests).toEqual([1]); p.end()
  })
  it('closes the server again when a window cannot be opened', async () => {
    party.players = 2; seen.fail = true
    await expect(gather()).rejects.toThrow('no window'); await settle()
    expect(seen.calls).toEqual(['open 0', 'close windows', 'close'])
  })
})

describe('the Network panel', () => {
  it('has a component and plain state', () => {
    expect(toolPanels[networkPanel.id]).toBeDefined()
    expect(JSON.parse(JSON.stringify(networkPanel.state()))).toMatchObject({ playing: false, net: null, history: [], players: 1 })
  })
  it('shows who plays and what is networked', async () => {
    const host = new NetSession(world), guest = new NetSession(world)
    const step = () => { for (const n of [host, guest]) { n.update(); n.flush() } }
    const timer = setInterval(step, 5)
    try {
      const url = 'local:panel'
      host.register('ball', { fields: {} }); guest.register('ball', { fields: {} })
      const stop = watchSession(host, '127.0.0.1:5001')
      await host.host({ url, room: 'r', info: { name: 'Ann' } })
      await guest.join({ url, room: 'r' })
      host.create('ball', {})
      const state = describeSession(host, '127.0.0.1:5001')
      expect(state).toMatchObject({ role: 'host', room: 'R', addresses: ['127.0.0.1:5001'], objectCount: 1, objects: [{ name: 'ball', owner: 'Ann', authority: 'owner', mine: true }] })
      expect(state.players.map(p => [p.name, p.ping === null, p.isHost])).toEqual([['Ann', true, true], ['Player 2', false, false]])
      expect(networkPanel.state().net?.role).toBe('host')
      await networkPanel.actions.simulate!({ latency: 9, loss: -1, jitter: Number.NaN } as never); await nextTick()
      expect(host.simulate).toEqual({ latency: 2, jitter: 0, loss: 0 })
      stop(); expect(networkPanel.state().net).toBeNull()
    } finally { clearInterval(timer); guest.leave(); host.leave() }
  })
})
