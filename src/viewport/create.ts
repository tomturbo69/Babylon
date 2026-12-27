/** Adds common objects to the scene at the point the editor camera looks at. */
import { createEntity, defaultCamera, defaultGrass, defaultLight, defaultMaterial } from '@studio/runtime/defaults'
import type { EntityComponents, LightKind, PrimitiveShape, Vec3 } from '@studio/runtime/types'
import { addEntity, edit, entity, sceneState } from '@/stores/scene'
import { groundPivot, viewPivot } from './view'

export const PRIMITIVES: { shape: PrimitiveShape; label: string; icon: string }[] = [
  { shape: 'box', label: 'Cube', icon: 'fa-solid fa-cube text-sky-400' },
  { shape: 'sphere', label: 'Sphere', icon: 'fa-solid fa-circle text-sky-400' },
  { shape: 'cylinder', label: 'Cylinder', icon: 'fa-solid fa-database text-sky-400' },
  { shape: 'cone', label: 'Cone', icon: 'fa-solid fa-caret-up text-sky-400' },
  { shape: 'capsule', label: 'Capsule', icon: 'fa-solid fa-capsules text-sky-400' },
  { shape: 'torus', label: 'Torus', icon: 'fa-regular fa-circle-dot text-sky-400' },
  { shape: 'plane', label: 'Plane', icon: 'fa-regular fa-square text-sky-400' },
  { shape: 'ground', label: 'Ground', icon: 'fa-solid fa-square text-sky-400' },
]
export const LIGHTS: { kind: LightKind; label: string; icon: string }[] = [
  { kind: 'directional', label: 'Directional Light', icon: 'fa-solid fa-sun text-yellow-300' },
  { kind: 'point', label: 'Point Light', icon: 'fa-solid fa-lightbulb text-amber-400' },
  { kind: 'spot', label: 'Spot Light', icon: 'fa-solid fa-bullseye text-amber-300' },
  { kind: 'hemispheric', label: 'Ambient Light', icon: 'fa-solid fa-circle-half-stroke text-sky-200' },
]

const one = () => ({ x: 1, y: 1, z: 1 })
const round = (n: number) => Math.round(n * 100) / 100

/** With a parent the object starts at the parent's origin. */
export function create(name: string, components: EntityComponents, parent: string | null = null, position?: Vec3, rotation?: Vec3): string {
  const p = position ?? (parent ? { x: 0, y: 0, z: 0 } : viewPivot())
  return addEntity(createEntity({
    name, parent, components,
    transform: { position: { x: round(p.x), y: round(p.y), z: round(p.z) }, rotation: rotation ?? { x: 0, y: 0, z: 0 }, scale: one() },
  }))
}
export const createEmpty = (parent: string | null = null) => create('Empty', {}, parent)
export function createPrimitive(shape: PrimitiveShape, parent: string | null = null): string {
  const flat = shape === 'ground'
  return create(PRIMITIVES.find(p => p.shape === shape)?.label ?? shape,
    { mesh: { kind: 'primitive', shape, castShadows: !flat, receiveShadows: true }, material: defaultMaterial() },
    parent, flat && !parent ? { ...viewPivot(), y: 0 } : undefined)
}
export const createGrass = (parent: string | null = null) => create('Grass Patch', { grass: defaultGrass() }, parent,
  parent ? undefined : groundPivot())

export function createLight(kind: LightKind, parent: string | null = null): string {
  const p = viewPivot()
  return create(LIGHTS.find(l => l.kind === kind)?.label ?? 'Light', { light: defaultLight(kind) }, parent,
    parent ? undefined : { ...p, y: p.y + (kind === 'directional' ? 8 : 3) }, kind === 'directional' ? { x: 50, y: -30, z: 0 } : kind === 'spot' ? { x: 90, y: 0, z: 0 } : undefined)
}
export function createCamera(parent: string | null = null): string {
  const main = !sceneState.doc?.entities.some(e => e.components.camera?.main)
  return create('Camera', { camera: { ...defaultCamera(), main } }, parent)
}
export const createModel = (path: string, position?: Vec3) =>
  create(path.split('/').pop()!.replace(/\.\w+$/, ''), { mesh: { kind: 'model', src: path, castShadows: true, receiveShadows: true } }, null, position)

/** Applies `fn` to one entity's components as a single undo step. */
export function editComponents(id: string, label: string, fn: (c: EntityComponents) => void): void {
  edit(label, [id], () => { const e = entity(id); if (e) fn(e.components) })
}
