import { Mesh, PhysicsShapeBox, PhysicsShapeContainer, Quaternion, TransformNode, Vector3 } from '@babylonjs/core'
import type { AbstractMesh } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity, type Input } from '@studio/runtime'
import { HARM, PARTS } from './lib/body'
import { glaze, paneCount, paneOf } from './lib/bodywork'
import { C, crewOf, crewText, seatsOf, type CarState, type Puppet } from './lib/links'
import { FEMALE } from './lib/people'
import { Rider } from './lib/riders'
import { Motor, VOICES } from './lib/engine'
import { Sound, type Engine, type Loop } from './lib/sound'
import type { Trail } from './lib/skids'
import { G, type Attacker, type Target } from './lib/state'
import { lampLit } from './lib/lamplight'
import { fitBeam, fitLamps, type Lamp, type Lamps } from './lib/lamps'
import { CAR, angleDelta, cast, clamp, damp, isAsleep, pick, setAsleep, tint, turn, type Hit } from './lib/util'
import { specOf, type Spec } from './lib/vehicles'

const guess: Hit = { point: new Vector3(), normal: new Vector3(), distance: 0, id: undefined }
/** `guest`: another player. */
export type Driver = 'none' | 'player' | 'traffic' | 'cop' | 'guest'
const WHEELS = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const
/** Suspension rays start this far above the ground line and reach this far below it. */
const RAY_TOP = 0.75, DROOP = 0.16
/** A motorbike stands on two pairs of springs this far to the left and right, so that it does not fall over. Its leaning is only for show. */
const OUTRIGGER = 0.3
/** Engines that can be heard at once, apart from the hero's. */
const CHOIR = 9
let singing = 0

const up = new Vector3(), forward = new Vector3(), right = new Vector3(), centre = new Vector3(), velocity = new Vector3(), spin = new Vector3()
const from = new Vector3(), to = new Vector3(), arm = new Vector3(), at = new Vector3(), push = new Vector3(), heading = new Vector3(), side = new Vector3(), spot = new Vector3()

/** From how far away people in cars and wheels are drawn, in metres. */
const CABIN_REACH = 60, WHEEL_REACH = 130
/** Arcade car: one rigid box on four suspension rays, with tyre forces at the wheels. Whoever drives sets the controls. */
export default class Vehicle extends Behaviour implements Target {
  kind = 'Sedan'

  /** -1 to 1. Negative brakes first, then reverses. */
  throttle = 0
  /** -1 (left) to 1 (right). */
  steer = 0
  handbrake = false
  siren = false
  driver: Driver = 'none'
  /** Forward speed in m/s. */
  speed = 0
  health = 100
  wrecked = false
  /** Seconds until a burning car blows up. */
  fuse = 0
  grounded = 0
  color = '#ffffff'
  /** Never recycled by Traffic.ts while set, for example a mission car. */
  keep = false
  /** Belongs to this place and comes back to it. Set for the vehicles that stand in the scene. */
  parked = false
  readonly bleeds = false
  /** Set while another computer moves it. */
  puppet: Puppet<CarState> | null = null
  /** Equal on all computers. Only for vehicles that everyone has from the start. */
  tag = ''
  /** Everyone who sits in it, apart from the hero. */
  readonly riders: Rider[] = []
  /** Panes that are gone. */
  readonly broken = new Set<number>()
  /** Seconds the driver has been in fear for their life. */
  panic = 0
  /** Seconds it still rolls on with a dead foot on the pedal. */
  runaway = 0
  /** Officers who were shot in it and whom Wanted has not counted yet. */
  losses = 0
  private glass: Mesh | null = null
  private readonly cracks = new Map<number, number>()
  private lean = 0
  private nod = 0
  private lastSpeed = 0

  private wheels: { node: TransformNode | null; rest: Vector3; radius: number; drop: number; /** Height of the node when the spring rests. */ base?: number; trail?: Trail | null; /** The ground it touched last. */ ground?: { point: Vector3; normal: Vector3 } | null }[] = []
  private lights: TransformNode[] = []
  private lamps: Lamps = {}
  private beam: AbstractMesh | null = null
  private meshes: readonly AbstractMesh[] = []
  private angle = 0
  private roll = 0
  private flipped = 0
  /** Seconds it has stood still without a driver, and whether it sleeps since. */
  private calm = 0
  private still = false
  private skid = 0
  private smoke = 0
  private lastHitBy: Attacker = 'world'
  get hitByHero(): boolean { return this.lastHitBy === 'player' }
  private engine: Engine | null = null
  private motor!: Motor
  private near = 0
  private wail: Loop | null = null

  /** Name on the dashboard. */
  get title(): string { return this.spec.title }
  // --- Two wheels --------------------------------------------------------------------------------------------------------
  /** Carries the model of a motorbike and everyone on it, and leans. */
  private tilt: TransformNode | null = null
  private fork: { node: TransformNode; axis: Vector3 } | null = null
  private bank = 0
  private rear = 0
  /** Lies on its side: 1 = left, -1 = right. */
  private fallen = 0
  private wheelie = false
  /** The rider goes over the bars as soon as this frame is done. */
  private toss: { velocity: Vector3; hard: number; by: Attacker } | null = null
  private readonly whole = new Quaternion()
  /** What people and bullet holes move along with. */
  get frame(): TransformNode { return this.tilt ?? this.node }
  /** The rotation of `frame` in the world. Reused by the next call. */
  get attitude(): Quaternion { const q = this.node.rotationQuaternion!; return this.tilt ? q.multiplyToRef(this.tilt.rotationQuaternion!, this.whole) : q }
  /** A point in the axes of `frame`, in the world. */
  onFrame(x: number, y: number, z: number, out = new Vector3()): Vector3 {
    if (!this.tilt) return this.local(x, y, z, out)
    turn(this.tilt.rotationQuaternion!, x, y, z, out).addInPlace(this.tilt.position)
    return this.local(out.x, out.y, out.z, out)
  }
  /** How far the handlebar is turned, in radians. */
  get bars(): number { return this.angle }
  private mountBike(nodes: TransformNode[]) {
    const tilt = this.tilt = new TransformNode('tilt', this.scene), find = (name: string) => nodes.find(n => n.name === name)
    for (const c of this.node.getChildTransformNodes(true)) c.parent = tilt
    tilt.parent = this.node
    tilt.rotationQuaternion = new Quaternion()
    const front = find('Wheel_F'), back = find('Wheel_R'), fork = find('Fork')
    for (const node of [front, back]) {
      if (!node) continue
      node.rotationQuaternion = null
      const { y, z } = node.position
      this.wheels.push({ node, rest: new Vector3(-OUTRIGGER, y, z), radius: y, drop: 0, base: y }, { node: null, rest: new Vector3(OUTRIGGER, y, z), radius: y, drop: 0 })
    }
    if (!fork || !front) return
    // It turns about the line from the steering head to the axle, and takes the wheel along.
    this.fork = { node: fork, axis: fork.position.subtract(front.position).multiplyByFloats(0, 1, 1).normalize() }
    front.parent = fork
    front.position.subtractInPlace(fork.position)
    this.wheels[0]!.base = front.position.y
  }
  private get wheelbase(): number { return this.wheels[0]!.rest.z - this.wheels[2]!.rest.z }
  /** How far the rider has laid it over, in radians to the right. */
  private laid = 0
  get leaning(): number { return this.laid }
  /**
   * Steers a motorbike. The rider lays it over, which takes a moment, and never further than the tyres can hold; how tight the bend becomes
   * follows from the lean and the speed. Only at a walking pace is it the handlebar that counts.
   */
  private lay(steer: number, fast: number, dt: number) {
    const wet = 1 - 0.3 * (G.day?.rain.wetness ?? 0), player = this.driver === 'player', hold = Math.min(this.spec.grip * (player ? 0.98 : 0.74) * wet, player ? 1.45 : 1.12) * (this.rear < -0.2 ? 0.25 : 1)
    const want = steer * Math.atan(hold)
    // Quick to pick up again, slower to lay down, and heavier the faster it goes.
    const pace = (player ? 5.2 : 5) / (1 + fast * 0.008) * (want * this.laid <= 0 || Math.abs(want) < Math.abs(this.laid) ? 1.35 : 1), step = (want - this.laid) * Math.min(1, (player ? 11 : 12) * dt)
    this.laid += clamp(step, -pace * dt, pace * dt)
    this.angle = clamp(Math.atan(this.wheelbase * 9.81 * Math.tan(this.laid) / Math.max(fast * fast, 4)), -0.55, 0.55)
  }
  private balanceBike(dt: number) {
    const { tilt, speed } = this
    if (!tilt) return
    const ridden = this.driver !== 'none' && !this.wrecked, throttle = ridden ? this.throttle : 0
    if (ridden) this.fallen = 0
    else if (this.wrecked && !this.fallen) this.fallen = 1
    // Gravity and the bend are in balance. Without a rider it rests on its stand.
    const lean = this.fallen ? this.fallen * 1.36 : ridden ? this.grounded ? -Math.atan(speed * Math.abs(speed) * Math.tan(this.angle) / this.wheelbase / 9.81) : this.bank : 0.12
    this.bank = damp(this.bank, lean, this.fallen ? 5 : 11, dt)
    // A handful of throttle lifts the front wheel, a handful of brake the rear one.
    const fast = Math.abs(speed), lift = this.wheelie && throttle > 0.3 && speed > 3 && this.grounded ? -0.62 : throttle > 0.9 && speed > 1 && fast < 12 ? -0.011 * this.spec.power : throttle < -0.8 && speed > 6 ? 0.05 : 0
    this.rear = damp(this.rear, lift, lift < -0.3 ? 4 : 6, dt)
    Quaternion.RotationYawPitchRollToRef(0, this.rear, this.bank, tilt.rotationQuaternion!)
    const z = this.wheels[this.rear < 0 ? 2 : 0]!.rest.z, side = Math.abs(Math.sin(this.bank))
    tilt.position.set(0, z * Math.sin(this.rear) + (this.fallen ? 0.24 * side : 0), z - z * Math.cos(this.rear))
    if (this.fork) Quaternion.RotationAxisToRef(this.fork.axis, this.fallen ? 0.5 * this.fallen : -this.angle, this.fork.node.rotationQuaternion ??= new Quaternion())
  }
  /** Rider and motorbike part. */
  private throwRider({ velocity, hard, by }: { velocity: Vector3; hard: number; by: Attacker }) {
    this.toss = null
    this.fallen = Math.random() < 0.5 ? -1 : 1
    if (this.driver === 'player') { G.player?.thrown(velocity, hard); return }
    this.driver = 'none'
    this.throttle = this.steer = this.runaway = 0
    for (const r of [...this.riders]) G.traffic?.getOut(this, r, velocity, by)
  }
  /** Leaves it standing here for good. */
  settle(x: number, y: number, z: number, yaw: number) {
    this.place(x, y, z, yaw)
    this.home.set(x, y, z)
    this.homeTurn.copyFrom(this.node.rotationQuaternion!)
    this.parked = this.keep = true
  }
  get spec(): Spec { return specOf(this.kind) }
  /** Places in it, the driver's first. */
  get seats(): readonly (readonly [number, number, number])[] { return this.places ??= seatsOf(this.spec) }
  private places: (readonly [number, number, number])[] | null = null

  // --- Playing together ---------------------------------------------------------------------------------------------------
  /** What the others have to know. */
  describe(s: CarState) {
    s.color = this.color
    s.throttle = clamp(this.throttle, -1, 1); s.steer = clamp(this.spec.bike ? this.laid : this.steer, -1, 1)
    s.health = clamp(Math.ceil(this.health), 0, 65535)
    s.flags = (this.handbrake ? C.brake : 0) | (this.siren ? C.siren : 0) | (this.wrecked ? C.wrecked : 0) | (this.driver === 'player' ? C.guest : this.driver === 'cop' ? C.cop : this.driver === 'traffic' ? C.traffic : 0) | (this.grounded > 0 ? C.ground : 0)
      | (this.fuse > 0 ? C.burning : 0) | (this.keep && !this.parked ? C.keep : 0) | (this.fallen > 0 ? C.left : this.fallen < 0 ? C.right : 0) | (this.wheelie ? C.wheelie : 0)
    let panes = 0
    for (const k of this.broken) if (k < 32) panes |= 1 << k
    s.panes = panes >>> 0
    if (this.riders.length || s.crew) { const crew = crewText(this); if (crew !== s.crew) s.crew = crew }
  }
  /** Looks as it is told. */
  obey(puppet: Puppet<CarState>) {
    const { state: s, object } = puppet
    if (s.color !== this.color && !s.is(C.wrecked) && /^#[0-9a-f]{6}$/i.test(s.color)) this.paint(s.color)
    this.throttle = s.throttle; this.steer = s.steer
    this.health = s.health
    this.handbrake = s.is(C.brake); this.siren = s.is(C.siren)
    this.wheelie = s.is(C.wheelie)
    this.fallen = s.is(C.left) ? 1 : s.is(C.right) ? -1 : 0
    this.fuse = s.is(C.burning) ? 1 : 0
    this.grounded = s.is(C.ground) ? 4 : 0
    this.runaway = 0; this.toss = null
    this.driver = s.is(C.guest) ? 'guest' : s.is(C.cop) ? 'cop' : s.is(C.traffic) ? 'traffic' : 'none'
    const { vx, vy, vz } = object.pose
    turn(this.node.rotationQuaternion!, 0, 0, 1, forward)
    this.speed = vx * forward.x + vy * forward.y + vz * forward.z
    if (Math.abs(this.speed) < 0.05) this.speed = 0
    if (s.is(C.wrecked) !== this.wrecked) {
      if (this.wrecked) { this.wrecked = false; this.mend() } else {
        this.wrecked = true
        this.paint('#17130f')
        this.empty()
        this.smash(Array.from({ length: paneCount(this) }, (_, k) => k), Vector3.Up())
        if (G.player?.car === this) G.player.damage(500, 'rival')
        if (this.time.elapsed - puppet.blamed < 6) G.wanted?.crime(28)
      }
    }
    if (!this.wrecked) {
      const gone: number[] = []
      for (let k = 0; k < 32; k++) if ((s.panes >>> k) & 1 && !this.broken.has(k)) gone.push(k)
      if (gone.length) this.smash(gone, Vector3.ZeroReadOnly)
      if (!s.panes && this.broken.size) this.mend()
      if (s.crew !== puppet.crew) this.seatCrew(s.crew, puppet)
    }
  }
  private seatCrew(text: string, puppet: Puppet<CarState>) {
    const crew = crewOf(text), { riders } = this, traffic = G.traffic
    if (!traffic?.figures.length) return
    if (crew.length === riders.length && crew.every((c, k) => riders[k]!.driver === c.driver && riders[k]!.seat.every((v, i) => Math.abs(v - c.seat[i]!) < 0.01))) crew.forEach((c, k) => { if (c.dead && !riders[k]!.dead) { riders[k]!.wound({ x: 0, y: 0.5, z: 0.1 }, 0.06); riders[k]!.die() } })
    else {
      this.empty()
      for (const c of crew) {
        const f = traffic.figures.find(q => q.look === c.look) ?? traffic.figures.find(q => !q.cop)
        if (!f || (this.spec.bike && !f.astride(this.kind, this.spec))) return
        const r = new Rider(f, this, c.seat, c.driver)
        riders.push(r)
        if (c.dead) r.die()
      }
    }
    puppet.crew = text
  }
  /** Turns the wheels of something that another computer moves. */
  protected glideOn(dt: number) {
    const live = !this.wrecked && this.driver !== 'none', fast = Math.abs(this.speed)
    if (this.tilt) { this.laid = live ? this.steer : 0; this.angle = clamp(Math.atan(this.wheelbase * 9.81 * Math.tan(this.laid) / Math.max(fast * fast, 4)), -0.55, 0.55) }
    else this.angle = damp(this.angle, (live && this.spec.mode !== 'tank' ? this.steer : 0) * (0.62 / (1 + fast * 0.055)), 9, dt)
    for (const w of this.wheels) { w.drop = damp(w.drop, this.grounded ? 0 : DROOP, 12, dt); w.trail = null }
    this.skid = 0
  }
  protected get mass(): number { return this.body?.getMassProperties().mass || 1300 }
  private get balance(): number { return this.spec.balance ?? 0.42 }
  /** Helps against tipping over. */
  protected get upright(): boolean { return true }

  onStart() {
    this.tag = this.entity.id
    this.meshes = this.entity.meshes
    lampLit(this.meshes)
    const nodes = this.node.getChildTransformNodes(false)
    if (this.spec.bike) this.mountBike(nodes)
    else this.mountThree(nodes)
    if (!this.spec.bike) for (const name of WHEELS) {
      const node = nodes.find(n => n.name === name)
      if (!node) continue
      node.rotationQuaternion = null
      // glTF X is mirrored.
      this.wheels.push({ node, rest: new Vector3(-node.position.x, node.position.y, node.position.z), radius: node.position.y, drop: 0 })
    }
    if (!this.tilt) this.shareWheels()
    for (const [x, z] of this.spec.feet ?? []) this.wheels.push({ node: null, rest: new Vector3(x, 0.4, z), radius: 0.4, drop: 0 })
    this.lights = ['SirenL', 'SirenR'].flatMap(n => nodes.find(x => x.name === n) ?? [])
    const within = (m: AbstractMesh, name: string) => m.name.startsWith(name) || !!m.parent?.name.startsWith(name)
    const solid = this.meshes.filter(m => m.material?.name.startsWith('Parts') && m.getTotalVertices() > 0 && !within(m, 'Wheel_')), parts = solid.find(m => !within(m, 'Fork')), fork = solid.find(m => within(m, 'Fork'))
    if (parts && this.spec.mode === 'car') {
      this.lamps = { ...(fork && fitLamps(`${this.kind} fork`, fork)), ...fitLamps(this.kind, parts) }
      this.beam = fitBeam(this.node, this.spec.size[2] / 2)
      if (this.tilt) this.beam.scaling.x = 0.5
    }
    this.motor = new Motor(VOICES[this.spec.voice ?? 'v8'], this.spec.top, this.spec.gears ?? [0.36, 0.64, 1.02])
    this.node.rotationQuaternion ??= Quaternion.FromEulerVector(this.node.rotation)
    this.home.copyFrom(this.node.position)
    this.homeTurn.copyFrom(this.node.rotationQuaternion)
    this.reset()
    G.cars.add(this)
    G.targets.set(this.entity.id, this)
  }
  private step = 0
  /** Where the ray between `from` and `to` meets the ground of the last look. */
  private recall(ground: { point: Vector3; normal: Vector3 } | null): Hit | null {
    if (!ground) return null
    to.subtractToRef(from, guess.point)
    const { point, normal } = ground, length = guess.point.length(), slope = Vector3.Dot(guess.point, normal), t = ((point.x - from.x) * normal.x + (point.y - from.y) * normal.y + (point.z - from.z) * normal.z) / slope
    if (!(t >= 0 && t <= 1)) return null
    guess.point.scaleInPlace(t).addInPlace(from)
    guess.normal.copyFrom(normal)
    guess.distance = t * length
    return guess
  }
  /** Three wheels: the front one stands on two springs close together, and the handlebar turns with it. */
  private mountThree(nodes: TransformNode[]) {
    const node = nodes.find(n => n.name === 'Wheel_F'), fork = nodes.find(n => n.name === 'Fork')
    if (!node) return
    const { y, z } = node.position
    node.rotationQuaternion = null
    this.wheels.push({ node, rest: new Vector3(-OUTRIGGER, y, z), radius: y, drop: 0 }, { node: null, rest: new Vector3(OUTRIGGER, y, z), radius: y, drop: 0 })
    if (fork) this.fork = { node: fork, axis: fork.position.subtract(node.position).multiplyByFloats(0, 1, 1).normalize() }
  }
  /** One shape for all four wheels, so that they are drawn together. Those on the right are the same, turned round. */
  private shareWheels() {
    const [first, ...others] = this.wheels.map(w => w.node && [w.node, ...w.node.getChildMeshes(false)].find((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0))
    if (first?.geometry) for (const m of others) if (m && m.geometry !== first.geometry) first.geometry.applyToMesh(m)
  }
  private readonly home = new Vector3()
  private readonly homeTurn = new Quaternion()
  /** The hero drives. */
  /** Nobody touches the controls. */
  release() { this.throttle = this.steer = 0; this.handbrake = true; this.wheelie = false }
  control(input: Input, _dt: number) {
    const pedal = (b: number) => input.gamepad()?.buttons[b]?.value ?? 0
    this.throttle = clamp(input.axis('vertical') + pedal(7) - pedal(6), -1, 1)
    this.steer = input.axis('horizontal')
    this.handbrake = input.isDown('Space') || input.padDown(0)
    this.wheelie = input.isDown('ShiftLeft') || input.padDown(2)
  }
  /** 1 next to the camera, 0 at `range` metres. */
  protected nearness(range: number): number { return G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, this.node.position), range) : 0 }
  onDestroy() {
    G.cars.delete(this)
    G.targets.delete(this.entity.id)
    this.hush()
    this.wail?.stop()
  }

  /** Good as new, with another colour. */
  reset(color = pick(this.spec.colors)) {
    this.wake()
    this.health = this.spec.health
    this.wrecked = false
    this.lastHitBy = 'world'
    this.fuse = this.throttle = this.steer = this.flipped = 0
    this.handbrake = true
    this.siren = false
    this.driver = 'none'
    this.panic = this.runaway = this.losses = this.fallen = 0
    this.toss = null
    this.empty()
    this.mend()
    this.paint(color)
    this.setBody()
  }
  private shine(lamp: Lamp, on: boolean) {
    const mesh = this.lamps[lamp]
    if (mesh && mesh.isEnabled(false) !== on) mesh.setEnabled(on)
  }
  /** Whole windows, no holes. */
  private mend() {
    G.effects?.marks.clear(this.node)
    this.cracks.clear()
    if (!this.broken.size) return
    this.broken.clear()
    this.glass = glaze(this, this.glass)
  }
  // --- The people in it --------------------------------------------------------------------------------------------------
  get chauffeur(): Rider | undefined { return this.riders.find(r => r.driver) }
  empty() { for (const r of this.riders) r.dispose(); this.riders.length = 0 }
  leave(r: Rider) { r.dispose(); const k = this.riders.indexOf(r); if (k >= 0) this.riders.splice(k, 1) }
  /** Shots nearby. Whoever drives does not wait for the lights any more. */
  alarm() { if (this.driver === 'traffic') this.panic = 14 }
  hitPane(k: number, at: Vector3, normal: Vector3, way: Vector3) {
    const pane = paneOf(this, k)
    if (!pane || this.broken.has(k)) return
    if (this.puppet) {
      if (pane.tough) G.effects?.marks.add('crack', this.node, at, normal, 0.4, k)
      this.puppet.tell(false, 'pane', k, at, normal, way)
      return
    }
    // Windscreens are laminated: they crack and hold for a while. All others are tempered and burst.
    const hits = (this.cracks.get(k) ?? 0) + 1
    this.cracks.set(k, hits)
    if (pane.tough && hits < 7) {
      G.effects?.marks.add('crack', this.node, at, normal, 0.34 + Math.random() * 0.22, k)
      G.effects?.puff('shard', this.local(at.x, at.y, at.z, spot), 5, 0.02, 0.5)
      Sound.glass(G.effects?.loudAt(this.node.position, 60) ?? 0, false)
    } else this.smash([k], way)
  }
  private smash(panes: readonly number[], way: Vector3) {
    const gone = panes.filter(k => !this.broken.has(k))
    if (!gone.length) return
    for (const k of gone) { G.effects?.shatter(this, k, way); this.broken.add(k) }
    this.glass = glaze(this, this.glass)
  }
  /** A bullet meets somebody inside. `at` is in the axes of the car. */
  hitRider(r: Rider, part: number, at: Vector3, damage: number, by: Attacker) {
    const zone = PARTS[part]!.zone
    r.wound(at.subtractFromFloats(...r.seat), zone === 'head' ? 0.05 : 0.09)
    if (r.dead) return
    if (this.puppet) {
      if (by === 'player') { this.puppet.blamed = this.time.elapsed; G.wanted?.crime(r.figure.cop ? 22 : 6) }
      this.puppet.tell(by === 'player', 'rider', this.riders.indexOf(r), part, at, damage)
      return
    }
    r.health = zone === 'head' ? 0 : r.health - damage * HARM[zone]
    const cop = r.figure.cop, voice = FEMALE.has(r.figure.look) ? 215 : 112, loud = G.effects?.loudAt(this.node.position, 45) ?? 0
    if (by === 'player') { this.lastHitBy = by; G.wanted?.crime(cop ? 22 : 6) }
    if (r.health > 0) { Sound.scream(loud * 0.5, voice); return }
    r.die()
    if (cop) this.losses++
    if (zone !== 'head') Sound.grunt(loud * 0.35, voice, 0.4)
    if (by === 'player') G.wanted?.crime(cop ? 40 : 16)
    if (!r.driver || this.driver === 'player') return
    // Nobody dead stays in the saddle.
    if (this.tilt) { this.toss = { velocity: this.body?.getLinearVelocity().scale(0.8) ?? Vector3.Zero(), hard: 0, by }; return }
    if (this.spec.mode !== 'car') { this.driver = 'none'; this.throttle = this.steer = 0; return }
    // The foot stays where it was, the hands do not.
    this.runaway = 1 + Math.random() * 1.8
    this.throttle = Math.abs(this.speed) > 1 ? 0.1 + Math.random() * 0.5 : 0
    this.steer = (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.4)
    this.handbrake = false
    if (zone === 'head' || Math.random() < 0.4) Sound.horn(loud * 1.4, 1.5 + Math.random() * 2)
  }
  repair() {
    this.mend()
    this.health = this.spec.health
    this.fuse = 0
    this.paint(pick(this.spec.colors))
  }
  paint(color: string) {
    this.color = color
    for (const m of this.meshes) if (m.material?.name.startsWith('Paint')) tint(m, color)
  }
  private setBody() {
    const { body, scene, spec: { size: [w, h, l], mode } } = this
    if (!body || body.shape instanceof PhysicsShapeContainer) return
    const container = new PhysicsShapeContainer(scene)
    const add = (y: number, z: number, x: number, height: number, length: number) => {
      const s = new PhysicsShapeBox(new Vector3(0, y, z), Quaternion.Identity(), new Vector3(x, height, length), scene)
      s.material = { friction: 0.25, restitution: 0.12 }
      if (mode !== 'tank') s.filterMembershipMask = CAR
      container.addChild(s)
    }
    if (this.spec.bike) add(0.64, 0, 0.42, 0.7, l * 0.92)
    else if (mode === 'car') { add(0.62, 0, w, 0.62, l); add((0.9 + h) / 2, -0.3, w * 0.78, h - 0.9, l * 0.42) }
    else if (mode === 'tank') { add(1.0, 0, w, 1.2, l); add(2, -0.3, 2.4, 0.8, 3) }
    else if (mode === 'heli') { add(1.35, 0, 1.8, 2, 4); add(0.12, 0.2, w, 0.24, 3.4); add(2.1, -4.2, 0.4, 0.6, 4.4) }
    else if (mode === 'plane') { const y = this.kind === 'Caribe' ? 1.9 : 1.6, span = this.kind === 'Caribe' ? 15 : 10.6; add(y, 0, w, 1.3, l); add(this.kind === 'Caribe' ? 1.55 : 2.4, 0, span, 0.2, 1.4); add(y + 1, -l * 0.52, 3, 1.4, 1) }
    else add(0.35, 0, w, h, l)
    if (mode !== 'tank') container.filterMembershipMask = CAR
    body.shape = container
    const m = this.mass // The inertia is given per kilogram.
    body.setMassProperties({ mass: m, centerOfMass: new Vector3(0, this.balance, 0), inertia: new Vector3(2.1, 2.3, 0.9).scaleInPlace((l / 4.6) ** 2), inertiaOrientation: Quaternion.Identity() })
  }

  wake() {
    this.calm = 0
    this.still = false
    if (this.body) setAsleep(this.body, false)
  }
  place(x: number, y: number, z: number, yaw: number) {
    this.wake()
    G.online?.moved(this)
    this.node.position.set(x, y, z)
    this.node.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0)
    this.body?.setLinearVelocity(Vector3.Zero())
    this.body?.setAngularVelocity(Vector3.Zero())
    this.speed = 0
    this.landing = 4
  }
  /** Steps after being put somewhere in which nothing may push it: until then the physics still know it at its old place. */
  private landing = 0
  get yaw(): number { turn(this.node.rotationQuaternion!, 0, 0, 1, heading); return Math.atan2(heading.x, heading.z) }
  /** A point given in the car's own axes. */
  local(x: number, y: number, z: number, out = new Vector3()): Vector3 { return turn(this.node.rotationQuaternion!, x, y, z, out).addInPlace(this.node.position) }

  onFixedUpdate(dt: number) {
    if (this.puppet) { this.glideOn(dt); return }
    const { body, scene, spec } = this, q = this.node.rotationQuaternion
    if (!body || !q) return
    if (this.still) {
      if (this.driver === 'none' && isAsleep(body)) return
      this.wake()
    }
    if (this.landing > 0) { this.landing--; body.setLinearVelocity(Vector3.ZeroReadOnly); body.setAngularVelocity(Vector3.ZeroReadOnly); return }
    const mass = this.mass, tracks = spec.mode === 'tank', quarter = mass / 4
    turn(q, 0, 1, 0, up); turn(q, 0, 0, 1, forward); turn(q, 1, 0, 0, right)
    turn(q, 0, this.balance, 0, centre).addInPlace(this.node.position)
    body.getLinearVelocityToRef(velocity)
    body.getAngularVelocityToRef(spin)
    this.speed = Vector3.Dot(velocity, forward)
    const live = !this.wrecked && this.driver !== 'none', throttle = live ? this.throttle : 0
    const fast = Math.abs(this.speed)
    // Less lock at speed keeps the car controllable.
    if (this.tilt) this.lay(live ? this.steer : 0, fast, dt)
    else this.angle = damp(this.angle, (live && !tracks ? this.steer : 0) * (0.62 / (1 + fast * 0.055)), 9, dt)

    // Tyres that hold a hard bend have little left for the engine, and scrub off speed.
    const bend = this.tilt && this.driver === 'player' ? Math.min(1, (this.laid / 0.9) ** 2) : 0
    this.grounded = 0
    let slide = 0
    // Traffic far away feels for the road less often. In between the road is taken to go on as it was.
    const roughly = this.driver === 'traffic' && this.runaway <= 0 && !!G.camera && Vector3.DistanceSquared(G.camera.node.position, this.node.position) > 55 ** 2
    this.step++
    // Only on the roads of the city, and not for everyone who stops at a light.
    const marks = spec.mode === 'car' && (this.driver === 'player' || this.driver === 'cop') ? G.effects?.skids : null
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!, front = i < 2
      turn(q, w.rest.x, RAY_TOP, w.rest.z, from).addInPlace(this.node.position)
      turn(q, w.rest.x, -DROOP, w.rest.z, to).addInPlace(this.node.position)
      const hit = roughly && (this.step + i) % 3 ? this.recall(w.ground ?? null) : cast(scene, from, to, body)
      if (roughly) { if (!hit) w.ground = null; else if (w.ground) { w.ground.point.copyFrom(hit.point); w.ground.normal.copyFrom(hit.normal) } else w.ground = { point: hit.point.clone(), normal: hit.normal.clone() } }
      if (!hit) { w.drop = damp(w.drop, DROOP, 12, dt); w.trail = null; continue }
      this.grounded++
      const squeeze = RAY_TOP + DROOP - hit.distance
      w.drop = DROOP - squeeze
      at.copyFrom(hit.point)
      at.subtractToRef(centre, arm)
      Vector3.CrossToRef(spin, arm, push)
      push.addInPlace(velocity)
      // Against the ground, not against itself: at speed a nose that points up a little would lift something this light off the road.
      const sink = Vector3.Dot(push, this.tilt ? hit.normal : up)
      const load = clamp(quarter * (9.81 / DROOP) * squeeze - quarter * 9 * sink, 0, quarter * 45)
      // Wheel axes on the ground.
      const a = front ? this.angle : 0
      forward.scaleToRef(Math.cos(a), heading); right.scaleAndAddToRef(Math.sin(a), heading)
      Vector3.CrossToRef(hit.normal, heading, side); side.normalize()
      Vector3.CrossToRef(side, hit.normal, heading)
      const across = Vector3.Dot(push, side), along = Vector3.Dot(push, heading)
      let grip = spec.grip * (front ? 1.05 : 1) * (1 - 0.16 * (G.day?.rain.wetness ?? 0))
      if (this.handbrake && !front) grip *= this.tilt ? 0.7 : 0.42
      // Something this light would lose the road at every bump.
      const limit = grip * (this.tilt ? clamp(load, quarter * 17, quarter * 20) : Math.min(load, quarter * 16)) * dt
      const wanted = -across * quarter * 0.62
      const lateral = clamp(wanted, -limit, limit)
      if (Math.abs(wanted) > limit) slide += Math.abs(across)
      if (marks) {
        // Sliding sideways, locked by a brake, or spinning at the start.
        const rubber = Math.max(Math.abs(wanted) > limit ? Math.abs(across) / 5 : 0, this.handbrake && !front ? Math.abs(along) / 9 : 0,
          throttle * along < -7 ? 0.65 : 0, !front && throttle > 0.9 && along > 0.4 && along < 6 ? 0.5 * spec.power / 9 : 0)
        // One line for each wheel of a motorbike, in the middle.
        if (this.tilt) right.scaleAndAddToRef(OUTRIGGER, spot.copyFrom(at))
        w.trail = rubber > 0.22 && !(this.tilt && i % 2) ? marks.draw(w.trail ?? null, this.tilt ? spot : at, hit.normal, Math.min(0.85, rubber)) : null
      }

      let drive = 0
      const braking = throttle !== 0 && Math.sign(throttle) !== Math.sign(along) && Math.abs(along) > 0.8
      if (braking) drive = -Math.sign(along) * quarter * 13 * Math.abs(throttle) * dt
      else if (throttle !== 0) {
        const top = throttle > 0 ? spec.top : 11
        drive = throttle * (1 - 0.8 * bend) * quarter * spec.power * clamp(1.15 - (fast / top) ** 2 * 1.15, 0, 1) * dt
      } else drive = -clamp(along, -1, 1) * quarter * (live ? 0.9 : 2.5) * dt
      if (this.handbrake) drive = -clamp(along * quarter * 0.5, -quarter * (front && live ? 1 : 9) * dt, quarter * (front && live ? 1 : 9) * dt)
      drive = clamp(drive, -limit * 1.4, limit * 1.4)

      hit.normal.scaleToRef(load * dt, push)
      side.scaleAndAddToRef(lateral, push)
      heading.scaleAndAddToRef(drive, push)
      // Pushing nearer the centre of mass keeps it from rolling over in corners.
      up.scaleAndAddToRef(tracks ? 0.5 : this.tilt ? this.balance : 0.24, at)
      if (tracks) { side.scaleToRef(-lateral, from); push.addInPlace(from); from.scaleInPlace(-1); body.applyImpulse(from, centre) }
      body.applyImpulse(push, at)
    }
    this.skid = this.grounded ? slide : 0
    if (this.tilt && live && this.grounded) {
      // It goes where the front wheel points, and does not swing round.
      up.scaleToRef((this.speed * Math.tan(this.angle) / this.wheelbase - Vector3.Dot(spin, up)) * mass * 0.45 * Math.min(1, 9 * dt), push)
      body.applyAngularImpulse(push)
    }

    // Air drag, a little downforce, and help against tipping over.
    velocity.scaleToRef(-0.00055 * mass * fast * dt, push)
    if (bend && this.grounded && this.speed > 9) forward.scaleAndAddToRef(-3.2 * bend * Math.min(1, (this.speed - 9) / 5) * mass * dt, push)
    if (this.grounded) up.scaleAndAddToRef(-0.012 * mass * fast * dt, push)
    body.applyImpulse(push, centre)
    if (tracks && this.grounded) {
      // One track runs faster than the other.
      const want = live ? this.steer * (throttle < 0 ? -0.8 : 0.8) : 0
      up.scaleToRef((want - Vector3.Dot(spin, up)) * mass * 2.3 * Math.min(1, 7 * dt), push)
      body.applyAngularImpulse(push)
    }
    // Parked cars stop working out their suspension. Whatever touches them wakes them.
    const idle = this.driver === 'none' && this.grounded > 2 && (spec.mode === 'car' || tracks) && velocity.lengthSquared() < 0.03 && spin.lengthSquared() < 0.01
    this.calm = idle ? this.calm + dt : 0
    if (this.calm > 1.5) {
      body.setLinearVelocity(Vector3.ZeroReadOnly); body.setAngularVelocity(Vector3.ZeroReadOnly)
      setAsleep(body, true)
      this.speed = this.skid = 0
      this.still = true
      return
    }
    if (!this.upright) return
    Vector3.CrossToRef(up, Vector3.UpReadOnly, push)
    const calm = this.grounded ? 1.5 : 3
    push.scaleInPlace(mass * (this.grounded ? 2 : 5) * dt)
    push.x -= spin.x * mass * calm * dt; push.z -= spin.z * mass * calm * dt
    if (!this.grounded && live) push.y += this.steer * mass * 2 * dt
    body.applyAngularImpulse(push)
  }

  /** Until parts too small to see are looked at again. */
  private glance = Math.random() * 0.3
  private wheelsShown = true
  /** Leaves out what is too small to see from here. A telescopic sight brings it back. */
  private simplify() {
    const eye = this.scene.activeCamera
    if (!eye) return
    const d = Vector3.Distance(eye.globalPosition, this.node.position) * eye.fov / 0.9
    if (!this.spec.bike) for (const r of this.riders) { const on = d < (r.mesh.isVisible ? CABIN_REACH * 1.08 : CABIN_REACH); if (r.mesh.isVisible !== on) r.mesh.isVisible = on }
    const on = d < (this.wheelsShown ? WHEEL_REACH * 1.08 : WHEEL_REACH)
    if (on === this.wheelsShown) return
    this.wheelsShown = on
    for (const w of this.wheels) if (w.node) for (const m of [w.node, ...w.node.getChildMeshes(false)]) if ('isVisible' in m) m.isVisible = on
  }

  onUpdate(dt: number) {
    if (dt <= 0) return
    if (this.puppet) this.obey(this.puppet)
    if ((this.glance -= dt) <= 0) { this.glance = 0.3; this.simplify() }
    this.roll += this.speed * dt / 0.36
    if (this.fork && !this.tilt) Quaternion.RotationAxisToRef(this.fork.axis, -this.angle, this.fork.node.rotationQuaternion ??= new Quaternion())
    if (this.wheelsShown) for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!
      if (!w.node) continue
      if (this.tilt) {
        w.node.rotation.set((w.node.rotation.x + this.speed * dt / w.radius) % (Math.PI * 2), 0, 0)
        w.node.position.y = damp(w.node.position.y, w.base! - clamp(w.drop, -0.1, 0.1) * 0.6, 25, dt)
        continue
      }
      w.node.rotation.set(i % 2 ? -this.roll : this.roll, (i < 2 ? -this.angle : 0) + (i % 2 ? Math.PI : 0), 0)
      w.node.position.y = damp(w.node.position.y, w.rest.y - clamp(w.drop, -0.12, DROOP), 25, dt)
    }
    this.balanceBike(dt)
    if (this.toss) this.throwRider(this.toss)
    const p = this.node.position, fx = G.effects
    this.panic -= dt
    if (this.runaway > 0 && (this.runaway -= dt) <= 0) { if (this.driver !== 'player') { this.driver = 'none'; this.throttle = 0 } }
    if (this.riders.length) {
      // They sway in bends and nod under the brakes.
      const pull = clamp((this.speed - this.lastSpeed) / dt, -12, 12)
      this.body?.getAngularVelocityToRef(up)
      this.lean = damp(this.lean, clamp(up.y * this.speed * 0.016, -0.16, 0.16), 5, dt)
      this.nod = damp(this.nod, clamp(-pull * 0.012, -0.06, 0.12), 5, dt)
      for (const r of this.riders) r.update(dt, this.tilt ? 0 : this.lean, this.tilt ? 0 : this.nod)
    }
    this.lastSpeed = this.speed
    if (this.siren) {
      const on = this.time.elapsed * 5 % 2 < 1
      this.lights[0]?.setEnabled(on); this.lights[1]?.setEnabled(!on)
    } else for (const l of this.lights) if (!l.isEnabled(false)) l.setEnabled(true)

    const live = !this.wrecked && this.driver !== 'none', dark = live && (G.day?.night ?? 0) > 0.35
    const braking = live && (this.handbrake || this.throttle * this.speed < -0.2 || (this.driver !== 'player' && Math.abs(this.speed) < 0.4))
    this.shine('brake', braking)
    this.shine('tail', dark && !braking)
    this.shine('head', dark)
    const beam = dark && this.driver !== 'player' && this.grounded > 1
    if (this.beam && this.beam.isEnabled(false) !== beam) this.beam.setEnabled(beam)

    turn(this.node.rotationQuaternion!, 0, 1, 0, up)
    this.flipped = !this.puppet && up.y < 0.35 && Math.abs(this.speed) < 3 ? this.flipped + dt : 0
    if (this.flipped > 2 && this.driver !== 'none') { this.place(p.x, p.y + 1, p.z, this.yaw); this.flipped = 0 }
    if (this.skid > 5 && fx && this.spec.mode === 'car' && (this.smoke -= dt) < 0) { this.smoke = 0.05; for (const s of this.tilt ? [0] : [-0.8, 0.8]) fx.puff('dust', this.local(s, 0.15, this.tilt ? -0.8 : -1.4, at), 1) }

    const share = this.health / this.spec.health
    if (!this.wrecked && share < 0.4 && fx && (this.smoke -= dt) < 0) { this.smoke = 0.09; fx.puff(this.fuse > 0 ? 'fire' : 'smoke', this.local(0, this.tilt ? 0.6 : 0.95, this.tilt ? 0.1 : 1.6, at), this.fuse > 0 ? 3 : 1) }
    if (this.wrecked && fx && (this.smoke -= dt) < 0) { this.smoke = 0.16; fx.puff('smoke', this.local(0, 1, 0.5, at), 1) }
    if (this.puppet) { this.updateSound(dt); return }
    if (this.fuse > 0 && (this.fuse -= dt) <= 0) this.explode()
    this.wreckedFor = this.wrecked ? this.wreckedFor + dt : 0
    // Whoever blew it up from afar still wants to see that.
    if (this.parked && !G.online?.near(this.home, 150) && !G.online?.near(p, 150) && (this.wreckedFor > 60 || p.y < -8) && G.player && Vector3.DistanceSquared(G.player.position, this.home) > 150 ** 2 && Vector3.DistanceSquared(G.player.position, p) > 150 ** 2) {
      this.reset()
      p.copyFrom(this.home)
      this.node.rotationQuaternion!.copyFrom(this.homeTurn)
      this.body?.setLinearVelocity(Vector3.Zero())
      this.body?.setAngularVelocity(Vector3.Zero())
    }
    // What sank or was put away must not fall for ever.
    if (p.y < -60 && this.driver !== 'player') { p.y = -40; this.body?.setLinearVelocity(Vector3.Zero()); this.body?.setAngularVelocity(Vector3.Zero()) }
    if (this.spec.mode === 'car' && p.y < -2 && !this.wrecked && this.driver !== 'player') { this.wrecked = true; this.driver = 'none' }
    this.updateSound(dt)
  }

  private hush() {
    if (!this.engine) return
    this.engine.stop()
    this.engine = null
    if (this.sings !== 'player') singing--
  }
  private sings: Driver = 'none'
  protected updateSound(dt: number) {
    const { motor, spec } = this, ear = G.camera, p = this.node.position, mine = this.driver === 'player'
    const near = ear ? Vector3.Distance(ear.node.position, p) : 999, range = mine ? 90 : 60
    // Someone else took the wheel: another place in the choir.
    if (this.sings !== this.driver || this.wrecked || near > range + 4) this.hush()
    if (!this.engine && !this.wrecked && this.driver !== 'none' && near < range && (mine || singing < CHOIR)) {
      this.engine = Sound.engine(spec.voice ?? 'v8')
      this.sings = this.driver
      if (!mine) { singing++; motor.rpm = motor.voice.idle }
    }
    if (this.driver === 'none') motor.rpm = motor.voice.idle * 0.4
    else if (this.engine) {
      motor.update(dt, this.speed, this.throttle * this.speed < -0.5 || this.handbrake ? 0 : this.throttle, this.grounded > 0)
      // Coming nearer sounds higher than going away.
      const away = clamp((near - this.near) / dt, -60, 60), close = Sound.falloff(near, range), side = ear ? Math.sin(angleDelta(ear.yaw, Math.atan2(p.x - ear.node.position.x, p.z - ear.node.position.z))) : 0
      this.engine.set({ volume: (mine ? 0.42 : 0.3) * close, rpm: motor.rpm, load: motor.load, speed: Math.abs(this.speed), squeal: clamp((this.skid - 2.5) / 12, 0, 1), pan: mine ? 0 : side * clamp(near / 14, 0, 0.8), doppler: mine ? 1 : 343 / (343 + away), near: clamp(1 - (near - 8) / range, 0, 1) })
    }
    this.near = near
    const wail = this.siren && !this.wrecked && near < 170
    if (wail && !this.wail) this.wail = Sound.siren()
    if (!wail && this.wail) { this.wail.stop(); this.wail = null }
    this.wail?.set(0.07 * Sound.falloff(near, 170), 1, 0)
  }

  onCollisionEnter(other: Entity, info: CollisionInfo) {
    if (this.puppet) return
    let hard = info.impulse / this.mass
    const heavy = G.targets.get(other.id)
    // A tank rolls over whatever is parked in its way.
    if (heavy instanceof Vehicle && heavy.spec.mode === 'tank' && this.spec.mode !== 'tank' && Math.abs(heavy.speed) > 2) hard = Math.max(hard, 40)
    if (G.npcs.size && G.targets.get(other.id)?.bleeds) return
    // What another computer moves cannot give way here, so the blow seems harder than it is.
    if (heavy?.puppet) hard *= 0.55
    // It has only just appeared, maybe in the middle of this one. That is nobody's accident.
    if (heavy instanceof Vehicle && heavy.puppet && performance.now() - heavy.puppet.since < 1000) return
    if (hard < 2.5) return
    const near = G.camera ? Vector3.Distance(G.camera.node.position, info.point) : 99
    Sound.crash(clamp(hard / 14, 0.1, 1) * Sound.falloff(near, 80))
    if (hard > 4) G.effects?.puff('spark', info.point, Math.min(14, hard))
    const player = G.player?.car
    const by: Attacker = this === player || (player && other.id === player.entity.id) ? 'player' : 'world'
    if (this === player) G.camera?.shake(clamp(hard / 30, 0, 0.5))
    this.damage((hard - 2) * (this === player ? 7 : 11), by)
    if (by === 'player' && this !== player && this.driver === 'cop') G.wanted?.crime(18)
    // A hard crash takes a window or two.
    if (this.tilt && hard > 6.5 && this.driver !== 'none' && !this.toss) this.toss = { velocity: turn(this.node.rotationQuaternion!, 0, 0, this.lastSpeed * 0.6, new Vector3()).addInPlaceFromFloats(0, 2 + Math.min(3, hard * 0.2), 0), hard, by }
    if (hard > 9 && this.spec.mode === 'car') { const n = paneCount(this); if (n) this.smash(Array.from({ length: hard > 16 ? 3 : 1 }, () => Math.floor(Math.random() * n)), Vector3.ZeroReadOnly) }
  }

  damage(amount: number, by: Attacker, shove?: Vector3) {
    if (this.puppet) {
      if (by !== 'player' && by !== 'npc') return
      if (by === 'player') this.puppet.blamed = this.time.elapsed
      this.puppet.tell(by === 'player', 'hurt', amount, shove ?? null, by === 'player')
      return
    }
    // Where players do not hurt each other, that goes for what they sit in.
    if (by === 'rival' && this === G.player?.car && !G.online?.pvp) return
    if (shove) { this.wake(); this.body?.applyImpulse(shove, this.local(0, 0.5, 0, at)) }
    if (this.wrecked) return
    // Drivers of the town scrape past each other now and then; that alone must not set anything on fire.
    if (by === 'world' && this.driver === 'traffic' && amount < 120) return
    this.health -= amount
    this.lastHitBy = by
    if (this.health <= 0 && this.fuse <= 0) { this.health = 0; this.fuse = by === 'player' && amount > 400 ? 0.05 : 4 }
  }
  /** The player who hurt it last from another computer. */
  hitter = 0
  private wreckedFor = 0
  private explode() {
    this.wake()
    this.wrecked = true
    this.siren = false
    this.fuse = 0
    const driver = this.driver, p = this.node.position.clone()
    this.driver = 'none'
    this.paint('#17130f')
    this.empty()
    this.smash(Array.from({ length: paneCount(this) }, (_, k) => k), Vector3.Up())
    G.effects?.marks.clear(this.node)
    if (this.spec.mode !== 'tank') this.body?.setLinearVelocity(new Vector3(0, 6.5, 0))
    this.body?.setAngularVelocity(new Vector3(1.6, 0.4, 1.3))
    G.effects?.explode(p.add(new Vector3(0, 0.8, 0)), 7, this.lastHitBy, this, false, this.lastHitBy === 'rival' ? this.hitter : 0)
    G.missions?.carDestroyed(this, this.lastHitBy)
    if (driver === 'player') G.player?.damage(500, this.lastHitBy === 'rival' ? 'rival' : 'world')
    if (this.lastHitBy === 'player') G.wanted?.crime(driver === 'cop' ? 70 : 28)
  }
}
