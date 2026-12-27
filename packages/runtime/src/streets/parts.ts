/** What the engine makes itself instead of loading: streets, buildings and cars, as a list of meshes with a material each. */
import { BUILTIN_MATERIALS } from '../builtin'
import type { BuildingMesh, CarMesh, PropMesh, EntityComponents, MaterialDef, StreetsComponent, StreetSurface } from '../types'
import { buildStreets, type LampColor } from './build'
import { buildBuilding, decalShape } from './buildings'
import { buildCar, carColor, type CarShapes } from './car'
import { layStreets } from './layout'
import { buildProp, PROP_VARIANTS, type PropShapes } from './prop'
import type { P3, Shape } from './shape'

export interface GeneratedPart {
  name: string; shape: Shape; /** A built-in material, or an own one. */ material: string | Partial<MaterialDef>
  /** Parts with the same key have the same shape and share it on the graphics card. */
  key?: string
  /** Set for parts of streets whose material can be replaced. */
  surface?: StreetSurface
  vertexAlpha?: boolean
  position?: P3; castShadows: boolean
  /** Metres beyond which it is too fine to be seen, and not drawn while playing. */
  far?: number
  /** Lit lens of a traffic light. */
  lamp?: { node: string; phase: number; color: LampColor }
}
type Generated = BuildingMesh | CarMesh | PropMesh

/** What decides the shape, as opposed to settings that leave it alone. Empty for entities the engine does not generate. */
export function generatedKey(c: EntityComponents | undefined): string {
  if (c?.streets) { const { nodes, segments, laneWidth, bridge } = c.streets; return `streets:${JSON.stringify([nodes, segments, laneWidth, bridge])}` }
  if (c?.mesh?.kind !== 'building' && c?.mesh?.kind !== 'car' && c?.mesh?.kind !== 'prop') return ''
  const { castShadows: _c, receiveShadows: _r, drawDistance: _d, ...shape } = c.mesh
  return JSON.stringify(shape)
}
export function generateParts(c: EntityComponents): GeneratedPart[] {
  return (c.streets ? streetParts(c.streets) : c.mesh?.kind === 'building' || c.mesh?.kind === 'car' || c.mesh?.kind === 'prop' ? meshParts(c.mesh) : []).filter(p => !p.shape.empty)
}
function streetParts(def: StreetsComponent): GeneratedPart[] {
  const { parts, lamps } = buildStreets(layStreets(def))
  return [
    ...parts.map(({ surface, shape }): GeneratedPart => ({ name: surface, surface, shape, material: `builtin:${surface}`, castShadows: true })),
    ...lamps.map(({ shape, ...lamp }): GeneratedPart => ({ name: `lamp ${lamp.color}`, shape, material: `builtin:lamp-${lamp.color}`, castShadows: false, lamp })),
  ]
}
function meshParts(mesh: Generated): GeneratedPart[] {
  if (mesh.kind === 'building') { const { walls, glass, metal, signs } = buildBuilding(mesh); return [{ name: 'signs', shape: signs, material: 'builtin:thaisigns', castShadows: false, far: 260 }, { name: 'walls', shape: walls, material: 'builtin:stucco', castShadows: true }, { name: 'glass', shape: glass, material: 'builtin:windows', castShadows: false }, { name: 'metal', shape: metal, material: 'builtin:metal', castShadows: false, far: 200 }, { name: 'weathering', shape: decalShape(mesh), material: 'builtin:weathering', vertexAlpha: true, castShadows: false }] }
  if (mesh.kind === 'prop') return propParts(mesh)
  const body = mesh.body ?? 'sedan'
  let shapes = cars.get(body)
  if (!shapes) cars.set(body, shapes = buildCar(body))
  const { paint, glass, chrome, details, lamps, wheel, hub, wheels } = shapes
  const part = (name: string, shape: Shape, material: GeneratedPart['material'], castShadows = false): GeneratedPart => ({ name, shape, material, castShadows, key: `car:${body}:${name}` })
  return [
    part('body', paint, { ...BUILTIN_MATERIALS.carpaint, color: carColor(mesh) }, true), part('glass', glass, 'builtin:carglass'), part('chrome', chrome, 'builtin:chrome'), part('details', details, 'builtin:plain'), part('headlights', lamps, 'builtin:lamp-white'),
    ...wheels.flatMap((position, i): GeneratedPart[] => { const n = ['fl', 'fr', 'rl', 'rr'][i]!; return [{ ...part(`wheel_${n}`, wheel, 'builtin:rubber', true), key: 'car:wheel', position }, { ...part(`wheel_${n}_hub`, hub, 'builtin:chrome'), key: 'car:hub', position }] }),
  ]
}
const cars = new Map<string, CarShapes>()
const props = new Map<string, PropShapes>()
/** Like the cars, all props of a look share their shapes on the graphics card. */
function propParts(mesh: PropMesh): GeneratedPart[] {
  const variant = Math.abs(Math.round(mesh.seed ?? 0)) % PROP_VARIANTS, look = `${mesh.prop}:${variant}`
  let shapes = props.get(look)
  if (!shapes) props.set(look, shapes = buildProp(mesh.prop, variant))
  const part = (name: string, shape: Shape, material: string, castShadows: boolean): GeneratedPart => ({ name, shape, material, castShadows, key: `prop:${look}:${name}` })
  return [part('body', shapes.paint, 'builtin:plain', true), part('metal', shapes.metal, 'builtin:metal', true), part('glass', shapes.glow, 'builtin:streetlamp', false)]
}
