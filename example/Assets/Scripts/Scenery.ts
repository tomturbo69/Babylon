import type { TransformNode } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { LAND, SEA } from './lib/layout'
import { Sound, type Loop } from './lib/sound'
import { G } from './lib/state'
import { Vector3 } from '@babylonjs/core'

/** The banner flies past the beach, turns out of sight and comes back: two straights and two half circles. */
const REACH = 620, TURN = 170, SPEED = 27, HEIGHT = 52, NEAR = -LAND - 35
const LAP = REACH * 4 + Math.PI * 2 * TURN
const SAIL_SPEED = 2.6, SAIL_RANGE = 130

interface Sail { node: TransformNode; x: number; z: number; course: number; phase: number }

/** Sailing boats, gulls and an aeroplane with an advertisement. Nobody can use them; they make the bay look inhabited. */
export default class Scenery extends Behaviour {
  private sails: Sail[] = []
  private flocks: { node: TransformNode; x: number; y: number; z: number; phase: number }[] = []
  private plane: TransformNode | null = null
  private prop: TransformNode | null = null
  private hum: Loop | null = null
  private flown = REACH * 0.4

  onStart() {
    this.sails = this.findByTag('sail').map(({ node }, k) => {
      // Those in the south sail along the beach, those in the east along the docks.
      const { x, z } = node.position
      return { node, x, z, course: z < -LAND ? Math.PI / 2 : 0, phase: k * 47 }
    })
    this.flocks = this.findByTag('gulls').map(({ node }, k) => ({ node, x: node.position.x, y: node.position.y, z: node.position.z, phase: k * 1.7 }))
    this.plane = this.find('Banner plane')?.node ?? null
    this.prop = this.plane?.getChildTransformNodes(false).find(n => n.name === 'Prop') ?? null
    if (this.prop) this.prop.rotationQuaternion = null
  }
  onDestroy() { this.hum?.stop() }

  onUpdate(dt: number) {
    const t = this.time.elapsed
    for (const s of this.sails) {
      // Back and forth, going about at both ends.
      const lap = SAIL_RANGE * 4, d = (t * SAIL_SPEED + s.phase) % lap, out = d < lap / 2, along = out ? d - SAIL_RANGE : SAIL_RANGE * 3 - d
      const toEnd = Math.min(d % (lap / 2), lap / 2 - d % (lap / 2)), swing = Math.max(0, 1 - toEnd / 9) * Math.PI / 2
      const before = d % (lap / 2) > lap / 4, yaw = s.course + (out ? 0 : Math.PI) + (before ? swing : -swing)
      s.node.position.set(s.x + Math.sin(s.course) * along, SEA + Math.sin(t * 0.8 + s.phase) * 0.12, s.z + Math.cos(s.course) * along)
      s.node.rotationQuaternion ??= s.node.rotation.toQuaternion()
      s.node.rotationQuaternion.copyFrom(new Vector3(Math.sin(t * 0.9 + s.phase) * 0.03, yaw, -0.13 + Math.sin(t * 0.7 + s.phase) * 0.04).toQuaternion())
    }
    for (const f of this.flocks) {
      const a = t * 0.035 + f.phase
      f.node.position.set(f.x + Math.cos(a) * 40, f.y + Math.sin(t * 0.21 + f.phase) * 3, f.z + Math.sin(a * 1.7) * 14)
      f.node.rotationQuaternion = null
      f.node.rotation.y = t * 0.42 + f.phase
    }
    this.fly(dt, t)
  }

  private fly(dt: number, t: number) {
    const { plane } = this
    if (!plane) return
    // Nobody pays for advertising in the dark or in the rain.
    const works = !!G.day && G.day.hour > 8 && G.day.hour < 19.5 && !(G.day.rain.strength > 0.3)
    const away = this.flown > REACH * 2
    if (works || !away) this.flown = (this.flown + SPEED * dt) % LAP
    plane.setEnabled(works || !away)
    let d = this.flown, x: number, z: number, yaw: number, bank = 0
    const bend = Math.PI * TURN
    if (d < REACH * 2) { x = d - REACH; z = NEAR; yaw = Math.PI / 2 }
    else if ((d -= REACH * 2) < bend) { const a = d / TURN; x = REACH + Math.sin(a) * TURN; z = NEAR - TURN + Math.cos(a) * TURN; yaw = Math.PI / 2 + a; bank = -0.3 }
    else if ((d -= bend) < REACH * 2) { x = REACH - d; z = NEAR - TURN * 2; yaw = Math.PI * 1.5 }
    else { const a = (d - REACH * 2) / TURN; x = -REACH - Math.sin(a) * TURN; z = NEAR - TURN - Math.cos(a) * TURN; yaw = Math.PI * 1.5 + a; bank = -0.3 }
    plane.position.set(x, HEIGHT + Math.sin(t * 0.5) * 1.2, z)
    plane.rotationQuaternion = null
    plane.rotation.set(0.02 + Math.sin(t * 0.6) * 0.012, yaw, bank + Math.sin(t * 0.8) * 0.03)
    if (this.prop) this.prop.rotation.z += dt * 40
    const near = plane.isEnabled() && G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, plane.position), 260) : 0
    if (near > 0 && !this.hum) this.hum = Sound.propeller()
    if (near <= 0 && this.hum) { this.hum.stop(); this.hum = null }
    this.hum?.set(0.35 * near, 1.0, 0)
  }
}
