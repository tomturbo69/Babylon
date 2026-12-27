import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { pauseWhileHidden } from '../player/visibility'

function setup({ paused = false, hidden = false, online = false } = {}) {
  const page = Object.assign(new EventTarget(), { hidden }) as EventTarget & { hidden: boolean }
  const world = { paused, net: { online } }, step = vi.fn<() => void>(), clocks: { beat: () => void; stopped: boolean }[] = []
  const game = pauseWhileHidden(world, step, page as unknown as Document, beat => { const c = { beat, stopped: false }; clocks.push(c); return () => { c.stopped = true } })
  return { world, step, clocks, game, show: (visible: boolean) => { page.hidden = !visible; page.dispatchEvent(new Event('visibilitychange')) } }
}
afterEach(() => { vi.useRealTimers() })

it('pauses a hidden game and resumes it', () => {
  const { world, show, clocks } = setup()
  show(false); expect(world.paused).toBe(true)
  show(true); expect(world.paused).toBe(false)
  const started = setup({ hidden: true })
  expect(started.world.paused).toBe(true)
  started.show(true); expect(started.world.paused).toBe(false)
  expect(clocks.length).toBe(0)
})

it('leaves a game paused that a script had paused', () => {
  const { world, show } = setup({ paused: true })
  show(false); show(true)
  expect(world.paused).toBe(true)
  world.paused = false
  show(false); show(true)
  expect(world.paused).toBe(false)
})

it('goes on in the background while others depend on it', () => {
  const { world, step, clocks, game, show } = setup({ online: true })
  expect([game.running, clocks.length]).toEqual([false, 0])
  show(false)
  expect([game.running, world.paused, clocks.length]).toEqual([true, false, 1])
  clocks[0]!.beat(); clocks[0]!.beat()
  expect(step).toHaveBeenCalledTimes(2)
  show(true)
  expect([game.running, clocks[0]!.stopped]).toEqual([false, true])
  // A beat that was already under way must not add a step to the page's own.
  clocks[0]!.beat()
  expect(step).toHaveBeenCalledTimes(2)
})

it('pauses in the background once the connection ends, and wakes up when one is made', () => {
  vi.useFakeTimers()
  const { world, step, clocks, game, show } = setup({ online: true })
  show(false)
  step.mockImplementation(() => { world.net.online = false })
  clocks[0]!.beat()
  expect([game.running, world.paused, clocks[0]!.stopped]).toEqual([false, true, true])
  world.net.online = true
  vi.advanceTimersByTime(1000)
  expect([game.running, world.paused, clocks.length]).toEqual([true, false, 2])
  show(true)
  expect([game.running, world.paused, vi.getTimerCount()]).toEqual([false, false, 0])
})

it('keeps a menu of a network game paused in the background, but answers', () => {
  const { world, step, clocks, show } = setup({ online: true, paused: true })
  show(false); clocks[0]!.beat()
  expect([world.paused, step.mock.calls.length]).toEqual([true, 1])
  show(true)
  expect(world.paused).toBe(true)
})

/** What a script of a network game uses, and what it must not get to see. */
const SCRIPT = `
import { Behaviour, NetError, NET_TYPES, parseLaunch, registerNetTransport, type Entity, type NetCodec, type NetFields, type NetObject, type NetPlayer, type NetRpc, type NetTransport } from '@studio/runtime'
import { Vector3 } from '@babylonjs/core'

const colour: NetCodec<string> = { write: (w, v) => { w.string(v) }, read: r => r.string() }
class Bullet { x = 0; hot = true }
export default class Tank extends Behaviour {
  static synced: NetFields = { health: 'u8', aim: { type: 'angle', smooth: true }, colour }
  static rpcs: Record<string, NetRpc> = { hit: 'owner', boom: { to: 'all', from: 'server' } }
  static input: NetFields = { x: 'signed', fire: 'bool' }
  health = 100; aim = 0; colour = 'red'
  onStart(): void {
    this.onCleanup(this.net.on('playerJoined', (p: NetPlayer) => this.log(p.id, p.info.name)))
    this.onCleanup(this.net.receive<{ text: string }>('chat', (d, from) => this.log(d.text.toUpperCase(), from.toFixed())))
    this.net.register<Bullet>('bullet', { fields: { x: 'f32', hot: 'bool' }, options: { range: 50 }, create: o => { this.log(o.id); return { target: new Bullet() } }, check: (_, v) => (v.x ?? 0) < 9 })
    const o: NetObject<Bullet> = this.net.create('bullet', new Bullet(), { data: 1 })
    if (o.target?.hot && o.isMine) o.destroy()
    void this.go().catch((e: unknown) => { if (e instanceof NetError && e.code === 'full') this.warn(e.message) })
    registerNetTransport('shop', async q => { throw new NetError('no-room', q.app + Object.keys(NET_TYPES).length) as unknown as NetTransport })
  }
  async go(): Promise<void> {
    const code: string = await this.net.host({ topology: 'peer', maxPlayers: 4, info: { name: 'A' } })
    await this.net.join({ room: code, url: parseLaunch('?net=join')?.url })
    const e: Entity = await this.net.spawn('Assets/Tank.prefab.json', { position: new Vector3(0, 1, 0), owner: this.net.id })
    if (e.isMine && !(await e.net!.requestOwnership())) e.net!.giveTo(0)
    this.net.setState('score', { a: 1 }); this.net.send('chat', { text: 'x' }, 'others', false)
    this.log(this.net.getState<number>('score'), this.net.isDirect(2), this.net.stats.rtt, (await this.net.rooms())[0]?.players)
  }
  onSynced(field: string): void { this.log(field) }
  onNetInput() { return { x: 1, fire: false } }
  onNetStep(i: { x: number; fire: boolean }, dt: number): void { this.node.position.x += i.x * dt }
  hit(n: number): void { this.health -= n; this.rpc('boom', this.net.sender) }
  boom(): void {}
  hidden(): void {
    // @ts-expect-error for the engine only
    this.net.flush()
    // @ts-expect-error for the engine only
    this.entity.net?.epoch
  }
}
`
it('describes the script API so that a network game type-checks', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-types-'))
  try {
    const { writeTypes } = await import('../player/types.mjs' as string) as { writeTypes(root: string, out: string): void }
    writeTypes(process.cwd(), dir)
    const types = readFileSync(path.join(dir, 'studio.d.ts'), 'utf8')
    expect(types).not.toMatch(/@internal|\bNetWorld\b|\bNetStage\b|\bconst enum\b/)
    writeFileSync(path.join(dir, 'Tank.ts'), SCRIPT)
    // The options of a project, see scaffold.rs.
    const tsc = path.resolve('node_modules/typescript-native/bin/tsc')
    try { execFileSync(process.execPath, [tsc, '--noEmit', '--strict', '--ignoreConfig', '--target', 'esnext', '--module', 'esnext', '--moduleResolution', 'bundler', '--lib', 'esnext,dom', '--types', '', path.join(dir, 'studio.d.ts'), path.join(dir, 'Tank.ts')], { encoding: 'utf8' }) } catch (e) { throw new Error((e as { stdout: string }).stdout) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}, 60000)
