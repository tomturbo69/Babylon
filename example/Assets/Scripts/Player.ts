import { Vector3 } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity } from '@studio/runtime'
import { along, attract, impact, type Blow, type Outcome } from './lib/fists'
import { HumanRig, type BodyHit } from './lib/human'
import { CURB } from './lib/layout'
import { Chute } from './lib/chute'
import { lakeAt, landHeight } from './lib/land'
import { town } from './lib/town'
import { P, packBlow, type HeroState } from './lib/links'
import { chain, type MoveId } from './lib/moves'
import { STATIONS } from './lib/radio'
import { Ragdoll } from './lib/ragdoll'
import { Sound, type Loop } from './lib/sound'
import type Train from './Train'
import { G, type Attacker, type Target } from './lib/state'
import { angleDelta, cast, clamp, damp, flatDistance, ghost, personBody, rand } from './lib/util'
import { WEAPONS, WEAPON_KEYS, WEAPON_ORDER, type WeaponId } from './lib/weapons'
import { Wounds } from './lib/wounds'
import type Npc from './Npc'
import type Vehicle from './Vehicle'

const SAVE = 'neon-bay-money'
const move = new Vector3(), velocity = new Vector3(), a = new Vector3(), b = new Vector3(), muzzle = new Vector3(), aimAt = new Vector3(), chest = new Vector3()

const RANK: Record<Outcome, number> = { missed: 0, blocked: 1, parried: 1, hit: 2, floored: 3, out: 4 }

/** The hero: walking, shooting, getting in and out of cars, health and money. */
export default class Player extends Behaviour implements Target {
  /** Jogging speed in m/s. @range 1 10 0.1 */
  jogSpeed = 4.8
  /** @range 2 15 0.1 */
  sprintSpeed = 8
  /** @range 1 12 0.1 */
  jumpSpeed = 4.6

  health = 100
  armor = 0
  money = 0
  weapon: WeaponId = 'pistol'
  /** Rounds outside and inside the magazine. A weapon that is missing here is not owned. */
  readonly ammo = new Map<WeaponId, { spare: number; loaded: number }>([['fists', { spare: 0, loaded: 0 }], ['pistol', { spare: 60, loaded: 15 }]])
  car: Vehicle | null = null
  /** Where in the car: 0 = at the wheel. */
  seat = 0
  state: 'alive' | 'dead' | 'busted' = 'alive'
  reloading = 0
  /** Seconds since the last shot. */
  calm = 99
  readonly bleeds = true

  private rig!: HumanRig
  private doll!: Ragdoll
  grounded = true
  private cooldown = 0
  private raised = 0
  private hurt = 0
  private fall = 0
  private steps = 0
  /** Seconds for which the wish to jump is remembered, and until the legs push off. */
  private jump = 0
  private crouch = 0
  private vertical = 0
  /** Seconds a hard landing still slows the hero down. */
  private heavy = 0
  private stopRadio: (() => void) | null = null
  // --- Fist fights ---
  /** Counts the blows thrown, so that opponents notice each one once. */
  strike = 0
  /** Blows landed in a row. */
  combo = 0
  /** Whoever the hero is dealing with. */
  foe: Npc | null = null
  private wounds!: Wounds
  private comboLeft = 0
  /** Seconds since the last blow given or taken. */
  private heat = 99
  private history = ''
  private queued: 'P' | 'K' | '' = ''
  private pause = 0
  private held = 0
  private landed = true
  private blockTime = 0
  private blocking = false
  private stagger = 0
  private dodge = 0
  private readonly lunge = new Vector3()
  // --- Parachute ---
  /** On the back. Everyone who boards an aircraft gets one. */
  hasChute = false
  private chute: Chute | null = null
  private canopy = false
  /** Falls from high up. */
  private diving = false
  private bearing = 0
  private bankTo = 0
  private brakes = 0
  /** Metres to whatever is below, while falling. */
  private below = 0
  private wind: Loop | null = null
  get parachuting(): boolean { return this.canopy }
  private station = Math.floor(Math.random() * STATIONS.length)

  onStart() {
    this.rig = new HumanRig(this.entity)
    this.wounds = new Wounds(this.entity.meshes)
    this.doll = new Ragdoll(this.rig, this.scene)
    void this.instantiate('Assets/Prefabs/Guns.prefab.json', { x: 0, y: -20, z: 0 }).then(guns => this.rig.equip(guns))
    this.rig.hold(this.weapon)
    if (this.body) personBody(this.body, this.scene, true)
    this.money = Number(localStorage.getItem(SAVE)) || 250
    G.player = this
    G.targets.set(this.entity.id, this)
  }
  onDestroy() {
    this.stopRadio?.()
    this.wind?.stop()
    this.chute?.dispose()
    G.targets.delete(this.entity.id)
    if (G.player === this) G.player = null
  }

  /** Where the hero is, on foot or in a car. */
  get position(): Vector3 { return this.node.position }
  /** Metres per second over the ground. */
  pace = 0
  /** Direction the hero faces, in radians. */
  get facing(): number { return this.rig.yaw }
  get aiming(): boolean { return this.raised > 0 }
  /** Squaring up to somebody with bare hands. */
  get brawling(): boolean { return this.weapon === 'fists' && !this.car && this.heat < 7 && !!this.foe }
  get speed(): number { return this.car ? Math.abs(this.car.speed) : Math.hypot(velocity.x, velocity.z) }
  pay(amount: number) {
    this.money = Math.max(0, this.money + Math.round(amount))
    localStorage.setItem(SAVE, String(this.money))
  }
  give(id: WeaponId, rounds = WEAPONS[id].pack) {
    const own = this.ammo.get(id)
    if (own) own.spare += rounds
    else {
      const loaded = Math.min(rounds, WEAPONS[id].magazine)
      this.ammo.set(id, { loaded, spare: rounds - loaded })
      this.equip(id)
    }
  }
  equip(id: WeaponId) {
    if (!this.ammo.has(id) || id === this.weapon) return
    this.weapon = id
    this.reloading = 0
    this.cooldown = 0.2
    this.rig.hold(id)
    Sound.click()
  }

  onFixedUpdate(dt: number) {
    const { body, node: { position: p } } = this
    if (!body) return
    if (this.train) {
      this.train.seat(p)
      body.setLinearVelocity(Vector3.ZeroReadOnly)
      return
    }
    if (this.car) {
      p.copyFrom(this.car.node.position)
      body.setLinearVelocity(Vector3.ZeroReadOnly)
      return
    }
    body.getLinearVelocityToRef(velocity)
    const wasFalling = velocity.y
    // Whoever walks follows kerbs and slopes down; whoever falls has landed when the soles touch.
    const near = this.grounded || Math.abs(velocity.y) < 0.5 ? 0.18 : 0.06
    const ground = cast(this.scene, a.set(p.x, p.y + 0.6, p.z), b.set(p.x, p.y - near, p.z), body)
    const landed = !!ground && velocity.y < 2
    if (landed && !this.grounded && this.fall < -13) this.damage((-this.fall - 12) * 9, 'world')
    if (landed && !this.grounded && this.fall < -2.2) this.touchDown(-this.fall)
    this.grounded = landed
    this.vertical = velocity.y
    this.fall = landed ? 0 : wasFalling
    if (this.glide(dt, landed)) return
    if (this.state !== 'alive') { this.crouch = 0; if (landed) body.setLinearVelocity(velocity.set(0, velocity.y, 0)); return }

    const { input } = this, yaw = G.camera?.yaw ?? 0
    if (this.dodge > 0 || this.stagger > 0 || this.rig.striking) {
      // Blows carry the hero to the opponent; blows taken push the hero back.
      if (this.dodge > 0) { velocity.x = this.lunge.x * 6.4; velocity.z = this.lunge.z * 6.4 }
      else if (this.stagger > 0) { velocity.x = damp(velocity.x, 0, 5, dt); velocity.z = damp(velocity.z, 0, 5, dt) }
      else if (landed) { const go = this.landed ? 0 : 1; velocity.x = damp(velocity.x, this.lunge.x * go, 26, dt); velocity.z = damp(velocity.z, this.lunge.z * go, 26, dt) }
      body.setLinearVelocity(velocity)
      this.jump = this.crouch = 0
      G.game?.pushOut(p, 0.35)
      return
    }
    let x = 0, z = 0
    if (G.started && !G.hud?.away) { x = input.axis('horizontal'); z = input.axis('vertical') }
    const length = Math.hypot(x, z), aiming = this.aiming
    const sprint = input.isDown('ShiftLeft') || input.padDown(10), square = this.brawling && !sprint
    this.heavy -= dt
    const pace = length < 0.1 ? 0 : this.heavy > 0 ? 1.4 : this.blocking ? 1.6 : aiming || square ? 3 : sprint ? this.sprintSpeed : this.jogSpeed
    move.set(0, 0, 0)
    if (length > 0.1) {
      move.set((x * Math.cos(yaw) + z * Math.sin(yaw)) / length, 0, (z * Math.cos(yaw) - x * Math.sin(yaw)) / length)
      if (!aiming && !square) this.rig.yaw += angleDelta(this.rig.yaw, Math.atan2(move.x, move.z)) * (1 - Math.exp(-14 * dt))
    }
    const rate = landed ? 14 : 2.5
    velocity.x = damp(velocity.x, move.x * pace, rate, dt)
    velocity.z = damp(velocity.z, move.z * pace, rate, dt)
    // The knees bend first: briefly at a run, longer from standing.
    this.jump -= dt
    if (this.jump > 0 && landed && this.crouch <= 0) { this.crouch = pace > 3.5 ? 0.05 : 0.13; this.jump = 0 }
    else if (this.crouch > 0 && (this.crouch -= dt) <= 0 && landed) { velocity.y = this.vertical = this.jumpSpeed; this.grounded = false; Sound.step(0.9) }
    body.setLinearVelocity(velocity)
    G.game?.pushOut(p, 0.35)
  }

  /** Metres of air below, up to so many. */
  private drop(most: number): number {
    const p = this.node.position, hit = cast(this.scene, a.set(p.x, p.y + 0.5, p.z), b.set(p.x, p.y - most, p.z), this.body)
    return hit ? p.y - hit.point.y : Math.min(most, p.y + 1.3)
  }
  /** Falling with a parachute and flying under it. True while it decides where the hero goes. */
  private glide(dt: number, landed: boolean): boolean {
    const { body, input } = this
    if (landed || this.state !== 'alive' || !body) {
      if (this.canopy) this.chute?.drop()
      if (this.canopy || this.diving) this.hasChute = this.hasChute && !this.canopy
      this.canopy = this.diving = false
      return false
    }
    if (!this.canopy && (!this.hasChute || (velocity.y > -5 && !this.diving))) return false
    this.below = this.drop(140)
    if (!this.canopy && !this.diving) { if (this.below < 14) return false; this.diving = true; this.bearing = this.rig.yaw; G.hud?.toast('Space opens the parachute.') }
    const steers = G.started && !G.hud?.away, x = steers ? input.axis('horizontal') : 0, z = steers ? input.axis('vertical') : 0
    if (!this.canopy) {
      const yaw = this.bearing = G.camera?.yaw ?? this.bearing, k = 1 - Math.exp(-0.7 * dt), s = Math.sin(yaw), c = Math.cos(yaw)
      velocity.x += ((s * Math.max(0.15, z) + c * x) * 21 - velocity.x) * k; velocity.z += ((c * Math.max(0.15, z) - s * x) * 21 - velocity.z) * k
      velocity.y = Math.max(velocity.y, -54)
      this.rig.yaw += angleDelta(this.rig.yaw, yaw) * (1 - Math.exp(-4 * dt))
      body.setLinearVelocity(velocity)
      // Nobody has to die because a key was missed.
      if (this.below < 60 && velocity.y < -20) this.openChute()
      return true
    }
    this.bankTo = damp(this.bankTo, x, 2.6, dt)
    this.brakes = damp(this.brakes, Math.max(0, -z), 4, dt)
    this.bearing += this.bankTo * (0.95 + 0.35 * Math.max(0, z)) * dt
    const dive = Math.max(0, z), full = this.chute?.open ?? 1, ahead = (8.6 + 5.4 * dive - 5.4 * this.brakes) * full, sink = 4.4 + 4.2 * dive - 2.1 * this.brakes + Math.abs(this.bankTo) * 1.7, k = 1 - Math.exp(-(0.6 + 1.8 * full) * dt)
    velocity.x += (Math.sin(this.bearing) * ahead - velocity.x) * k; velocity.z += (Math.cos(this.bearing) * ahead - velocity.z) * k
    velocity.y += (-sink - velocity.y) * (1 - Math.exp(-(0.4 + 3.4 * full) * dt)) + 9.81 * full * dt
    this.rig.yaw = this.bearing
    body.setLinearVelocity(velocity)
    return true
  }
  openChute() {
    if (this.canopy || !this.hasChute || this.grounded || this.car) return
    this.chute ??= new Chute(this.scene)
    this.chute.unfold()
    this.canopy = true; this.diving = false; this.bankTo = this.brakes = 0
    this.bearing = Math.hypot(velocity.x, velocity.z) > 4 ? Math.atan2(velocity.x, velocity.z) : this.rig.yaw
    Sound.canopy(); G.camera?.shake(0.35)
    G.hud?.toast('A and D steer, S brakes, W goes faster. F lets go.')
  }
  /** Lets go of the wing in the air, for whoever dares. */
  private cutAway() { this.chute?.drop(); this.canopy = false; this.hasChute = false }

  /** Feet meet the ground at so many metres per second. */
  private touchDown(speed: number) {
    const hard = clamp((speed - 3) / 8, 0, 1)
    Sound.step(1.1 + hard)
    G.camera?.sink(0.5 + 2.2 * hard)
    if (speed < 6.5) return
    Sound.thud(0.25 + 0.5 * hard)
    G.camera?.shake(0.12 + 0.4 * hard)
    G.effects?.puff('dust', chest.copyFrom(this.node.position), 4 + Math.round(8 * hard), 0.25)
    this.heavy = 0.15 + 0.45 * hard
  }

  onUpdate(dt: number) {
    const { input } = this
    if (dt <= 0) return
    this.cooldown -= dt
    this.calm += dt
    this.hurt += dt
    if (this.hasChute || this.chute) {
      this.chute ??= new Chute(this.scene)
      this.chute.update(dt, this.node.position, this.rig.yaw, this.hasChute && !this.car && !this.train && this.state === 'alive', this.bankTo, this.brakes, this.rig.dive)
    }
    const rush = this.car || this.grounded ? 0 : clamp((velocity.length() - 5) / 48, 0, 1)
    if ((this.diving || this.canopy) && !this.wind) this.wind = Sound.wind()
    if (this.wind) { this.wind.set(rush, 1, 0); if (!this.diving && !this.canopy) { this.wind.stop(); this.wind = null } }
    this.raised = Math.max(0, this.raised - dt)
    if (this.state === 'alive' && this.hurt > 6 && this.health < 60) this.health = Math.min(60, this.health + dt * 4)
    if (this.car?.spec.mode !== 'boat' && this.node.position.y < (lakeAt(this.node.position.x, this.node.position.z) ?? -1.3) - 0.9) this.rescue()

    if (this.state === 'alive' && G.started && !G.hud?.shopOpen && !G.hud?.away) {
      if (this.canopy) { if (input.pressed('KeyF')) this.cutAway() } else if (input.pressed('KeyF') || input.pressed('KeyE') || input.padPressed(3)) { if (!G.game?.interact(input.pressed('KeyE'))) { if (this.car) this.leaveCar(); else if (!this.train) this.enterCar() } }
      if (this.train) return
      this.updateFight(dt)
      this.updateWeapon(dt)
      if (this.car) this.drive()
      else if ((input.pressed('Space') || input.padPressed(0)) && this.diving) this.openChute()
      else if (input.pressed('Space') || input.padPressed(0)) { if (!this.sidestep()) this.jump = 0.15 }
    } else if (this.car && !this.seat) this.car.release()
    else { this.stagger -= dt; this.dodge -= dt; this.blocking = false }

    if (this.car) { this.sit(dt, this.car); return }
    this.wounds.soak(dt)
    if (this.state === 'dead') { this.doll.update(dt, this.node); return }
    const square = this.brawling && !(input.isDown('ShiftLeft') || input.padDown(10)), foe = this.foe
    if (foe && (square || (this.rig.striking && !this.landed)) && !this.aiming) this.rig.yaw += angleDelta(this.rig.yaw, Math.atan2(foe.node.position.x - this.node.position.x, foe.node.position.z - this.node.position.z)) * (1 - Math.exp(-16 * dt))
    if (this.aiming && G.camera) this.rig.yaw += angleDelta(this.rig.yaw, G.camera.yaw) * (1 - Math.exp(-22 * dt))
    const speed = this.pace = Math.hypot(velocity.x, velocity.z)
    this.flags = (this.aiming ? P.aim : 0) | (this.grounded ? 0 : P.air) | (this.crouch > 0 ? P.crouch : 0) | (this.canopy ? P.hang : 0) | (this.diving ? P.dive : 0) | (square || this.blocking || this.stagger > 0 ? P.fight : 0) | (this.blocking ? P.block : 0)
      | ((square || this.stagger > 0) && velocity.x * Math.sin(this.rig.yaw) + velocity.z * Math.cos(this.rig.yaw) < -0.3 ? P.back : 0)
    this.rig.update(dt, { speed: this.state === 'busted' ? 0 : speed, grounded: this.grounded, aiming: this.aiming, pitch: G.camera?.pitch ?? 0, rising: this.canopy ? -2 : this.vertical, crouch: this.crouch > 0, hang: this.canopy, dive: this.diving,
      fight: square || this.blocking || this.stagger > 0, block: this.blocking, back: (square || this.stagger > 0) && velocity.x * Math.sin(this.rig.yaw) + velocity.z * Math.cos(this.rig.yaw) < -0.3 })
    if (this.grounded && speed > 1 && (this.steps += speed * dt) > 2.1) { this.steps = 0; Sound.step(0.5 + speed / 16) }
  }

  private flags = 0
  private lastBlow: MoveId = 'jab'
  /** What the others have to know. */
  describe(s: HeroState) {
    const { car, rig, pointAt: to } = this, aims = this.aiming || this.pending > 0
    s.yaw = car ? (aims ? Math.atan2(to.x, to.z) : car.yaw) : rig.yaw
    s.pitch = car ? (aims ? Math.asin(clamp(to.y, -1, 1)) : 0) : G.camera?.pitch ?? 0
    s.weapon = WEAPON_ORDER.indexOf(this.weapon)
    s.health = clamp(Math.ceil(this.health), 0, 255)
    s.blow = this.strike ? packBlow(this.lastBlow, this.strike % 15 + 1) : 0
    s.flags = this.state === 'dead' ? P.down : (car ? (aims ? P.aim : 0) : this.train ? P.away : this.flags) | (this.hasChute && !car ? P.pack : 0)
  }
  /** Another player's car hits the hero. */
  onCollisionEnter(other: Entity, info: CollisionInfo) {
    const car = [...G.cars].find(c => c.entity.id === other.id)
    if (!car?.puppet || car.driver !== 'guest' || this.car || this.state !== 'alive' || !G.online?.pvp) return
    // Whoever steps out is still touching it.
    if (car === this.left && this.time.elapsed - this.leftAt < 1.5) return
    const { vx, vy, vz } = car.puppet.object.pose, hard = Math.hypot(vx, vz)
    if (hard < 5) return
    G.online.blame(car.puppet.object.holder)
    Sound.thud(0.8)
    G.effects?.puff('mist', info.point, 10, 0.05, 1)
    this.damage(hard * 6, 'rival', new Vector3(vx, vy, vz).scale(50).addInPlaceFromFloats(0, 90 + hard * 12, 0))
  }

  private drive() {
    const { input } = this, car = this.car!
    if (this.seat) { if (input.pressed('KeyT')) this.toggleRadio(); if (car.wrecked) this.leaveCar(); return }
    car.control(input, this.time.delta)
    if (input.pressed('KeyH')) { Sound.horn(1, 0.45, car.spec.bike ? 1.3 : 1); G.online?.horn(car) }
    if (input.pressed('KeyT') && !car.spec.bike) this.toggleRadio()
    if (car.wrecked) this.leaveCar()
  }
  /** Puts the hero on the driver's seat. */
  private sit(dt: number, car: Vehicle) {
    const seat = car.seats[this.seat] ?? car.spec.seat, [x, y, z] = seat, q = car.attitude
    this.rig.yaw = 0
    // Before the pose, because the weapon is placed with it.
    this.node.rotationQuaternion ??= q.clone()
    this.node.rotationQuaternion.copyFrom(q)
    car.onFrame(x, y - this.rig.hips, z, this.node.position)
    this.rig.update(dt, { speed: 0, grounded: true, aiming: this.aiming, pitch: 0, sit: true, ride: this.seat > 0, point: this.pointAt, saddle: car.spec.bike, seat, bars: car.bars })
    this.wounds.soak(dt)
    if (this.pending > 0 && ((this.pending -= dt) <= 0 || this.rig.drawn > 0.75)) { this.pending = 0; this.shoot() }
  }
  onLateUpdate() {
    if (!this.car) return
    const [x, y, z] = this.car.seats[this.seat] ?? this.car.spec.seat
    this.node.rotationQuaternion!.copyFrom(this.car.attitude)
    this.car.onFrame(x, y - this.rig.hips, z, this.node.position)
    this.rig.carryGun()
  }
  private toggleRadio() {
    this.stopRadio?.()
    this.stopRadio = null
    // One further each time; after the last station comes silence.
    this.station = (this.station + 1) % (STATIONS.length + 1)
    if (this.station < STATIONS.length) this.stopRadio = Sound.radio(this.station)
    G.hud?.toast(STATIONS[this.station]?.name ?? 'Radio off')
  }

  /** The skytrain that carries the hero. */
  train: Train | null = null
  board(train: Train) {
    this.train = train
    this.raised = 0
    if (this.body) ghost(this.body)
    this.rig.visible = false
    Sound.door()
  }
  alight() {
    const { train } = this
    if (!train) return
    this.train = null
    this.rig.visible = true
    const at = train.platform(new Vector3())
    this.warp(at.x, at.z, G.camera?.yaw)
    this.node.position.y = at.y + 0.05
    Sound.door()
  }
  private enterCar() {
    let best: Vehicle | null = null, near = 4.2
    for (const c of G.cars) {
      const d = Vector3.Distance(c.node.position, this.node.position) - (Math.max(c.spec.size[2], c.spec.mode === 'plane' ? 8 : 0) / 2 - 1)
      if (!c.wrecked && d < near && c.node.position.y > -3) { near = d; best = c }
    }
    if (!best || Math.abs(best.speed) > 14) return
    if (!best.puppet) { this.getIn(best); return }
    const car = best, online = G.online
    if (car.driver === 'guest') {
      // Beside another player, if there is room.
      const seat = car.seats.findIndex((s, k) => k > 0 && !online?.taken(car, k) && !car.riders.some(r => !r.dead && r.seat.every((v, i) => Math.abs(v - s[i]!) < 0.05)))
      if (seat > 0) this.getIn(car, seat); else G.hud?.toast('No seat is free.')
      return
    }
    if (this.asking || !online) return
    this.asking = true
    void online.take(car).then(ok => {
      this.asking = false
      if (!ok || car.puppet) G.hud?.toast('Somebody else has it.')
      else if (this.state === 'alive' && !this.car && !this.train && !car.wrecked && Vector3.Distance(car.node.position, this.node.position) < car.spec.size[2] / 2 + 6) this.getIn(car)
    })
  }
  private asking = false
  /** The vehicle it was in last, and until when. */
  private left: Vehicle | null = null
  private leftAt = 0
  /** Another player's car only has room beside or behind the driver. */
  private getIn(best: Vehicle, seat = 0) {
    this.seat = seat
    // Whoever flies along gets one as well: the pilot may jump first.
    const packed = /^(plane|heli)$/.test(best.spec.mode ?? '') && !this.hasChute
    if (packed) this.hasChute = true
    if (seat) {
      this.car = best
      this.raised = 0
      if (this.body) ghost(this.body)
      Sound.door()
      G.camera?.follow(best)
      G.hud?.toast(`You ride with ${G.online?.nameOf(best.puppet?.object.holder ?? 0) ?? 'somebody'}. F gets you out${packed ? ', with a parachute on your back: Space opens it' : ''}.`)
      return
    }
    if (best.driver === 'traffic') G.wanted?.crime(9)
    if (best.riders.length) G.traffic?.ejectDriver(best)
    best.runaway = 0
    if (/^(Police|ThaiPolice|PoliceHeli|Swatvan|Tank)$/.test(best.kind)) G.wanted?.crime(best.kind === 'Tank' ? 150 : 26)
    this.car = best
    if (best.driver === 'none') Sound.starter()
    best.driver = 'player'
    best.siren = false
    best.handbrake = false
    this.raised = 0
    if (this.body) ghost(this.body)
    if (best.spec.bike) Sound.stand(); else Sound.door()
    if (packed) G.hud?.toast('Parachute on your back. Jump out with F, open it with Space.')
    G.camera?.follow(best)
    if (!this.stopRadio && !best.spec.bike && best.spec.mode === 'car' && this.station < STATIONS.length) { this.stopRadio = Sound.radio(this.station); G.hud?.toast(STATIONS[this.station]!.name) }
    G.missions?.enteredCar(best)
  }
  /** Whoever drove has left the game: the hero moves over from the seat beside. */
  takeWheel() {
    if (!this.car || !this.seat) return
    this.seat = 0
    this.car.driver = 'player'
    G.hud?.toast('Your driver has left. You are at the wheel now.')
  }
  /** Over the handlebars, at so many metres per second. */
  thrown(velocity: Vector3, hard: number) {
    const car = this.car
    if (!car) return
    car.onFrame(0, car.spec.seat[1] + 0.35, 0.2, b)
    this.leaveCar(true)
    this.node.position.copyFrom(b)
    this.body?.setLinearVelocity(velocity)
    G.camera?.shake(0.9)
    this.damage(Math.min(70, (hard - 5) * 3.6), 'world')
  }
  leaveCar(thrown = false) {
    this.pending = 0
    const car = this.car
    if (!car) return
    const half = car.spec.size[0] / 2 + 0.55, p = this.node.position
    // First free spot: left door, right door, on the roof.
    let placed = false
    for (const side of [-half, half]) {
      car.local(side, 0.8, 0.2, a)
      if (cast(this.scene, car.local(0, 0.8, 0.2, b), a, car.body)) continue
      p.set(a.x, a.y - 0.7, a.z)
      placed = true
      break
    }
    if (!placed) p.copyFrom(car.local(0, car.spec.size[1] + 0.2, 0, a))
    this.rig.yaw = car.yaw
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.rig.hold(this.weapon)
    const keep = car.body?.getLinearVelocity().scale(car.spec.mode === 'plane' || car.spec.mode === 'heli' ? 0.95 : 0.6) ?? Vector3.Zero()
    this.car = null
    this.left = car
    this.leftAt = this.time.elapsed
    if (!this.seat) {
      car.driver = 'none'
      car.throttle = car.steer = 0
      car.handbrake = Math.abs(car.speed) < 8
    }
    this.seat = 0
    if (this.body) { personBody(this.body, this.scene, true); this.body.setLinearVelocity(keep) }
    this.stopRadio?.()
    this.stopRadio = null
    if (!thrown && Math.abs(car.speed) > 11 && car.spec.mode !== 'boat' && !(this.hasChute && this.drop(9) > 8.9)) this.damage((Math.abs(car.speed) - 9) * 2.2, 'world')
    if (!car.spec.bike) Sound.door(); else if (!thrown) Sound.stand()
    G.camera?.follow(null)
  }

  private updateWeapon(dt: number) {
    const { input } = this
    WEAPON_ORDER.forEach((id, i) => { if (input.pressed(WEAPON_KEYS[i]!)) this.equip(id) })
    // Mounted guns are fired by the vehicle itself.
    if (!this.seat && (this.car?.spec.armed || this.car?.spec.mode === 'tank')) return
    if (input.pressed('KeyG') && G.effects?.planted) { Sound.click(); G.effects.detonate() }
    if (input.wheel) {
      const own = WEAPON_ORDER.filter(id => this.ammo.has(id)), i = own.indexOf(this.weapon)
      this.equip(own[(i + (input.wheel > 0 ? 1 : own.length - 1)) % own.length]!)
    }
    const gun = WEAPONS[this.weapon], rounds = this.ammo.get(this.weapon)!
    if (this.reloading > 0 && (this.reloading -= dt) <= 0) {
      const n = Math.min(gun.magazine - rounds.loaded, rounds.spare)
      rounds.loaded += n
      rounds.spare -= n
    }
    // Bare hands have a chapter of their own, and nobody shoots in the middle of a kick.
    const armed = this.weapon !== 'fists'
    if (!armed || (this.rig.striking && !this.car)) return
    if (input.pressed('KeyR') && rounds.loaded < gun.magazine) this.reload()
    if ((input.mouseDown('right') || input.padDown(4)) && (!this.car || gun.driveBy)) this.raised = Math.max(this.raised, 0.12)
    if (this.car && this.raised > 0) this.pointAt.copyFrom(G.camera?.forward ?? Vector3.Forward())
    const fire = gun.auto ? input.mouseDown() || input.padDown(5) : input.mousePressed() || input.padPressed(5)
    if (!fire || this.cooldown > 0 || this.reloading > 0) return
    if (this.car && !gun.driveBy) return
    if (rounds.loaded <= 0) { if (rounds.spare > 0) this.reload(); else { Sound.click(); this.cooldown = 0.25 } return }
    rounds.loaded--
    // Out of the window first, then fire.
    if (this.car && this.rig.drawn < 0.75) { this.raised = 0.9; this.cooldown = 0.3; this.pending = 0.28 } else if (gun.thrown) this.toss(); else this.shoot()
    if (rounds.loaded <= 0) this.reload()
  }
  private reload() {
    const rounds = this.ammo.get(this.weapon)!
    if (this.reloading > 0 || rounds.spare <= 0) return
    this.reloading = WEAPONS[this.weapon].reload
    Sound.reload()
  }
  private toss() {
    const camera = G.camera
    if (!camera) return
    this.cooldown = WEAPONS[this.weapon].delay
    this.calm = 0
    this.rig.yaw = camera.yaw
    this.rig.punch()
    const near = this.weapon === 'c4', power = near ? 5 : 15.5, kind = this.weapon as 'grenade' | 'molotov' | 'c4'
    const from = this.node.position.add(new Vector3(Math.sin(camera.yaw) * 0.4 + Math.cos(camera.yaw) * 0.25, 1.65, Math.cos(camera.yaw) * 0.4 - Math.sin(camera.yaw) * 0.25))
    const speed = camera.forward.scale(power).add(new Vector3(velocity.x, near ? 1 : 4.2, velocity.z))
    G.effects?.toss(kind, from, speed, 'player')
    if (near) G.hud?.toast('Charge placed. G sets it off.')
  }
  // --- Fist fights ------------------------------------------------------------------------------------------------------
  /** The one who matters most: near, and in the direction the hero walks or looks. */
  private seek(range: number): Npc | null {
    const p = this.node.position, yaw = move.lengthSquared() > 0.01 ? Math.atan2(move.x, move.z) : G.camera?.yaw ?? this.rig.yaw
    let best: Npc | null = null, least = Infinity
    for (const n of G.npcs) {
      if (n.idle || n.down || !n.entity.enabled) continue
      const q = n.node.position, d = Math.hypot(q.x - p.x, q.z - p.z)
      if (d > range || Math.abs(q.y - p.y) > 1.3) continue
      const cost = d + Math.abs(angleDelta(yaw, Math.atan2(q.x - p.x, q.z - p.z))) * 1.1 - (n === this.foe ? 0.5 : 0) + (n.onFloor ? 1.2 : 0) - (n.angry > 0 || n.hostile ? 1.5 : 0)
      if (cost < least) { least = cost; best = n }
    }
    return best
  }
  private updateFight(dt: number) {
    const { input, rig } = this
    this.wounds.fist = this.weapon === 'fists' && !this.car ? rig.fists : 0
    this.heat += dt; this.pause += dt
    this.stagger -= dt; this.dodge -= dt
    if ((this.comboLeft -= dt) < 0) this.combo = 0
    if (this.hurt > 60 && this.wounds.any) this.wounds.heal()
    if (this.car) { this.foe = null; this.blocking = false; return }
    const bare = this.weapon === 'fists', p = this.node.position
    if (!rig.striking) {
      const near = this.seek(this.heat < 7 ? 6 : 3)
      this.foe = near && (this.heat < 7 || near.angry > 0 || near.hostile) ? near : null
      if (this.foe && (this.foe.angry > 0 || (this.foe.hostile && this.foe.unarmed)) && this.heat > 6) this.heat = 6
    }
    const block = bare && !rig.striking && this.dodge <= 0 && (input.isDown('KeyQ') || input.padDown(4))
    this.blockTime = block ? this.blockTime + dt : 0
    this.blocking = block

    this.held = bare && (input.mouseDown() || input.padDown(5)) ? this.held + dt : 0
    if (bare && (input.mousePressed() || input.padPressed(5))) this.queued = 'P'
    if (input.pressed('KeyV') || (bare && (input.mousePressed('right') || input.padPressed(2)))) this.queued = 'K'
    const blow = rig.striking, t = rig.progress
    if (blow && !this.landed && t >= blow.hit) this.land()
    if (this.stagger > 0 || this.dodge > 0 || (blow && t < blow.free)) return
    // Holding the button swings from far behind.
    if (!this.queued && this.held > 0.34 && this.held < 9) { this.held = 9; this.begin('haymaker', 'P'); return }
    const key = this.queued
    if (!key || (!blow && this.cooldown > 0.35)) return
    this.queued = ''
    if (this.pause > 0.75) this.history = ''
    const speed = Math.hypot(velocity.x, velocity.z), foe = this.seek(3.4), fallen = foe?.onFloor && Math.hypot(foe.node.position.x - p.x, foe.node.position.z - p.z) < 2.4
    this.history = (this.history + key).slice(-9)
    const id: MoveId = fallen ? 'stomp' : speed > 6 && this.grounded ? (key === 'K' ? 'flying' : 'haymaker') : chain(this.history)
    this.begin(id, key)
    // A kick ends what the punches began.
    if (id === 'roundhouse' || id === 'uppercut' || fallen) this.history = ''
  }
  private begin(id: MoveId, key: 'P' | 'K') {
    const { rig } = this, p = this.node.position
    const foe = this.seek(id === 'flying' ? 6 : 3.4)
    this.blocking = false
    rig.strike(id)
    const blow = rig.striking!, before = blow.hit * blow.seconds
    this.strike++
    this.lastBlow = id
    this.landed = false
    this.pause = 0
    this.raised = 0
    this.cooldown = blow.seconds * blow.free
    if (foe) { this.foe = foe; this.heat = Math.min(this.heat, 5) }
    if (foe) {
      along(p, foe.node.position, this.lunge)
      const gap = flatDistance(p, foe.node.position) - (blow.kick ? 1.2 : 1)
      this.lunge.scaleInPlace(clamp(gap / before, 0, id === 'flying' ? 11 : 7))
    } else {
      if (move.lengthSquared() > 0.01) this.rig.yaw = Math.atan2(move.x, move.z)
      else if (key === 'P' || this.weapon !== 'fists') this.rig.yaw = G.camera?.yaw ?? this.rig.yaw
      this.lunge.set(Math.sin(rig.yaw), 0, Math.cos(rig.yaw)).scaleInPlace(id === 'flying' ? 8 : 1.2)
    }
    if (id === 'flying' && this.body) { this.body.setLinearVelocity(velocity.set(this.lunge.x, 3.1, this.lunge.z)); this.grounded = false }
    Sound.swing(0.8, blow.power)
    if (blow.power > 0.5) Sound.grunt(0.22, 118, 0.17)
  }
  /** The moment fist or foot arrives. */
  private land() {
    const { rig } = this, blow = rig.striking!, p = this.node.position
    this.landed = true
    const reached = [...G.npcs].filter(n => !n.idle && !n.down && n.entity.enabled && Math.abs(n.node.position.y - p.y) < 1.3)
      .map(n => ({ n, d: flatDistance(p, n.node.position), turn: Math.abs(angleDelta(rig.yaw, Math.atan2(n.node.position.x - p.x, n.node.position.z - p.z))) }))
      // Someone on the ground is longer than wide.
      .filter(x => x.d < blow.reach + (x.n.onFloor ? 0.9 : 0.1) && x.turn < (blow.wide ? 1.15 : 0.8) && (!x.n.onFloor || blow.id === 'stomp' || blow.id === 'low')).sort((x, y) => x.d - y.d)
    let best: Outcome = 'missed'
    const scale = 1 + Math.min(this.combo, 10) * 0.03
    for (const { n } of blow.wide ? reached.slice(0, 3) : reached.slice(0, 1)) {
      const outcome = n.struck({ move: blow, from: p, scale })
      if (RANK[outcome] > RANK[best]) best = outcome
      if (outcome !== 'blocked') this.combo++
    }
    if (best === 'missed') { this.hitThing(blow.reach, blow.power, !!blow.kick); return }
    this.heat = 0
    this.comboLeft = 2.6
    G.hud?.hitMarker(RANK[best] >= RANK.floored)
    G.camera?.shake(0.22 + 0.5 * blow.power)
    if (best === 'out') G.effects?.hold(blow.power > 0.7 ? 620 : 380, 0.22)
    else if (best !== 'blocked') G.effects?.hold(35 + 75 * blow.power, 0.05)
    if (!blow.kick && best !== 'blocked' && blow.power > 0.4) { rig.joint(blow.spin < 0 ? 'fistL' : 'fistR', chest); G.effects?.puff('blood', chest, 2, 0.03, 0.4) }
  }
  /** Walls, cars and street furniture. */
  private hitThing(reach: number, power: number, kick: boolean) {
    const p = this.node.position, h = kick ? 0.8 : 1.35, yaw = this.rig.yaw
    const hit = cast(this.scene, a.set(p.x, p.y + h, p.z), b.set(p.x + Math.sin(yaw) * reach, p.y + h, p.z + Math.cos(yaw) * reach), this.body)
    if (!hit) return
    const target = G.targets.get(hit.id ?? ''), at = hit.point.clone()
    if (target?.bleeds) return
    G.effects?.puff('dust', at, 4)
    Sound.thud(0.5 + power * 0.4)
    G.camera?.shake(0.15 + 0.2 * power)
    if (target) { target.damage(kick ? 9 : 4, 'player', new Vector3(Math.sin(yaw), 0.1, Math.cos(yaw)).scale(400 * power)); Sound.crash(0.25 * power) }
  }
  /** A quick step out of the line, during which nothing lands. */
  private sidestep(): boolean {
    if (!this.brawling || !this.grounded || this.dodge > -0.25 || move.lengthSquared() < 0.01) return false
    this.rig.drop()
    this.lunge.copyFrom(move)
    this.dodge = 0.26
    this.queued = ''
    Sound.swing(0.6, 0.4)
    return true
  }
  /** An opponent's blow arrives. */
  struck(blow: Blow): Outcome {
    if (this.state !== 'alive' || this.car || this.dodge > 0) return 'missed'
    const { move: m, from, scale } = blow, p = this.node.position, { rig } = this
    const faces = Math.abs(angleDelta(rig.yaw, Math.atan2(from.x - p.x, from.z - p.z))) < 1.3
    this.heat = 0
    attract(p, this.time.elapsed)
    if (this.blocking && faces) {
      Sound.guard(0.9)
      if (this.blockTime < 0.24) { G.camera?.shake(0.3); G.effects?.hold(170, 0.18); G.effects?.puff('dust', rig.joint('fistL', chest), 4); return 'parried' }
      rig.flinch((p.x - from.x) * 0.5, (p.z - from.z) * 0.5, m.power * 0.4, 0, 0.2)
      G.camera?.shake(0.12 + 0.2 * m.power)
      this.damage(m.damage * scale * 0.15, blow.by ?? 'npc')
      return 'blocked'
    }
    impact(rig, this.wounds, p, blow)
    Sound.grunt(0.3 + 0.2 * m.power, 122, 0.16 + 0.16 * m.power)
    G.camera?.shake(0.35 + 0.5 * m.power)
    this.combo = 0
    this.damage(m.damage * scale, blow.by ?? 'npc')
    if (this.state !== 'alive') return 'out'
    // Light blows do not stop a swing that has begun.
    if (m.power > 0.4 || !rig.striking) { rig.drop(); this.landed = true; this.queued = ''; this.stagger = 0.1 + 0.32 * m.power; along(from, p, this.lunge); this.body?.getLinearVelocityToRef(velocity); this.body?.setLinearVelocity(velocity.set(this.lunge.x * (0.6 + 3.4 * m.power), velocity.y, this.lunge.z * (0.6 + 3.4 * m.power))) }
    return 'hit'
  }
  get scoped(): number { return this.aiming && !this.car && this.input.mouseDown('right') ? WEAPONS[this.weapon].scope ?? 0 : 0 }
  private pending = 0
  private readonly pointAt = new Vector3(0, 0, 1)
  private shoot() {
    const gun = WEAPONS[this.weapon], camera = G.camera, fx = G.effects
    if (!camera || !fx) return
    this.cooldown = gun.delay
    this.calm = 0
    this.raised = Math.max(this.raised, 0.9)
    const ignore = this.car ? this.car.body : this.body, shooter = { body: ignore, person: this, car: this.car }
    camera.target(aimAt, shooter)
    if (this.car) {
      this.rig.recoil()
      this.rig.muzzle(muzzle)
      chest.copyFrom(muzzle)
      this.pointAt.copyFrom(aimAt).subtractInPlace(muzzle).normalize()
    }
    else {
      this.rig.yaw = camera.yaw
      this.rig.recoil()
      chest.copyFrom(this.node.position); chest.y += 1.45
      this.rig.muzzle(muzzle)
    }
    Sound.shot(gun.id, 0.55)
    camera.kick(gun.id === 'shotgun' ? 0.03 : gun.id === 'launcher' ? 0.04 : gun.id === 'sniper' ? 0.035 : gun.id === 'magnum' ? 0.03 : gun.id === 'rifle' ? 0.011 : 0.008)
    fx.flash(muzzle)
    if (gun.id === 'launcher') fx.rocket(muzzle, aimAt.subtract(muzzle).normalize(), 'player', ignore)
    else for (let i = 0; i < gun.pellets; i++) {
      const dir = aimAt.subtract(chest).normalize(), wide = gun.spread * (this.input.mouseDown('right') ? 0.45 : 1) * (gun.pellets > 1 ? 1 : 0.5 + this.speed * 0.1)
      dir.x += rand(-wide, wide); dir.y += rand(-wide, wide); dir.z += rand(-wide, wide)
      fx.bullet(chest, muzzle, dir.normalize(), gun.range, gun.damage, 'player', shooter)
    }
    G.wanted?.shotFired(this.node.position)
  }

  meets(from: Vector3, way: Vector3, range: number): BodyHit | null { return this.state === 'busted' ? null : this.rig.hit(from, way, range, 0.03) }
  /** A bullet arrives. */
  shot(hit: BodyHit, way: Vector3, damage: number, by: Attacker) {
    this.wounds.pierce(HumanRig.nameOf(hit.joint), hit.at, rand(0.03, 0.05))
    if (this.state === 'dead') { this.doll.push(hit.point, way.scale(1.5)); return }
    this.rig.flinch(way.x, way.z, 0.3, 0, 0.3)
    G.camera?.shake(0.3)
    // Nobody wants to restart because of one lucky bullet.
    this.damage(Math.min(damage, 34), by)
  }
  shotInCar(damage: number, by: Attacker = 'npc') { G.camera?.shake(0.3); this.damage(Math.min(damage, 30), by) }
  damage(amount: number, by: Attacker, push?: Vector3) {
    if (this.state !== 'alive' || (by === 'rival' && !G.online?.pvp)) return
    if (this.car && by === 'npc') { this.car.damage(amount * 2, by); amount *= 0.45 }
    const soaked = Math.min(this.armor, amount * 0.75)
    this.armor -= soaked
    // Armour plate keeps the crew safe.
    this.health -= this.car?.spec.mode === 'tank' ? 0 : amount - soaked
    this.hurt = 0
    G.hud?.hurt(amount)
    if (push && !this.car) this.body?.applyImpulse(push, this.node.position)
    if (this.health <= 0) this.end('dead')
  }
  /** Dead or arrested: wait a moment, then start again at the hospital or the police station. */
  end(how: 'dead' | 'busted') {
    if (this.state !== 'alive') return
    // First of all, because a jump from a moving car hurts as well, and nobody dies twice.
    this.state = how
    if (this.car) this.leaveCar()
    this.health = Math.max(0, this.health)
    this.reloading = 0
    if (how === 'dead' && this.body) {
      const speed = this.body.getLinearVelocity()
      ghost(this.body)
      this.doll.start(speed, 0.6)
      this.doll.throw(new Vector3(rand(-0.6, 0.6), 0.3, rand(-0.6, 0.6)), 1.3, 0.4)
    }
    Sound.failed()
    G.hud?.big(how === 'dead' ? 'WASTED' : 'BUSTED', how === 'dead' ? '#ff4058' : '#5aa9ff', 4)
    G.missions?.fail(how === 'dead' ? 'You died.' : 'You were arrested.')
    if (how === 'dead') G.online?.died()
    this.time.scale = how === 'dead' && !G.online?.playing ? 0.4 : 1
    this.startCoroutine(this.recover(how))
  }
  private *recover(how: 'dead' | 'busted') {
    yield how === 'dead' && this.time.scale < 1 ? 1.6 : 3.6
    const place = how === 'dead' ? town().places.hospital : town().places.police
    this.time.scale = 1
    this.pay(-Math.min(this.money * 0.12, 5000))
    G.wanted?.clear()
    this.state = 'alive'
    this.health = 100
    this.wounds.heal()
    this.armor = 0
    this.warp(place.x, place.z)
  }
  /** The click that starts or resumes the game is no shot. */
  hold() { this.cooldown = Math.max(this.cooldown, 0.4) }
  /** Moves the hero, for example after an arrest or a swim. */
  warp(x: number, z: number, yaw = Math.PI) {
    if (this.car) this.leaveCar()
    if (this.train) { this.train = null; this.rig.visible = true }
    G.online?.moved('hero')
    if (this.canopy) this.cutAway()
    this.diving = false
    this.node.position.set(x, this.floorAt(x, z), z)
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.doll.stop()
    this.rig.calmDown()
    this.rig.yaw = yaw
    if (this.body) { personBody(this.body, this.scene, true); this.body.setLinearVelocity(Vector3.Zero()); this.body.setAngularVelocity(Vector3.Zero()) }
    if (G.camera) G.camera.yaw = yaw
  }
  /** Where someone stands there: on the pavement in town, on whatever is there outside. */
  private floorAt(x: number, z: number): number {
    if (town().inCity({ x, z })) return CURB + 0.05
    const y = landHeight(x, z), hit = cast(this.scene, a.set(x, y + 6, z), b.set(x, y - 6, z), this.body)
    return (hit ? hit.point.y : Math.max(y, CURB)) + 0.05
  }
  private rescue() {
    if (this.state !== 'alive') return
    const p = this.node.position, car = this.car
    if (car) { const own = !this.seat; this.leaveCar(); if (own) car.wrecked = true }
    const dry = town().ashore(p)
    this.warp(dry.x, dry.z, Math.atan2(-p.x, -p.z))
    this.damage(15, 'world')
    G.hud?.toast('You swam ashore.')
  }
}
