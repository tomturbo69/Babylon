import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityDef, MaterialDef } from '@studio/runtime/types'

const disk = vi.hoisted(() => ({ content: '', version: 0, writes: 0, fail: false, reported: [] as string[], answer: 'save', checks: [] as (() => Promise<boolean>)[], project: { info: { root: 'one' } } }))
vi.mock('@/stores/project', () => ({ onFilesChanged: () => () => {}, project: disk.project, closeProject: async () => {}, createProject: async () => {}, importLegacy: async () => {}, openProject: async () => {} }))
vi.mock('@/stores/scene', () => ({ edit: () => {}, editEnvironment: () => {}, entity: () => undefined, sceneState: { dirty: false, doc: null }, beforePlay: (c: () => Promise<boolean>) => { disk.checks.push(c) }, closeScene: () => {}, newScene: async () => true, openScene: async () => true, saveScene: async () => true }))
vi.mock('@/stores/ui', () => ({ reportError: (context: string, e: unknown) => { if (!disk.fail) throw e; disk.reported.push(context) }, toast: () => {}, log: () => {}, openPanel: () => {}, saveChangesDialog: async (o: { message: string }) => { disk.reported.push(o.message); return disk.answer } }))
vi.mock('@/stores/documents', () => ({ documents: new Map(), isDirty: () => false, saveAll: async () => true, closeAllDocuments: () => {}, openFile: async () => {} }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => null }))
vi.mock('@studio/runtime/defaults', () => ({ defaultMaterial: () => ({ color: '#ffffff', emissive: '#000000', metallic: 0, roughness: 1, alpha: 1 }) }))
vi.mock('@/lib/backend', () => ({ backend: {
  readText: async () => ({ content: disk.content, hash: String(disk.version) }),
  writeText: async (_: string, content: string, hash?: string) => {
    if (disk.fail) throw { code: 'io', message: 'locked' }
    if (hash !== String(disk.version)) throw { code: 'conflict', message: 'changed' }
    disk.content = content; disk.version++; disk.writes++
    return { hash: String(disk.version) }
  },
} }))
import { parseNumber } from '@/components/inputs/number'
import { aimAtOrigin, directionToRotation, rotationToDirection } from './transform'
import { editMaterialAsset, flushMaterialAssets, openMaterial, unsavedMaterials } from './materialAsset'
import { guardUnsaved, hasUnsaved, leaveProject } from '@/components/shell/lifecycle'

const ent = (id: string, parent: string | null, position: [number, number, number], ry = 0): EntityDef => ({ id, name: id, parent, enabled: true, components: {}, transform: { position: { x: position[0], y: position[1], z: position[2] }, rotation: { x: 0, y: ry, z: 0 }, scale: { x: 1, y: 1, z: 1 } } })
const read = () => JSON.parse(disk.content) as MaterialDef

describe('numbers and directions', () => {
  it('never yields NaN', () => { for (const t of ['', '-', 'abc', 'NaN', 'Infinity', '1e999']) expect(parseNumber(t)).toBeNull(); expect(parseNumber('1,5')).toBe(1.5) })
  it('round-trips direction and rejects zero', () => {
    const d = rotationToDirection(directionToRotation({ x: 1, y: -2, z: 0.5 })!)
    const l = Math.hypot(1, 2, 0.5)
    expect(d.x).toBeCloseTo(1 / l, 2); expect(d.y).toBeCloseTo(-2 / l, 2); expect(d.z).toBeCloseTo(0.5 / l, 2)
    expect(directionToRotation({ x: 0, y: 0, z: 0 })).toBeNull()
  })
  it('aims at the world origin through a rotated parent', () => {
    // Parent at x=10 turned 90° about Y: local +Z is world +X, so facing the origin is local -Z.
    const parent = ent('p', null, [10, 0, 0], 90)
    const d = rotationToDirection(aimAtOrigin(ent('c', 'p', [0, 0, 0]), () => parent)!)
    expect(d.z).toBeCloseTo(-1, 2)
  })
})
describe('shared material files', () => {
  beforeEach(() => { disk.content = JSON.stringify({ color: '#ff0000', emissive: '#000000', metallic: 0.5, roughness: 0.5, alpha: 1 }); disk.version = 1; disk.writes = 0 })
  it('batches edits, and keeps edits made while a write is running', async () => {
    const m = openMaterial('a.mat.json'); await vi.waitFor(() => expect(m.asset.def).not.toBeNull())
    editMaterialAsset('a.mat.json', d => { d.metallic = 0.6 }); editMaterialAsset('a.mat.json', d => { d.metallic = 0.7 })
    const done = flushMaterialAssets()
    editMaterialAsset('a.mat.json', d => { d.roughness = 0.1 })
    await done; await flushMaterialAssets()
    expect(read()).toMatchObject({ metallic: 0.7, roughness: 0.1 }); expect(disk.writes).toBe(2); expect(m.asset.dirty).toBe(false); m.close()
  })
  it('never writes into a project opened afterwards', async () => {
    const m = openMaterial('c.mat.json'); await vi.waitFor(() => expect(m.asset.def).not.toBeNull())
    editMaterialAsset('c.mat.json', d => { d.metallic = 0.9 })
    disk.project.info.root = 'two'
    await flushMaterialAssets()
    expect(disk.writes).toBe(0); m.close(); disk.project.info.root = 'one'
  })
  it('never drops an edit that could not be saved', async () => {
    const m = openMaterial('d.mat.json'); await vi.waitFor(() => expect(m.asset.def).not.toBeNull())
    disk.fail = true; disk.reported.length = 0
    try {
      editMaterialAsset('d.mat.json', d => { d.metallic = 0.9 })
      expect(await flushMaterialAssets()).toEqual(['d.mat.json'])
      expect(hasUnsaved()).toBe(true)
      expect(await disk.checks[0]!()).toBe(false)
      expect(await guardUnsaved()).toBe(false) // "Save" chosen, and it failed again
      expect(disk.reported.some(r => r.includes('d.mat.json') && r.includes('unsaved'))).toBe(true)
      disk.answer = 'cancel'; expect(await guardUnsaved()).toBe(false)
      expect(m.asset.dirty).toBe(true)
    } finally { disk.fail = false; disk.answer = 'save' }
    expect(await flushMaterialAssets()).toEqual([]); expect(read().metallic).toBe(0.9)
    expect(hasUnsaved()).toBe(false); expect(await disk.checks[0]!()).toBe(true); m.close()
  })
  it('forgets edits the user chose to discard, even if the project is opened again', async () => {
    openMaterial('e.mat.json'); await vi.waitFor(() => { editMaterialAsset('e.mat.json', d => { d.metallic = 0.9 }); expect(unsavedMaterials()).toHaveLength(1) })
    disk.fail = true; disk.answer = 'discard'
    try { await leaveProject() } finally { disk.fail = false; disk.answer = 'save' }
    await flushMaterialAssets()
    expect(disk.writes).toBe(0); expect(read().metallic).toBe(0.5)
  })
  it('merges with an outside change instead of overwriting it', async () => {
    const m = openMaterial('b.mat.json'); await vi.waitFor(() => expect(m.asset.def).not.toBeNull())
    editMaterialAsset('b.mat.json', d => { d.metallic = 0.9 })
    disk.content = JSON.stringify({ ...read(), color: '#00ff00' }); disk.version++
    await flushMaterialAssets()
    expect(read()).toMatchObject({ metallic: 0.9, color: '#00ff00' }); expect(m.asset.def?.color).toBe('#00ff00'); m.close()
  })
})
