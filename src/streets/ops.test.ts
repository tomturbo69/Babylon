import { describe, expect, it } from 'vitest'
import { defaultStreets } from '@studio/runtime/defaults'
import { layStreets, measure } from '@studio/runtime/streets/layout'
import { buildStreets } from '@studio/runtime/streets/build'
import { buildingRandom } from '@studio/runtime/streets/buildings'
import { pathOf } from '@studio/runtime/streets/path'
import { generateBuildings } from './generate'
import { addStreet, alignOpposite, armsOf, copyStreets, drape, followGround, measureGround, mergeNodes, moveNode, nodeOf, removeNode, removeSegments, reverse, segmentOf, setCurve, setHandle, splitSegment, STYLES } from './ops'

const street = STYLES[0]!.style, avenue = STYLES[1]!.style
const p = (x: number, z: number, y = 0.08) => ({ x, y, z })
const lengthOf = (d: ReturnType<typeof defaultStreets>, id: string) => { const s = segmentOf(d, id)!; return pathOf(s, nodeOf(d, s.from)!.position, nodeOf(d, s.to)!.position).length }

describe('street operations', () => {
  it('makes a junction where streets cross, and a bridge where one is higher', () => {
    const d = defaultStreets()
    addStreet(d, [p(-100, 0), p(100, 0)], 'line', avenue)
    const crossing = addStreet(d, [p(0, -100), p(0, 100)], 'line', street)
    expect(crossing.junctions).toHaveLength(1)
    expect(crossing.segments).toHaveLength(2)
    expect(armsOf(d, crossing.junctions[0]!)).toHaveLength(4)
    expect(nodeOf(d, crossing.junctions[0]!)!.position).toEqual(p(0, 0))
    const over = addStreet(d, [p(50, -100, 8), p(50, 100, 8)], 'line', street)
    expect(over).toMatchObject({ junctions: [] })
    expect(d.segments).toHaveLength(5)
    measureGround(d, () => 0)
    expect(measure(layStreets(d), over.segments[0]!).bridge).toBeCloseTo(200, -1)
  })
  it('crosses several streets at once and runs smoothly through many points', () => {
    const d = defaultStreets()
    for (const x of [-60, 0, 60]) addStreet(d, [p(x, -80), p(x, 80)], 'line', street)
    const s = addStreet(d, [p(-120, 20), p(-30, -20), p(30, 25), p(120, 0)], 'bezier', street)
    expect(s.junctions).toHaveLength(3)
    expect([...layStreets(d).nodes.values()].filter(n => n.kind === 'junction')).toHaveLength(3)
    expect(d.segments).toHaveLength(12)
  })
  it('connects ends to nodes and to the middle of streets', () => {
    const d = defaultStreets()
    const [a] = addStreet(d, [p(0, 0), p(100, 0)], 'line', street).segments
    const t = addStreet(d, [p(50, 2), p(50, 60)], 'line', street), again = addStreet(d, [p(102, 1), p(150, 40)], 'line', street)
    expect(armsOf(d, t.nodes[0]!)).toHaveLength(3)
    expect(armsOf(d, again.nodes[0]!)).toHaveLength(2)
    expect(lengthOf(d, a!)).toBeCloseTo(50)
  })
  it('switches between lines, curves and beziers', () => {
    const d = defaultStreets(), [id] = addStreet(d, [p(0, 0), p(90, 0)], 'line', street).segments as [string]
    setCurve(d, id, 'curve')
    expect(segmentOf(d, id)!.handles).toHaveLength(1)
    const bent = lengthOf(d, id)
    expect(bent).toBeGreaterThan(91)
    setCurve(d, id, 'bezier')
    expect(segmentOf(d, id)!.handles).toHaveLength(2)
    expect(lengthOf(d, id)).toBeCloseTo(bent, 1)
    setCurve(d, id, 'line')
    expect(segmentOf(d, id)!.handles).toBeUndefined()
    expect(lengthOf(d, id)).toBeCloseTo(90)
  })
  it('keeps a street the same when it is cut, and whole when the cut is removed', () => {
    const d = defaultStreets(), [id] = addStreet(d, [p(0, 0), p(90, 30)], 'bezier', street, { handles: [{ x: 40, z: 0 }, { x: 60, z: 30 }] }).segments as [string], before = lengthOf(d, id)
    const node = splitSegment(d, id, before * 0.4)
    expect(d.segments).toHaveLength(2)
    expect(lengthOf(d, id) + lengthOf(d, d.segments[1]!.id)).toBeCloseTo(before, 1)
    removeNode(d, node)
    expect(d.segments).toHaveLength(1)
    expect(lengthOf(d, d.segments[0]!.id)).toBeCloseTo(before, 0)
  })
  it('moves nodes with their bends, keeps beziers smooth and merges ends', () => {
    const d = defaultStreets(), s = addStreet(d, [p(0, 0), p(50, 0), p(100, 0)], 'bezier', street), [a, b] = s.segments as [string, string], mid = s.nodes[1]!
    moveNode(d, mid, p(50, 20))
    expect(segmentOf(d, a)!.handles![1]!.z).toBeCloseTo(20)
    setHandle(d, a, 1, { x: 40, z: 10 }); alignOpposite(d, a, 1)
    const h = segmentOf(d, b)!.handles![0]!
    expect((h.z - 20) / (h.x - 50)).toBeCloseTo(1)
    const loose = addStreet(d, [p(200, 0), p(260, 0)], 'line', street)
    mergeNodes(d, loose.nodes[0]!, s.nodes[2]!)
    expect(armsOf(d, s.nodes[2]!)).toHaveLength(2)
    const f = segmentOf(d, a)!, from = f.from
    reverse(d, a)
    expect(segmentOf(d, a)!.to).toBe(from)
    removeSegments(d, d.segments.map(x => x.id))
    expect(d.nodes).toEqual([])
  })
  it('follows hills and notices the distance to the ground', () => {
    const d = defaultStreets(), hill = (x: number) => 10 * Math.exp(-(((x - 100) / 30) ** 2)), s = addStreet(d, [p(0, 0), p(100, 0), p(200, 0)], 'line', street)
    drape(d, s.nodes, x => hill(x))
    expect(nodeOf(d, s.nodes[1]!)!.position.y).toBeCloseTo(10.08)
    expect(measureGround(d, x => hill(x))).toBe(true)
    expect(measureGround(d, x => hill(x))).toBe(false)
    expect(segmentOf(d, s.segments[0]!)!.ground!.length).toBe(26)
    expect(copyStreets(d)).toEqual(d)
  })
})

it('follows hills on the ground, but not where it was lifted', () => {
  const hill = (x: number, z: number) => 14 * Math.exp(-(((x - 150) / 60) ** 2)) + z * 0.03, d = defaultStreets()
  const { segments: [id] } = addStreet(d, [p(0, 0), p(300, 0)], 'line', street), over = addStreet(d, [p(0, 100, 30), p(300, 100, 30)], 'line', street)
  const added = followGround(d, d.segments.map(s => s.id), hill)
  expect(added.length).toBeGreaterThan(2); expect(added.length).toBeLessThan(16)
  measureGround(d, hill)
  expect(d.segments.filter(s => over.segments.includes(s.id))).toHaveLength(1)
  for (const s of d.segments) if (!over.segments.includes(s.id)) { const m = measure(layStreets(d), s.id); expect(m.minGap).toBeGreaterThan(-0.02); expect(m.maxGap).toBeLessThan(2.2); expect(m.grade).toBeLessThan(28) }
  expect(id).toBeTruthy()
  expect(followGround(d, d.segments.map(s => s.id), hill)).toEqual([])
})

it('spans a river with a bridge instead of going down into it', () => {
  const river = (x: number) => -8 * Math.max(0, 1 - Math.max(0, Math.abs(x - 100) - 15) / 15), d = defaultStreets(), { segments } = addStreet(d, [p(0, 0), p(200, 0)], 'line', street)
  expect(followGround(d, segments, river)).toEqual([])
  measureGround(d, river)
  expect(measure(layStreets(d), segments[0]!).grade).toBeCloseTo(0); expect(measure(layStreets(d), segments[0]!).bridge).toBeGreaterThan(35)
})

describe('building generator', () => {
  const d = defaultStreets()
  addStreet(d, [p(-150, 0), p(150, 0)], 'line', avenue); addStreet(d, [p(0, -120), p(0, 120)], 'line', street); addStreet(d, [p(60, 0), p(110, 90)], 'curve', street, { handles: [{ x: 60, z: 70 }] })
  addStreet(d, [p(-80, -120, 9), p(-80, 120, 9)], 'line', street)
  measureGround(d, () => 0)
  it('lines the streets without touching them, each other, or bridges', () => {
    const made = generateBuildings(d, { probe: () => 0 }), layout = layStreets(d)
    expect(made.length).toBeGreaterThan(25)
    for (const e of made) {
      const { x, z } = e.transform.position, m = e.components.mesh!
      if (m.kind !== 'building') throw new Error('not a building')
      const half = Math.min(m.width, m.depth) / 2
      for (const l of layout.segments.values()) expect(l.path.nearest(x, z).distance).toBeGreaterThan(l.section.right + l.section.walk + half - 0.1)
      for (const o of made) if (o !== e && o.components.mesh?.kind === 'building') expect(Math.hypot(o.transform.position.x - x, o.transform.position.z - z)).toBeGreaterThan(half + Math.min(o.components.mesh.width, o.components.mesh.depth) / 2)
    }
    expect(generateBuildings(d).map(e => e.transform)).toEqual(generateBuildings(d).map(e => e.transform))
  })
  it('respects zones', () => {
    const e = copyStreets(d)
    for (const s of e.segments) s.zone = 'none'
    e.segments[0]!.zone = 'house'
    const made = generateBuildings(e)
    expect(made.length).toBeGreaterThan(3)
    expect(made.every(x => x.components.mesh?.kind === 'building' && x.components.mesh.style === 'house' && x.components.mesh.floors <= 2)).toBe(true)
  })
})

it('builds geometry for any network, however odd', () => {
  const random = buildingRandom(11), r = (n: number) => (random() - 0.5) * n
  for (let round = 0; round < 40; round++) {
    const d = defaultStreets()
    for (let i = 0; i < 7; i++) {
      const lift = random() < 0.3 ? 7 : 0, points = Array.from({ length: 2 + Math.floor(random() * 3) }, () => p(r(260), r(260), 0.08 + lift))
      addStreet(d, points, (['line', 'curve', 'bezier'] as const)[Math.floor(random() * 3)]!, STYLES[Math.floor(random() * STYLES.length)]!.style)
    }
    measureGround(d, () => 0)
    const { parts } = buildStreets(layStreets(d))
    for (const { shape } of parts) expect(shape.positions.every(Number.isFinite), `network ${round}`).toBe(true)
  }
})

it('climbs a hill to a junction no steeper than the hill allows', () => {
  const d = defaultStreets(), hill = (x: number, z: number) => 14 * Math.exp(-((x - 200) ** 2 + z ** 2) / 9000)
  for (const points of [[p(200, -150, hill(200, -150)), p(200, 150, hill(200, 150))], [p(-50, 0, hill(-50, 0)), p(200, 0, hill(200, 0))]]) followGround(d, addStreet(d, points, 'line', STYLES.find(s => s.id === 'country')!.style).segments, hill)
  const layout = layStreets(d)
  expect([...layout.nodes.values()].some(n => n.kind === 'junction')).toBe(true)
  // The hill itself reaches 13 %.
  for (const s of d.segments) expect(measure(layout, s.id).grade, s.id).toBeLessThan(22)
})

it('uses the last painted area for overlapping street frontage', () => {
  const def = defaultStreets()
  addStreet(def, [p(0, 0), p(160, 0)], 'line', street)
  def.areas = [
    { center: p(80, 0), radius: 200, area: 'Forest', use: 'Neighborhood', floors: 1, depth: 8 },
    { center: p(80, 0), radius: 40, area: 'City', use: 'Police Station', floors: 3, depth: 18 },
  ]
  const meshes = generateBuildings(def).map(e => e.components.mesh)
  expect(meshes.some(m => m?.kind === 'building' && m.style === 'office' && m.floors === 3)).toBe(true)
  expect(meshes.some(m => m?.kind === 'building' && m.style === 'house' && m.floors === 1)).toBe(true)
})
