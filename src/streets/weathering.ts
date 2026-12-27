import { buildingRandom, visitDecalReceivers } from '@studio/runtime/streets/buildings'
import type { AreaStyle, BuildingArea, BuildingMesh, FacadeDecal, StreetSegment } from '@studio/runtime/types'

const baseline: Record<AreaStyle, number> = { City: 52, Suburban: 72, Forest: 22, Mountain: 40, Beach: 65 }
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const fade = (t: number) => t ** 3 * (t * (t * 6 - 15) + 10)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Seeded lattice value noise with quintic interpolation. Neighbours share weather patterns. */
function field(x: number, y: number, seed: number): number {
  const i = Math.floor(x), j = Math.floor(y)
  const at = (a: number, b: number) => buildingRandom(Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ seed)()
  const u = fade(x - i), v = fade(y - j)
  return mix(mix(at(i,j), at(i+1,j), u), mix(at(i,j+1), at(i+1,j+1), u), v)
}

export function lotCleanness(area: BuildingArea | undefined, street: StreetSegment, x: number, z: number, seed: number): number {
  if (area?.cleanness != null) return Math.round(100 * clamp(area.cleanness / 100))
  const style = area?.area ?? 'City'
  let activity = area?.activity ?? 'Auto'
  if (activity === 'Auto' && style === 'City') {
    const walk = street.sidewalk ?? 2.5, lanes = street.forward + street.backward
    if (walk <= 1 && lanes <= 2 && (street.speed ?? 50) <= 30) activity = 'Alley'
    else if (area?.use === 'Airport' || (walk >= 3 && lanes >= 4 && (street.speed ?? 50) <= 60)) activity = 'Center'
  }
  const local = field(x / 35, z / 35, seed)
  const base = activity === 'Alley' ? 18 : activity === 'Tourist' || activity === 'Center' ? 91 : baseline[style]
  // Suburban maintenance varies by block, with occasional neglected lots.
  const neglect = style === 'Suburban' && activity === 'Auto' ? 38 * fade(clamp((0.4-local)/0.3)) : 0
  return Math.round(100 * clamp((base + (local - 0.5) * 20 - neglect) / 100))
}

/** Called by authoring tools. Playing only expands the saved rectangles into a vertex buffer. */
export function bakeWeathering(mesh: BuildingMesh, cleanness: number): void {
  const dirt = clamp(1 - cleanness / 100), seed = mesh.seed ?? 1
  const random = buildingRandom(seed ^ 0x4facade)
  const decals: FacadeDecal[] = []
  mesh.weathering = { cleanness, decals }
  if (!dirt) return
  visitDecalReceivers(mesh, r => {
    const foot = r.edge === 'foot'
    const span = r.right - r.left, clearance = r.top - r.bottom
    const pieces = foot ? Math.ceil(span / 4) : 1
    for (let i = 0; i < pieces; i++) {
      const cell = span / pieces
      const weather = field(r.left / 4 + i + r.side * 39, r.top / 3, seed)
      const exposure = (foot ? 1 : 0.52) * (0.55 + weather * 0.8)
      if (random() > dirt * exposure) continue
      const width = Math.min(cell, (foot ? 4.5 : 1.6) * (0.35 + random()))
      const height = Math.min(clearance, (foot ? 0.4 : 1.3) * (0.5 + random()))
      if (width < 0.1 || height < 0.08) continue
      const left = r.left + i * cell + random() * (cell - width)
      const round = (n: number) => Math.round(n * 10000) / 10000
      decals.push({ side: r.side, left: round(left), bottom: round(foot ? r.bottom : r.top-height),
        width: round(width), height: round(height), offset: r.offset, mirror: random() < 0.5,
        tile: (foot ? 0 : 2) + Number(random() < 0.45),
        opacity: round(clamp(dirt * (0.5 + weather * 0.7 + random() * 0.15))) })
    }
  })
}
