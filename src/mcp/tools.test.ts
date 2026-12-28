import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityDef } from '@studio/runtime/types'

const disk = new Map<string, string>()
const state = vi.hoisted(() => ({
  files: [] as { path: string; assetType: string }[], info: null as { root: string; settings: { name: string } } | null,
  dirtyDocs: [] as string[], saveAll: true, materials: [] as string[], capture: 'UE5H' as string | null, panels: [] as string[],
}))
vi.mock('@/lib/backend', () => ({
  backend: {
    readText: async (path: string) => { const content = disk.get(path); if (content === undefined) throw { code: 'not_found', message: `${path} was not found` }; return { content, hash: String(content.length) } },
    writeText: async (path: string, content: string, expected?: string) => {
      if (expected !== undefined && String(disk.get(path)?.length ?? '') !== expected) throw { code: 'conflict', message: path }
      disk.set(path, content); return { hash: String(content.length) }
    },
  },
  errorMessage: (e: unknown) => (typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)),
}))
const refresh = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/stores/project', () => ({ catchUp: async () => {}, project: state, refresh, onFilesChanged: () => () => {} }))
vi.mock('@/stores/documents', () => ({ documents: { values: () => state.dirtyDocs.map(path => ({ path, dirty: true })) }, saveAll: async () => state.saveAll }))
vi.mock('@/inspector/materialAsset', () => ({ flushMaterialAssets: async () => state.materials, unsavedMaterials: () => state.materials }))
vi.mock('@/viewport/viewport', () => ({ captureViewport: () => state.capture, toolView: () => null, onViewportChanged: () => () => {}, sendViewportInput: () => {}, aimViewport: () => {} }))

const s = await import('@/stores/scene')
const u = await import('@/stores/ui')
const { runTool, ToolError, tools } = await import('./tools')
const { createEntity, defaultCamera, defaultEnvironment, defaultLight, defaultMaterial, defaultNetwork, defaultPhysics } = await import('@studio/runtime/defaults')

u.registerPanelOpener(id => state.panels.push(id))
const sync = { loadDoc: vi.fn(), applyEntity: vi.fn(), removeEntity: vi.fn(), setEnvironment: vi.fn(), play: vi.fn(async () => {}), pause: vi.fn(), stop: vi.fn() }
const call = <T = Record<string, unknown>>(tool: string, args?: unknown) => runTool(tool, args) as Promise<T>
/** The message of the ToolError that `tool` must fail with. */
async function refused(tool: string, args?: unknown): Promise<string> {
  try { await runTool(tool, args) } catch (e) { expect(e, String(e)).toBeInstanceOf(ToolError); return (e as Error).message }
  throw new Error(`${tool} should have failed`)
}
const scene = (entities: EntityDef[] = []) => JSON.stringify({ formatVersion: 1, name: 'Main', environment: defaultEnvironment(), entities })
const addFile = (path: string, assetType: string, content = '') => { state.files.push({ path, assetType }); disk.set(path, content) }
const names = () => s.sceneState.doc!.entities.map(e => e.name)
let off = () => {}

beforeEach(async () => {
  off(); s.stop(); s.closeScene()
  disk.clear(); state.files.length = 0; state.dirtyDocs = []; state.materials = []; state.saveAll = true; state.capture = 'UE5H'; state.panels.length = 0
  state.info = { root: 'C:/Games/Demo', settings: { name: 'Demo' } }
  u.clearLogs(); u.ui.dialog = null
  for (const fn of Object.values(sync)) fn.mockClear()
  sync.play.mockImplementation(async () => {})
  addFile('Assets/Scenes/Main.scene.json', 'scene', scene([
    createEntity({ id: 'cam', name: 'Camera', components: { camera: defaultCamera() } }),
    createEntity({ id: 'box', name: 'Box', components: { mesh: { kind: 'primitive', shape: 'box' }, material: defaultMaterial() } }),
    createEntity({ id: 'child', name: 'Child', parent: 'box', transform: { position: { x: 1, y: 0, z: 0 } } }),
  ]))
  await s.openScene('Assets/Scenes/Main.scene.json')
  off = s.registerSceneSync(sync)
})

describe('reading', () => {
  it('describes the editor', async () => {
    state.dirtyDocs = ['Assets/a.ts']; state.materials = ['Assets/m.mat.json']
    s.select(['box'])
    expect(await call('get_editor_state')).toEqual({
      project: { root: 'C:/Games/Demo', name: 'Demo' }, scene: { path: 'Assets/Scenes/Main.scene.json', name: 'Main', dirty: false, entityCount: 3 },
      playState: 'stopped', selection: ['box'], unsavedFiles: ['Assets/a.ts', 'Assets/m.mat.json'], stats: { fps: 0, drawCalls: 0, meshes: 0, triangles: 0 },
    })
    s.closeScene(); state.info = null
    expect(await call('get_editor_state')).toMatchObject({ project: null, scene: null })
  })
  it('returns the scene as a tree or in full', async () => {
    const tree = await call<{ path: string; entities: object[]; environment: object }>('get_scene')
    expect(tree.path).toBe('Assets/Scenes/Main.scene.json')
    expect(tree.entities[1]).toEqual({ id: 'box', name: 'Box', parent: null, enabled: true, components: ['mesh', 'material'] })
    expect(tree.environment).toEqual(defaultEnvironment())
    const full = await call<{ formatVersion: number; entities: EntityDef[] }>('get_scene', { detail: 'full' })
    expect(full.formatVersion).toBe(1)
    expect(full.entities[2]!.transform.position).toEqual({ x: 1, y: 0, z: 0 })
    expect(await refused('get_scene', { detail: 'all' })).toContain('"tree", "full"')
    expect(await refused('get_scene', { detial: 'full' })).toContain('unknown field "detial"')
  })
  it('returns entities by id', async () => {
    expect((await call<EntityDef[]>('get_entities', { ids: ['child', 'box'] })).map(e => e.name)).toEqual(['Child', 'Box'])
    expect(await refused('get_entities', { ids: ['nope'] })).toContain('no entity with id "nope"')
    expect(await refused('get_entities', { ids: 'box' })).toContain('array of strings')
    expect(await refused('get_entities', { ids: [] })).toContain('at least one')
  })
  it('reads the console', async () => {
    u.log('info', 'one'); u.log('error', 'two'); u.log('warn', 'three')
    const all = await call<{ id: number; message: string }[]>('get_console')
    expect(all.map(l => l.message)).toEqual(['one', 'two', 'three'])
    expect((await call<{ message: string }[]>('get_console', { limit: 2 })).map(l => l.message)).toEqual(['two', 'three'])
    expect((await call<{ message: string }[]>('get_console', { levels: ['error'] })).map(l => l.message)).toEqual(['two'])
    expect((await call<{ message: string }[]>('get_console', { afterId: all[1]!.id })).map(l => l.message)).toEqual(['three'])
    expect(await refused('get_console', { levels: ['fatal'] })).toContain('levels[0]')
    expect(await refused('get_console', { limit: 0 })).toContain('between 1 and 1000')
  })
  it('captures the viewport', async () => {
    expect(await call('screenshot')).toEqual({ image: 'UE5H', text: 'Viewport in edit mode' })
    expect(await refused('screenshot', { maxSize: 5000 })).toContain('between 16 and 4096')
    state.capture = null
    expect(await refused('screenshot')).toContain('viewport panel is closed or hidden')
  })
  it('says when there is no scene, and rejects unknown tools and bad arguments', async () => {
    s.closeScene()
    for (const tool of ['get_scene', 'get_entities', 'create_entity', 'update_entity', 'delete_entities', 'duplicate_entities', 'instantiate_prefab', 'set_environment', 'select_entities', 'undo', 'redo', 'set_play_state', 'screenshot']) {
      expect(await refused(tool, tool === 'set_play_state' ? { state: 'playing' } : {}), tool).toContain('No scene is open')
    }
    expect(await refused('format_disk')).toContain('no tool named "format_disk"')
    expect(await refused('get_scene', [])).toContain('must be an object')
  })
})

describe('entities', () => {
  it('creates with defaults, one undo step', async () => {
    const made = await call<EntityDef>('create_entity', { name: 'Ball', transform: { position: { y: 2 } }, components: { mesh: { kind: 'primitive', shape: 'sphere' }, physics: { mass: 3 } }, tags: ['toy'] })
    expect(made).toMatchObject({ name: 'Ball', parent: null, enabled: true, tags: ['toy'], transform: { position: { x: 0, y: 2, z: 0 }, scale: { x: 1, y: 1, z: 1 } } })
    expect(made.components).toEqual({ mesh: { kind: 'primitive', shape: 'sphere', castShadows: true, receiveShadows: true }, material: defaultMaterial(), physics: { ...defaultPhysics(), mass: 3 } })
    expect(s.entity(made.id)).toBeTruthy()
    expect(s.sceneState.dirty).toBe(true)
    expect(sync.applyEntity).toHaveBeenCalledTimes(1)
    s.undo()
    expect(names()).toEqual(['Camera', 'Box', 'Child'])
    expect(s.sceneState.dirty).toBe(false)
    const { components: { network } } = await call<EntityDef>('create_entity', { name: 'Shared', components: { network: { authority: 'server', predict: true, rate: 10 } } })
    expect(network).toEqual({ ...defaultNetwork(), authority: 'server', predict: true, rate: 10 })
  })
  it('creates under a parent and keeps a single main camera', async () => {
    const eye = await call<EntityDef>('create_entity', { name: 'Eye', parent: 'box', components: { camera: { main: true, fovDeg: 40, postFx: { bloom: false } } } })
    expect(eye.parent).toBe('box')
    expect(eye.components.camera).toMatchObject({ main: true, fovDeg: 40, near: 0.1, postFx: { bloom: false, toneMapping: 'aces' } })
    expect(s.entity('cam')!.components.camera!.main).toBe(false)
    s.undo()
    expect(s.entity('cam')!.components.camera!.main).toBe(true)
    expect((await call<EntityDef>('create_entity', { name: 'Spare', components: { camera: {} } })).components.camera!.main).toBe(false)
  })
  it('finds a file that was written a moment ago', async () => {
    refresh.mockImplementationOnce(async () => addFile('Assets/Scripts/New.ts', 'script'))
    const made = await call<EntityDef>('create_entity', { name: 'Late', components: { scripts: [{ src: 'Assets/Scripts/New.ts' }] } })
    expect(made.components.scripts![0]!.src).toBe('Assets/Scripts/New.ts')
    expect(names().filter(n => n === 'Late')).toHaveLength(1)
  })
  it('refuses bad entities and leaves the scene alone', async () => {
    addFile('Assets/a.png', 'texture'); addFile('Assets/Scripts/Spin.ts', 'script')
    const cases: [object, string][] = [
      [{}, 'name must be a string'],
      [{ name: '  ' }, 'name must not be empty'],
      [{ name: 'A', parent: 'nope' }, 'no entity with id "nope"'],
      [{ name: 'A', colour: 'red' }, 'unknown field "colour"'],
      [{ name: 'A', transform: { position: { x: Number.NaN } } }, 'transform.position.x must be a finite number'],
      [{ name: 'A', transform: { position: [1, 2, 3] } }, 'transform.position must be an object'],
      [{ name: 'A', transform: { pos: {} } }, 'unknown field "pos"'],
      [{ name: 'A', components: { mesh: { kind: 'primitive', shape: 'cube' } } }, '"box", "sphere"'],
      [{ name: 'A', components: { mesh: { kind: 'model', src: 'Assets/ship.glb' } } }, 'there is no file "Assets/ship.glb"'],
      [{ name: 'A', components: { mesh: { kind: 'model', src: 'Assets/a.png' } } }, 'is a texture file, but a model file is needed'],
      [{ name: 'A', components: { material: { color: 'red' } } }, 'components.material.color must be a colour such as "#ff8800"'],
      [{ name: 'A', components: { material: { metallic: 2 } } }, 'between 0 and 1'],
      [{ name: 'A', components: { material: { shine: 1 } } }, 'unknown field "shine"'],
      [{ name: 'A', components: { material: 'Assets/a.png' } }, 'a material file is needed'],
      [{ name: 'A', components: { light: { color: '#ffffff' } } }, 'components.light.kind must be one of'],
      [{ name: 'A', components: { camera: { near: 5, far: 1 } } }, 'far (1) must be greater than near (5)'],
      [{ name: 'A', components: { physics: { body: 'rigid' } } }, '"static", "dynamic", "kinematic"'],
      [{ name: 'A', components: { network: { authority: 'client' } } }, '"owner", "server"'],
      [{ name: 'A', components: { network: { predict: true } } }, 'authority "server"'],
      [{ name: 'A', components: { network: { authority: 'server', maxSpeed: 5 } } }, 'authority "owner"'],
      [{ name: 'A', components: { audio: { volume: 1 } } }, 'components.audio.src is required'],
      [{ name: 'A', components: { scripts: [{ src: 'Assets/a.png' }] } }, 'components.scripts[0].src'],
      [{ name: 'A', components: { scripts: { src: 'Assets/Scripts/Spin.ts' } } }, 'must be an array'],
      [{ name: 'A', components: { rigidbody: {} } }, 'unknown field "rigidbody"'],
      [{ name: 'A', tags: 'x' }, 'tags must be an array of strings'],
      [{ name: 'A', enabled: 'yes' }, 'enabled must be true or false'],
    ]
    for (const [args, message] of cases) expect(await refused('create_entity', args), JSON.stringify(args)).toContain(message)
    expect(names()).toEqual(['Camera', 'Box', 'Child'])
    expect(s.sceneState.dirty).toBe(false)
  })
  it('accepts every component kind and corrects the spelling of paths', async () => {
    addFile('Assets/Models/Ship.glb', 'model'); addFile('Assets/Scripts/Spin.ts', 'script'); addFile('Assets/hit.wav', 'audio'); addFile('Assets/red.mat.json', 'material'); addFile('Assets/wall.png', 'texture')
    const made = await call<EntityDef>('create_entity', { name: 'All', components: {
      mesh: { kind: 'model', src: 'assets/models/ship.glb', animation: 'Idle' }, material: 'Assets/red.mat.json', light: { kind: 'spot', angleDeg: 30 },
      audio: { src: 'Assets/hit.wav', spatial: true }, scripts: [{ src: 'Assets/Scripts/Spin.ts', props: { speed: 2 } }],
    } })
    expect(made.components).toEqual({
      mesh: { kind: 'model', src: 'Assets/Models/Ship.glb', castShadows: true, receiveShadows: true, animation: 'Idle' }, material: 'Assets/red.mat.json',
      light: { ...defaultLight('spot'), angleDeg: 30 }, audio: { src: 'Assets/hit.wav', volume: 1, loop: false, autoplay: true, spatial: true },
      scripts: [{ src: 'Assets/Scripts/Spin.ts', props: { speed: 2 } }],
    })
    const textured = await call<EntityDef>('create_entity', { name: 'T', components: { material: { albedoTexture: 'Assets/wall.png', tiling: { u: 2 }, shaderParams: { tint: [1, 0, 0] } } } })
    expect(textured.components.material).toEqual({ ...defaultMaterial(), albedoTexture: 'Assets/wall.png', tiling: { u: 2, v: 1 }, shaderParams: { tint: [1, 0, 0] } })
  })
  it('updates fields, merges the transform and replaces or removes components', async () => {
    const out = await call<EntityDef>('update_entity', { id: 'box', name: 'Crate', enabled: false, tags: ['a'], transform: { position: { y: 3 }, scale: { x: 2 } }, components: { material: null, light: { kind: 'point', intensity: 5 } } })
    expect(out).toMatchObject({ id: 'box', name: 'Crate', enabled: false, tags: ['a'], transform: { position: { x: 0, y: 3, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 2, y: 1, z: 1 } } })
    expect(Object.keys(out.components).sort()).toEqual(['light', 'mesh'])
    expect(out.components.light).toEqual({ ...defaultLight('point'), intensity: 5 })
    expect(s.entity('box')!.name).toBe('Crate')
    expect((await call<EntityDef>('update_entity', { id: 'box', tags: [] })).tags).toBeUndefined()
    s.undo(); s.undo()
    expect(s.entity('box')).toMatchObject({ name: 'Box', enabled: true })
    expect(s.entity('box')!.components.material).toEqual(defaultMaterial())
    expect(s.canUndo.value).toBe(false)
  })
  it('moves under another parent keeping the place in the world', async () => {
    await call('update_entity', { id: 'box', transform: { position: { x: 5 } } })
    const out = await call<EntityDef>('update_entity', { id: 'child', parent: null })
    expect(out.parent).toBeNull()
    expect(out.transform.position).toEqual({ x: 6, y: 0, z: 0 })
    const back = await call<EntityDef>('update_entity', { id: 'child', parent: 'cam', transform: { position: { x: 0, y: 1, z: 0 } } })
    expect(back).toMatchObject({ parent: 'cam', transform: { position: { x: 0, y: 1, z: 0 } } })
    s.undo()
    expect(s.entity('child')!.parent).toBeNull()
  })
  it('refuses bad updates', async () => {
    expect(await refused('update_entity', { name: 'x' })).toContain('id must be a string')
    expect(await refused('update_entity', { id: 'nope' })).toContain('no entity with id "nope"')
    expect(await refused('update_entity', { id: 'box', parent: 'box' })).toContain('cannot be its own parent')
    expect(await refused('update_entity', { id: 'box', parent: 'child' })).toContain('Child is a descendant of Box')
    expect(await refused('update_entity', { id: 'box', parent: 'gone' })).toContain('no entity with id "gone"')
    expect(await refused('update_entity', { id: 'box', name: 'Ok', transform: { scale: { x: 'big' } } })).toContain('transform.scale.x')
    expect(await refused('update_entity', { id: 'box', name: 'Ok', components: { mesh: { kind: 'blob' } } })).toContain('components.mesh.kind')
    expect(s.entity('box')!.name).toBe('Box')
    expect(s.sceneState.dirty).toBe(false)
  })
  it('deletes with children and duplicates', async () => {
    expect(await call('delete_entities', { ids: ['box'] })).toEqual({ removed: ['box', 'child'] })
    expect(names()).toEqual(['Camera'])
    s.undo()
    expect(names()).toEqual(['Camera', 'Box', 'Child'])
    const { ids } = await call<{ ids: string[] }>('duplicate_entities', { ids: ['box', 'child'] })
    expect(ids).toHaveLength(1)
    expect(s.sceneState.doc!.entities).toHaveLength(5)
    expect(await refused('delete_entities', { ids: ['box', 'nope'] })).toContain('"nope"')
    expect(await refused('duplicate_entities', {})).toContain('ids must be an array')
    expect(s.sceneState.doc!.entities).toHaveLength(5)
  })
  it('instantiates prefabs', async () => {
    addFile('Assets/Prefabs/Tree.prefab.json', 'prefab', JSON.stringify({ formatVersion: 1, name: 'Tree', entities: [createEntity({ id: 'r', name: 'Tree' }), createEntity({ id: 'l', name: 'Leaves', parent: 'r' })] }))
    addFile('Assets/Prefabs/Bad.prefab.json', 'prefab', '{ "entities": [] }')
    const { id } = await call<{ id: string }>('instantiate_prefab', { path: 'Assets/Prefabs/Tree.prefab.json', position: { x: 1, y: 2, z: 3 } })
    expect(s.entity(id)).toMatchObject({ name: 'Tree', transform: { position: { x: 1, y: 2, z: 3 } } })
    expect(s.sceneState.doc!.entities).toHaveLength(5)
    expect(await refused('instantiate_prefab', { path: 'Assets/Prefabs/Bad.prefab.json' })).toContain('the prefab has no entities')
    expect(await refused('instantiate_prefab', { path: 'Assets/Prefabs/None.prefab.json' })).toContain('there is no file')
    expect(await refused('instantiate_prefab', { path: 'Assets/Scenes/Main.scene.json' })).toContain('a prefab file is needed')
    expect(await refused('instantiate_prefab', { path: 'Assets/Prefabs/Tree.prefab.json', position: { x: 1 } })).toContain('position needs x, y and z')
  })
  it('changes the environment in part', async () => {
    addFile('Assets/sky.env', 'environment')
    const env = await call<ReturnType<typeof defaultEnvironment>>('set_environment', { clearColor: '#FF0000', fog: { enabled: true }, iblTexture: 'Assets/sky.env' })
    expect(env).toEqual({ ...defaultEnvironment(), clearColor: '#ff0000', iblTexture: 'Assets/sky.env', fog: { ...defaultEnvironment().fog, enabled: true } })
    expect(sync.setEnvironment).toHaveBeenCalledTimes(1)
    expect(await refused('set_environment', { fog: { density: -1 } })).toContain('environment.fog.density must be at least 0')
    expect(await refused('set_environment', { sky: true })).toContain('unknown field "sky"')
    expect(await refused('set_environment', { iblTexture: 'Assets/none.hdr' })).toContain('there is no file')
    s.undo()
    expect(s.sceneState.doc!.environment).toEqual(defaultEnvironment())
  })
  it('selects', async () => {
    expect(await call('select_entities', { ids: ['child', 'box'] })).toEqual({})
    expect(s.sceneState.selection).toEqual(['child', 'box'])
    await call('select_entities', { ids: [] })
    expect(s.sceneState.selection).toEqual([])
    expect(await refused('select_entities', { ids: ['zz'] })).toContain('"zz"')
  })
  it('undoes and redoes with the step label', async () => {
    expect(await refused('undo')).toBe('There is nothing to undo.')
    await call('update_entity', { id: 'box', name: 'Crate' })
    expect(await call('undo')).toEqual({ label: 'Update Box' })
    expect(s.entity('box')!.name).toBe('Box')
    expect(await call('redo')).toEqual({ label: 'Update Box' })
    expect(s.entity('box')!.name).toBe('Crate')
    expect(await refused('redo')).toBe('There is nothing to redo.')
  })
})

describe('scenes and saving', () => {
  it('opens a scene, and protects unsaved changes', async () => {
    addFile('Assets/Scenes/Two.scene.json', 'scene', scene([createEntity({ id: 'x', name: 'Only' })]))
    addFile('Assets/Scenes/Broken.scene.json', 'scene', '{ "formatVersion": 9 }')
    expect(await call('open_scene', { path: 'assets/scenes/two.scene.json' })).toEqual({ path: 'Assets/Scenes/Two.scene.json' })
    expect(names()).toEqual(['Only'])
    await call('update_entity', { id: 'x', name: 'Changed' })
    expect(await refused('open_scene', { path: 'Assets/Scenes/Main.scene.json' })).toContain('unsaved changes')
    expect(await refused('open_scene', { path: 'Assets/Scenes/Broken.scene.json', discardChanges: true })).toContain('The open scene was left as it is')
    expect(names()).toEqual(['Changed'])
    expect(u.ui.dialog).toBeNull()
    expect(await call('open_scene', { path: 'Assets/Scenes/Main.scene.json', discardChanges: true })).toEqual({ path: 'Assets/Scenes/Main.scene.json' })
    expect(names()).toEqual(['Camera', 'Box', 'Child'])
    expect(await refused('open_scene', { path: 'Assets/Scenes/Broken.scene.json' })).toContain('not a scene file of a supported version')
    expect(await refused('open_scene', { path: 'Assets/Scenes/None.scene.json' })).toContain('there is no file')
    expect(await refused('open_scene', {})).toContain('path must be a string')
    state.info = null
    expect(await refused('open_scene', { path: 'Assets/Scenes/Main.scene.json' })).toContain('No project is open')
  })
  it('saves everything', async () => {
    await call('update_entity', { id: 'box', name: 'Crate' })
    expect(await call('save_all')).toEqual({ saved: true })
    expect(s.sceneState.dirty).toBe(false)
    expect(disk.get('Assets/Scenes/Main.scene.json')).toContain('"Crate"')
    expect(await call('save_all')).toEqual({ saved: true })
  })
  it('reports what could not be saved, without asking', async () => {
    state.saveAll = false
    expect(await refused('save_all')).toContain('Not everything was saved')
    state.saveAll = true; state.materials = ['Assets/m.mat.json']
    expect(await refused('save_all')).toContain('Not everything was saved')
    state.materials = []
    // Changed on disk by another program: the store would ask whether to overwrite.
    await call('update_entity', { id: 'box', name: 'Crate' })
    disk.set('Assets/Scenes/Main.scene.json', scene() + ' ')
    const message = await refused('save_all')
    expect(message).toContain("Needs the user's decision: Scene changed on disk")
    expect(u.ui.dialog).toBeNull()
    expect(s.sceneState.dirty).toBe(true)
  })
  it('does not name a new scene by itself, nor work behind an open dialog', async () => {
    await s.newScene()
    expect(await refused('save_all')).toContain('has never been saved')
    await call('open_scene', { path: 'Assets/Scenes/Main.scene.json', discardChanges: true })
    void u.confirmDialog({ title: 'Something', message: 'else' })
    expect(await refused('save_all')).toContain('A dialog is open')
    expect(u.ui.dialog).not.toBeNull()
    state.info = null
    expect(await refused('save_all')).toContain('No project is open')
  })
})

describe('play mode', () => {
  it('starts, pauses, resumes and stops', async () => {
    expect(await call('set_play_state', { state: 'playing' })).toEqual({ playState: 'playing' })
    expect(sync.play).toHaveBeenCalledTimes(1)
    expect(state.panels).toEqual(['viewport'])
    expect(await call('set_play_state', { state: 'playing' })).toEqual({ playState: 'playing' })
    expect(sync.play).toHaveBeenCalledTimes(1)
    expect(await call('screenshot')).toMatchObject({ text: 'Viewport in play mode' })
    expect(await call('set_play_state', { state: 'paused' })).toEqual({ playState: 'paused' })
    expect(await call('set_play_state', { state: 'paused' })).toEqual({ playState: 'paused' })
    expect(await call('set_play_state', { state: 'playing' })).toEqual({ playState: 'playing' })
    expect(sync.pause.mock.calls).toEqual([[true], [false]])
    expect(await call('set_play_state', { state: 'stopped' })).toEqual({ playState: 'stopped' })
    expect(await call('set_play_state', { state: 'stopped' })).toEqual({ playState: 'stopped' })
  })
  it('blocks edits while the game runs', async () => {
    await call('set_play_state', { state: 'playing' })
    const blocked: [string, object][] = [
      ['create_entity', { name: 'A' }], ['update_entity', { id: 'box', name: 'B' }], ['delete_entities', { ids: ['box'] }], ['duplicate_entities', { ids: ['box'] }],
      ['instantiate_prefab', { path: 'x' }], ['set_environment', { skybox: true }], ['undo', {}], ['redo', {}], ['open_scene', { path: 'Assets/Scenes/Main.scene.json' }],
    ]
    for (const [tool, args] of blocked) expect(await refused(tool, args), tool).toContain('set_play_state { "state": "stopped" }')
    expect(await call<object[]>('get_entities', { ids: ['box'] })).toHaveLength(1)
    expect(names()).toEqual(['Camera', 'Box', 'Child'])
  })
  it('explains why the game did not start', async () => {
    sync.play.mockImplementation(async () => { throw new Error('Assets/Scripts/Bad.ts (3:1): Unexpected token') })
    expect(await refused('set_play_state', { state: 'playing' })).toContain('Play mode: Assets/Scripts/Bad.ts (3:1): Unexpected token')
    expect(s.sceneState.playState).toBe('stopped')
    expect(await refused('set_play_state', { state: 'paused' })).toContain('not running')
    expect(await refused('set_play_state', { state: 'fast' })).toContain('"playing", "paused", "stopped"')
    expect(await refused('set_play_state')).toContain('state must be one of')
  })
  it('waits for the viewport, then gives up with advice', async () => {
    off()
    vi.useFakeTimers()
    try {
      const late = call('set_play_state', { state: 'playing' })
      await vi.advanceTimersByTimeAsync(600)
      off = s.registerSceneSync(sync)
      await vi.advanceTimersByTimeAsync(600)
      expect(await late).toEqual({ playState: 'playing' })
      s.stop(); off()
      const never = refused('set_play_state', { state: 'playing' })
      await vi.advanceTimersByTimeAsync(5000)
      expect(await never).toContain('The viewport panel may be closed')
    } finally { vi.useRealTimers() }
  })
})

it('has a handler for every UI tool of the contract', () => {
  expect(Object.keys(tools).sort()).toEqual(['create_entity', 'delete_entities', 'duplicate_entities', 'get_console', 'get_editor_state', 'get_entities', 'get_scene', 'instantiate_prefab', 'open_scene',
    'redo', 'save_all', 'screenshot', 'select_entities', 'set_environment', 'set_play_state', 'undo', 'update_entity',
    'get_streets', 'create_street', 'update_streets', 'delete_streets', 'generate_buildings', 'open_tool_window', 'viewport_input'].sort())
})

describe('streets', () => {
  type Made = { entity: string; nodes: string[]; junctions: string[]; streets: { id: string; length: number }[] }
  type Net = { nodes: { id: string; kind: string; control?: string; position: { x: number; y: number; z: number } }[]; streets: { id: string; curve: string; speed?: number; handles?: unknown[] }[]; settings: { traffic: { count: number } } }
  it('builds, describes, changes and deletes streets as undo steps', async () => {
    expect(await refused('get_streets')).toContain('create_street')
    const a = await call<Made>('create_street', { points: [{ x: -100, z: 0 }, { x: 100, z: 0 }], style: 'avenue' })
    expect(a.streets).toMatchObject([{ length: 200 }])
    const b = await call<Made>('create_street', { points: [{ x: 0, z: -80 }, { x: 0, z: 80 }] })
    expect(b).toMatchObject({ entity: a.entity }); expect(b.junctions).toHaveLength(1); expect(b.streets).toHaveLength(2)
    const over = await call<Made>('create_street', { points: [{ x: 50, z: -80, height: 7 }, { x: 50, z: 80, height: 7 }], forward: 2, backward: 0 })
    expect(over.junctions).toEqual([])
    const net = await call<Net>('get_streets')
    expect(net.nodes.find(n => n.id === b.junctions[0])).toMatchObject({ kind: 'junction', position: { x: 0, y: 0.08, z: 0 } })
    const changed = await call<Net>('update_streets', { streets: [{ id: over.streets[0]!.id, curve: 'bezier', speed: 90 }], nodes: [{ id: b.junctions[0], control: 'lights' }], settings: { traffic: { count: 5 } } })
    expect(changed.streets.find(x => x.id === over.streets[0]!.id)).toMatchObject({ curve: 'bezier', speed: 90 })
    expect(changed.nodes.find(n => n.id === b.junctions[0])!.control).toBe('lights')
    expect(changed.settings.traffic.count).toBe(5)
    s.undo()
    expect((await call<Net>('get_streets')).settings.traffic.count).toBe(12)
    expect(await call('delete_streets', { streets: over.streets.map(x => x.id) })).toEqual({ streets: 4, nodes: 5 })
  })
  it('generates buildings that can be replaced and removed', async () => {
    await call('create_street', { points: [{ x: -100, z: 0 }, { x: 100, z: 0 }] })
    const before = names().length, { made } = await call<{ made: number }>('generate_buildings', { style: 'deco', maxFloors: 4 })
    expect(made).toBeGreaterThan(8)
    // Their group, and the grass that fills up to them.
    expect(names().length).toBe(before + made + 2)
    const again = await call<{ made: number; total: number }>('generate_buildings', { seed: 7 })
    expect(again.total).toBe(again.made)
    expect(await call('generate_buildings', { remove: true })).toEqual({ removed: again.made })
    expect(names().length).toBe(before)
  })
  it('explains mistakes', async () => {
    expect(await refused('create_street', { points: [{ x: 0, z: 0 }] })).toContain('at least two')
    expect(await refused('create_street', { points: [{ x: 0, z: 0, y: 1, height: 1 }, { x: 9, z: 0 }] })).toContain('not both')
    expect(await refused('create_street', { points: [{ x: 0, z: 0 }, { x: 9, z: 0 }], forward: 0, backward: 0 })).toContain('at least one lane')
    expect(await refused('create_street', { points: [{ x: 0, z: 0 }, { x: 9, z: 0 }], curve: 'curve', handles: [] })).toContain('handles')
    await call('create_street', { points: [{ x: 0, z: 0 }, { x: 90, z: 0 }] })
    expect(await refused('update_streets', { streets: [{ id: 'nope' }] })).toContain('get_streets')
    expect(await refused('delete_streets')).toContain('at least one')
  })
  it('accepts generated meshes', async () => {
    expect(await call('create_entity', { name: 'House', components: { mesh: { kind: 'building', style: 'house', floors: 2 } } })).toMatchObject({ components: { mesh: { kind: 'building', style: 'house', floors: 2, width: 16 } } })
    expect(await call('create_entity', { name: 'Car', components: { mesh: { kind: 'car', body: 'van' } } })).toMatchObject({ components: { mesh: { kind: 'car', body: 'van' } } })
    expect(await refused('create_entity', { name: 'X', components: { mesh: { kind: 'car', body: 'boat' } } })).toContain('sedan')
  })
})
