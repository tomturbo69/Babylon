import { Quaternion, Vector3 } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity } from '@studio/runtime'
import { TURNS, along, attract, impact, loudness, type Blow, type Outcome } from './lib/fists'
import { HumanRig } from './lib/human'
import { BLOCKS, CURB, WALK, blockCenter } from './lib/layout'
import type { MoveId } from './lib/moves'
import { FEMALE, type Part } from './lib/people'
import { Sound } from './lib/sound'
import { G, type Attacker, type Target } from './lib/state'
import { angleDelta, cast, clamp, damp, flatDistance, inCity, personBody, pick, rand, turn } from './lib/util'
import { WEAPONS, type WeaponId } from './lib/weapons'
import { Wounds } from './lib/wounds'
import type Vehicle from './Vehicle'

export type Role = 'citizen' | 'cop' | 'gang'
const velocity = new Vector3(), a = new Vector3(), b = new Vector3(), muzzle = new Vector3(), aim = new Vector3()
/** What people without training, and those with it, string together. */
const STRINGS: Record<'plain' | 'hard', readonly (readonly MoveId[])[]> = {
  plain: [['jab'], ['cross'], ['jab', 'cross'], ['hook'], ['low'], ['front'], ['haymaker']],
  hard: [['jab', 'cross'], ['jab', 'jab', 'cross'], ['cross', 'hook'], ['jab', 'cross', 'hook', 'uppercut'], ['low', 'cross'], ['front'], ['jab', 'low', 'roundhouse'], ['haymaker']],
}
const lying = new Quaternion(), pelvis = new Vector3()
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const

/** Everyone who is not the hero: strollers, police officers and gang members. Traffic, Wanted and Missions place them. */
export default class Npc extends Behaviour implements Target {
  /** Which of the people this is, from the prefab. */
  look = 'Polo'
  /** What this person was hired to play. */
  part: Part = 'citizen'
  role: Role = 'citizen'
  health = 100
  /** Health at the start. */
  full = 100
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
  grounded = true
  private vertical = 0
  // --- Fist fights ---
  /** Seconds this one still wants to fight the hero with bare hands. */
  angry = 0
  /** A trained fighter: quicker, blocks more and knows longer combinations. */
  hard = false
  private wounds!: Wounds
  private voice = 110
  private nerve = 0.5
  private stun = 0
  private guard = 0
  /** Seconds left on the floor, then the way back up from 0 to 1. */
  private floored = 0
  private rising = 1
  private readonly lay = new Quaternion()
  private readonly spot = new Vector3()
  private string: MoveId[] = []
  private landed = true
  private rest = 0
  private staring = 0
  /** Cannot do anything just now. */
  get helpless(): boolean { return this.down || this.floored > 0 || this.rising < 1 }
  get unarmed(): boolean { return this.weapon === 'fists' }
  get onFloor(): boolean { return !this.down && this.floored > 0 }
  get busy(): boolean { return !!this.rig.striking || this.string.length > 0 }

  onStart() {
    this.rig = new HumanRig(this.entity, FEMALE.has(this.look))
    this.wounds = new Wounds(this.entity.meshes)
    this.voice = FEMALE.has(this.look) ? rand(200, 250) : rand(88, 135)
    G.npcs.add(this)
    G.targets.set(this.entity.id, this)
    this.entity.enabled = false
  }
  onDestroy() { G.npcs.delete(this); G.targets.delete(this.entity.id) }

  /** Puts this person into the world. */
  spawn(role: Role, x: number, y: number, z: number, weapon: WeaponId = 'fists') {
    this.role = role
    this.health = this.full = role === 'gang' ? 110 : role === 'cop' ? 100 : 60
    this.angry = this.stun = this.guard = this.floored = this.staring = this.rest = 0
    this.rising = 1
    this.string.length = 0
    this.landed = true
    this.hard = role !== 'citizen'
    this.nerve = Math.random() + (FEMALE.has(this.look) ? 0 : 0.25)
    this.wounds.heal()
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
    if (!body || this.down || this.floored > 0) return
    if (this.rising < 1) { body.setLinearVelocity(Vector3.ZeroReadOnly); return }
    const p = this.node.position
    body.getLinearVelocityToRef(velocity)
    this.grounded = Math.abs(velocity.y) < 2.5
    this.vertical = velocity.y
    // Someone who was hit staggers on until the feet catch up.
    const grip = this.stun > 0 ? 4.5 : 9
    velocity.x = damp(velocity.x, this.wish.x, grip, dt)
    velocity.z = damp(velocity.z, this.wish.z, grip, dt)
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
    if (this.floored > 0 || this.rising < 1) { this.getUp(dt); return }
    this.wounds.fist = this.unarmed ? this.rig.fists : 0
    this.guard -= dt
    this.angry -= dt
    this.staring -= dt
    const unarmed = this.weapon === 'fists' && !!player && player.state === 'alive' && !player.car && flatDistance(player.position, this.node.position) < 16
    let backwards = false
    if (this.node.position.y < -1.5) { this.remove(); return }
    if (this.stun > 0) { this.stun -= dt; this.string.length = 0; backwards = true }
    else if (player && unarmed && (this.hostile || this.angry > 0)) backwards = this.brawl(dt)
    else if (player && this.weapon === 'fists' && this.hostile && player.state === 'alive') this.walkTo(player.position, 5.2, dt)
    else if (player && (this.role === 'cop' ? (G.wanted?.stars ?? 0) > 0 : this.hostile) && player.state === 'alive') this.fight(dt, player.position)
    else if (this.role === 'cop' && this.car && !this.car.wrecked) this.walkTo(this.car.node.position, 4, dt)
    else if (this.fear > 0) {
      this.fear -= dt
      const p = this.node.position
      a.set(p.x * 2 - this.threat.x, p.y, p.z * 2 - this.threat.z)
      this.walkTo(a, 5.6, dt)
    } else if (this.staring > 0) this.stare(dt)
    else if (this.role === 'citizen') this.wander(dt)
    const speed = Math.hypot(velocityOf(this).x, velocityOf(this).z)
    this.rig.update(dt, { speed: Math.min(speed, this.stun > 0 ? 2.4 : Math.hypot(this.wish.x, this.wish.z) + 0.5), grounded: this.grounded, rising: this.vertical, aiming: this.aiming, pitch: this.aiming && player ? Math.atan2(player.position.y - this.node.position.y, flatDistance(player.position, this.node.position)) : 0,
      back: backwards, fight: this.weapon === 'fists' && unarmed && (this.hostile || this.angry > 0), block: this.guard > 0, idle: this.staring > 0 ? 'talk' : undefined })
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

  // --- Bare hands -------------------------------------------------------------------------------------------------------
  /** Stops to watch, or leaves. */
  gawk(at: Vector3) {
    if (this.fear > 0) return
    if (this.nerve > 0.45) { this.staring = rand(5, 9); this.threat.copyFrom(at); if (Math.random() < 0.3) Sound.crowd(0.5 * loudness(this.node.position)) } else this.scare(at, 6)
  }
  private stare(dt: number) {
    const p = this.node.position, d = flatDistance(p, this.threat), yaw = Math.atan2(this.threat.x - p.x, this.threat.z - p.z)
    this.rig.yaw += angleDelta(this.rig.yaw, yaw) * (1 - Math.exp(-7 * dt))
    if (d < 3.6) this.wish.set(-Math.sin(yaw) * 1.6, 0, -Math.cos(yaw) * 1.6)
  }
  /** One frame of a fist fight with the hero. Returns whether this one steps back. */
  private brawl(dt: number): boolean {
    const player = G.player!, p = this.node.position, to = player.position, d = flatDistance(p, to), { rig } = this
    if (this.role === 'citizen' && player.weapon !== 'fists' && player.aiming) { this.angry = 0; this.scare(to, 12); return false }
    const yaw = Math.atan2(to.x - p.x, to.z - p.z), move = rig.striking
    if (move) {
      const t = rig.progress
      if (t < move.hit) rig.yaw += angleDelta(rig.yaw, yaw) * (1 - Math.exp(-12 * dt))
      if (t < move.hit && d > 1.05) this.wish.set(Math.sin(rig.yaw) * 2.4, 0, Math.cos(rig.yaw) * 2.4)
      if (!this.landed && t >= move.hit) {
        this.landed = true
        if (d < move.reach && Math.abs(angleDelta(rig.yaw, yaw)) < 0.75 && Math.abs(to.y - p.y) < 1) {
          const outcome = player.struck({ move, from: p, scale: this.hard ? 0.46 : 0.36 })
          if (outcome === 'parried') { this.stun = 1.1; this.string.length = 0; rig.drop(); rig.flinch(-Math.sin(rig.yaw), -Math.cos(rig.yaw), 0.8, 0.8, 1) }
          else if (outcome === 'blocked') this.rest += 0.3
        }
      }
      if (t >= move.free && this.string.length) this.throw(this.string.shift()!)
      return false
    }
    if (this.string.length) { this.throw(this.string.shift()!); return false }
    if (d > 2.6) { this.walkTo(to, d > 6 ? 5.6 : 3.4, dt); return false }
    rig.yaw += angleDelta(rig.yaw, yaw) * (1 - Math.exp(-10 * dt))
    // Sees it coming, now and then.
    if (player.strike > this.seen) { this.seen = player.strike; if (Math.random() < (this.hard ? 0.4 : 0.22)) this.guard = rand(0.35, 0.8) }
    if ((this.strafe -= dt) < 0) { this.strafe = rand(0.7, 1.8); this.detourSide = pick([-1, 0, 1]) }
    let others = 0
    for (const n of G.npcs) if (n !== this && n.busy && !n.helpless) others++
    this.rest -= dt
    const near = others >= TURNS ? 2.4 : 1.15, ahead = clamp((d - near) * 2.2, -1.5, 2), side = yaw + Math.PI / 2, round = this.detourSide * (this.guard > 0 ? 0.3 : 0.9)
    this.wish.set(Math.sin(yaw) * ahead + Math.sin(side) * round, 0, Math.cos(yaw) * ahead + Math.cos(side) * round)
    if (this.rest < 0 && others < TURNS && d < 1.75 && this.guard <= 0) {
      this.string = [...pick(STRINGS[this.hard ? 'hard' : 'plain'])]
      this.rest = this.hard ? rand(0.55, 1.4) : rand(0.9, 2.1)
    }
    return ahead < -0.4
  }
  private seen = 0
  private throw(id: MoveId) {
    this.landed = false
    this.rig.strike(id)
    const loud = loudness(this.node.position)
    Sound.swing(loud, this.rig.striking!.power)
    if (this.rig.striking!.power > 0.5) Sound.grunt(loud * 0.25, this.voice * 1.1, 0.16)
  }
  /** The hero's fist or foot arrives. */
  struck(blow: Blow): Outcome {
    const { move, from, scale } = blow, p = this.node.position, { rig } = this, flat = this.onFloor || this.rising < 1
    const faces = Math.abs(angleDelta(rig.yaw, Math.atan2(from.x - p.x, from.z - p.z))) < 1.2, loud = loudness(p)
    attract(p, this.time.elapsed)
    if (this.guard > 0 && faces && !flat && !move.fells) {
      this.health = Math.max(1, this.health - move.damage * scale * 0.2)
      rig.flinch((p.x - from.x) * 0.5, (p.z - from.z) * 0.5, move.power * 0.35, 0, 0.2)
      this.shove(from, move.power * 1.6)
      Sound.guard(loud)
      return 'blocked'
    }
    along(from, p, a)
    const push = a.scale(45 + 105 * move.power).addInPlaceFromFloats(0, move.id === 'uppercut' ? 170 : 40 + 50 * move.power, 0)
    impact(rig, this.wounds, p, blow)
    if (Math.random() < 0.6) Sound.grunt(loud * (0.3 + 0.3 * move.power), this.voice, 0.14 + 0.2 * move.power)
    this.damage(move.damage * scale * (flat ? 1.2 : 1), 'player', push, true)
    if (this.down) return 'out'
    if (this.role === 'citizen') { if (this.angry <= 0 && this.nerve < 0.45) this.scare(from, 10); else { this.angry = rand(14, 24); this.fear = this.staring = 0 } }
    this.string.length = 0
    rig.drop()
    if (flat) return 'hit'
    if (move.fells || (move.power > 0.8 && this.health < this.full * 0.35)) { this.fell(push); return 'floored' }
    this.stun = 0.22 + 0.42 * move.power
    this.shove(from, 1 + move.power * 4.6)
    return 'hit'
  }
  private shove(from: Vector3, speed: number) {
    const { body } = this
    if (!body) return
    along(from, this.node.position, a)
    body.getLinearVelocityToRef(velocity)
    body.setLinearVelocity(velocity.set(a.x * speed, velocity.y, a.z * speed))
  }
  /** Off the feet, but not for good. */
  private fell(push: Vector3) {
    const { body } = this
    if (!body) return
    this.floored = rand(1.5, 2.5)
    this.topple(push)
  }
  private topple(push: Vector3) {
    const body = this.body!
    personBody(body, this.scene, false)
    body.setLinearDamping(0.3)
    body.setAngularDamping(1.2)
    body.applyImpulse(push, this.node.position.add(new Vector3(0, 1.4, 0)))
  }
  private getUp(dt: number) {
    const { node, rig, body } = this, p = node.position, q = node.rotationQuaternion
    if (this.floored > 0) {
      this.floored -= dt
      rig.updateLimp(dt)
      if (this.floored > 0 || !q || !body) return
      // On to hands and knees, roughly where the hips are.
      this.lay.copyFrom(q)
      turn(q, 0, 0.85, 0, pelvis).addInPlace(p)
      const ground = cast(this.scene, a.set(pelvis.x, pelvis.y + 0.5, pelvis.z), b.set(pelvis.x, pelvis.y - 2.5, pelvis.z), body)
      this.spot.set(pelvis.x, ground ? ground.point.y : Math.max(0, p.y - 0.3), pelvis.z)
      this.threat.copyFrom(p)
      this.rising = 0
      rig.blend(0.5)
      personBody(body, this.scene, true)
      body.setAngularVelocity(Vector3.ZeroReadOnly)
      if (Math.random() < 0.7) Sound.grunt(0.3 * loudness(p), this.voice * 0.85, 0.45)
      return
    }
    this.rising = Math.min(1, this.rising + dt / (this.hard ? 0.85 : 1.15))
    const t = this.rising, up = clamp(t / 0.55, 0, 1), s = up * up * (3 - 2 * up)
    Quaternion.SlerpToRef(this.lay, lying.set(0, 0, 0, 1), s, q!)
    Vector3.LerpToRef(this.threat, this.spot, s, p)
    p.y += 0.03
    rig.update(dt, { speed: 0, grounded: true, aiming: false, pitch: 0, fight: true, rise: clamp((t - 0.3) / 0.7, 0, 1) ** 1.5 })
    if (t >= 1) { this.rest = rand(0.2, 0.7); this.body?.setLinearVelocity(Vector3.ZeroReadOnly) }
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
  damage(amount: number, by: Attacker, push?: Vector3, fists = false) {
    const { body } = this
    if (this.down) { if (push) body?.applyImpulse(push, this.node.position.add(new Vector3(0, 0.4, 0))); return }
    this.health -= amount
    if (by === 'player') {
      if (!fists) { this.angry = 0; this.scare(G.player!.position) }
      if (this.role === 'gang') this.hostile = true
      // A brawl is a smaller matter than a shooting, above all when the other one wants it too.
      G.wanted?.crime(this.role === 'cop' ? 22 : this.role === 'citizen' ? fists ? this.angry > 0 ? 0.7 : 2.5 : 6 : fists ? 0.2 : 1)
    }
    if (this.health > 0) return
    const flat = this.floored > 0
    this.down = true
    this.downTime = this.floored = 0
    this.rising = 1
    if (body) { if (flat) body.applyImpulse((push ?? Vector3.Zero()).scale(0.4), this.node.position); else this.topple(push ?? new Vector3(rand(-40, 40), 0, rand(-40, 40))) }
    this.startCoroutine(this.bleed())
    if (by === 'player') G.wanted?.crime(this.role === 'cop' ? 40 : this.role === 'citizen' ? fists ? 7 : 16 : fists ? 0.5 : 3)
    if (by === 'player' || Math.random() < 0.4) G.game?.drop('cash', this.node.position.add(new Vector3(rand(-0.7, 0.7), 0, rand(-0.7, 0.7))), Math.round(rand(12, this.role === 'citizen' ? 70 : 160)))
    if (this.role !== 'citizen' && by === 'player' && this.weapon !== 'fists') G.player?.give(this.weapon, Math.round(WEAPONS[this.weapon].magazine * 0.8))
    for (const n of G.npcs) if (!n.idle && !n.down && flatDistance(n.node.position, this.node.position) < 25) { if (fists) { if (n.staring > 0) Sound.crowd(0.6 * loudness(n.node.position)) } else n.scare(this.node.position) }
    const done = this.onDown
    this.onDown = null
    done?.()
  }
  /** A pool spreads under the head once the body has come to rest. */
  private *bleed() {
    yield 1.3
    if (!this.down || this.idle || !this.node.rotationQuaternion) return
    turn(this.node.rotationQuaternion, 0, 1.55, 0, pelvis).addInPlace(this.node.position)
    G.effects?.stains.pool(pelvis, rand(0.7, 1.25))
  }
  get outside(): boolean { return !inCity(this.node.position) }
}
const speedOf = new Vector3()
const velocityOf = (n: Npc): Vector3 => { n.body?.getLinearVelocityToRef(speedOf); return speedOf }
