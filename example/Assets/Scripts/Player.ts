import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { HumanRig } from './lib/human'
import { AIRFIELD, CURB, PLACES } from './lib/layout'
import { STATIONS } from './lib/radio'
import { Sound } from './lib/sound'
import { G, type Attacker, type Target } from './lib/state'
import { angleDelta, cast, clamp, damp, personBody, rand } from './lib/util'
import { WEAPONS, WEAPON_KEYS, WEAPON_ORDER, type WeaponId } from './lib/weapons'
import type Vehicle from './Vehicle'

const SAVE = 'neon-bay-money'
const move = new Vector3(), velocity = new Vector3(), a = new Vector3(), b = new Vector3(), muzzle = new Vector3(), aimAt = new Vector3(), chest = new Vector3()

/** The hero: walking, shooting, getting in and out of cars, health and money. */
export default class Player extends Behaviour implements Target {
  /** Jogging speed in m/s. @range 1 10 0.1 */
  jogSpeed = 4.8
  /** @range 2 15 0.1 */
  sprintSpeed = 8
  /** @range 1 12 0.1 */
  jumpSpeed = 5

  health = 100
  armor = 0
  money = 0
  weapon: WeaponId = 'pistol'
  /** Rounds outside and inside the magazine. A weapon that is missing here is not owned. */
  readonly ammo = new Map<WeaponId, { spare: number; loaded: number }>([['fists', { spare: 0, loaded: 0 }], ['pistol', { spare: 60, loaded: 15 }]])
  car: Vehicle | null = null
  state: 'alive' | 'dead' | 'busted' = 'alive'
  reloading = 0
  /** Seconds since the last shot. */
  calm = 99
  readonly bleeds = true

  private rig!: HumanRig
  private grounded = true
  private cooldown = 0
  private raised = 0
  private hurt = 0
  private fall = 0
  private steps = 0
  private jump = false
  private stopRadio: (() => void) | null = null
  private station = Math.floor(Math.random() * STATIONS.length)

  onStart() {
    this.rig = new HumanRig(this.entity)
    void this.instantiate('Assets/Prefabs/Guns.prefab.json', { x: 0, y: -20, z: 0 }).then(guns => this.rig.equip(guns))
    this.rig.hold(this.weapon)
    if (this.body) personBody(this.body, this.scene, true)
    this.money = Number(localStorage.getItem(SAVE)) || 250
    G.player = this
    G.targets.set(this.entity.id, this)
  }
  onDestroy() {
    this.stopRadio?.()
    G.targets.delete(this.entity.id)
    if (G.player === this) G.player = null
  }

  /** Where the hero is, on foot or in a car. */
  get position(): Vector3 { return this.node.position }
  /** Direction the hero faces, in radians. */
  get facing(): number { return this.rig.yaw }
  get aiming(): boolean { return this.raised > 0 }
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
    if (this.car) {
      p.copyFrom(this.car.node.position)
      body.setLinearVelocity(Vector3.ZeroReadOnly)
      return
    }
    body.getLinearVelocityToRef(velocity)
    const wasFalling = velocity.y
    const ground = cast(this.scene, a.set(p.x, p.y + 0.6, p.z), b.set(p.x, p.y - 0.18, p.z), body)
    const landed = !!ground && velocity.y < 2
    if (landed && !this.grounded && this.fall < -13) this.damage((-this.fall - 12) * 9, 'world')
    this.grounded = landed
    this.fall = landed ? 0 : wasFalling
    if (this.state !== 'alive') { if (landed) body.setLinearVelocity(velocity.set(0, velocity.y, 0)); return }

    const { input } = this, yaw = G.camera?.yaw ?? 0
    let x = 0, z = 0
    if (G.started) { x = input.axis('horizontal'); z = input.axis('vertical') }
    const length = Math.hypot(x, z), aiming = this.aiming
    const pace = length < 0.1 ? 0 : aiming ? 3 : input.isDown('ShiftLeft') || input.padDown(10) ? this.sprintSpeed : this.jogSpeed
    move.set(0, 0, 0)
    if (length > 0.1) {
      move.set((x * Math.cos(yaw) + z * Math.sin(yaw)) / length, 0, (z * Math.cos(yaw) - x * Math.sin(yaw)) / length)
      if (!aiming) this.rig.yaw += angleDelta(this.rig.yaw, Math.atan2(move.x, move.z)) * (1 - Math.exp(-14 * dt))
    }
    const rate = landed ? 14 : 2.5
    velocity.x = damp(velocity.x, move.x * pace, rate, dt)
    velocity.z = damp(velocity.z, move.z * pace, rate, dt)
    if (this.jump && landed) { velocity.y = this.jumpSpeed; this.grounded = false }
    this.jump = false
    body.setLinearVelocity(velocity)
    G.game?.pushOut(p, 0.35)
  }

  onUpdate(dt: number) {
    const { input } = this
    if (dt <= 0) return
    this.cooldown -= dt
    this.calm += dt
    this.hurt += dt
    this.raised = Math.max(0, this.raised - dt)
    if (this.state === 'alive' && this.hurt > 6 && this.health < 60) this.health = Math.min(60, this.health + dt * 4)
    if (this.node.position.y < -2.2 && this.car?.spec.mode !== 'boat') this.rescue()

    if (this.state === 'alive' && G.started && !G.hud?.shopOpen) {
      if (input.pressed('KeyF') || input.pressed('KeyE') || input.padPressed(3)) { if (!G.game?.interact(input.pressed('KeyE'))) { if (this.car) this.leaveCar(); else this.enterCar() } }
      this.updateWeapon(dt)
      if (this.car) this.drive()
      else if (input.pressed('Space') || input.padPressed(0)) this.jump = true
    } else if (this.car) { this.car.throttle = 0; this.car.steer = 0; this.car.handbrake = true }

    if (this.car) { this.sit(dt, this.car); return }
    if (this.state === 'dead') { this.rig.updateLimp(dt); return }
    if (this.aiming && G.camera) this.rig.yaw += angleDelta(this.rig.yaw, G.camera.yaw) * (1 - Math.exp(-22 * dt))
    const speed = Math.hypot(velocity.x, velocity.z)
    this.rig.update(dt, { speed: this.state === 'busted' ? 0 : speed, grounded: this.grounded, aiming: this.aiming, pitch: G.camera?.pitch ?? 0 })
    if (this.grounded && speed > 1 && (this.steps += speed * dt) > 2.1) { this.steps = 0; Sound.step(0.5 + speed / 16) }
  }

  private drive() {
    const { input } = this, car = this.car!
    car.control(input, this.time.delta)
    if (input.pressed('KeyH')) Sound.horn()
    if (input.pressed('KeyT')) this.toggleRadio()
    if (car.wrecked) this.leaveCar()
  }
  /** Puts the hero on the driver's seat. */
  private sit(dt: number, car: Vehicle) {
    const [x, y, z] = car.spec.seat, q = car.node.rotationQuaternion!
    this.rig.yaw = 0
    this.rig.update(dt, { speed: 0, grounded: true, aiming: false, pitch: 0, sit: true })
    this.node.rotationQuaternion ??= q.clone()
    this.node.rotationQuaternion.copyFrom(q)
    car.local(x, y - this.rig.hips, z, this.node.position)
  }
  onLateUpdate() {
    if (!this.car) return
    const [x, y, z] = this.car.spec.seat
    this.node.rotationQuaternion!.copyFrom(this.car.node.rotationQuaternion!)
    this.car.local(x, y - this.rig.hips, z, this.node.position)
  }
  private toggleRadio() {
    this.stopRadio?.()
    this.stopRadio = null
    // One further each time; after the last station comes silence.
    this.station = (this.station + 1) % (STATIONS.length + 1)
    if (this.station < STATIONS.length) this.stopRadio = Sound.radio(this.station)
    G.hud?.toast(STATIONS[this.station]?.name ?? 'Radio off')
  }

  private enterCar() {
    let best: Vehicle | null = null, near = 4.2
    for (const c of G.cars) {
      const d = Vector3.Distance(c.node.position, this.node.position) - (Math.max(c.spec.size[2], c.spec.mode === 'plane' ? 8 : 0) / 2 - 1)
      if (!c.wrecked && d < near && c.node.position.y > -3) { near = d; best = c }
    }
    if (!best || Math.abs(best.speed) > 14) return
    if (best.driver === 'traffic') { G.traffic?.ejectDriver(best); G.wanted?.crime(9) }
    if (/^(Police|PoliceHeli|Swatvan|Tank)$/.test(best.kind)) G.wanted?.crime(best.kind === 'Tank' ? 150 : 26)
    this.car = best
    best.driver = 'player'
    best.siren = false
    best.handbrake = false
    this.rig.hold('fists')
    this.raised = 0
    const shape = this.body?.shape
    if (shape) { shape.filterMembershipMask = 0; shape.filterCollideMask = 0 }
    this.body?.setGravityFactor(0)
    Sound.door()
    G.camera?.follow(best)
    if (!this.stopRadio && best.spec.mode === 'car' && this.station < STATIONS.length) { this.stopRadio = Sound.radio(this.station); G.hud?.toast(STATIONS[this.station]!.name) }
    G.missions?.enteredCar(best)
  }
  leaveCar() {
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
    const keep = car.body?.getLinearVelocity().scale(0.6) ?? Vector3.Zero()
    this.car = null
    car.driver = 'none'
    car.throttle = car.steer = 0
    car.handbrake = Math.abs(car.speed) < 8
    this.body?.setGravityFactor(1)
    if (this.body) { personBody(this.body, this.scene, true); this.body.setLinearVelocity(keep) }
    this.stopRadio?.()
    this.stopRadio = null
    if (Math.abs(car.speed) > 11 && car.spec.mode !== 'boat' && p.y < 4) this.damage((Math.abs(car.speed) - 9) * 2.2, 'world')
    Sound.door()
    G.camera?.follow(null)
  }

  private updateWeapon(dt: number) {
    const { input } = this
    WEAPON_ORDER.forEach((id, i) => { if (input.pressed(WEAPON_KEYS[i]!)) this.equip(id) })
    // Mounted guns are fired by the vehicle itself.
    if (this.car?.spec.armed || this.car?.spec.mode === 'tank') return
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
    const armed = this.weapon !== 'fists'
    if (armed && input.pressed('KeyR') && rounds.loaded < gun.magazine) this.reload()
    if (armed && (input.mouseDown('right') || input.padDown(4)) && !this.car) this.raised = Math.max(this.raised, 0.12)
    const fire = gun.auto ? input.mouseDown() || input.padDown(5) : input.mousePressed() || input.padPressed(5)
    if (!fire || this.cooldown > 0 || this.reloading > 0) return
    if (this.car && !gun.driveBy) return
    if (!armed) { this.punch(); return }
    if (rounds.loaded <= 0) { if (rounds.spare > 0) this.reload(); else { Sound.click(); this.cooldown = 0.25 } return }
    rounds.loaded--
    if (gun.thrown) this.toss(); else this.shoot()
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
  private punch() {
    this.cooldown = WEAPONS.fists.delay
    this.rig.punch()
    chest.copyFrom(this.node.position); chest.y += 1.2
    const yaw = this.rig.yaw
    let hit = false
    for (const n of G.npcs) {
      const dx = n.node.position.x - chest.x, dz = n.node.position.z - chest.z, d = Math.hypot(dx, dz)
      if (n.down || !n.entity.enabled || d > 1.7 || Math.abs(angleDelta(yaw, Math.atan2(dx, dz))) > 0.9) continue
      n.damage(WEAPONS.fists.damage, 'player', new Vector3(dx / d * 90, 20, dz / d * 90))
      hit = true
      break
    }
    if (hit) Sound.thud(0.8)
  }
  get scoped(): number { return this.aiming && !this.car && this.input.mouseDown('right') ? WEAPONS[this.weapon].scope ?? 0 : 0 }
  private shoot() {
    const gun = WEAPONS[this.weapon], camera = G.camera, fx = G.effects
    if (!camera || !fx) return
    this.cooldown = gun.delay
    this.calm = 0
    this.raised = Math.max(this.raised, 0.9)
    const ignore = this.car ? this.car.body : this.body
    camera.target(aimAt, ignore)
    if (this.car) { chest.copyFrom(this.car.node.position); chest.y += this.car.spec.size[1] + 0.15; muzzle.copyFrom(chest) }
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
      fx.bullet(chest, muzzle, dir.normalize(), gun.range, gun.damage, 'player', ignore)
    }
    G.wanted?.shotFired(this.node.position)
  }

  damage(amount: number, by: Attacker, push?: Vector3) {
    if (this.state !== 'alive') return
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
    if (this.car) this.leaveCar()
    this.state = how
    this.health = Math.max(0, this.health)
    this.reloading = 0
    if (how === 'dead' && this.body) { personBody(this.body, this.scene, false); this.body.applyImpulse(new Vector3(rand(-60, 60), 60, rand(-60, 60)), this.node.position.add(new Vector3(0, 1.4, 0))) }
    Sound.failed()
    G.hud?.big(how === 'dead' ? 'WASTED' : 'BUSTED', how === 'dead' ? '#ff4058' : '#5aa9ff', 4)
    G.missions?.fail(how === 'dead' ? 'You died.' : 'You were arrested.')
    this.time.scale = how === 'dead' ? 0.4 : 1
    this.startCoroutine(this.recover(how))
  }
  private *recover(how: 'dead' | 'busted') {
    yield how === 'dead' ? 1.6 : 3.6
    const place = how === 'dead' ? PLACES.hospital : PLACES.police
    this.time.scale = 1
    this.pay(-Math.min(this.money * 0.12, 5000))
    G.wanted?.clear()
    this.state = 'alive'
    this.health = 100
    this.armor = 0
    this.warp(place.x, place.z)
  }
  /** Moves the hero, for example after an arrest or a swim. */
  warp(x: number, z: number, yaw = Math.PI) {
    if (this.car) this.leaveCar()
    this.node.position.set(x, CURB + 0.05, z)
    this.node.rotationQuaternion?.set(0, 0, 0, 1)
    this.rig.yaw = yaw
    if (this.body) { personBody(this.body, this.scene, true); this.body.setLinearVelocity(Vector3.Zero()); this.body.setAngularVelocity(Vector3.Zero()) }
    if (G.camera) G.camera.yaw = yaw
  }
  private rescue() {
    if (this.state !== 'alive') return
    const p = this.node.position, car = this.car
    if (car) { this.leaveCar(); car.wrecked = true }
    const edge = 318
    const field = p.x < AIRFIELD.x + AIRFIELD.w / 2 + 25
    this.warp(field ? clamp(p.x, AIRFIELD.x - AIRFIELD.w / 2 + 8, AIRFIELD.x + AIRFIELD.w / 2) : clamp(p.x, -edge, edge), clamp(p.z, -edge, edge), Math.atan2(-p.x, -p.z))
    this.damage(15, 'world')
    G.hud?.toast('You swam ashore.')
  }
}
