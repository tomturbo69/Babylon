/** Binary encoding of everything that goes over the network. Little endian. */

/** Longest string or list a message may contain; a broken or hostile message must not make anybody allocate gigabytes. */
const MAX_LENGTH = 1 << 20

export class NetWriter {
  private bytes: Uint8Array
  private view: DataView
  length = 0
  constructor(size = 256) { this.bytes = new Uint8Array(size); this.view = new DataView(this.bytes.buffer) }
  private room(n: number): number {
    const at = this.length
    if (at + n > this.bytes.length) {
      const next = new Uint8Array(Math.max(this.bytes.length * 2, at + n))
      next.set(this.bytes.subarray(0, at))
      this.bytes = next
      this.view = new DataView(next.buffer)
    }
    this.length = at + n
    return at
  }
  u8(v: number): this { const at = this.room(1); this.view.setUint8(at, v); return this }
  i8(v: number): this { const at = this.room(1); this.view.setInt8(at, v); return this }
  u16(v: number): this { const at = this.room(2); this.view.setUint16(at, v, true); return this }
  i16(v: number): this { const at = this.room(2); this.view.setInt16(at, v, true); return this }
  u32(v: number): this { const at = this.room(4); this.view.setUint32(at, v, true); return this }
  i32(v: number): this { const at = this.room(4); this.view.setInt32(at, v, true); return this }
  f32(v: number): this { const at = this.room(4); this.view.setFloat32(at, v, true); return this }
  f64(v: number): this { const at = this.room(8); this.view.setFloat64(at, v, true); return this }
  /** A whole number from 0 to 2^32 - 1 in one to five bytes, small ones short. */
  varint(v: number): this {
    let n = Math.max(0, Math.min(0xffffffff, Math.floor(v) || 0))
    while (n > 127) { this.u8((n % 128) | 128); n = Math.floor(n / 128) }
    return this.u8(n)
  }
  raw(data: Uint8Array): this { const at = this.room(data.length); this.bytes.set(data, at); return this }
  blob(data: Uint8Array): this { return this.varint(data.length).raw(data) }
  string(v: string): this { return this.blob(encoder.encode(v)) }
  /** Any plain value: null, booleans, numbers, strings, arrays, objects and Uint8Arrays. */
  value(v: unknown): this { writeValue(this, v, 0); return this }
  /** What has been written so far. A copy, so the writer can be used again. */
  done(): Uint8Array { return this.bytes.slice(0, this.length) }
  /** Drops everything after `length`. */
  rewind(length: number): void { this.length = length }
}

export class NetReader {
  at = 0
  private readonly view: DataView
  constructor(readonly bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) }
  get left(): number { return this.bytes.length - this.at }
  get size(): number { return this.bytes.length }
  private take(n: number): number {
    const { at } = this
    if (n < 0 || at + n > this.bytes.length) throw new RangeError('The message ends too early')
    this.at = at + n
    return at
  }
  u8(): number { return this.view.getUint8(this.take(1)) }
  i8(): number { return this.view.getInt8(this.take(1)) }
  u16(): number { return this.view.getUint16(this.take(2), true) }
  i16(): number { return this.view.getInt16(this.take(2), true) }
  u32(): number { return this.view.getUint32(this.take(4), true) }
  i32(): number { return this.view.getInt32(this.take(4), true) }
  /** Rejects NaN and infinity, which would spread through positions and physics. */
  f32(): number { return finite(this.view.getFloat32(this.take(4), true)) }
  f64(): number { return finite(this.view.getFloat64(this.take(8), true)) }
  varint(): number {
    let v = 0, scale = 1
    for (let i = 0; i < 5; i++) { const b = this.u8(); v += (b & 127) * scale; if (b < 128) return v; scale *= 128 }
    throw new RangeError('A number in the message is too long')
  }
  raw(n: number): Uint8Array { const at = this.take(n); return this.bytes.subarray(at, at + n) }
  blob(): Uint8Array { const n = this.varint(); if (n > MAX_LENGTH) throw new RangeError('A part of the message is too long'); return this.raw(n) }
  string(): string { return decoder.decode(this.blob()) }
  value(): unknown { return readValue(this, 0) }
}

const encoder = new TextEncoder(), decoder = new TextDecoder()
const finite = (v: number): number => { if (!Number.isFinite(v)) throw new RangeError('A number in the message is not finite'); return v }

const enum Tag { Null, False, True, Int, Negative, Float, String, Array, Object, Bytes, Undefined, Number }
const DEPTH = 16
function writeValue(w: NetWriter, v: unknown, depth: number): void {
  if (depth > DEPTH) throw new Error('A value sent over the network is nested too deeply')
  if (v === null) w.u8(Tag.Null)
  else if (v === undefined) w.u8(Tag.Undefined)
  else if (v === false) w.u8(Tag.False)
  else if (v === true) w.u8(Tag.True)
  else if (typeof v === 'number') {
    if (Number.isInteger(v) && Math.abs(v) <= 0xffffffff && !Object.is(v, -0)) w.u8(v < 0 ? Tag.Negative : Tag.Int).varint(Math.abs(v))
    else if (Math.fround(v) === v) w.u8(Tag.Float).f32(v)
    else w.u8(Tag.Number).f64(v)
  } else if (typeof v === 'string') w.u8(Tag.String).string(v)
  else if (v instanceof Uint8Array) w.u8(Tag.Bytes).blob(v)
  else if (Array.isArray(v)) { w.u8(Tag.Array).varint(v.length); for (const e of v) writeValue(w, e, depth + 1) }
  else if (typeof v === 'object') {
    // Vectors keep their numbers behind accessors, so they are spelled out.
    const o = v as Record<string, unknown> & { asArray?: unknown }
    const plain = typeof o.asArray === 'function' && typeof o.x === 'number' ? { x: o.x, y: o.y, ...(o.z === undefined ? {} : { z: o.z }), ...(o.w === undefined ? {} : { w: o.w }) } : o
    const entries = Object.entries(plain).filter(([, e]) => typeof e !== 'function')
    w.u8(Tag.Object).varint(entries.length)
    for (const [k, e] of entries) { w.string(k); writeValue(w, e, depth + 1) }
  } else throw new Error(`A ${typeof v} cannot be sent over the network`)
}
function readValue(r: NetReader, depth: number): unknown {
  if (depth > DEPTH) throw new RangeError('The message is nested too deeply')
  const tag = r.u8()
  switch (tag) {
    case Tag.Null: return null
    case Tag.Undefined: return undefined
    case Tag.False: return false
    case Tag.True: return true
    case Tag.Int: return r.varint()
    case Tag.Negative: return -r.varint()
    case Tag.Float: return r.f32()
    case Tag.Number: return r.f64()
    case Tag.String: return r.string()
    case Tag.Bytes: return r.blob().slice()
    case Tag.Array: {
      const n = r.varint()
      if (n > r.left) throw new RangeError('A list in the message is too long')
      return Array.from({ length: n }, () => readValue(r, depth + 1))
    }
    case Tag.Object: {
      const n = r.varint(), out: Record<string, unknown> = {}
      if (n > r.left) throw new RangeError('An object in the message is too long')
      for (let i = 0; i < n; i++) {
        const key = r.string(), value = readValue(r, depth + 1)
        // Somebody else chose the names.
        if (key !== '__proto__') out[key] = value
      }
      return out
    }
    default: throw new RangeError('The message contains an unknown kind of value')
  }
}

// --- Types of fields -----------------------------------------------------------------------------------------------------

/** How one kind of value is sent. Games can bring their own. */
export interface NetCodec<T = unknown> {
  write(w: NetWriter, value: T): void
  read(r: NetReader): T
  /** Whether the difference is too small to be sent. Default: `===`. */
  same?(a: T, b: T): boolean
  /** The value between two others, for fields that are `smooth`. */
  mix?(a: T, b: T, t: number): T
  /** Needed for objects that are changed in place. */
  copy?(value: T): T
}
interface V3 { x: number; y: number; z: number }

const clampInt = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(Number(v) || 0)))
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const whole = (method: 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32', low: number, high: number): NetCodec<number> => ({
  write: (w, v) => { w[method](clampInt(v, low, high)) }, read: r => r[method](), mix: lerp, same: (a, b) => clampInt(a, low, high) === clampInt(b, low, high),
})
const TURN = Math.PI * 2
const turnOf = (v: number): number => Math.round(((Number(v) || 0) / TURN) * 65536) & 65535
const vec = (v: V3): V3 => ({ x: v.x, y: v.y, z: v.z })

/**
 * The built-in types: whole numbers `u8` to `i32`, `f32` and `f64`, `bool`, `string`, `unit` (0 to 1 in one byte), `signed` (-1 to 1 in one byte),
 * `angle` (radians in two bytes), `vec3` (`{x, y, z}`), and `json` for any plain value.
 */
export const NET_TYPES = {
  bool: { write: (w, v) => { w.u8(v ? 1 : 0) }, read: r => r.u8() !== 0, same: (a, b) => !!a === !!b } as NetCodec<boolean>,
  u8: whole('u8', 0, 255), i8: whole('i8', -128, 127), u16: whole('u16', 0, 65535), i16: whole('i16', -32768, 32767),
  u32: whole('u32', 0, 0xffffffff), i32: whole('i32', -0x80000000, 0x7fffffff),
  f32: { write: (w, v) => { w.f32(Number(v) || 0) }, read: r => r.f32(), mix: lerp, same: (a, b) => Math.fround(a) === Math.fround(b) } as NetCodec<number>,
  f64: { write: (w, v) => { w.f64(Number(v) || 0) }, read: r => r.f64(), mix: lerp } as NetCodec<number>,
  unit: { write: (w, v) => { w.u8(clampInt(v * 255, 0, 255)) }, read: r => r.u8() / 255, mix: lerp, same: (a, b) => clampInt(a * 255, 0, 255) === clampInt(b * 255, 0, 255) } as NetCodec<number>,
  signed: { write: (w, v) => { w.i8(clampInt(v * 127, -127, 127)) }, read: r => r.i8() / 127, mix: lerp, same: (a, b) => clampInt(a * 127, -127, 127) === clampInt(b * 127, -127, 127) } as NetCodec<number>,
  angle: {
    write: (w, v) => { w.u16(turnOf(v)) }, read: r => { const v = r.u16() / 65536 * TURN; return v > Math.PI ? v - TURN : v }, same: (a, b) => turnOf(a) === turnOf(b),
    mix: (a, b, t) => a + (((b - a) % TURN + TURN * 1.5) % TURN - Math.PI) * t,
  } as NetCodec<number>,
  string: { write: (w, v) => { w.string(String(v ?? '')) }, read: r => r.string() } as NetCodec<string>,
  vec3: {
    write: (w, v) => { w.f32(v.x).f32(v.y).f32(v.z) }, read: r => ({ x: r.f32(), y: r.f32(), z: r.f32() }), copy: vec,
    same: (a, b) => Math.fround(a.x) === Math.fround(b.x) && Math.fround(a.y) === Math.fround(b.y) && Math.fround(a.z) === Math.fround(b.z),
    mix: (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) }),
  } as NetCodec<V3>,
  json: { write: (w, v) => { w.value(v) }, read: r => r.value(), same: (a, b) => JSON.stringify(a) === JSON.stringify(b), copy: v => (typeof v === 'object' && v !== null ? structuredClone(v) : v) } as NetCodec<unknown>,
} satisfies Record<string, NetCodec<any>>
export type NetTypeName = keyof typeof NET_TYPES
/** `smooth`: others see the value glide instead of jump. Only for what is shown, not for what is counted. */
export type NetFieldSpec = NetTypeName | NetCodec<any> | { type: NetTypeName | NetCodec<any>; smooth?: boolean }
/** Names of public fields and how they are sent. The order counts and must be the same for everyone. */
export type NetFields = Record<string, NetFieldSpec>

/** @internal */
export function codecOf(spec: NetFieldSpec): { codec: NetCodec<any>; smooth: boolean } {
  const inner = typeof spec === 'object' && 'type' in spec ? spec.type : spec, smooth = typeof spec === 'object' && 'type' in spec && !!spec.smooth
  const codec = typeof inner === 'string' ? (Object.hasOwn(NET_TYPES, inner) ? NET_TYPES[inner] : undefined) as NetCodec<any> | undefined : inner
  if (!codec) throw new Error(`"${String(inner)}" is not a type that can be sent. There are: ${Object.keys(NET_TYPES).join(', ')}`)
  if (smooth && !codec.mix) throw new Error('A field of this type cannot be smooth')
  return { codec, smooth }
}

// --- Place and movement --------------------------------------------------------------------------------------------------

/** Where something is and how it moves. `warp` counts the times it was put somewhere else instead of moving there. */
export interface NetPose { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; vx: number; vy: number; vz: number; warp: number }
export const restingPose = (): NetPose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, warp: 0 })
/** Metres per second in one step of the encoding; fast enough for aircraft. */
const SPEED_STEP = 1 / 64
const speedOf = (v: number): number => clampInt(v / SPEED_STEP, -32768, 32767)

/** Position in full, rotation as its three smallest parts in 15 bits each, velocity only while it moves. 7 to 25 bytes. */
export const poseCodec: NetCodec<NetPose> = {
  write(w, p) {
    const vx = speedOf(p.vx), vy = speedOf(p.vy), vz = speedOf(p.vz), moves = vx !== 0 || vy !== 0 || vz !== 0
    const turned = Math.abs(p.qw) < 0.9999995
    w.u8((moves ? 1 : 0) | (turned ? 2 : 0)).u8(p.warp & 255).f32(p.x).f32(p.y).f32(p.z)
    if (turned) writeTurn(w, p)
    if (moves) w.i16(vx).i16(vy).i16(vz)
  },
  read(r) {
    const flags = r.u8(), p = restingPose()
    p.warp = r.u8(); p.x = r.f32(); p.y = r.f32(); p.z = r.f32()
    if (flags & 2) readTurn(r, p)
    if (flags & 1) { p.vx = r.i16() * SPEED_STEP; p.vy = r.i16() * SPEED_STEP; p.vz = r.i16() * SPEED_STEP }
    return p
  },
  same: (a, b) => a.warp === b.warp && Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001 && Math.abs(a.z - b.z) < 0.001
    && Math.abs(a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw) > 0.9999995
    && Math.abs(a.vx - b.vx) < 0.02 && Math.abs(a.vy - b.vy) < 0.02 && Math.abs(a.vz - b.vz) < 0.02,
  copy: p => ({ ...p }),
}
const PARTS = ['qx', 'qy', 'qz', 'qw'] as const, HALF = Math.SQRT1_2, STEPS = 32767
function writeTurn(w: NetWriter, p: NetPose): void {
  let top = 0
  for (let i = 1; i < 4; i++) if (Math.abs(p[PARTS[i]!]) > Math.abs(p[PARTS[top]!])) top = i
  const sign = p[PARTS[top]!] < 0 ? -1 : 1, [a, b, c] = [0, 1, 2, 3].filter(i => i !== top).map(i => clampInt((p[PARTS[i]!] * sign / HALF + 1) / 2 * STEPS, 0, STEPS)) as [number, number, number]
  // 15 + 15 + 15 bits, and two for which one is missing.
  w.u16(a | ((top & 1) << 15)).u16(b | ((top >> 1) << 15)).u16(c)
}
function readTurn(r: NetReader, p: NetPose): void {
  const a = r.u16(), b = r.u16(), c = r.u16(), top = (a >> 15) | ((b >> 15) << 1), small = [a & STEPS, b & STEPS, c & STEPS].map(v => (v / STEPS * 2 - 1) * HALF)
  let rest = 1, k = 0
  for (let i = 0; i < 4; i++) if (i !== top) { const v = small[k++]!; p[PARTS[i]!] = v; rest -= v * v }
  p[PARTS[top]!] = Math.sqrt(Math.max(0, rest))
}

/** Position, speed and rotation between two poses, following the curve that their velocities describe. */
export function mixPose(a: NetPose, b: NetPose, t: number, seconds: number, out: NetPose): NetPose {
  const t2 = t * t, t3 = t2 * t, h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = 3 * t2 - 2 * t3, h4 = t3 - t2
  // A velocity that does not fit the way that was covered (a hard stop, a scripted move) would make it swing out.
  const way = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), most = Math.max(Math.hypot(a.vx, a.vy, a.vz), Math.hypot(b.vx, b.vy, b.vz)) * seconds, curve = most > 0 && most < way * 3 + 0.05 ? seconds : 0
  for (const [k, v] of AXES) out[k] = curve ? h1 * a[k] + h2 * curve * a[v] + h3 * b[k] + h4 * curve * b[v] : lerp(a[k], b[k], t)
  for (const [, v] of AXES) out[v] = lerp(a[v], b[v], t)
  const sign = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1
  let length = 0
  for (const k of PARTS) { out[k] = lerp(a[k], b[k] * sign, t); length += out[k] * out[k] }
  length = Math.sqrt(length) || 1
  for (const k of PARTS) out[k] /= length
  out.warp = b.warp
  return out
}
const AXES = [['x', 'vx'], ['y', 'vy'], ['z', 'vz']] as const
