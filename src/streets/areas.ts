import { reactive } from 'vue'
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { BuildingArea, Vec3 } from '@studio/runtime/types'
import type { ViewportTool, ToolView } from '@/viewport/tools'
import { editStreets, streetsOf, toLocal, toWorld } from './state'
import { fleet } from './fleet'

type Brush = Omit<BuildingArea, 'center'> & { /** The brush takes paint away instead of putting it on. */ remove?: boolean }
export const brush = reactive<Brush>({ culture: 'Western', area: 'City', use: 'Neighborhood', floors: 8, depth: 18, radius: 80 })
const colors = { City: '#ac82ed', Suburban: '#e8c253', Forest: '#56be77', Mountain: '#879bb5', Beach: '#4dcadd' }
const defaults = { City: [8,18], Suburban: [2,12], Forest: [1,8], Mountain: [2,9], Beach: [3,14] } as const
export function chooseArea(change: Partial<Brush>) {
  Object.assign(brush, change)
  if (brush.cleanness == null) delete brush.cleanness
  if (change.area || change.use) {
    const [floors, depth] = brush.use === 'Airport' ? [1,45] : brush.use === 'Police Station' ? [3,22] : defaults[brush.area]
    Object.assign(brush, { floors, depth })
  }
}
/** A painted spot goes when its centre is under the eraser, or the eraser is well inside it. */
export function erased(spot: BuildingArea, center: Vec3, stroke: readonly Vec3[], radius: number): boolean {
  return stroke.some(p => Math.hypot(p.x - center.x, p.z - center.z) < Math.max(radius, spot.radius / 2))
}
export function clearAreas(): void { editStreets('Clear building areas', def => { delete def.areas }) }
let stroke: Vec3[] = [], hover: Vec3 | null = null, key = ''
const overlays: Mesh[] = []
function clear() { for (const mesh of overlays.splice(0)) mesh.dispose(false, true) }
function stamp(view: ToolView, p: Vec3, radius: number, color: string) {
  const mesh = CreateDisc('Building area', { radius }, view.overlay)
  mesh.rotation.x = Math.PI / 2
  mesh.position.set(p.x,p.y + 0.25,p.z)
  const mat = new StandardMaterial('Area color', view.overlay)
  mat.emissiveColor = Color3.FromHexString(color)
  mat.alpha = 0.22
  mat.backFaceCulling = false
  mesh.material = mat
  mesh.isPickable = false
  overlays.push(mesh)
}
export const areaTool: ViewportTool = {
  id: 'building-areas', title: 'Building Areas', icon: 'fa-solid fa-paintbrush',
  hint: () => brush.remove ? 'Drag over painted spots to remove them.' : 'Drag to paint an area. Use Generate in the Streets sidebar to build along its streets.',
  pointerDown(p) { if (p.button !== 0 || !p.ground) return false; stroke = [p.ground]; return true },
  pointerMove(p, pressed) {
    hover = p.ground
    const last = stroke[stroke.length - 1]
    if (pressed && last && hover && Math.hypot(last.x-hover.x,last.z-hover.z) >= brush.radius / 3) stroke.push(hover)
  },
  pointerUp() {
    const net = streetsOf()
    if (brush.remove) {
      const hit = (a: BuildingArea) => erased(a, toWorld(net!.id, a.center), stroke, brush.radius)
      // A stroke over bare ground is not a step to undo.
      if (net?.def.areas?.some(hit)) editStreets('Remove building area', def => { def.areas = def.areas!.filter(a => !hit(a)) })
    } else if (stroke.length) editStreets('Paint building area', (def,id) => {
      const areas = def.areas ??= [], { remove: _, ...paint } = brush
      for (const p of stroke) areas.push({ ...paint, center: toLocal(id,p) })
      if (brush.culture === 'Thai' && !def.traffic.cars.length) def.traffic.cars = fleet('Thai')
    })
    stroke = []
  },
  update(view) {
    const net = streetsOf(), areas = net?.def.areas ?? []
    const next = JSON.stringify([net?.id,areas,stroke,hover,brush])
    if (next === key) return
    key = next
    clear()
    const color = brush.remove ? '#ff4d4d' : colors[brush.area]
    if (net) for (const a of areas) {
      const at = toWorld(net.id,a.center)
      if (!brush.remove || !erased(a, at, stroke, brush.radius)) stamp(view,at,a.radius,colors[a.area])
    }
    for (const p of stroke) stamp(view,p,brush.radius,color)
    if (hover) stamp(view,hover,brush.radius,color)
  },
  deactivate() { clear(); key = ''; stroke = []; hover = null },
}
