import { describe, expect, it } from 'vitest'
import { completeStreets } from '../src/defaults'
import { buildStreets, type StreetShapes } from '../src/streets/build'
import { Lane, LaneLink, StreetGraph } from '../src/streets/lanes'
import { bridged, layStreets, measure } from '../src/streets/layout'
import { pathOf, splitHandles } from '../src/streets/path'
import { StreetTraffic } from '../src/streets/traffic'
import type { StreetNode, StreetsComponent, StreetSegment } from '../src/types'

const node = (id: string, x: number, z: number, y = 0.08, more: Partial<StreetNode> = {}): StreetNode => ({ id, position: { x, y, z }, ground: 0, ...more })
const street = (id: string, from: string, to: string, more: Partial<StreetSegment> = {}): StreetSegment => ({ id, from, to, curve: 'line', forward: 1, backward: 1, sidewalk: 2.5, ground: [0], ...more })
const net = (nodes: StreetNode[], segments: StreetSegment[]): StreetsComponent => completeStreets({ nodes, segments })
const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }

/** A small town: a grid with an avenue, a loop with curves, and a road that crosses above it all. */
function town(): StreetsComponent {
  const nodes: StreetNode[] = [], segments: StreetSegment[] = []
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) nodes.push(node(`${i}${j}`, i * 90, j * 80))
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    if (i < 3) segments.push(street(`h${i}${j}`, `${i}${j}`, `${i + 1}${j}`, j === 1 ? { forward: 2, backward: 2, median: 2, speed: 60 } : {}))
    if (j < 2) segments.push(street(`v${i}${j}`, `${i}${j}`, `${i}${j + 1}`))
  }
  nodes.push(node('w', -80, 40), node('e', 350, 40), node('ramp0', 45, -80), node('top', 45, 40, 8), node('ramp1', 45, 260))
  segments.push(street('b0', '00', 'w', { curve: 'curve', handles: [{ x: -80, z: 0 }] }), street('b1', 'w', '01', { curve: 'bezier', forward: 1, backward: 1, handles: [{ x: -80, z: 60 }, { x: -40, z: 80 }] }))
  segments.push(street('over0', 'ramp0', 'top', { sidewalk: 0 }), street('over1', 'top', 'ramp1', { sidewalk: 0 }), street('dead', '32', 'e'))
  return net(nodes, segments)
}
/** Height of the topmost surface looking down at a place, or null. */
function above(shapes: StreetShapes, x: number, z: number, surfaces: string[]): number | null {
  let best: number | null = null
  for (const { surface, shape: { positions: p, indices } } of shapes.parts) if (surfaces.includes(surface)) for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3]
    const d = (p[b + 2]! - p[c + 2]!) * (p[a]! - p[c]!) + (p[c]! - p[b]!) * (p[a + 2]! - p[c + 2]!)
    if (Math.abs(d) < 1e-9) continue
    const u = ((p[b + 2]! - p[c + 2]!) * (x - p[c]!) + (p[c]! - p[b]!) * (z - p[c + 2]!)) / d, v = ((p[c + 2]! - p[a + 2]!) * (x - p[c]!) + (p[a]! - p[c]!) * (z - p[c + 2]!)) / d
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue
    const y = u * p[a + 1]! + v * p[b + 1]! + (1 - u - v) * p[c + 1]!
    if (best === null || y > best) best = y
  }
  return best
}

describe('curves', () => {
  it('measures along the length and cuts without changing the shape', () => {
    const a = { x: 0, y: 0, z: 0 }, b = { x: 100, y: 0, z: 0 }
    expect(pathOf(street('l', 'a', 'b'), a, b).length).toBeCloseTo(100)
    for (const s of [street('c', 'a', 'b', { curve: 'curve', handles: [{ x: 50, z: 60 }] }), street('z', 'a', 'b', { curve: 'bezier', handles: [{ x: 0, z: 50 }, { x: 100, z: -50 }] })]) {
      const path = pathOf(s, a, b), t = path.param(path.length * 0.3), cut = splitHandles(s, a, b, t), m = { x: cut.point.x, y: 0, z: cut.point.z }
      const p = pathOf({ ...s, handles: cut.first }, a, m), q = pathOf({ ...s, handles: cut.second }, m, b)
      expect(p.length + q.length).toBeCloseTo(path.length, 0)
      expect(p.length).toBeCloseTo(path.length * 0.3, 0)
      const at = path.at(path.length * 0.6)
      expect(q.nearest(at.x, at.z).distance).toBeLessThan(0.05)
      expect(path.nearest(at.x, at.z).s).toBeCloseTo(path.length * 0.6, 0)
    }
  })
})

describe('layout', () => {
  it('tells junctions, bends and plain joints apart, and chooses who controls them', () => {
    const { nodes } = layStreets(town())
    expect(nodes.get('11')).toMatchObject({ kind: 'junction', control: 'lights' })
    expect(nodes.get('11')!.phases).toHaveLength(2)
    expect(nodes.get('10')).toMatchObject({ kind: 'junction', control: 'yield' })
    expect([...nodes.get('10')!.major].sort()).toEqual(['h00', 'h10'])
    expect(nodes.get('top')!.kind).toBe('through')
    expect(nodes.get('e')!.kind).toBe('end')
    expect(nodes.get('30')!.kind).toBe('bend')
  })
  it('stands on pillars only where there is enough air below', () => {
    expect(bridged([0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0], 5, 2.5)).toEqual([false, false, false, true, true, true, true, true, false, false, false])
    // Neither a single step of deck nor a single step of ground.
    expect(bridged([0, 0, 3, 0, 0], 2, 2.5)).toEqual([false, false, false, false, false])
    expect(bridged([5, 5, 5, 1, 5, 5, 5], 2, 2.5)).toEqual([true, true, true, true, true, true, true])
    const layout = layStreets(town()), m = measure(layout, 'over0')
    expect(m.maxGap).toBeCloseTo(8, 0)
    expect(m.bridge).toBeGreaterThan(50)
    expect(measure(layout, 'h00').bridge).toBe(0)
  })
})

describe('surface', () => {
  const def = town(), layout = layStreets(def), shapes = buildStreets(layout)
  it('has no holes in streets and junctions', () => {
    const holes: string[] = []
    for (const l of layout.segments.values()) for (let s = 0.4; s < l.path.length; s += 2.3) {
      const p = l.path.at(s), y = above(shapes, p.x + 0.71 * p.tz, p.z - 0.71 * p.tx, ['asphalt', 'marking', 'sidewalk'])
      if (y === null) holes.push(`${l.segment.id} ${s.toFixed(1)}`)
    }
    expect(holes).toEqual([])
  })
  it('turns every face outwards and has finite numbers', () => {
    for (const { shape: { positions: p, normals: n, indices: ix, uvs } } of [...shapes.parts, ...shapes.lamps]) {
      expect(p.every(Number.isFinite) && n.every(Number.isFinite) && uvs.every(Number.isFinite)).toBe(true)
      for (let i = 0; i < ix.length; i += 3) {
        const [a, b, c] = [ix[i]! * 3, ix[i + 1]! * 3, ix[i + 2]! * 3], u = [0, 1, 2].map(k => p[a + k]! - p[b + k]!), v = [0, 1, 2].map(k => p[c + k]! - p[b + k]!)
        const f = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]
        if (Math.hypot(...f) > 1e-5) expect(f[0]! * n[a]! + f[1]! * n[a + 1]! + f[2]! * n[a + 2]!, [a, b, c].map(k => p.slice(k, k + 3).map(v => v.toFixed(2)).join(' ')).join(' | ') + ' n ' + n.slice(a, a + 3)).toBeGreaterThan(0)
      }
    }
  })
  it('keeps pillars off the streets below', () => {
    expect(shapes.pillars.length).toBeGreaterThan(4)
    for (const [x, , z] of shapes.pillars) for (const id of ['h00', 'h01', 'h02']) expect(layout.segments.get(id)!.path.nearest(x, z).distance).toBeGreaterThan(5)
  })
  it('gives each phase of a junction with lights its lamps', () => {
    expect(shapes.lamps.filter(l => l.node === '11').map(l => `${l.phase} ${l.color}`).sort()).toEqual(['0 amber', '0 green', '0 red', '1 amber', '1 green', '1 red'])
  })
})

describe('lanes', () => {
  const graph = new StreetGraph(town())
  it('run on the right and lead on', () => {
    const forward = graph.lanes.find(l => l.segment === 'h00' && l.forward)!, back = graph.lanes.find(l => l.segment === 'h00' && !l.forward)!
    expect(forward.at(5).z).toBeCloseTo(-1.75)
    expect(back.at(5).z).toBeCloseTo(1.75)
    for (const l of graph.lanes) expect(l.links.length).toBeGreaterThan(0)
    for (const l of graph.links) { const a = l.at(l.length), b = l.to.at(0); expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.3) }
  })
  it('never show green to two crossing ways', () => {
    for (let t = 0; t < 40; t += 0.5) for (const a of graph.links) if (graph.signalFor(a, t) === 'green') for (const b of a.conflicts.keys()) {
      // Only a left turn may have to wait for oncoming cars although both have green, and lanes may join.
      if (a.to !== b.to && graph.signalFor(b, t) === 'green') expect([a.turn, b.turn]).toContain('left')
    }
  })
  it('finds ways', () => {
    const from = graph.lanes.find(l => l.segment === 'b1' && l.forward)!, to = graph.lanes.find(l => l.segment === 'dead' && l.forward)!, way = graph.route(from, to)!
    expect(way.length).toBeGreaterThan(3)
    expect(way[way.length - 1]!.to).toBe(to)
  })
})

describe('traffic', () => {
  it('obeys the rules for minutes without a crash or a jam', () => {
    for (const seed of [3, 11, 29]) {
      const graph = new StreetGraph(town()), traffic = new StreetTraffic(graph, seeded(seed)), driven = new Map<object, number>()
      for (let i = 0; i < 34; i++) expect(traffic.spawn()).not.toBeNull()
      const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, stuck = new Map<object, number>()
      let crashes = 0, red = 0, fast = 0, rolled = 0
      for (let t = 0; t < 300; t += 0.05) {
        const before = traffic.cars.map(c => ({ on: c.on, s: c.s, v: c.v }))
        traffic.step(0.05)
        const poses = traffic.cars.map(c => ({ ...c.pose(pose) }))
        traffic.cars.forEach((c, i) => {
          const b = before[i]!
          driven.set(c, (driven.get(c) ?? 0) + c.v * 0.05)
          stuck.set(c, c.v < 0.1 ? (stuck.get(c) ?? 0) + 0.05 : 0)
          expect(stuck.get(c)!, `seed ${seed}, ${t.toFixed(0)} s: ${where(c)}`).toBeLessThan(110)
          if (b.on instanceof Lane && c.on instanceof LaneLink) { if (graph.mustStop(c.on) && !c.pass) rolled++ }
          const toLine = (on: unknown, s: number) => (on instanceof Lane ? on.length - on.stopLine - s - c.length / 2 : -1)
          if (c.next && c.on === b.on && toLine(b.on, b.s) > 0 && toLine(c.on, c.s) <= 0 && c.v > 1.5 && graph.signalFor(c.next, traffic.time) === 'red') red++
          fast = Math.max(fast, c.v - c.on.speed * 1.08)
          for (let j = 0; j < i; j++) if (Math.hypot(poses[i]!.x - poses[j]!.x, poses[i]!.z - poses[j]!.z) < 6 && Math.abs(poses[i]!.y - poses[j]!.y) < 2 && overlap(poses[i]!, poses[j]!, 4.4, 1.7)) crashes++
        })
      }
      expect({ seed, crashes, red, rolled }).toEqual({ seed, crashes: 0, red: 0, rolled: 0 })
      expect(fast).toBeLessThan(2)
      for (const d of driven.values()) expect(d).toBeGreaterThan(300)
    }
  }, 60000)
  it('stops for someone on the road and drives on afterwards', () => {
    const graph = new StreetGraph(net([node('a', 0, 0), node('b', 300, 0)], [street('s', 'a', 'b')])), traffic = new StreetTraffic(graph, seeded(1)), lane = graph.lanes.find(l => l.forward)!
    const car = traffic.spawn({ lane, s: 5 })!, p = lane.at(120)
    traffic.obstacles = [{ x: p.x, y: 0, z: p.z, radius: 0.4 }]
    for (let i = 0; i < 600; i++) traffic.step(0.05)
    expect(car.v).toBeLessThan(0.05)
    expect(car.front).toBeLessThan(119.7)
    expect(car.front).toBeGreaterThan(112)
    traffic.obstacles = []
    for (let i = 0; i < 100; i++) traffic.step(0.05)
    expect(car.v).toBeGreaterThan(8)
  })
  it('overtakes slow cars on a street with several lanes and slows for bends', () => {
    const graph = new StreetGraph(net([node('a', 0, 0), node('b', 900, 0)], [street('s', 'a', 'b', { forward: 2, speed: 90 })])), traffic = new StreetTraffic(graph, seeded(5)), lane = graph.lanes.find(l => l.forward && l.index === 1)!
    const slow = traffic.spawn({ lane, s: 60 })!, quick = traffic.spawn({ lane, s: 10 })!
    slow.temper = 0.3; quick.temper = 1
    for (let i = 0; i < 700; i++) traffic.step(0.05)
    expect(quick.s).toBeGreaterThan(slow.s + 10)
    const bend = new StreetGraph(net([node('a', 0, 0), node('b', 60, 60)], [street('s', 'a', 'b', { curve: 'curve', handles: [{ x: 60, z: 0 }], speed: 90 })])).lanes[0]!
    expect(Math.min(...Array.from({ length: 40 }, (_, i) => bend.speedAt((bend.length * i) / 40)))).toBeLessThan(12)
  })
})
function where(c: { on: unknown; s: number; next: LaneLink | null; pass: unknown }): string {
  return (c.on instanceof Lane ? `lane ${c.on.segment}/${c.on.index} ${c.s.toFixed(1)} of ${c.on.length.toFixed(1)}` : `link at ${(c.on as LaneLink).node} ${c.s.toFixed(1)}`) + ` next ${c.next?.node} ${c.next?.turn} pass ${!!c.pass}`
}
interface P { x: number; z: number; yaw: number }
function overlap(a: P, b: P, length: number, width: number): boolean {
  for (const yaw of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    const ax = Math.sin(yaw), az = Math.cos(yaw), reach = (p: P) => Math.abs(Math.cos(p.yaw - yaw)) * length / 2 + Math.abs(Math.sin(p.yaw - yaw)) * width / 2
    if (Math.abs((a.x - b.x) * ax + (a.z - b.z) * az) > reach(a) + reach(b)) return false
  }
  return true
}
