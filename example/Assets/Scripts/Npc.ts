import { Vector3 } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity } from '@studio/runtime'
import { TURNS, along, attract, impact, loudness, type Blow, type Outcome } from './lib/fists'
import { HumanRig, type BodyHit } from './lib/human'
import { CURB } from './lib/layout'
import { P, blowOf, packBlow, type PersonState, type Puppet } from './lib/links'
import type { MoveId } from './lib/moves'
import { Chute } from './lib/chute'
import { FEMALE, type Part } from './lib/people'
import { Ragdoll } from './lib/ragdoll'
import { Sound } from './lib/sound'
import { G, type Attacker, type Target } from './lib/state'
import { angleDelta, cast, clamp, damp, flatDistance, ghost, personBody, pick, rand } from './lib/util'
import { inCity, town } from './lib/town'
import type { Saddle } from './lib/vehicles'
import { WEAPONS, WEAPON_ORDER, type WeaponId } from './lib/weapons'
import { Wounds } from './lib/wounds'
import type Vehicle from './Vehicle'

export type Role = 'citizen' | 'cop' | 'gang'
const velocity = new Vector3(), a = new Vector3(), b = new Vector3(), muzzle = new Vector3(), aim = new Vector3()
/** What people without training, and those with it, string together. */
const STRINGS: Record<'plain' | 'hard', readonly (readonly MoveId[])[]> = {
  plain: [['jab'], ['cross'], ['jab', 'cross'], ['hook'], ['low'], ['front'], ['haymaker']],
  hard: [['jab', 'cross'], ['jab', 'jab', 'cross'], ['cross', 'hook'], ['jab', 'cross', 'hook', 'uppercut'], ['low', 'cross'], ['front'], ['jab', 'low', 'roundhouse'], ['haymaker']],
}
const pelvis = new Vector3()

/** Everyone who is not the hero: strollers, police officers and gang members. Traffic, Wanted and Missions place them. */
export default class Npc extends Behaviour implements Target {
  /** Which of the people this is, from the prefab. */
  look = 'Polo'
  /** What this person was hired to play. */
  part: Part = 'citizen'
  /** Only there for the player at this computer: the others have one of their own. */
  own = false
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
  /** The line on the pavement and the step on it, see Walks. */
  private walk = 0
  private step = 0
  /** Steps aside from that line. */
  private aside = 0
  /** Stands where it was put and waits, turned this way. */
  private post: number | null = null
  private way = 1
  private readonly goal = new Vector3()
  private pace = 1.4
  private fear = 0
  private readonly threat = new Vector3()
  weapon: WeaponId = 'fists'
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
  private doll!: Ragdoll
  // --- Shot ---
  /** Seconds a dying man still stands. */
  private dying = 0
  /** Bad leg: 1 = left, -1 = right. */
  private lame = 0
  /** Loses blood with every step. */
  private bleeding = 0
  private dripWait = 0
  /** Where the last bullet went in. */
  private readonly sore = { joint: 2, at: new Vector3() }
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
    this.doll = new Ragdoll(this.rig, this.scene)
    this.voice = FEMALE.has(this.look) ? rand(200, 250) : rand(88, 135)
    G.npcs.add(this)
    G.targets.set(this.entity.id, this)
    this.entity.enabled = false
  }
  onDestroy() { this.chute?.dispose(); G.npcs.delete(this); G.targets.delete(this.entity.id) }

  /** Puts this person into the world. */
  spawn(role: Role, x: number, y: number, z: number, weapon: WeaponId = 'fists') {
    this.post = null
    this.role = role
    this.health = this.full = role === 'gang' ? 110 : role === 'cop' ? 100 : 60
    this.dying = this.lame = this.bleeding = 0
    this.doll.stop()
    this.rig.calmDown()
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
    G.online?.moved(this)
    this.node.position.set(x, y, z)
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.entity.enabled = true
    if (this.body) personBody(this.body, this.scene, true)
    this.rig.hold(weapon)
    this.rig.visible = true
    this.rig.yaw = rand(-3, 3)
  }
  /** A stroller at a step of a line on the pavement. */
  stroll(walk: number, step: number) {
    const w = town().walks, p = w.point(walk, step)
    this.walk = walk; this.step = step; this.way = pick([-1, 1]); this.aside = rand(-0.75, 0.75)
    this.spawn('citizen', p.x + rand(-0.6, 0.6), CURB + 0.05, p.z + rand(-0.6, 0.6))
    this.onwards()
  }
  /** Somebody who waits in one place for customers. */
  wait(x: number, z: number, yaw: number) { this.spawn('citizen', x, CURB + 0.05, z); this.post = yaw; this.goal.set(x, 0, z); this.rig.yaw = yaw }
  get waits(): boolean { return this.puppet ? this.puppet.state.is(P.waits) : this.post !== null }
  /** Heads for the next step, now and then on the other side of the street. */
  private onwards() {
    const { walks } = town(), over = Math.random() < 0.03 ? walks.across(this.walk, this.step) : null
    if (over) { [this.walk, this.step] = over; this.way = pick([-1, 1]) }
    else {
      let next = walks.next(this.walk, this.step, this.way)
      if (next === null) { this.way = -this.way; next = walks.next(this.walk, this.step, this.way) ?? this.step }
      this.step = next
    }
    const p = walks.point(this.walk, this.step)
    this.goal.set(p.x + this.aside, 0, p.z + this.aside)
  }
  statue(ride = false, slump = 0, saddle?: Saddle, seat?: readonly [number, number, number], stand = false) { return this.rig.statue(ride, slump, saddle, seat, stand) }
  meets(from: Vector3, way: Vector3, range: number): BodyHit | null { return this.entity.enabled ? this.rig.hit(from, way, range, 0.02) : null }
  turnTo(yaw: number) { this.rig.yaw = yaw }
  private armed = false
  async arm() { this.armed = true; this.rig.equip(await this.instantiate('Assets/Prefabs/Guns.prefab.json', { x: 0, y: -20, z: 0 })) }
  remove() { this.idle = true; this.rig.visible = false; this.onDown = null; this.car = null; this.entity.enabled = false }
  scare(at: Vector3, seconds = 9) { if (this.role === 'citizen') { this.fear = Math.max(this.fear, seconds * rand(0.7, 1.3)); this.threat.copyFrom(at) } }

  onFixedUpdate(dt: number) {
    const { body } = this
    if (!body || this.puppet || this.down || this.floored > 0) return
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
    if (this.puppet) this.obey(this.puppet)
    if (this.down) {
      this.downTime += dt
      this.wounds.soak(dt)
      if (this.dying > 0) this.die(dt)
      else {
        this.doll.update(dt, this.node)
        // The nerves take a moment longer.
        if (this.twitches > 0 && this.downTime > 0.9 && Math.random() < dt * 1.6) { this.twitches--; this.doll.twitch(rand(1.2, 3)) }
      }
      return
    }
    const player = G.player
    this.wish.set(0, 0, 0)
    this.aiming = false
    this.wounds.soak(dt)
    if (this.floored > 0 || this.rising < 1) { this.getUp(dt); return }
    if (this.puppet) { this.mimic(dt, this.puppet); return }
    if (this.bleeding > 0) this.drip(dt)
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
    this.level = this.aiming && player ? Math.atan2(player.position.y - this.node.position.y, flatDistance(player.position, this.node.position)) : 0
    this.back = backwards
    this.rig.update(dt, { speed: Math.min(speed, this.stun > 0 ? 2.4 : Math.hypot(this.wish.x, this.wish.z) + 0.5), grounded: this.grounded, rising: this.vertical, aiming: this.aiming, pitch: this.level,
      back: backwards, limp: this.lame, sink: this.stun > 0 && this.bleeding > 0 ? 0.35 : 0, fight: this.weapon === 'fists' && unarmed && (this.hostile || this.angry > 0), block: this.guard > 0, idle: this.staring > 0 ? 'talk' : undefined })
  }

  // --- Playing together ---------------------------------------------------------------------------------------------------
  /** Set while another computer decides what this one does. */
  puppet: Puppet<PersonState> | null = null
  private level = 0
  private back = false
  /** Blows thrown, so that others see each of them once. */
  private blows = 0
  private chute: Chute | null = null
  private hanging = false
  /** The vehicle a player sits in, and the seat. */
  private ride: { car: Vehicle; seat: number } | null = null
  /** From now on somebody else moves this figure. */
  follow(puppet: Puppet<PersonState>) {
    const { x, y, z } = this.node.position
    this.spawn('citizen', x, y, z)
    this.puppet = puppet
    this.rig.yaw = puppet.state.yaw
  }
  unfollow() { this.puppet = null; this.stand(); this.chute?.drop(); this.hanging = false; this.remove() }
  /** What the others have to know. */
  describe(s: PersonState) {
    const { rig } = this
    s.yaw = rig.yaw; s.pitch = this.level
    s.weapon = WEAPON_ORDER.indexOf(this.weapon)
    s.health = clamp(Math.ceil(this.health), 0, 255)
    s.blow = this.blows ? packBlow(this.lastBlow, this.blows) : 0
    s.flags = (this.aiming ? P.aim : 0) | (this.grounded ? 0 : P.air) | (this.unarmed && (this.hostile || this.angry > 0) ? P.fight : 0) | (this.guard > 0 ? P.block : 0) | (this.back ? P.back : 0) | (this.down ? this.dying > 0 ? P.dying : P.down : 0)
      | (this.floored > 0 ? P.floor : 0) | (this.lame > 0 ? P.lameL : this.lame < 0 ? P.lameR : 0) | (this.staring > 0 ? P.talk : 0) | (this.waits ? P.waits : 0) | (this.role === 'cop' ? P.cop : this.role === 'gang' ? P.gang : 0)
  }
  private lastBlow: MoveId = 'jab'
  /** Falls and gets up when it is told to. */
  private obey(puppet: Puppet<PersonState>) {
    const s = puppet.state, { rig } = this
    this.health = s.health
    this.dying = 0
    const weapon = WEAPON_ORDER[s.weapon] ?? 'fists'
    if (weapon !== this.weapon) { this.weapon = weapon; rig.hold(weapon); if (weapon !== 'fists' && !this.armed) void this.arm() }
    // What somebody is only becomes known after the figure is there.
    const role: Role = s.is(P.cop) ? 'cop' : s.is(P.gang) ? 'gang' : 'citizen'
    if (role !== this.role) { this.role = role; this.hard = role !== 'citizen'; this.full = role === 'gang' ? 110 : role === 'cop' ? 100 : 60 }
    this.full = Math.max(this.full, puppet.rival ? 100 : 0, this.health)
    if (s.is(P.down) !== this.down) {
      if (this.down) {
        // Back from the hospital.
        this.down = false; this.floored = 0; this.rising = 1
        this.doll.stop(); rig.calmDown(); this.wounds.heal(); rig.hold(this.weapon)
        if (this.body) personBody(this.body, this.scene, true)
      } else {
        this.stand()
        this.down = true
        this.downTime = 0
        this.twitches = Math.floor(rand(0, 4))
        const { vx, vy, vz } = puppet.object.pose
        this.topple(new Vector3(vx * 60 + rand(-40, 40), vy * 30, vz * 60 + rand(-40, 40)))
        this.startCoroutine(this.bleed(false))
        if (this.time.elapsed - puppet.blamed < 3 && !puppet.rival) {
          G.wanted?.crime(this.role === 'cop' ? 40 : this.role === 'citizen' ? 16 : 3)
          G.game?.drop('cash', this.node.position.add(new Vector3(rand(-0.7, 0.7), 0, rand(-0.7, 0.7))), Math.round(rand(12, 70)))
          if (this.role !== 'citizen' && weapon !== 'fists') G.player?.give(weapon, Math.round(WEAPONS[weapon].magazine * 0.8))
        }
      }
    }
    if (this.down) return
    const lies = s.is(P.floor)
    if (lies && !puppet.fallen) { const { vx, vz } = puppet.object.pose; this.fell(new Vector3(vx * 60, 60, vz * 60)) }
    // Lies there for as long as it is told, then gets up as everyone does.
    if (lies) this.floored = Math.max(this.floored, 0.3); else if (puppet.fallen) this.floored = Math.min(this.floored, 0.001)
    puppet.fallen = lies
  }
  private mimic(dt: number, puppet: Puppet<PersonState>) {
    const s = puppet.state, { rig, node } = this, { vx, vy, vz } = puppet.object.pose
    this.wounds.fist = this.unarmed ? rig.fists : 0
    if (rig.visible === s.is(P.away)) rig.visible = !s.is(P.away)
    const hang = s.is(P.hang)
    if (hang || this.chute || s.is(P.pack)) {
      this.chute ??= new Chute(this.scene)
      if (hang !== this.hanging) { this.hanging = hang; if (hang) this.chute.unfold(); else this.chute.drop() }
      this.chute.update(dt, node.position, s.yaw, s.is(P.pack) && !this.ride, 0, 0, rig.dive)
    }
    if (s.blow !== puppet.blow) {
      const id = blowOf(s.blow)
      if (id && puppet.blow >= 0) { rig.strike(id); Sound.swing(loudness(node.position), rig.striking!.power) }
      puppet.blow = s.blow
    }
    const seat = G.online?.seatOf(puppet) ?? null
    if (seat?.car !== this.ride?.car || seat?.seat !== this.ride?.seat) { if (seat) { if (this.body) ghost(this.body); this.left = null; this.ride = seat } else this.stand() }
    if (this.ride) {
      const { car, seat: k } = this.ride, at = car.seats[k] ?? car.spec.seat
      rig.yaw = 0
      this.sitIn(car, at)
      aim.set(Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), Math.cos(s.yaw) * Math.cos(s.pitch))
      rig.update(dt, { speed: 0, grounded: true, aiming: s.is(P.aim), pitch: 0, sit: true, ride: k > 0, point: aim, saddle: car.spec.bike, seat: at, bars: car.bars })
      return
    }
    if (this.left && this.clear(this.left, dt)) { this.left = null; if (this.body && !this.down) personBody(this.body, this.scene, true) }
    rig.yaw = s.yaw
    this.grounded = !s.is(P.air)
    const speed = Math.hypot(vx, vz)
    rig.update(dt, { speed: speed < 0.12 ? 0 : speed, grounded: this.grounded, rising: hang ? -2 : vy, aiming: s.is(P.aim), pitch: s.pitch, crouch: s.is(P.crouch), hang, dive: s.is(P.dive), fight: s.is(P.fight), block: s.is(P.block), back: s.is(P.back),
      limp: s.is(P.lameL) ? 1 : s.is(P.lameR) ? -1 : 0, sink: s.is(P.dying) ? 0.6 : 0, idle: s.is(P.talk) ? 'talk' : undefined })
    if (puppet.rival && this.grounded && speed > 1 && (this.walked += speed * dt) > 2.1) { this.walked = 0; Sound.step((0.35 + speed / 20) * loudness(node.position)) }
  }
  private walked = 0
  private sitIn(car: Vehicle, [x, y, z]: readonly [number, number, number]) {
    (this.node.rotationQuaternion ??= car.attitude.clone()).copyFrom(car.attitude)
    car.onFrame(x, y - this.rig.hips, z, this.node.position)
  }
  /** The vehicle it is still climbing out of. Solid at once, a figure that others move would kick it away like a ball. */
  private left: Vehicle | null = null
  private leaving = 0
  private clear(car: Vehicle, dt: number): boolean {
    if ((this.leaving += dt) > 2 || car.wrecked || !car.entity.enabled) return true
    const p = this.node.position, q = car.node.position, sin = Math.sin(car.yaw), cos = Math.cos(car.yaw), dx = p.x - q.x, dz = p.z - q.z, [w, h, l] = car.spec.size
    return Math.abs(dx * cos - dz * sin) > w / 2 + 0.36 || Math.abs(dx * sin + dz * cos) > l / 2 + 0.36 || p.y - q.y > h
  }
  /** Out of the seat, on to the feet. */
  private stand() {
    if (!this.ride) return
    this.left = this.ride.car
    this.leaving = 0
    this.ride = null
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.rig.hold(this.weapon)
  }
  /** Fires, as others see it. `out` receives the end of the barrel. */
  fired(out: Vector3) { this.rig.recoil(); this.rig.muzzle(out); G.effects?.flash(out) }
  onLateUpdate() {
    if (!this.ride || this.down) return
    this.sitIn(this.ride.car, this.ride.car.seats[this.ride.seat] ?? this.ride.car.spec.seat)
    this.rig.carryGun()
  }

  private wander(dt: number) {
    const p = this.node.position
    if (this.post !== null) {
      if (flatDistance(p, this.goal) > 1.5) this.walkTo(this.goal, this.pace, dt)
      else this.rig.yaw += angleDelta(this.rig.yaw, this.post) * (1 - Math.exp(-4 * dt))
      return
    }
    if (flatDistance(p, this.goal) < 1.3) this.onwards()
    this.walkTo(this.goal, this.pace, dt)
  }
  /** Heads for a point and slides around walls that are in the way. */
  private walkTo(to: { x: number; z: number }, speed: number, dt: number) {
    if (this.lame) speed = Math.min(speed, 1.9)
    else if (this.bleeding > 0) speed *= 0.8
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
    this.lastBlow = id
    this.blows = this.blows % 15 + 1
    this.rig.strike(id)
    const loud = loudness(this.node.position)
    Sound.swing(loud, this.rig.striking!.power)
    if (this.rig.striking!.power > 0.5) Sound.grunt(loud * 0.25, this.voice * 1.1, 0.16)
  }
  /** The hero's fist or foot arrives. */
  struck(blow: Blow): Outcome {
    const { move, from, scale } = blow, p = this.node.position, { rig } = this, flat = this.onFloor || this.rising < 1
    const faces = Math.abs(angleDelta(rig.yaw, Math.atan2(from.x - p.x, from.z - p.z))) < 1.2, loud = loudness(p)
    if (this.puppet) {
      if (this.puppet.rival && !G.online?.pvp) return 'missed'
      const s = this.puppet.state, holds = s.is(P.block) && faces
      this.puppet.blamed = this.time.elapsed
      this.puppet.tell(true, 'struck', move.id, from, scale)
      if (holds) { Sound.guard(loud); return 'blocked' }
      impact(rig, this.wounds, p, blow)
      if (!this.puppet.rival) G.wanted?.crime(this.role === 'citizen' ? 2.5 : 1)
      return 'hit'
    }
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
    const by = blow.by ?? 'player'
    this.damage(move.damage * scale * (flat ? 1.2 : 1), by, push, true)
    if (this.down) return 'out'
    if (this.role === 'citizen') { if (by === 'rival' || (this.angry <= 0 && this.nerve < 0.45)) this.scare(from, 10); else { this.angry = rand(14, 24); this.fear = this.staring = 0 } }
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
  fell(push: Vector3, at?: Vector3) {
    if (!this.body) return
    this.floored = rand(1.5, 2.5)
    this.topple(push, at)
  }
  /** All strength gone at once. `push` is given in newton seconds. */
  private topple(push: Vector3, at?: Vector3) {
    const body = this.body!
    if (this.doll.active) { this.doll.throw(push.scale(1 / 95)); return }
    body.getLinearVelocityToRef(velocity)
    ghost(body)
    if (this.down) this.rig.loseGun(velocity.scale(0.6))
    this.doll.start(velocity, at ? 0.5 : 0)
    if (at) this.doll.push(at, push.scale(1 / 24), 0.3)
    // Whatever throws a standing man takes the upper body along first.
    else this.doll.throw(push.scale(1 / 80), 1.25, 0.55)
  }
  private twitches = 0
  /** Still on the feet, but not for long: stumbles on, holds the wound, and the knees give way. */
  private die(dt: number) {
    const total = this.dyingFor, t = 1 - (this.dying -= dt) / total, { body, rig } = this
    if (body) {
      body.getLinearVelocityToRef(velocity)
      const pace = 1.3 * (1 - t)
      velocity.x = damp(velocity.x, this.threat.x * pace, 6, dt); velocity.z = damp(velocity.z, this.threat.z * pace, 6, dt)
      body.setLinearVelocity(velocity)
    }
    const speed = Math.hypot(velocity.x, velocity.z)
    rig.update(dt, { speed, grounded: true, aiming: false, pitch: 0, sink: t * t * 1.05, limp: this.lame, back: velocity.x * Math.sin(rig.yaw) + velocity.z * Math.cos(rig.yaw) < 0 })
    if (this.dying > 0 || !body) return
    this.topple(this.threat.scale(26))
  }
  private dyingFor = 1
  /** A bullet arrives. The body gives way where it was hit, and what happens next depends on where that is. */
  shot(hit: BodyHit, way: Vector3, damage: number, by: Attacker) {
    if (this.puppet) {
      if (this.puppet.rival && by === 'player' && !G.online?.pvp) return
      this.wounds.pierce(HumanRig.nameOf(hit.joint), hit.at, rand(0.03, 0.06))
      this.sore.joint = hit.joint; this.sore.at.copyFrom(hit.at)
      if (this.doll.active) this.doll.push(hit.point, way.scale(1.5), 0.2); else this.rig.flinch(way.x, way.z, 0.4, 0, hit.zone === 'head' ? 1 : 0.35)
      if (by === 'player') { this.puppet.blamed = this.time.elapsed; if (!this.puppet.rival && !this.down) G.wanted?.crime(this.role === 'cop' ? 22 : this.role === 'citizen' ? 6 : 1) }
      this.puppet.tell(by === 'player', 'shot', hit.zone, hit.joint, hit.at, hit.point, way, damage, by === 'player')
      return
    }
    // One bullet in the head is enough, whatever it was fired from. Only those the story needs live on.
    if (hit.zone === 'head' && this.health < 1e5) damage = Math.max(damage, this.health + 1)
    const { rig, body } = this, { zone } = hit, loud = loudness(this.node.position), voice = FEMALE.has(this.look)
    this.wounds.pierce(HumanRig.nameOf(hit.joint), hit.at, zone === 'head' ? 0.034 : zone === 'chest' || zone === 'belly' ? rand(0.055, 0.085) : rand(0.035, 0.05))
    this.sore.joint = hit.joint; this.sore.at.copyFrom(hit.at)
    const jolt = way.scale(clamp(damage * 0.045, 0.7, 4.2)), lies = this.doll.active
    if (lies) this.doll.push(hit.point, jolt, 0.2)
    if (this.down) {
      // One more while he sinks down ends it.
      if (this.dying > 0) { this.dying = 0; this.topple(way.scale(40), hit.point) }
      return
    }
    // Bullets go through people; they do not throw them. What moves is the body itself.
    const turn = (zone === 'chest' || zone === 'belly') ? clamp(this.sideOf(hit.point) * 5, -1, 1) : zone === 'armL' ? 0.8 : zone === 'armR' ? -0.8 : 0
    if (!lies) rig.flinch(way.x, way.z, zone === 'head' ? 0.9 : zone.startsWith('leg') ? 0.2 : 0.4 + damage / 160, turn, zone === 'head' ? 1 : 0.35)
    const lethal = this.health - damage <= 0, heavy = damage > 95
    if (lethal && !lies && zone !== 'head' && !heavy && body && Math.random() < 0.72) {
      // Dead in every respect but this one.
      this.damageOnly(damage, by, 0.45 + Math.random() * 0.75)
      this.threat.set(way.x, 0, way.z).normalize()
      rig.clutch(hit.joint, hit.at, 9, true)
      Sound.grunt(loud * 0.5, voice ? 210 : 105, 0.5)
      return
    }
    this.damage(damage, by, lethal ? way.scale(zone === 'head' ? 12 : 20 + damage * 0.5) : undefined)
    if (this.down) { if (this.doll.active) this.doll.push(hit.point, jolt, zone === 'head' ? 0.16 : 0.26); if (zone !== 'head') Sound.grunt(loud * 0.35, voice ? 200 : 100, 0.3); return }
    if (lies) return
    // Lives, hurt.
    Sound.scream(loud * 0.55, this.voice)
    this.string.length = 0
    this.bleeding = Math.max(this.bleeding, 14)
    this.stun = zone.startsWith('leg') ? 0.5 : 0.32
    this.cooldown = Math.max(this.cooldown, zone === 'armR' ? 1.8 : 0.7)
    this.burst = 0
    if (zone !== 'head') rig.clutch(hit.joint, hit.at, this.role === 'citizen' ? 12 : 2.6, this.unarmed && zone !== 'armL' && zone !== 'armR')
    if (zone === 'legL' || zone === 'legR') {
      this.lame = zone === 'legL' ? 1 : -1
      // The leg is gone from under him.
      if (Math.random() < 0.55) { this.fell(way.scale(16), hit.point); this.doll.push(hit.point, jolt, 0.2) }
    }
  }
  /** Positive to the left of this person. */
  private sideOf(p: Vector3): number { const q = this.node.position, y = this.rig.yaw; return -((p.x - q.x) * Math.cos(y) - (p.z - q.z) * Math.sin(y)) }
  private damageOnly(amount: number, by: Attacker, seconds: number) {
    // Everything that follows from a death happens now; only the fall waits.
    this.dyingFor = seconds
    this.postpone = true
    this.damage(amount, by)
    this.postpone = false
    this.dying = seconds
  }
  private postpone = false
  private drip(dt: number) {
    this.bleeding -= dt
    if ((this.dripWait -= dt) > 0) return
    this.dripWait = rand(0.18, 0.55)
    G.effects?.stains.drip(this.rig.spot(this.sore.joint, this.sore.at, pelvis), rand(0.03, 0.09))
  }
  private getUp(dt: number) {
    const { rig, body } = this, p = this.node.position
    if (this.floored > 0) {
      this.floored -= dt
      this.doll.update(dt, this.node)
      if (this.floored > 0 || !body) return
      // On to hands and knees, where the hips are, and facing where the head was.
      this.doll.stop()
      const yaw = this.doll.heading()
      rig.rebase(yaw)
      rig.blend(0.75)
      this.rising = 0
      personBody(body, this.scene, true)
      body.setAngularVelocity(Vector3.ZeroReadOnly)
      p.y = this.doll.floor + 0.04
      if (Math.random() < 0.7) Sound.grunt(0.3 * loudness(p), this.voice * 0.85, 0.45)
      return
    }
    this.rising = Math.min(1, this.rising + dt / (this.hard ? 0.95 : 1.3))
    const t = this.rising
    rig.update(dt, { speed: 0, grounded: true, aiming: false, pitch: 0, fight: this.bleeding <= 0, rise: clamp((t - 0.35) / 0.65, 0, 1) ** 1.4 })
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
    for (let i = 0; i < gun.pellets; i += 3) G.effects?.bullet(a, muzzle, aim.normalize().clone(), 90, gun.damage * 0.42, 'npc', { body: this.body, person: this })
    if (G.camera) Sound.shot(gun.id, 0.45 * Sound.falloff(Vector3.Distance(G.camera.node.position, p), 110))
  }

  onCollisionEnter(other: Entity, info: CollisionInfo) {
    if (this.down || this.floored > 0) return
    const car = G.targets.get(other.id) as Vehicle | undefined
    if (!car || car.bleeds || typeof car.speed !== 'number') return
    const hard = Math.abs(car.speed)
    if (hard < 4) return
    const v = car.body?.getLinearVelocity() ?? Vector3.Zero()
    if (car.puppet) { const { vx, vy, vz } = car.puppet.object.pose; v.set(vx, vy, vz) }
    Sound.thud(G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, info.point), 60) : 0)
    G.effects?.puff('mist', info.point, 10, 0.05, 1, v.scale(0.4))
    // Whoever moves this one works out the rest.
    if (this.puppet) { if (car.driver === 'player' && !car.puppet) { this.puppet.blamed = this.time.elapsed; if (!this.puppet.rival) G.wanted?.crime(6) } return }
    // Bumper and bonnet take the legs away; the rest follows over the car.
    const push = v.scale(62).addInPlaceFromFloats(0, 90 + hard * 14, 0)
    this.damage(hard * 9, car.driver === 'player' ? 'player' : car.driver === 'guest' ? 'rival' : 'world', push)
    if (!this.down) this.fell(push)
    if (this.doll.active) this.doll.throw(v.scale(0.42).addInPlaceFromFloats(0, 0.6, 0), -0.55, 1)
  }
  damage(amount: number, by: Attacker, push?: Vector3, fists = false) {
    const { body } = this
    if (this.puppet) {
      if (by !== 'player' && by !== 'npc') return
      if (this.puppet.rival && by === 'player' && !G.online?.pvp) return
      if (by === 'player') this.puppet.blamed = this.time.elapsed
      this.puppet.tell(by === 'player', 'hurt', amount, push ?? null, by === 'player')
      return
    }
    if (this.down) { if (push && this.doll.active && push.lengthSquared() > 1e4) this.doll.throw(push.scale(1 / 95)); return }
    this.health -= amount
    if (by === 'rival') { this.angry = 0; const o = G.online?.nearest(this.node.position); if (o) this.scare(o) }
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
    this.dying = 0
    this.lame = 0
    this.twitches = fists ? 0 : Math.floor(rand(0, 4))
    if (this.postpone) { /* He falls when his strength is gone. */ } else if (body) { if (flat && this.doll.active) this.doll.throw((push ?? Vector3.Zero()).scale(0.004)); else this.topple(push ?? new Vector3(rand(-40, 40), 0, rand(-40, 40))) }
    this.startCoroutine(this.bleed(fists))
    if (by === 'player') G.wanted?.crime(this.role === 'cop' ? 40 : this.role === 'citizen' ? fists ? 7 : 16 : fists ? 0.5 : 3)
    if (by === 'player' || (by !== 'rival' && Math.random() < 0.4)) G.game?.drop('cash', this.node.position.add(new Vector3(rand(-0.7, 0.7), 0, rand(-0.7, 0.7))), Math.round(rand(12, this.role === 'citizen' ? 70 : 160)))
    if (this.role !== 'citizen' && by === 'player' && this.weapon !== 'fists') G.player?.give(this.weapon, Math.round(WEAPONS[this.weapon].magazine * 0.8))
    for (const n of G.npcs) if (!n.idle && !n.down && flatDistance(n.node.position, this.node.position) < 25) { if (fists) { if (n.staring > 0) Sound.crowd(0.6 * loudness(n.node.position)) } else n.scare(this.node.position) }
    const done = this.onDown
    this.onDown = null
    done?.()
  }
  /** A pool spreads below the wound once the body has come to rest. */
  private *bleed(fists: boolean) {
    yield 1.9
    if (!this.down || this.idle) return
    if (fists) this.rig.joint('head', pelvis); else this.rig.spot(this.sore.joint, this.sore.at, pelvis)
    G.effects?.stains.pool(pelvis, fists ? rand(0.5, 0.8) : rand(0.8, 1.45))
  }
  get outside(): boolean { return !inCity(this.node.position) }
}
const speedOf = new Vector3()
const velocityOf = (n: Npc): Vector3 => { n.body?.getLinearVelocityToRef(speedOf); return speedOf }
