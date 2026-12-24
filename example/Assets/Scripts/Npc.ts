import { Vector3 } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity } from '@studio/runtime'
import { HumanRig } from './lib/human'
import { BLOCKS, CURB, WALK, blockCenter } from './lib/layout'
import { FEMALE, type Part } from './lib/people'
import { Sound } from './lib/sound'
import { G, type Attacker, type Target } from './lib/state'
import { angleDelta, cast, clamp, damp, flatDistance, inCity, personBody, pick, rand } from './lib/util'
import { WEAPONS, type WeaponId } from './lib/weapons'
import type Vehicle from './Vehicle'

export type Role = 'citizen' | 'cop' | 'gang'
const velocity = new Vector3(), a = new Vector3(), b = new Vector3(), muzzle = new Vector3(), aim = new Vector3()
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const

/** Everyone who is not the hero: strollers, police officers and gang members. Traffic, Wanted and Missions place them. */
export default class Npc extends Behaviour implements Target {
  /** Which of the people this is, from the prefab. */
  look = 'Polo'
  /** What this person was hired to play. */
  part: Part = 'citizen'
  role: Role = 'citizen'
  health = 100
  /** Knocked out or dead. */
  down = false
  /** Free to be placed again. */
  idle = true
  /** Set by missions, which then count this one. */
  onDown: (() => void) | null = null
  /** Attacks the hero on sight. Officers always do while the hero is wanted. */
  hostile = false
  /** The car this officer goes back to. */
  car: Vehicle | null = null
  /** Seconds since going down. */
  downTime = 0
  readonly bleeds = true

  private rig!: HumanRig
  private block: [number, number] = [0, 0]
  private corner = 0
  private way = 1
  private readonly goal = new Vector3()
  private pace = 1.4
  private fear = 0
  private readonly threat = new Vector3()
  private weapon: WeaponId = 'fists'
  private cooldown = 0
  private burst = 0
  private glance = 0
  private talk = 0
  private sees = false
  private detour = 0
  private detourSide = 1
  private strafe = 0
  private aiming = false
  private grounded = true

  onStart() {
    this.rig = new HumanRig(this.entity, FEMALE.has(this.look))
    G.npcs.add(this)
    G.targets.set(this.entity.id, this)
    this.entity.enabled = false
  }
  onDestroy() { G.npcs.delete(this); G.targets.delete(this.entity.id) }

  /** Puts this person into the world. */
  spawn(role: Role, x: number, y: number, z: number, weapon: WeaponId = 'fists') {
    this.role = role
    this.health = role === 'gang' ? 110 : role === 'cop' ? 100 : 60
    this.down = this.idle = this.hostile = false
    this.onDown = null
    this.car = null
    this.fear = this.downTime = this.cooldown = this.burst = this.detour = 0
    this.pace = rand(1.1, 1.8)
    this.weapon = weapon
    this.node.position.set(x, y, z)
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.entity.enabled = true
    if (this.body) personBody(this.body, this.scene, true)
    this.rig.hold(weapon)
    this.rig.visible = true
    this.rig.yaw = rand(-3, 3)
  }
  /** A stroller somewhere on the pavement around a block. */
  stroll(i: number, j: number) {
    this.block = [i, j]
    this.corner = Math.floor(rand(0, 4))
    this.way = pick([-1, 1])
    const from = CORNERS[this.corner]!, to = CORNERS[(this.corner + this.way + 4) % 4]!, t = Math.random(), w = WALK + rand(-0.9, 1.1)
    this.corner = (this.corner + this.way + 4) % 4
    this.spawn('citizen', blockCenter(i) + (from[0] + (to[0] - from[0]) * t) * w, CURB + 0.05, blockCenter(j) + (from[1] + (to[1] - from[1]) * t) * w)
    this.aimAtCorner()
  }
  private aimAtCorner() {
    const c = CORNERS[this.corner]!, w = WALK + rand(-0.9, 1.1)
    this.goal.set(blockCenter(this.block[0]) + c[0] * w, 0, blockCenter(this.block[1]) + c[1] * w)
  }
  statue() { return this.rig.statue() }
  turnTo(yaw: number) { this.rig.yaw = yaw }
  async arm() { this.rig.equip(await this.instantiate('Assets/Prefabs/Guns.prefab.json', { x: 0, y: -20, z: 0 })) }
  remove() { this.idle = true; this.rig.visible = false; this.onDown = null; this.car = null; this.entity.enabled = false }
  scare(at: Vector3, seconds = 9) { if (this.role === 'citizen') { this.fear = Math.max(this.fear, seconds * rand(0.7, 1.3)); this.threat.copyFrom(at) } }

  onFixedUpdate(dt: number) {
    const { body } = this
    if (!body || this.down) return
    const p = this.node.position
    body.getLinearVelocityToRef(velocity)
    this.grounded = Math.abs(velocity.y) < 2.5
    velocity.x = damp(velocity.x, this.wish.x, 9, dt)
    velocity.z = damp(velocity.z, this.wish.z, 9, dt)
    body.setLinearVelocity(velocity)
    G.game?.pushOut(p, 0.35)
  }
  private readonly wish = new Vector3()

  onUpdate(dt: number) {
    if (dt <= 0) return
    if (this.down) {
      this.downTime += dt
      if (this.downTime < 3) this.rig.updateLimp(dt)
      return
    }
    const player = G.player
    this.wish.set(0, 0, 0)
    this.aiming = false
    if (this.node.position.y < -1.5) { this.remove(); return }
    if (player && (this.role === 'cop' ? (G.wanted?.stars ?? 0) > 0 : this.hostile) && player.state === 'alive') this.fight(dt, player.position)
    else if (this.role === 'cop' && this.car && !this.car.wrecked) this.walkTo(this.car.node.position, 4, dt)
    else if (this.fear > 0) {
      this.fear -= dt
      const p = this.node.position
      a.set(p.x * 2 - this.threat.x, p.y, p.z * 2 - this.threat.z)
      this.walkTo(a, 5.6, dt)
    } else if (this.role === 'citizen') this.wander(dt)
    const speed = Math.hypot(velocityOf(this).x, velocityOf(this).z)
    this.rig.update(dt, { speed: Math.min(speed, Math.hypot(this.wish.x, this.wish.z) + 0.5), grounded: this.grounded, aiming: this.aiming, pitch: this.aiming && player ? Math.atan2(player.position.y - this.node.position.y, flatDistance(player.position, this.node.position)) : 0 })
  }

  private wander(dt: number) {
    const p = this.node.position
    if (flatDistance(p, this.goal) < 1.2) {
      const [i, j] = this.block, c = CORNERS[this.corner]!
      // Now and then cross the street to the neighbouring block.
      const across = Math.random() < 0.3 ? pick([[c[0], 0], [0, c[1]]] as const) : null
      if (across && i + across[0] >= 0 && i + across[0] < BLOCKS && j + across[1] >= 0 && j + across[1] < BLOCKS) {
        this.block = [i + across[0], j + across[1]]
        this.corner = CORNERS.findIndex(k => (across[0] ? k[0] === -c[0] && k[1] === c[1] : k[0] === c[0] && k[1] === -c[1]))
      } else this.corner = (this.corner + this.way + 4) % 4
      this.aimAtCorner()
    }
    this.walkTo(this.goal, this.pace, dt)
  }
  /** Heads for a point and slides around walls that are in the way. */
  private walkTo(to: { x: number; z: number }, speed: number, dt: number) {
    const p = this.node.position
    let yaw = Math.atan2(to.x - p.x, to.z - p.z)
    if ((this.glance -= dt) < 0) {
      this.glance = rand(0.25, 0.45)
      const free = (turn: number) => !cast(this.scene, a.set(p.x, p.y + 0.8, p.z), b.set(p.x + Math.sin(yaw + turn) * 2.2, p.y + 0.8, p.z + Math.cos(yaw + turn) * 2.2), this.body)
      if (free(0)) this.detour = 0
      else { const s = this.detourSide; this.detour = free(s * 0.8) ? s * 0.8 : free(-s * 0.8) ? -s * 0.8 : free(s * 1.6) ? s * 1.6 : -s * 1.6; if (Math.abs(this.detour) > 1) this.detourSide = Math.sign(this.detour) }
    }
    yaw += this.detour
    this.wish.set(Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed)
    this.rig.yaw += angleDelta(this.rig.yaw, yaw) * (1 - Math.exp(-10 * dt))
  }

  private fight(dt: number, target: Vector3) {
    const player = G.player!, p = this.node.position, d = flatDistance(p, target)
    this.cooldown -= dt
    this.strafe -= dt
    if ((this.glance -= dt) < 0) {
      this.glance = rand(0.3, 0.5)
      const ignore = this.body
      const hit = cast(this.scene, a.set(p.x, p.y + 1.5, p.z), b.set(target.x, target.y + 1.1, target.z), ignore)
      this.sees = !hit || hit.id === player.entity.id || (!!player.car && hit.id === player.car.entity.id) || !!G.targets.get(hit.id ?? '')
      if (this.sees && this.role === 'cop') G.wanted?.spotted()
    }
    // One star: the police want an arrest, not a shoot-out.
    const arrest = this.role === 'cop' && G.wanted?.stars === 1 && player.calm > 6
    const reach = this.weapon === 'shotgun' ? 16 : 30
    if (arrest && !player.car) {
      this.walkTo(target, d > 3 ? 5.8 : 2.5, dt)
      this.aiming = d < 9
      if (d < 1.7 && player.speed < 1.5) G.wanted?.arrest(dt)
      return
    }
    if (!this.sees || d > reach) { this.walkTo(target, 5.6, dt); return }
    this.aiming = true
    this.rig.yaw += angleDelta(this.rig.yaw, Math.atan2(target.x - p.x, target.z - p.z)) * (1 - Math.exp(-9 * dt))
    if (this.strafe < 0) { this.strafe = rand(1, 2.6); this.detourSide = pick([-1, 0, 1]) }
    const side = this.rig.yaw + Math.PI / 2
    const near = d < 7 ? -2 : d > 20 ? 2 : 0
    this.wish.set(Math.sin(side) * this.detourSide * 1.9 + Math.sin(this.rig.yaw) * near, 0, Math.cos(side) * this.detourSide * 1.9 + Math.cos(this.rig.yaw) * near)
    if (this.cooldown > 0) return
    const gun = WEAPONS[this.weapon]
    if (this.burst <= 0) this.burst = gun.auto ? Math.floor(rand(3, 6)) : Math.floor(rand(1, 3))
    this.burst--
    this.cooldown = this.burst > 0 ? Math.max(gun.delay, 0.09) : rand(0.8, 1.9)
    this.rig.recoil()
    this.rig.muzzle(muzzle)
    aim.set(target.x, target.y + (player.car ? 0.8 : 1.15), target.z).subtractInPlace(a.set(p.x, p.y + 1.45, p.z)).normalize()
    // Harder to hit when the hero moves.
    const wide = 0.022 + clamp(player.speed, 0, 14) * 0.006
    aim.x += rand(-wide, wide); aim.y += rand(-wide, wide) * 0.7; aim.z += rand(-wide, wide)
    G.effects?.flash(muzzle)
    for (let i = 0; i < gun.pellets; i += 3) G.effects?.bullet(a, muzzle, aim.normalize().clone(), 90, gun.damage * 0.34, 'npc', this.body)
    if (G.camera) Sound.shot(gun.id, 0.45 * Sound.falloff(Vector3.Distance(G.camera.node.position, p), 110))
  }

  onCollisionEnter(other: Entity, info: CollisionInfo) {
    if (this.down) return
    const car = G.targets.get(other.id) as Vehicle | undefined
    if (!car || car.bleeds || typeof car.speed !== 'number') return
    const hard = Math.abs(car.speed)
    if (hard < 4) return
    const v = car.body?.getLinearVelocity() ?? Vector3.Zero()
    Sound.thud(G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, info.point), 60) : 0)
    G.effects?.puff('blood', info.point, 12)
    this.damage(hard * 9, car.driver === 'player' ? 'player' : 'world', v.scale(26).addInPlaceFromFloats(0, 140 + hard * 9, 0))
  }
  damage(amount: number, by: Attacker, push?: Vector3) {
    const { body } = this
    if (this.down) { if (push) body?.applyImpulse(push, this.node.position.add(new Vector3(0, 0.4, 0))); return }
    this.health -= amount
    if (by === 'player') {
      this.scare(G.player!.position)
      if (this.role === 'gang') this.hostile = true
      G.wanted?.crime(this.role === 'cop' ? 22 : this.role === 'citizen' ? 6 : 1)
    }
    if (this.health > 0) return
    this.down = true
    this.downTime = 0
    if (body) {
      personBody(body, this.scene, false)
      body.setLinearDamping(0.3)
      body.setAngularDamping(1.2)
      body.applyImpulse(push ?? new Vector3(rand(-40, 40), 0, rand(-40, 40)), this.node.position.add(new Vector3(0, 1.4, 0)))
    }
    if (by === 'player') G.wanted?.crime(this.role === 'cop' ? 40 : this.role === 'citizen' ? 16 : 3)
    if (by === 'player' || Math.random() < 0.4) G.game?.drop('cash', this.node.position.add(new Vector3(rand(-0.7, 0.7), 0, rand(-0.7, 0.7))), Math.round(rand(12, this.role === 'citizen' ? 70 : 160)))
    if (this.role !== 'citizen' && by === 'player' && this.weapon !== 'fists') G.player?.give(this.weapon, Math.round(WEAPONS[this.weapon].magazine * 0.8))
    for (const n of G.npcs) if (!n.idle && !n.down && flatDistance(n.node.position, this.node.position) < 25) n.scare(this.node.position)
    const done = this.onDown
    this.onDown = null
    done?.()
  }
  get outside(): boolean { return !inCity(this.node.position) }
}
const speedOf = new Vector3()
const velocityOf = (n: Npc): Vector3 => { n.body?.getLinearVelocityToRef(speedOf); return speedOf }
