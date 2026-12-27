/** Puts buildings along streets at design time. The result are ordinary entities that can be moved, changed or deleted one by one. */
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { createEntity, defaultPhysics } from '@studio/runtime/defaults'
import { buildingRandom } from '@studio/runtime/streets/buildings'
import { wallColors } from '@studio/runtime/streets/culture'
import { layStreets, type SegmentLayout } from '@studio/runtime/streets/layout'
import type { BuildingStyle, EntityDef, StreetsComponent } from '@studio/runtime/types'
import { bakeWeathering, lotCleanness } from './weathering'
import type { GroundProbe } from './ops'

/** Marks what the generator made and may replace. Take the tag off a building to keep it. */
export const GENERATED_TAG = 'generated-building'
export const BUILDING_STYLES: BuildingStyle[] = ['office', 'apartment', 'deco', 'house', 'warehouse']
/** More floors than this make no sense for a style, whatever the settings say. */
const TALLEST: Record<BuildingStyle, number> = { office: 60, apartment: 24, deco: 9, house: 2, warehouse: 2 }
/** Mixed streets: shops and flats, some hotels, few offices. */
const MIXED: BuildingStyle[] = ['deco', 'deco', 'apartment', 'apartment', 'office']
/** A Thai street: rows of shophouses, here and there a timber house or an office. */
const THAI_MIXED: BuildingStyle[] = ['deco', 'deco', 'apartment', 'apartment', 'apartment', 'office', 'house']
/** Shophouses stand wall against wall. */
const JOINED = 0.05

interface Lot { x: number; z: number; ax: number; az: number; w: number; d: number }
/** Whether two turned rectangles come closer than `gap`. */
function touching(a: Lot, b: Lot, gap: number): boolean {
  for (const l of [a, b]) for (const [ux, uz] of [[l.ax, l.az], [l.az, -l.ax]] as const) {
    const reach = (r: Lot) => (Math.abs(r.ax * ux + r.az * uz) * r.w + Math.abs(r.az * ux - r.ax * uz) * r.d) / 2
    if (Math.abs((a.x - b.x) * ux + (a.z - b.z) * uz) > reach(a) + reach(b) + gap) return false
  }
  return true
}

export interface GenerateOptions {
  /** Only along these streets. */ only?: ReadonlySet<string>
  /** Space of the network -> world. */ matrix?: Matrix
  probe?: GroundProbe
  /** Lots already taken, in world space: buildings that stay. */ taken?: readonly { x: number; z: number; yaw: number; width: number; depth: number }[]
}
export function generateBuildings(def: StreetsComponent, options: GenerateOptions = {}): EntityDef[] {
  const { buildings: b } = def, layout = layStreets(def), matrix = options.matrix ?? Matrix.Identity(), out: EntityDef[] = [], random = buildingRandom(b.seed)
  const areas = [...(def.areas ?? [])].reverse()
  const inverse = Matrix.Invert(matrix), lots: Lot[] = (options.taken ?? []).map(t => { const p = Vector3.TransformCoordinates(new Vector3(t.x, 0, t.z), inverse); return { x: p.x, z: p.z, ax: Math.cos(t.yaw), az: -Math.sin(t.yaw), w: t.width, d: t.depth } })
  const minWidth = Math.max(4, Math.min(b.minWidth, b.maxWidth)), maxWidth = Math.max(minWidth, b.maxWidth), low = Math.max(1, Math.min(b.minFloors, b.maxFloors)), high = Math.max(low, b.maxFloors)
  const corridors = [...layout.segments.values()].map(l => ({ l, half: Math.max(l.section.right, -l.section.left) + l.section.walk }))
  const free = (lot: Lot, gap: number): boolean => {
    if (lots.some(o => touching(lot, o, gap * 0.9))) return false
    // No part of it on any street, nor under a bridge.
    for (const { l, half } of corridors) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      const u = (i / 4 - 0.5) * lot.w, v = (j / 4 - 0.5) * lot.d
      if (l.path.nearest(lot.x + lot.ax * u + lot.az * v, lot.z + lot.az * u - lot.ax * v).distance < half + Math.min(0.5, b.setback * 0.5)) return false
    }
    return true
  }
  for (const l of layout.segments.values()) {
    if (options.only && !options.only.has(l.segment.id)) continue
    const zone = l.segment.zone ?? b.style
    if (zone === 'none') continue
    for (const side of [1, -1] as const) {
      const offset = (side > 0 ? l.section.right : -l.section.left) + l.section.walk + b.setback
      for (let s = b.gap; s < l.sweep.length;) {
        const frontage = l.sweep.at(s)
        const area = areas.find(a => Math.hypot(frontage.x + frontage.tz * side * offset - a.center.x, frontage.z - frontage.tx * side * offset - a.center.z) <= a.radius)
        const areaStyle = area?.use === 'Airport' ? 'warehouse' : area?.use === 'Police Station' ? 'office' : area?.area === 'City' ? 'apartment' : area?.area === 'Beach' ? 'deco' : 'house'
        const culture = area?.culture ?? b.culture ?? 'Western', thai = culture === 'Thai', mixed = thai ? THAI_MIXED : MIXED
        const style = area ? areaStyle : zone === 'mixed' ? mixed[Math.floor(random() * mixed.length)]! : zone, shophouse = thai && (style === 'apartment' || style === 'deco'), gap = shophouse ? JOINED : b.gap, small = style === 'house' ? 0.7 : style === 'warehouse' ? 1.4 : 1
        const wish = (minWidth + random() * (maxWidth - minWidth)) * small, width = shophouse ? Math.max(1, Math.round(wish / 4)) * 4 : Math.round(wish * 2) / 2, depth = Math.max(5, Math.round((area?.depth ?? b.depth) * small * (0.85 + random() * 0.3) * 2) / 2), chance = random(), tall = random(), seed = 1 + Math.floor(random() * 99999), hue = random()
        if (s + width > l.sweep.length + 1) break
        const f = l.sweep.at(s + width / 2)
        s += width + gap
        if (chance > b.density || overBridge(l, s - width - gap, width, def.bridge.clearance)) continue
        const x = f.x + f.tz * side * (offset + depth / 2), z = f.z - f.tx * side * (offset + depth / 2), lot: Lot = { x, z, ax: f.tx, az: f.tz, w: width, d: depth }
        if (!free(lot, gap)) continue
        lots.push(lot)
        const floors = area?.floors ?? Math.min(shophouse ? 4 : TALLEST[style], Math.round(low + tall * tall * (high - low)))
        // Its front (+Z) looks at the street.
        const front = Vector3.TransformNormal(new Vector3(-f.tz * side, 0, f.tx * side), matrix), at = Vector3.TransformCoordinates(new Vector3(x, f.y - 0.08, z), matrix), yaw = Math.atan2(front.x, front.z)
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].map(([i, j]) => { const cx = at.x + (Math.cos(yaw) * i! * width + Math.sin(yaw) * j! * depth) / 2, cz = at.z + (-Math.sin(yaw) * i! * width + Math.cos(yaw) * j! * depth) / 2; return options.probe?.(cx, cz, at.y) ?? null }).filter((y): y is number => y !== null)
        // The door is level with the street side; the walls reach down to the lowest corner.
        const y = corners.length ? Math.max(Math.min(...corners), Math.min(Math.max(...corners), at.y)) : at.y, base = Math.min(20, Math.max(0.5, y - Math.min(y, ...corners) + 0.5)), colors = wallColors(style, culture)
        const n = (v: number) => Math.round(v * 100) / 100
        const building = createEntity({
          name: `${thai ? 'Thai ' : ''}${area ? area.area + " " + (area.use === "Neighborhood" ? "" : area.use + " ") : ""}${shophouse ? 'Shophouse' : style[0]!.toUpperCase() + style.slice(1)} ${out.length + 1}`, static: true, tags: [GENERATED_TAG],
          transform: { position: { x: n(at.x), y: n(y), z: n(at.z) }, rotation: { x: 0, y: n((yaw * 180) / Math.PI), z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          components: { mesh: { kind: 'building', ...(thai ? { culture, ...(area?.use === 'Police Station' ? { sign: 'police' as const } : {}) } : {}), style, width, depth, floors: Math.max(1, floors), seed, color: colors[Math.floor(hue * colors.length)]!, base: n(base) }, physics: { ...defaultPhysics(), body: 'static', shape: 'box' } },
        })
        const mesh = building.components.mesh
        if (mesh?.kind === 'building') bakeWeathering(mesh, lotCleanness(area, l.segment, x, z, b.seed))
        out.push(building)
      }
    }
  }
  return out
}
function overBridge(l: SegmentLayout, s: number, width: number, clearance: number): boolean {
  for (const k of [0, 0.5, 1]) { const d = Math.min(l.sweep.length, s + width * k); if (l.sweep.at(d).y - l.sweep.ground(d) > Math.min(1.5, clearance)) return true }
  return false
}
