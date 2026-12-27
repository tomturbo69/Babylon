/** Puts street furniture along the pavements at design time: lamps at even distances, the rest by chance where there is room. */
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { createEntity, defaultFurniture } from '@studio/runtime/defaults'
import { buildingRandom } from '@studio/runtime/streets/buildings'
import { KERB, layStreets, type SegmentLayout } from '@studio/runtime/streets/layout'
import { PROP_VARIANTS } from '@studio/runtime/streets/prop'
import type { EntityDef, PropKind, StreetsComponent } from '@studio/runtime/types'

/** Marks what the generator made and may replace. Take the tag off a thing to keep it. */
export const FURNITURE_TAG = 'generated-furniture'
/** How much pavement each thing needs, how near the next one may stand, and its name. */
const THINGS: Record<Exclude<PropKind, 'lamp'>, { key: 'bins' | 'bags' | 'benches' | 'planters'; walk: number; room: number; name: string }> = {
  bench: { key: 'benches', walk: 1.2, room: 1.9, name: 'Bench' },
  planter: { key: 'planters', walk: 0.9, room: 1.3, name: 'Planter' },
  bin: { key: 'bins', walk: 0.9, room: 1.2, name: 'Trash bin' },
  bags: { key: 'bags', walk: 0.9, room: 1.6, name: 'Trash bags' },
}

interface Spot { x: number; z: number; room: number; /** Towards the road, for lamps. */ nx: number; nz: number }

export const furnitureOf = (b: StreetsComponent['buildings']) => ({ ...defaultFurniture(), ...b.furniture })

export function generateFurniture(def: StreetsComponent, matrix: Matrix = Matrix.Identity()): EntityDef[] {
  const set = furnitureOf(def.buildings), layout = layStreets(def), random = buildingRandom(set.seed), out: EntityDef[] = [], taken: Spot[] = [], count: Partial<Record<PropKind, number>> = {}
  const roads = [...layout.segments.values()].map(l => ({ l, half: Math.max(l.section.right, -l.section.left) }))
  /** Not on the road of any street, which also keeps junctions free. */
  const offRoad = (x: number, z: number, y: number): boolean => roads.every(({ l, half }) => { const near = l.path.nearest(x, z); return near.distance > half + 0.15 || Math.abs(l.sweep.at(near.s).y - y) > 3 })
  const place = (prop: PropKind, l: SegmentLayout, s: number, side: 1 | -1, off: number, room: number, name: string): void => {
    const f = l.sweep.at(s), nx = f.tz * side, nz = -f.tx * side, x = f.x + nx * off, z = f.z + nz * off
    if (!offRoad(x, z, f.y)) return
    // Lamps come first. Those of the two sides stand face to face: only ones that look the same way are too close.
    // Other things need to clear just the post of a lamp.
    if (taken.some(t => prop === 'lamp' ? Math.hypot(t.x - x, t.z - z) < room && t.nx * -nx + t.nz * -nz > 0 : Math.hypot(t.x - x, t.z - z) < Math.max(room, t.room))) return
    taken.push({ x, z, room: prop === 'lamp' ? 1 : room, nx: -nx, nz: -nz })
    const walk = l.sweep.section(s).walk, at = Vector3.TransformCoordinates(new Vector3(x, f.y + (walk ? KERB : 0), z), matrix), front = Vector3.TransformNormal(new Vector3(-nx, 0, -nz), matrix)
    const r = (v: number) => Math.round(v * 100) / 100, number = count[prop] = (count[prop] ?? 0) + 1
    out.push(createEntity({
      name: `${name} ${number}`, static: true, tags: [FURNITURE_TAG, 'breakable', ...(prop === 'lamp' ? ['street-lamp'] : [])],
      transform: { position: { x: r(at.x), y: r(at.y), z: r(at.z) }, rotation: { x: 0, y: r((Math.atan2(front.x, front.z) * 180) / Math.PI), z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      components: { mesh: { kind: 'prop', prop, seed: Math.floor(random() * PROP_VARIANTS), drawDistance: prop === 'lamp' ? 500 : 180 } },
    }))
  }
  const sides = (l: SegmentLayout, s: number) => { const c = l.sweep.section(s); return [[1, c.right, c.walk], [-1, -c.left, c.walk]] as const }
  const wanted = [...layout.segments.values()].filter(l => (l.segment.forward || l.segment.backward) && l.sweep.length > 1)

  if (set.lamps) {
    const spacing = Math.max(5, set.spacing)
    for (const l of wanted) {
      // Even along each street, and half a distance from its ends, so that streets that follow one another keep the beat.
      const n = Math.max(1, Math.round(l.sweep.length / spacing))
      for (let i = 0; i < n; i++) {
        const s = ((i + 0.5) * l.sweep.length) / n
        for (const [side, road, walk] of sides(l, s)) place('lamp', l, s, side, road + (walk ? Math.min(0.4, walk / 2) : 0.45), spacing * 0.6, 'Lamp')
      }
    }
  }
  for (const [prop, thing] of Object.entries(THINGS) as [Exclude<PropKind, 'lamp'>, (typeof THINGS)['bin']][]) {
    const often = set[thing.key]
    if (!(often > 0)) continue
    for (const l of wanted) {
      for (const side of [1, -1] as const) {
        const n = Math.floor((often * l.sweep.length) / 100 + random())
        for (let i = 0; i < n; i++) {
          const before = out.length
          // A few tries to find room.
          for (let k = 0; k < 6 && out.length === before; k++) {
            const s = 2 + random() * Math.max(0, l.sweep.length - 4), [, road, walk] = sides(l, s)[side > 0 ? 0 : 1]!
            if (walk < thing.walk) continue
            // Against the far edge of the pavement, away from the kerb.
            place(prop, l, s, side, road + walk - 0.4, thing.room, thing.name)
          }
        }
      }
    }
  }
  return out
}
