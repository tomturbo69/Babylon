import type { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Entity } from '../behaviour'
import type { NetworkComponent } from '../types'
import { defaultNetwork } from '../defaults'
import type { NetRpc, NetSession } from './session'
import { codecOf, mixPose, poseCodec, restingPose, type NetCodec, type NetFields, type NetPose, type NetReader, type NetWriter } from './wire'

/** Fields of one object at most, its place included. */
export const MOST_FIELDS = 31
/** Seconds for which something moves on by itself when no news arrive. */
const COAST = 0.25

/** Values with the time they were true, to show others a little in the past, where both sides of the present moment are known. */
class Track<T> {
  private readonly times: number[] = []
  private readonly values: T[] = []
  constructor(private readonly mix: (a: T, b: T, t: number, seconds: number) => T, private readonly coast: ((v: T, seconds: number) => T) | null, private readonly moving: (v: T) => boolean = () => false) {}
  get last(): T | undefined { return this.values.at(-1) }
  /** `gap`: seconds between two messages. After a longer silence nothing has moved until just now, unless it was in motion: then messages were lost. */
  add(time: number, value: T, gap: number): void {
    const { times, values } = this, last = times.at(-1)
    // Said later, even if its age, which is rounded, makes it look no newer.
    if (last !== undefined && time <= last) { values[values.length - 1] = value; return }
    if (last !== undefined && time - last > gap * 2.5 && !this.moving(values.at(-1)!)) { times.push(time - gap); values.push(values.at(-1)!) }
    times.push(time); values.push(value)
    if (times.length > 40) { times.splice(0, 8); values.splice(0, 8) }
  }
  /** Goes on from what is shown at `time`; what would have come after that does not count any more. */
  cut(time: number, copy: (v: T) => T): void {
    const v = this.at(time), { times, values } = this
    if (v === undefined) return
    const now = copy(v)
    while (times.length && times.at(-1)! >= time) { times.pop(); values.pop() }
    times.push(time); values.push(now)
  }
  clear(): void { this.times.length = this.values.length = 0 }
  at(time: number): T | undefined {
    const { times, values } = this, n = times.length
    if (!n) return undefined
    let k = n - 1
    while (k > 0 && times[k]! > time) k--
    if (k > 1) { times.splice(0, k - 1); values.splice(0, k - 1); k = 1 }
    const from = times[k]!, a = values[k]!, b = values[k + 1]
    if (time <= from) return a
    if (b === undefined) return this.coast ? this.coast(a, Math.min(time - from, COAST)) : a
    const seconds = times[k + 1]! - from
    return this.mix(a, b, (time - from) / seconds, seconds)
  }
}

interface Field {
  name: string; codec: NetCodec<any>
  /** The value others know or are about to get, when it last changed (counted by the session), and when it was true. */
  value: unknown; version: number; time: number
  track: Track<any> | null
}

/** What a kind of networked object made by a script looks like. */
export interface NetKind<T extends object = any> {
  /** Properties of the object returned by `create`, in this order. */
  fields?: NetFields
  options?: Partial<NetworkComponent>
  /** Methods of the target that can be called over the network, see `Behaviour.rpc`. */
  rpcs?: Record<string, NetRpc>
  /**
   * Somebody else's object has come into being, or into view. Returns what holds the fields; `entity` or `node` receives place and
   * movement. Without `create`, for instance on a server that only passes things on, a plain object holds the values.
   */
  create?(object: NetObject<T>): NetBinding<T> | Promise<NetBinding<T> | null> | null
  /** It is gone, or out of view. */
  remove?(object: NetObject<T>): void
  /** After values from outside have been set. */
  changed?(object: NetObject<T>, name: string): void
  /** Whether another player may take it over. Asked where the decision is made. Default: yes, if `transfer` is 'request'. */
  allow?(object: NetObject<T>, player: number): boolean
  /** It belongs to somebody else now. */
  owned?(object: NetObject<T>): void
  /** Only on a server with players as clients: whether a player's changes are believed. */
  check?(object: NetObject<T>, values: Partial<T> & { pose?: NetPose }, player: number): boolean
}
export interface NetBinding<T extends object = any> { target: T; entity?: Entity; node?: TransformNode }

/** Something that exists for everyone in the game. */
export class NetObject<T extends object = any> {
  /** The player who controls it; 0 = whoever is the host. */
  owner = 0
  /** @internal Counts the changes of owner, so that late messages of an earlier one are recognised. */
  epoch = 0
  /** What was given when it was made. */
  data: unknown = null
  target: T | null = null
  entity: Entity | null = null
  node: TransformNode | null = null
  /** Where it is and how fast it moves, as shown. */
  readonly pose: NetPose = restingPose()
  readonly options: NetworkComponent
  /** @internal */ readonly fields: Field[] = []
  /** @internal Names of the fields and their types in one number, to notice when two sides have different scripts. */
  schema = 0
  /** @internal The first message, until the entity it belongs to has been loaded. */
  raw: Uint8Array | null = null
  /** Gone, maybe even before its model had been loaded. */
  removed = false
  /** @internal Session time in seconds from which on nobody has vouched for it. */
  orphaned = 0
  /** @internal Seconds between a value being true and its arrival, and how much that varies. */
  lag = -1
  /** @internal */ jitter = 0
  /** @internal */ sampled = 0
  /** @internal It has only just come to this side: until when it is not certain who knows it. */ fresh = 0
  /** @internal Who has been told since that it is out of their sight. */ readonly farTold = new Set<number>()
  /** Until when what is said comes from a new owner, who sees it elsewhere than the one before; and how far it is still shown from there. */ private turning = 0
  private readonly aside = { x: 0, y: 0, z: 0 }
  /** @internal Calls that came before it was ready for them. */ waiting: ((o: NetObject<any>) => void)[] | null = null
  /** Seconds between two messages as they really come: the sender may have a rate of its own, and tells distant players less often. */
  private every = 0
  /** @internal Who told this computer about it, 0 = nobody. */ from = 0
  /** @internal Meant for a player who may not know it yet. */ handed = false
  /** @internal Somebody says it is theirs now; whoever had it has not confirmed that yet. */
  claim: { owner: number; epoch: number; rest: Uint8Array; time: number; schema: number } | null = null
  /** @internal Session time until which such a claim is believed, because its owner has just gone. */ vacant = 0
  /** @internal Who had it lately, and until when they may not know that they have not any more. */ readonly former = new Map<number, number>()
  /** @internal With this owner, somebody else's calls have been refused for good. */ refused = -1
  /** @internal */ asking: ReturnType<typeof setTimeout> | undefined
  /** @internal Metres a player may still move it, on a server that watches the speed. */ leash = -1
  /** The moment that is being shown. */
  private playing = 0
  /** @internal Belongs to the scene instead of having been made during the game. */
  readonly inScene: boolean
  /** @internal */ remote = false
  /** @internal Counts teleports. */ warps = 0
  /** @internal */ readonly place: Field | null
  /** @internal */ driver: Prediction | null = null
  /** @internal */ readonly requests: ((granted: boolean) => void)[] = []

  /** @internal */
  constructor(readonly session: NetSession, readonly id: number, readonly kind: string, readonly definition: NetKind<T>, options: Partial<NetworkComponent>) {
    this.inScene = id >= 0x80000000
    this.options = { ...defaultNetwork(), ...options }
    this.place = this.options.transform === 'none' ? null : { name: 'pose', codec: poseCodec, value: undefined, version: 0, time: 0, track: new Track<NetPose>((a, b, t, s) => (a.warp === b.warp ? mixPose(a, b, t, s, shown) : t < 1 ? a : b), coast, p => Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vz) > 0.05) }
    if (this.place) this.fields.push(this.place)
    if (definition.fields) this.describe(definition.fields)
  }
  /** @internal Adds fields; those of an entity are only known once its scripts are. */
  describe(fields: NetFields): void {
    for (const [name, spec] of Object.entries(fields)) {
      const { codec, smooth } = codecOf(spec)
      if (this.fields.some(f => f.name === name)) throw new Error(`"${name}" is sent twice`)
      if (this.fields.length >= MOST_FIELDS) throw new Error(`At most ${MOST_FIELDS} fields can be sent`)
      this.fields.push({ name, codec, value: undefined, version: 0, time: 0, track: smooth ? new Track<unknown>((a, b, t) => codec.mix!(a, b, t), null) : null })
      const type = typeof spec === 'object' && 'type' in spec ? spec.type : spec
      for (const c of `${name}:${typeof type === 'string' ? type : 'own'};`) this.schema = (Math.imul(this.schema, 31) + c.charCodeAt(0)) & 0xffff
    }
  }

  /** Whether this player controls it. Always true when playing alone. */
  get isMine(): boolean { return this.session.isMe(this.owner) }
  /** Whether what happens here counts for everyone. */
  get isAuthority(): boolean { return this.session.isMe(this.holder) }
  /** The player whose word counts: the owner, or the host. */
  get holder(): number { return this.options.authority === 'owner' && this.owner ? this.owner : this.session.hostId }
  /** Gone for everyone; the authority decides. */
  destroy(): void { this.session.remove(this) }
  /** Asks for control over it. Resolves with whether it was granted. */
  requestOwnership(): Promise<boolean> { return this.session.request(this) }
  /** Hands it to a player; 0 = to the host. Only where the decision is made. */
  giveTo(player: number): void { this.session.give(this, player) }
  /** Call it after putting it somewhere else, so that others do not see it fly there. */
  warp(): void { this.warps = (this.warps + 1) & 255 }
  /** Runs a method of the scripts, or of the target, elsewhere. See `Behaviour.rpc`. */
  call(method: string, ...args: unknown[]): void { this.session.call(this, method, args) }

  // --- Sending ---------------------------------------------------------------------------------------------------------------
  /** @internal Looks for what has changed. */
  collect(now: number, next: () => number): void {
    let version = 0
    for (const f of this.fields) {
      const v: unknown = f === this.place ? this.look() : (this.target as Record<string, unknown> | null)?.[f.name]
      try {
        if (v === undefined || (f.value !== undefined && (f.codec.same ? f.codec.same(f.value, v) : f.value === v))) continue
        f.value = f.codec.copy ? f.codec.copy(v) : v
      } catch (e) { this.session.unsendable(this, f.name, v === null ? 'it is null, and this type needs a value' : e); continue }
      f.version = version ||= next()
      f.time = now
    }
  }
  private look(): NetPose | undefined {
    const { node, pose } = this
    if (!node) return pose
    const p = node.position, q = node.rotationQuaternion as Quaternion | null
    this.session.motion(this, p, q, pose)
    pose.warp = this.warps
    return pose
  }
  /** @internal */
  newest(): number { let v = 0; for (const f of this.fields) if (f.version > v) v = f.version; return v }
  /** @internal The fields that have changed since a version. Returns whether there were any. */
  write(w: NetWriter, since: number, now: number): boolean {
    let mask = 0
    this.fields.forEach((f, i) => { if (f.version > since && f.value !== undefined) mask |= 1 << i })
    if (!mask) return false
    // What this side decides is true right now, even if it changed long ago. What it only passes on was true when it came in.
    // Predicted things are told as they were after the latest whole step.
    w.varint(mask >>> 0).u8(this.isAuthority ? this.driver ? Math.min(254, Math.round(this.session.rest() * 250)) : 0 : Math.max(0, Math.min(255, Math.round((now - this.sampled) * 250))))
    this.fields.forEach((f, i) => { if (mask & (1 << i)) f.codec.write(w, f.value) })
    return true
  }
  // --- Receiving ---------------------------------------------------------------------------------------------------------------
  /** @internal `time`: session time at which the message was written. `measure`: whether its delay says something about the connection. `judge`: false = do not apply. */
  read(r: NetReader, time: number, now: number, gap: number, version: number, measure: boolean, judge?: (values: Record<string, unknown>) => boolean): void {
    const mask = r.varint(), age = r.u8(), then = time - age / 250, news: [Field, unknown][] = []
    this.fields.forEach((f, i) => { if (mask & (1 << i)) news.push([f, f.codec.read(r)]) })
    if (mask >= 2 ** this.fields.length) throw new RangeError('The message contains fields that do not exist')
    const values = judge && Object.fromEntries(news.map(([f, v]) => [f.name, v]))
    if (values && !judge!(values)) return
    const since = then - this.sampled
    this.every ||= gap
    // A long pause says nothing about a thing that stands still. One that moves was told about as often as there was room for it.
    const p = this.place?.value as NetPose | undefined, moving = !!p && Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vz) > 0.05
    if (this.sampled && since > 0 && since < (moving ? Math.max(gap * 5, 0.6) : gap * 5)) this.every += (since - this.every) * 0.1
    gap = Math.max(gap, this.every)
    for (const [f, v] of news) {
      if (values && !(f.name in values)) continue
      // Messages overtake each other.
      if (f.time > time && f.value !== undefined) continue
      const old = f.value, differs = old === undefined || !(f.codec.same ? f.codec.same(old, v) : old === v)
      f.value = v; f.time = time; f.version = version
      if (f === this.place && this.turning) this.bend(then, v as NetPose, gap); else if (f.track) f.track.add(then, v, gap)
      if (f !== this.place && (!f.track || old === undefined)) this.put(f, v, differs)
    }
    if (then > this.sampled) {
      const lag = Math.max(0, now - then)
      this.sampled = then
      // 255 = old, nobody knows how old.
      if (!measure || age === 255) return
      if (this.lag < 0) { this.lag = lag; this.jitter = gap / 2 } else { this.jitter += (Math.abs(lag - this.lag) - this.jitter) * 0.08; this.lag += (lag - this.lag) * 0.08 }
    }
  }
  /** A new owner's idea of where it is: nobody sees a jump, the difference disappears little by little. */
  private bend(then: number, v: NetPose, gap: number): void {
    const track = this.place!.track as Track<NetPose>, { playing, aside } = this, shown = playing ? track.at(playing) : undefined, before = shown && { ...shown }
    if (before && then > playing) track.cut(playing, p => ({ ...p })); else track.clear()
    track.add(then, v, gap)
    const after = before && track.at(playing)
    if (then > this.turning) this.turning = 0
    if (!before || !after || before.warp !== v.warp) return
    aside.x += before.x - after.x; aside.y += before.y - after.y; aside.z += before.z - after.z
    if (Math.hypot(aside.x, aside.y, aside.z) > 8) aside.x = aside.y = aside.z = 0
  }
  /** `tell`: it is news. The same value comes again until its arrival is confirmed. */
  private put(f: Field, value: unknown, tell = true): void {
    const target = this.target as Record<string, unknown> | null
    if (!target) return
    const v = f.codec.copy ? f.codec.copy(value) : value, now = target[f.name]
    // Vectors stay the objects they are, since scripts may hold on to them.
    if (typeof now === 'object' && now !== null && typeof (now as Vector3).copyFromFloats === 'function' && typeof v === 'object' && v !== null) { const { x, y, z } = v as Vector3; (now as Vector3).copyFromFloats(x, y, z) } else target[f.name] = v
    if (tell) this.session.guard(() => this.definition.changed?.(this, f.name))
  }
  /** @internal Hands everything that has arrived so far to the target. */
  fill(): void { for (const f of this.fields) if (f !== this.place && f.value !== undefined) this.put(f, f.value) }
  /** @internal How far in the past it is shown. */
  delay(gap: number, least: number): number { return Math.min(0.6, Math.max(least, Math.max(0, this.lag) + this.jitter * 2.5 + Math.max(gap, this.every) * 1.15)) }
  /** @internal The moment to show next, `dt` after the last one. Runs a little faster or slower instead of jumping when the connection changes. */
  playAt(target: number, dt: number): number {
    const next = this.playing + dt, off = target - next, { aside } = this
    if (aside.x || aside.y || aside.z) { const f = Math.hypot(aside.x, aside.y, aside.z) < 0.002 ? 0 : Math.exp(-dt / 0.25); aside.x *= f; aside.y *= f; aside.z *= f }
    return this.playing = Math.abs(off) > 0.5 ? target : next + Math.max(-dt * 0.2, Math.min(dt * 0.2, off))
  }
  /** @internal Moves it to where it was at `time`. Returns whether it jumped. */
  show(time: number, stay = false): boolean {
    let jumped = false
    for (const f of this.fields) {
      if (!f.track || (stay && f === this.place)) continue
      const v = f.track.at(time)
      if (v === undefined) continue
      if (f !== this.place) { const target = this.target as Record<string, unknown> | null; if (target) target[f.name] = v; continue }
      jumped = this.stand(v as NetPose)
    }
    return jumped
  }
  /** @internal Whether it lies still where it was last heard of, or has been put there at once. */
  get rests(): boolean { const p = this.place?.value as NetPose | undefined; const v = p ? Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vz) : 0; return !p || p.warp !== this.pose.warp || v < 0.05 || v > 200 }
  private stand(p: NetPose): boolean {
    const { node, pose } = this, jumped = p.warp !== pose.warp
    Object.assign(pose, p)
    this.warps = p.warp
    const { aside } = this
    if (aside.x || aside.y || aside.z) { pose.x += aside.x; pose.y += aside.y; pose.z += aside.z }
    if (!node) return jumped
    node.position.copyFromFloats(pose.x, pose.y, pose.z)
    if (this.options.transform === 'full') this.session.turn(node, p)
    return jumped
  }
  /** @internal Shows at once what has arrived so far. `stay`: except for the place, likewise in `show`. */
  finish(stay = false): void {
    if (!stay) this.aside.x = this.aside.y = this.aside.z = 0
    for (const f of this.fields) if (f.track && f.value !== undefined && !(stay && f === this.place)) { if (f === this.place) this.stand(f.value as NetPose); else this.put(f, f.value, false) }
  }
  /** @internal The latest known place, for whoever takes over. */
  forget(): void { for (const f of this.fields) { f.track?.clear(); f.time = 0 } this.lag = -1; this.sampled = this.playing = this.every = 0; this.turning = this.aside.x = this.aside.y = this.aside.z = 0 }
  /** @internal Somebody else moves it from now on. `from`: when it was where it is, if this side has moved it so far. */
  turn(from: number, now: number): void {
    const place = this.place!
    this.finish(true)
    if (from) { this.forget(); place.track!.add(from, { ...place.value as NetPose }, 0); this.sampled = from }
    for (const f of this.fields) { f.time = 0; if (f !== place) f.track?.clear() }
    this.turning = now + 0.6
  }
}
const shown = restingPose(), far = restingPose()
function coast(p: NetPose, seconds: number): NetPose {
  Object.assign(far, p)
  // Slower and slower, because the way ahead becomes more and more uncertain.
  const s = seconds * (1 - seconds / COAST * 0.4)
  far.x += p.vx * s; far.y += p.vy * s; far.z += p.vz * s
  return far
}

/** @internal Inputs of a player for something that the host simulates, see `Behaviour.onNetInput`. */
export interface Prediction {
  names: string[]; codecs: NetCodec<any>[]
  collect(): Record<string, unknown> | null
  step(input: Record<string, unknown>, dt: number): void
  /** Owner: what was entered and where that led. */
  history: { seq: number; input: Record<string, unknown>; pose: NetPose | null }[]
  /** Host: what has arrived and not been carried out yet. */
  queue: { seq: number; input: Record<string, unknown> }[]
  seq: number; /** Up to where the host has been told. */ told: number; done: number; last: Record<string, unknown> | null; idle: number; filling: boolean
}
