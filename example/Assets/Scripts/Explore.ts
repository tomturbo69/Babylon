import { Color3, Mesh, MeshBuilder, PBRMaterial, Vector3, VertexBuffer, type InstancedMesh } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import type { Blip } from './Hud'
import type Vehicle from './Vehicle'
import { AIRFIELD, HALF, LAND } from './lib/layout'
import { Sound } from './lib/sound'
import { G } from './lib/state'
import { cast, flatDistance } from './lib/util'

const SAVE = 'neon-bay-tapes'
const EACH = 250, ALL = 10000
/** x and z of every tape. Those marked with a 1 lie on a roof. */
export const TAPES: readonly (readonly [x: number, z: number, roof?: 1])[] = [
  // Gardens
  [-270, -180], [-270, 0], [-270, 180], [-90, 270], [0, 270], [180, 270],
  // Parks, alleys and the spaces between the towers
  [12, -12], [-14, -170], [-180, 90], [-180, 180], [90, 180], [180, 90], [180, -90], [-90, 0], [90, 0], [0, 90],
  // The shore, the jetties and the corners of the island
  [24, -LAND - 31], [-255, -HALF - 40], [LAND - 5, -LAND + 5], [LAND - 5, LAND - 5], [-LAND + 6, LAND - 5],
  // Docks
  [270, 90], [270, -180],
  // Airfield and fort
  [AIRFIELD.x + 88, -70], [AIRFIELD.runway, -325], [AIRFIELD.x + 62, 268],
  // Only from the air
  [AIRFIELD.x + 92, 24, 1], [-73, 17, 1], [107, -73, 1], [17, 107, 1],
]

const from = new Vector3(), to = new Vector3()

/** Rewards for looking around: thirty lost mixtapes and money for long jumps. */
export default class Explore extends Behaviour {
  blips: Blip[] = []
  found = new Set<number>()
  private readonly tapes = new Map<number, InstancedMesh>()
  private master: Mesh | null = null
  private air = 0
  private readonly start = new Vector3()
  private peak = 0
  private jumper: Vehicle | null = null

  onStart() {
    G.explore = this
    try {
      const list = JSON.parse(localStorage.getItem(SAVE) ?? '[]') as unknown
      if (Array.isArray(list)) for (const k of list) if (Number.isInteger(k) && k >= 0 && k < TAPES.length) this.found.add(k as number)
    } catch { /* A damaged or forbidden store means that nothing was found. */ }
    this.master = this.cassette()
  }
  onDestroy() { if (G.explore === this) G.explore = null }
  /** All tapes back in their places. */
  reset() { this.found.clear(); try { localStorage.removeItem(SAVE) } catch { /* See above. */ } }

  private cassette(): Mesh {
    const part = (w: number, h: number, d: number, x: number, y: number, color: string) => {
      const m = MeshBuilder.CreateBox('tape', { width: w, height: h, depth: d }, this.scene), c = Color3.FromHexString(color).toLinearSpace()
      m.position.set(x, y, 0)
      m.setVerticesData(VertexBuffer.ColorKind, Array.from({ length: m.getTotalVertices() }, () => [c.r, c.g, c.b, 1]).flat())
      return m
    }
    const parts = [
      part(0.62, 0.4, 0.09, 0, 0, '#1b1c20'), part(0.54, 0.24, 0.1, 0, 0.04, '#f4efe0'), part(0.54, 0.05, 0.104, 0, 0.12, '#ff3d9a'), part(0.54, 0.05, 0.104, 0, 0.065, '#2de2ff'),
      part(0.3, 0.09, 0.106, 0, -0.01, '#2a2c33'), part(0.06, 0.06, 0.11, -0.09, -0.01, '#ffffff'), part(0.06, 0.06, 0.11, 0.09, -0.01, '#ffffff'), part(0.36, 0.07, 0.12, 0, -0.165, '#33353c'),
    ]
    const mesh = Mesh.MergeMeshes(parts, true)!, m = new PBRMaterial('tape', this.scene)
    m.metallic = 0
    m.roughness = 0.4
    m.emissiveColor = new Color3(0.16, 0.12, 0.18)
    mesh.name = 'Mixtape'
    mesh.material = m
    mesh.isPickable = false
    mesh.isVisible = false
    return mesh
  }

  onUpdate(dt: number) {
    const player = G.player
    if (!player || !this.master || dt <= 0) return
    const at = player.position, t = this.time.elapsed
    this.blips = []
    TAPES.forEach(([x, z, roof], k) => {
      let mesh = this.tapes.get(k)
      const d = Math.hypot(at.x - x, at.z - z), wanted = d < 110 && !this.found.has(k)
      if (!wanted) { if (mesh) { mesh.dispose(); this.tapes.delete(k) } return }
      if (!mesh) {
        // Whatever stands there now decides about the height.
        const hit = cast(this.scene, from.set(x, roof ? 170 : 2.7, z), to.set(x, -4, z))
        mesh = this.master!.createInstance('Mixtape')
        mesh.isPickable = false
        mesh.metadata = { y: (hit ? hit.point.y : 0) + 0.75 }
        this.tapes.set(k, mesh)
      }
      const y = (mesh.metadata as { y: number }).y
      mesh.position.set(x, y + Math.sin(t * 2 + k) * 0.08, z)
      mesh.rotation.y = t * 1.8 + k
      if (d < 55 && Math.abs(at.y - y) < 25) this.blips.push({ x, z, color: '#ffffff', big: false })
      if (player.state === 'alive' && d < (player.car ? 2.6 : 1.4) && Math.abs(at.y + 0.6 - y) < 2.2) this.take(k)
    })
    this.jumps(dt)
  }

  private take(k: number) {
    this.found.add(k)
    try { localStorage.setItem(SAVE, JSON.stringify([...this.found])) } catch { /* Private windows may refuse. */ }
    const n = this.found.size, all = n === TAPES.length
    G.player!.pay(all ? EACH + ALL : EACH)
    if (all) { Sound.passed(); G.hud?.big('ALL MIXTAPES FOUND', '#8dffb0', 6, `+$${(EACH + ALL).toLocaleString('en-US')}`) }
    else { Sound.pickup(); G.hud?.toast(`Mixtape ${n} of ${TAPES.length}  +$${EACH}`) }
  }

  /** A jump counts when the car lands on its wheels, far enough from where it took off. */
  private jumps(dt: number) {
    const car = G.player!.car
    if (car !== this.jumper || !car || car.spec.mode !== 'car' || car.wrecked) { this.jumper = car ?? null; this.air = 0; return }
    const p = car.node.position
    if (car.grounded === 0) {
      if (this.air === 0) { this.start.copyFrom(p); this.peak = p.y }
      this.air += dt
      this.peak = Math.max(this.peak, p.y)
      return
    }
    if (this.air === 0 || car.grounded < 2) return
    const far = flatDistance(p, this.start), { air } = this
    this.air = 0
    if (air < 0.8 || far < 18 || this.peak - Math.min(p.y, this.start.y) < 1.2) return
    const pay = Math.min(1000, Math.round(far * 5 / 10) * 10)
    G.player!.pay(pay)
    Sound.pickup()
    G.hud?.big('STUNT JUMP', '#2de2ff', 2.5, `${Math.round(far)} m, ${air.toFixed(1)} s in the air  +$${pay}`)
  }
}
