/** The viewport against the real runtime on Babylon's null engine. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityDef } from '@studio/runtime/types'

const g = globalThis as unknown as Record<string, unknown>
const target = (extra: object) => Object.assign(new EventTarget(), extra)
const context = new Proxy({}, { get: () => () => ({}), set: () => true })
g.window = target({ devicePixelRatio: 1, setTimeout, clearTimeout })
g.document = target({ hidden: false, baseURI: 'http://localhost/', activeElement: null, pointerLockElement: null, createElement: () => ({ getContext: () => context, style: {} }), body: { style: {} } })
g.HTMLElement ??= class {}
g.HTMLInputElement ??= class {}
const canvas = target({ style: {}, tabIndex: 0, focus() {}, setPointerCapture() {}, releasePointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), clientHeight: 600, clientWidth: 800, width: 800, height: 600 }) as unknown as HTMLCanvasElement

vi.mock('@babylonjs/core', async original => {
  const all = await original<typeof import('@babylonjs/core')>()
  class Engine extends all.NullEngine { override runRenderLoop() {} override resize() {} }
  return { ...all, Engine }
})
vi.mock('@/lib/backend', () => ({ backend: {}, errorMessage: String }))
const logs: string[] = []
vi.mock('@/stores/ui', () => ({ log: (_: string, m: string) => logs.push(m), toast() {}, reportError: (c: string, e: unknown) => logs.push(`${c}: ${String(e)}`), confirmDialog: async () => true, promptDialog: async () => null }))

const s = await import('@/stores/scene')
const { createEntity, defaultEnvironment, defaultLight, defaultMaterial } = await import('@studio/runtime/defaults')
const { EditorViewport } = await import('./viewport')
const BABYLON = await import('@babylonjs/core')

interface Inside {
  queue: Promise<unknown>; enqueue(task: () => unknown): Promise<void>; refresh(): void
  session: { world: import('@studio/runtime/world').World; camera: import('./editorCamera').EditorCamera; helpers: { helpers: Map<string, { key: string }> }; outlined: import('@babylonjs/core').Mesh[]; proxies: Map<unknown, unknown> }
}
let v: InstanceType<typeof EditorViewport>, inside: Inside
const box = (id: string, parent: string | null = null): EntityDef => createEntity({ id, name: id, parent, components: { mesh: { kind: 'primitive', shape: 'box' }, material: defaultMaterial() } })
async function load(entities: EntityDef[]): Promise<void> {
  s.sceneState.selection = []
  s.sceneState.doc = { formatVersion: 1, name: 'x', environment: defaultEnvironment(), entities }
  await v.loadDoc(JSON.parse(JSON.stringify(s.sceneState.doc)))
  await inside.queue
}
const key = (type: string, code: string) => Object.assign(new Event(type, { cancelable: true }), { code })
const pointer = (type: string, extra: object) => Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId: 1, movementX: 0, movementY: 0, ...extra })

beforeAll(() => { v = new EditorViewport(canvas); inside = v as unknown as Inside; s.registerSceneSync(v) })
beforeEach(() => { logs.length = 0; vi.restoreAllMocks() })

describe('queued updates', () => {
  it('ends with the parents of the document, however updates pile up', async () => {
    await load([box('a'), box('b', 'a'), box('c')])
    let release = () => {}
    void inside.enqueue(() => new Promise<void>(resolve => { release = resolve })) // a model still loading
    s.edit('Rename', ['a'], () => { s.entity('a')!.name = 'a2' })
    s.reparent(['b'], null)
    s.reparent(['a'], 'b')
    s.edit('Rename', ['a'], () => { s.entity('a')!.name = 'a3' })
    await Promise.resolve(); release(); await inside.queue
    expect(s.entity('a')!.parent).toBe('b')
    const node = inside.session.world.getNode('a')!
    expect(node.parent?.id).toBe('b'); expect(node.name).toBe('a3'); expect(logs).toEqual([])
  })
  it('refreshes once per batch and scales to 2,000 selected objects', async () => {
    await load(Array.from({ length: 2000 }, (_, i) => box(`e${i}`)))
    const ids = s.sceneState.doc!.entities.map(e => e.id)
    s.select(ids); inside.refresh()
    const refresh = vi.spyOn(inside, 'refresh')
    const start = performance.now()
    s.edit('Move', ids, () => { for (const e of s.sceneState.doc!.entities) e.transform.position.x += 1 })
    await inside.queue
    const ms = performance.now() - start
    console.log(`one drag frame of 2000 selected objects: ${ms.toFixed(0)} ms`)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(inside.session.world.getNode('e1999')!.position.x).toBe(1)
    expect(ms).toBeLessThan(3000) // was over 3,500 ms for 500 objects; generous for slow machines
    v.filesChanged(Array.from({ length: 50 }, (_, i) => ({ path: `Assets/${i % 25}.txt`, kind: 'modified', isDir: false })))
    await inside.queue
    expect(refresh).toHaveBeenCalledTimes(2)
  }, 60_000)
  it('updates helper icons of exactly the entities that changed', async () => {
    const lamp = (id: string) => createEntity({ id, name: id, components: { light: defaultLight('point') } })
    await load([lamp('l1'), lamp('l2')])
    const helpers = inside.session.helpers.helpers
    expect([...helpers.keys()]).toEqual(['l1', 'l2'])
    const [k1, k2] = [helpers.get('l1')!.key, helpers.get('l2')!.key]
    s.select(['l1']); inside.refresh()
    expect(helpers.get('l1')!.key).not.toBe(k1); expect(helpers.get('l2')!.key).toBe(k2)
    s.select(['l2']); inside.refresh()
    expect(helpers.get('l1')!.key).toBe(k1); expect(helpers.get('l2')!.key).not.toBe(k2)
    s.removeEntities(['l1']); await inside.queue
    expect([...helpers.keys()]).toEqual(['l2'])
  })
})

describe('outlines', () => {
  it('outlines one instance without outlining the others', async () => {
    await load([box('a'), box('b')])
    const { world } = inside.session
    const source = world.getNode('a') as import('@babylonjs/core').Mesh
    const copy = source.createInstance('copy'); copy.parent = world.getNode('b')!
    s.select(['b']); inside.refresh()
    expect(source.renderOutline).toBeFalsy()
    const proxy = inside.session.outlined.find(m => m.parent === copy)!
    expect(proxy.renderOutline).toBe(true); expect(proxy.geometry).toBe(source.geometry); expect(proxy.isPickable).toBe(false)
    inside.refresh(); expect(inside.session.proxies.size).toBe(1)
    s.select([]); inside.refresh()
    expect(proxy.isDisposed()).toBe(true); expect(inside.session.proxies.size).toBe(0); expect(source.geometry!.isDisposed()).toBe(false)
  })
})

describe('input while playing', () => {
  it('leaves keys, wheel and right button to the game, and takes them back afterwards', async () => {
    const { EditorCamera, DEFAULT_VIEW } = await import('./editorCamera')
    inside.session.camera.detach() // listens on the same canvas
    const camera = new EditorCamera(new BABYLON.Scene(new BABYLON.NullEngine()), canvas, DEFAULT_VIEW)
    const got: string[] = []
    window.addEventListener('keydown', e => got.push(e.code))
    const press = () => {
      canvas.dispatchEvent(pointer('pointerdown', { button: 2 }))
      window.dispatchEvent(key('keydown', 'KeyW'))
      canvas.dispatchEvent(pointer('pointermove', { movementX: 300 }))
      window.dispatchEvent(pointer('pointerup', { button: 2 }))
    }
    camera.detach()
    const before = JSON.stringify(camera.view)
    press()
    expect(got).toEqual(['KeyW']); expect(JSON.stringify(camera.view)).toBe(before)
    camera.attach(); press()
    expect(got).toEqual(['KeyW']); expect(JSON.stringify(camera.view)).not.toBe(before)
    camera.dispose()
  })
})
