import { beforeEach, describe, expect, it, vi } from 'vitest'

const disk = new Map<string, { content: string; hash: string }>()
const dialogs = { confirm: true, name: 'Saved' }
const gate = { read: null as Promise<void> | null, write: null as Promise<void> | null }
/** As on Windows: names differing only in case are one file. */
const same = (path: string) => [...disk.keys()].find(p => p.toLowerCase() === path.toLowerCase()) ?? path
let changed: (c: unknown[]) => void = () => {}
const put = (path: string, content: string) => { const hash = `${content.length}:${Math.random()}`; disk.set(same(path), { content, hash }); return { hash } }

vi.mock('@/lib/backend', () => ({
  backend: {
    readText: async (path: string) => { const f = disk.get(same(path)); await gate.read; if (!f) throw { code: 'not_found', message: path }; return f },
    writeText: async (path: string, content: string, expected?: string) => {
      await gate.write
      if (expected !== undefined && (disk.get(same(path))?.hash ?? '') !== expected) throw { code: 'conflict', message: path }
      return put(path, content)
    },
  },
}))
const files = vi.hoisted(() => [] as { path: string }[])
vi.mock('@/stores/project', () => ({ catchUp: async () => {}, project: { files, info: null }, onFilesChanged: (cb: typeof changed) => { changed = cb; return () => {} } }))
vi.mock('@/stores/ui', () => ({ log: vi.fn(), toast: vi.fn(), reportError: vi.fn(), promptDialog: vi.fn(async () => dialogs.name), confirmDialog: vi.fn(async () => dialogs.confirm) }))

const s = await import('./scene')
const { reportError, confirmDialog, promptDialog, toast } = await import('@/stores/ui')
const { createEntity, defaultEnvironment } = await import('@studio/runtime/defaults')

const make = (id: string, parent: string | null = null, position = { x: 0, y: 0, z: 0 }, rotation = { x: 0, y: 0, z: 0 }, scale = { x: 1, y: 1, z: 1 }) =>
  createEntity({ id, name: id, parent, transform: { position, rotation, scale } })
const ids = () => s.sceneState.doc!.entities.map(e => e.id)
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const sync = { loadDoc: vi.fn(), applyEntity: vi.fn(), removeEntity: vi.fn(), setEnvironment: vi.fn(), play: vi.fn(async () => {}), pause: vi.fn(), stop: vi.fn() }

beforeEach(async () => {
  vi.useRealTimers()
  disk.clear()
  files.length = 0
  dialogs.confirm = true; dialogs.name = 'Saved'
  gate.read = gate.write = null
  s.closeScene()
  put('a.scene.json', JSON.stringify({
    formatVersion: 1, name: 'A', environment: defaultEnvironment(),
    entities: [make('p', null, { x: 5, y: 1, z: 0 }, { x: 20, y: 90, z: 10 }, { x: 2, y: 2, z: 2 }), make('c', 'p', { x: 0, y: 0, z: 1 }), make('g', 'c'), make('q')],
  }))
  expect(await s.openScene('a.scene.json')).toBe(true)
  s.registerSceneSync(sync)
  vi.clearAllMocks()
})

describe('history', () => {
  it('undoes and redoes an edit and syncs the viewport', () => {
    s.edit('Move', ['q'], () => { s.entity('q')!.transform.position.x = 3 })
    expect(s.sceneState.dirty).toBe(true)
    s.undo()
    expect(s.entity('q')!.transform.position.x).toBe(0)
    expect(s.sceneState.dirty).toBe(false)
    s.redo()
    expect(s.entity('q')!.transform.position.x).toBe(3)
    expect(sync.applyEntity).toHaveBeenCalledTimes(3)
    expect(sync.applyEntity.mock.lastCall![0].transform.position.x).toBe(3)
  })
  it('ignores edits that change nothing, and rolls back when fn throws', () => {
    s.edit('Nothing', ['q'], () => {})
    expect(s.canUndo.value).toBe(false)
    expect(() => s.edit('Bad', ['q'], () => { s.entity('q')!.name = 'x'; throw new Error('no') })).toThrow('no')
    expect(s.entity('q')!.name).toBe('q')
    expect(s.canUndo.value).toBe(false)
  })
  it('coalesces by key within a time limit, except gestures', () => {
    vi.useFakeTimers()
    const move = (x: number, key: string) => s.edit('Move', ['q'], () => { s.entity('q')!.transform.position.x = x }, key)
    move(1, 'x'); move(2, 'x')
    vi.advanceTimersByTime(5000)
    move(3, 'x')
    s.undo(); expect(s.entity('q')!.transform.position.x).toBe(2)
    s.undo(); expect(s.entity('q')!.transform.position.x).toBe(0)
    move(1, 'gesture:1'); vi.advanceTimersByTime(5000); move(2, 'gesture:1'); move(3, 'gesture:2')
    s.undo(); expect(s.entity('q')!.transform.position.x).toBe(2)
    s.undo(); expect(s.entity('q')!.transform.position.x).toBe(0)
  })
  it('knows it is dirty when undoing past the save, and never merges into a saved step', async () => {
    const move = (x: number) => s.edit('Move', ['q'], () => { s.entity('q')!.transform.position.x = x }, 'k')
    move(1)
    expect(await s.saveScene()).toBe(true)
    expect(s.sceneState.dirty).toBe(false)
    move(2)
    s.undo()
    expect(s.entity('q')!.transform.position.x).toBe(1)
    expect(s.sceneState.dirty).toBe(false)
    s.undo()
    expect(s.sceneState.dirty).toBe(true)
  })
  it('undoes environment edits', () => {
    const before = s.sceneState.doc!.environment.clearColor
    s.editEnvironment('Sky', () => { s.sceneState.doc!.environment.clearColor = '#123456' })
    s.undo()
    expect(s.sceneState.doc!.environment.clearColor).toBe(before)
    expect(sync.setEnvironment).toHaveBeenCalledTimes(2)
  })
})

describe('entities', () => {
  it('removes a subtree leaf first and restores it parents first, in place', () => {
    s.select(['c', 'q'])
    s.removeEntities(['p', 'g'])
    expect(ids()).toEqual(['q'])
    expect(s.sceneState.selection).toEqual(['q'])
    expect(sync.removeEntity.mock.calls.map(c => c[0])).toEqual(['g', 'c', 'p'])
    vi.clearAllMocks()
    s.undo()
    expect(ids()).toEqual(['p', 'c', 'g', 'q'])
    expect(sync.applyEntity.mock.calls.map(c => c[0].id)).toEqual(['p', 'c', 'g'])
  })
  it('duplicates a subtree with new ids and internal links', () => {
    const [root] = s.duplicateEntities(['p', 'c'])
    const created = s.sceneState.doc!.entities.slice(4)
    expect(created).toHaveLength(3)
    expect(created[0]!.id).toBe(root)
    expect(created[0]!.name).toBe('p (1)')
    expect(created[1]!.parent).toBe(created[0]!.id)
    expect(created[2]!.parent).toBe(created[1]!.id)
    s.undo()
    expect(ids()).toHaveLength(4)
  })
  it('reparents without moving anything in the world', () => {
    const at = (id: string) => Array.from(s.worldMatrix(id).asArray())
    const c = at('c'), g = at('g'), q = at('q')
    s.reparent(['c'], 'q')
    s.reparent(['q'], 'p')
    expect(s.entity('c')!.parent).toBe('q')
    at('c').forEach((v, i) => expect(v).toBeCloseTo(c[i]!, 3))
    at('g').forEach((v, i) => expect(v).toBeCloseTo(g[i]!, 3))
    at('q').forEach((v, i) => expect(v).toBeCloseTo(q[i]!, 3))
    s.undo(); s.undo()
    expect(s.entity('c')!.parent).toBe('p')
    expect(s.entity('c')!.transform.position).toEqual({ x: 0, y: 0, z: 1 })
  })
  it('refuses cycles and keeps values when only reordering', () => {
    s.reparent(['p'], 'g')
    expect(s.canUndo.value).toBe(false)
    const before = plain(s.entity('q')!.transform)
    s.reparent(['q'], null, 'p')
    expect(ids()[0]).toBe('q')
    expect(s.entity('q')!.transform).toEqual(before)
    s.undo()
    expect(ids()).toEqual(['p', 'c', 'g', 'q'])
  })
})

describe('files', () => {
  it('round-trips a prefab with fresh ids', async () => {
    const path = await s.saveAsPrefab('c')
    expect(path).toBe('Assets/Prefabs/c.prefab.json')
    const saved = JSON.parse(disk.get(path!)!.content)
    expect(saved.entities.map((e: { parent: string | null }) => e.parent)).toEqual([null, 'c'])
    const id = await s.instantiatePrefab(path!, { x: 1, y: 2, z: 3 })
    const added = s.sceneState.doc!.entities.slice(4)
    expect(added[0]!.id).toBe(id)
    expect(added[0]!.transform.position).toEqual({ x: 1, y: 2, z: 3 })
    expect(added[1]!.parent).toBe(id)
    expect(ids()).toHaveLength(new Set(ids()).size)
    s.undo()
    expect(ids()).toHaveLength(4)
  })
  it('reports a missing prefab', async () => {
    expect(await s.instantiatePrefab('nope.prefab.json')).toBeNull()
    expect(reportError).toHaveBeenCalled()
  })
  it('asks before overwriting a scene that changed on disk', async () => {
    s.edit('Rename', ['q'], () => { s.entity('q')!.name = 'mine' })
    put('a.scene.json', '{"other":1}')
    dialogs.confirm = false
    expect(await s.saveScene()).toBe(false)
    expect(disk.get('a.scene.json')!.content).toBe('{"other":1}')
    expect(s.sceneState.dirty).toBe(true)
    dialogs.confirm = true
    expect(await s.saveScene()).toBe(true)
    expect(confirmDialog).toHaveBeenCalledTimes(2)
    expect(disk.get('a.scene.json')!.content).toContain('mine')
  })
  it('notices another program writing the scene while it is being saved', async () => {
    const { backend } = await import('@/lib/backend')
    s.edit('Rename', ['q'], () => { s.entity('q')!.name = 'mine' })
    vi.spyOn(backend, 'writeText').mockImplementationOnce(async (path, content) => {
      const own = put(path, content)
      put(path, content.replace('"mine"', '"theirs"'))
      changed([{ path: 'a.scene.json', kind: 'modified' }])
      return own
    })
    expect(await s.saveScene()).toBe(true)
    await vi.waitFor(() => expect(s.entity('q')!.name).toBe('theirs'))
    expect(s.sceneState.dirty).toBe(false)
  })
  it('reloads a clean scene that changed on disk', async () => {
    put('a.scene.json', disk.get('a.scene.json')!.content.replace('"name":"q"', '"name":"other"'))
    changed([{ path: 'a.scene.json', kind: 'modified', isDir: false }])
    await vi.waitFor(() => expect(s.entity('q')!.name).toBe('other'))
  })
  it('repairs broken parents and cycles', async () => {
    put('b.scene.json', JSON.stringify({ formatVersion: 1, entities: [make('a', 'b'), make('b', 'a'), make('x', 'gone'), make('x')] }))
    expect(await s.openScene('b.scene.json')).toBe(true)
    expect(s.childIndex.value.get('')!.length).toBeGreaterThan(1)
    expect(new Set(ids()).size).toBe(4)
    expect(s.subtree(ids())).toHaveLength(4)
  })
})

describe('files are never lost', () => {
  const rename = (name: string) => s.edit('Rename', ['q'], () => { s.entity('q')!.name = name })
  const hold = (kind: 'read' | 'write') => { let release = () => {}; gate[kind] = new Promise(resolve => { release = resolve }); return () => { gate[kind] = null; release() } }

  it('does not save a new scene over one whose name differs only in case', async () => {
    put('Assets/Scenes/Main.scene.json', 'ORIGINAL'); files.push({ path: 'Assets/Scenes/Main.scene.json' })
    s.closeScene(); await s.newScene()
    dialogs.name = 'main'; dialogs.confirm = false
    expect(await s.saveScene()).toBe(false)
    const { validate } = vi.mocked(promptDialog).mock.lastCall![0]
    expect(validate!('main')).toMatch(/exists/); expect(validate!('other')).toBeNull()
    expect(disk.get('Assets/Scenes/Main.scene.json')!.content).toBe('ORIGINAL')
    expect(s.sceneState.path).toBeNull(); expect(s.sceneState.dirty).toBe(true)
  })
  it('does not replace a file the project list does not know about yet', async () => {
    put('Assets/Scenes/Fresh.scene.json', 'ORIGINAL'); put('Assets/Prefabs/Q.prefab.json', 'ORIGINAL')
    s.closeScene(); await s.newScene()
    dialogs.name = 'Fresh'; dialogs.confirm = false
    expect(await s.saveScene()).toBe(false)
    expect(disk.get('Assets/Scenes/Fresh.scene.json')!.content).toBe('ORIGINAL')
    const id = s.addEntity(make('q'))
    expect(await s.saveAsPrefab(id)).toBeNull()
    expect(disk.get('Assets/Prefabs/Q.prefab.json')!.content).toBe('ORIGINAL')
  })
  it('asks before replacing a prefab whose name differs only in case, and keeps its spelling', async () => {
    put('Assets/Prefabs/Q.prefab.json', 'ORIGINAL'); files.push({ path: 'Assets/Prefabs/Q.prefab.json' })
    dialogs.confirm = false
    expect(await s.saveAsPrefab('q')).toBeNull()
    expect(disk.get('Assets/Prefabs/Q.prefab.json')!.content).toBe('ORIGINAL')
    dialogs.confirm = true
    expect(await s.saveAsPrefab('q')).toBe('Assets/Prefabs/Q.prefab.json')
  })
  it('saves again when edited during a save', async () => {
    rename('one')
    const release = hold('write')
    const first = s.saveScene(); await Promise.resolve()
    rename('two')
    const second = s.saveScene(), third = s.saveScene()
    release()
    expect(await Promise.all([first, second, third])).toEqual([true, true, true])
    expect(disk.get('a.scene.json')!.content).toContain('"two"')
    expect(s.sceneState.dirty).toBe(false)
  })
  it('keeps an edit made while a changed file is being re-read', async () => {
    put('a.scene.json', disk.get('a.scene.json')!.content.replace('"name":"q"', '"name":"other"'))
    const release = hold('read')
    changed([{ path: 'a.scene.json', kind: 'modified', isDir: false }]); await Promise.resolve()
    rename('mine')
    release()
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('changed on disk'), 'warn'))
    expect(s.entity('q')!.name).toBe('mine'); expect(s.canUndo.value).toBe(true)
  })
  it('asks about edits made while another scene is opening', async () => {
    put('b.scene.json', disk.get('a.scene.json')!.content)
    const release = hold('read')
    const opening = s.openScene('b.scene.json')
    await new Promise(resolve => setTimeout(resolve))
    rename('mine'); dialogs.confirm = false
    release()
    expect(await opening).toBe(false)
    expect(s.sceneState.path).toBe('a.scene.json'); expect(s.entity('q')!.name).toBe('mine')
  })
  it('marks a scene unsaved when its file is deleted, and can write it again', async () => {
    const before = disk.get('a.scene.json')!
    disk.delete('a.scene.json')
    changed([{ path: 'a.scene.json', kind: 'removed', isDir: false }])
    await vi.waitFor(() => expect(s.sceneState.dirty).toBe(true), 2000)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('deleted'), 'warn')
    disk.set('a.scene.json', before)
    changed([{ path: 'a.scene.json', kind: 'created', isDir: false }])
    await vi.waitFor(() => expect(s.sceneState.dirty).toBe(false))
    disk.delete('a.scene.json')
    changed([{ path: 'a.scene.json', kind: 'removed', isDir: false }])
    await vi.waitFor(() => expect(s.sceneState.dirty).toBe(true), 2000)
    expect(await s.saveScene()).toBe(true)
    expect(confirmDialog).not.toHaveBeenCalled()
    expect(disk.has('a.scene.json')).toBe(true); expect(s.sceneState.dirty).toBe(false)
  })
  it('tolerates renames and saves that delete first', async () => {
    const file = disk.get('a.scene.json')!
    disk.delete('a.scene.json'); changed([{ path: 'a.scene.json', kind: 'removed', isDir: false }])
    disk.set('b.scene.json', file); s.sceneRenamed('a.scene.json', 'b.scene.json')
    await new Promise(resolve => setTimeout(resolve, 750))
    expect(s.sceneState.dirty).toBe(false)
    disk.delete('b.scene.json'); changed([{ path: 'b.scene.json', kind: 'removed', isDir: false }])
    await new Promise(resolve => setTimeout(resolve, 100))
    disk.set('b.scene.json', file); changed([{ path: 'b.scene.json', kind: 'created', isDir: false }])
    await new Promise(resolve => setTimeout(resolve, 750))
    expect(s.sceneState.dirty).toBe(false); expect(toast).not.toHaveBeenCalled()
  })
  it('fills in what older or hand-written files leave out', async () => {
    put('c.scene.json', JSON.stringify({ formatVersion: 1, environment: { fog: { enabled: true } }, entities: [{ id: 'k', transform: { position: { y: 2 } }, components: { camera: { fovDeg: 40 } } }] }))
    expect(await s.openScene('c.scene.json')).toBe(true)
    const e = s.entity('k')!
    expect(e.transform).toEqual({ position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
    expect(e.components.camera!.postFx!.toneMapping).toBe('aces'); expect(e.components.camera!.fovDeg).toBe(40)
    expect(s.sceneState.doc!.environment.fog).toMatchObject({ enabled: true, density: 0.01 })
  })
})

describe('play', () => {
  it('does not start when a check says no', async () => {
    const off = s.beforePlay(async () => false)
    await s.play(); off()
    expect(sync.play).not.toHaveBeenCalled(); expect(s.sceneState.playState).toBe('stopped')
  })
  it('plays a copy and recovers from failure', async () => {
    await s.play()
    expect(s.sceneState.playState).toBe('playing')
    expect((sync.play.mock.calls as unknown[][])[0]![0]).not.toBe(s.sceneState.doc)
    s.pause(); expect(s.sceneState.playState).toBe('paused')
    s.stop(); expect(s.sceneState.playState).toBe('stopped')
    sync.play.mockRejectedValueOnce(new Error('boom'))
    await s.play()
    expect(s.sceneState.playState).toBe('stopped')
    expect(reportError).toHaveBeenCalled()
  })
})
