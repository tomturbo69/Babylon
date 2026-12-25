import { clamp, damp } from './util'

/** How an engine is built, which is what it sounds like. */
export interface Voice {
  /** Crank angles in degrees at which cylinders fire within the 720 of a full cycle, and which of the two exhausts they blow into. */
  fires: readonly (readonly [angle: number, pipe: 0 | 1])[]
  idle: number; red: number
  /** Length of the exhausts in metres; unequal ones make it burble. */
  pipes: readonly [number, number]
  /** Hertz above which the silencer swallows the sound. */
  muffler: number
  /** Share of valves, chains and injectors in it. */
  clatter: number
  /** How unevenly it runs. */
  rough: number
}
const even = (n: number): Voice['fires'] => Array.from({ length: n }, (_, k) => [720 / n * k, (k % 2) as 0 | 1] as const)
/** Eight cylinders on a cross-plane crank: evenly in time, but unevenly between the two sides. That is the burble. */
const CROSS: Voice['fires'] = ([0, 1, 1, 0, 1, 0, 0, 1] as const).map((side, k) => [90 * k, side] as const)
export const VOICES = {
  v8: { fires: CROSS, idle: 650, red: 4800, pipes: [2.5, 2.8], muffler: 520, clatter: 0.05, rough: 0.05 },
  muscle: { fires: CROSS, idle: 750, red: 5800, pipes: [1.9, 2.25], muffler: 1000, clatter: 0.05, rough: 0.09 },
  four: { fires: even(4), idle: 850, red: 5800, pipes: [2.2, 2.2], muffler: 620, clatter: 0.09, rough: 0.04 },
  twelve: { fires: even(12), idle: 950, red: 7400, pipes: [1.5, 1.62], muffler: 1700, clatter: 0.06, rough: 0.04 },
  diesel: { fires: even(12), idle: 650, red: 2500, pipes: [1.5, 1.7], muffler: 650, clatter: 0.3, rough: 0.1 },
  bikeFour: { fires: even(4), idle: 1150, red: 9800, pipes: [1.0, 1.08], muffler: 1900, clatter: 0.1, rough: 0.05 },
  // One crank pin for both cylinders, 45 degrees apart: two beats, then a gap.
  twin: { fires: [[0, 0], [315, 1]], idle: 780, red: 5400, pipes: [0.95, 1.2], muffler: 1300, clatter: 0.08, rough: 0.1 },
  single: { fires: [[0, 0]], idle: 1250, red: 8000, pipes: [0.85, 0.85], muffler: 1700, clatter: 0.12, rough: 0.07 },
} as const satisfies Record<string, Voice>
export type VoiceName = keyof typeof VOICES

/** Speeds of the crank that are worked out; in between, neighbours are mixed. */
export const LAYERS = 4
export const layerRpm = (v: Voice, k: number): number => v.idle * (v.red / v.idle) ** (k / (LAYERS - 1))

/**
 * An engine running at a steady speed, as a loop without a seam. Every burst of exhaust gas runs down its pipe and back again, then through
 * the silencer, so the resonances stay where they are while the revs change. That is what a plain oscillator lacks.
 */
export function renderEngine(v: Voice, rpm: number, rate: number, random: () => number = Math.random): Float32Array<ArrayBuffer> {
  const cycles = Math.max(6, Math.round(rpm / 120)), cycle = 120 / rpm * rate, n = Math.round(cycles * cycle), step = n / cycles
  const gas = [new Float32Array(n), new Float32Array(n)] as const, out = new Float32Array(n), ticks = new Float32Array(n)
  // No two cylinders are quite alike.
  const strength = v.fires.map(() => 1 + (random() * 2 - 1) * v.rough * 1.6)
  const rise = rate * (0.0002 + 0.4 / rpm), length = Math.min(n, Math.ceil(rise * 9))
  for (let c = 0; c < cycles; c++) v.fires.forEach(([angle, pipe], k) => {
    const at = Math.floor((c + angle / 720 + (random() - 0.5) * v.rough * 0.05) * step), power = strength[k]! * (1 + (random() * 2 - 1) * v.rough)
    for (let i = 0; i < length; i++) {
      const t = i / rise, push = t * Math.exp(1 - t), index = (at + i + n) % n
      gas[pipe][index]! += power * (push * (1 + (random() - 0.5) * 0.55) - 0.3 * Math.exp(-((t - 4) ** 2)))
    }
    // Valves close twice for every burst.
    for (const later of [0.3, 0.62]) for (let i = 0, from = Math.floor(at + later * step / v.fires.length); i < rate * 0.004; i++) ticks[(from + i + n) % n]! += (random() * 2 - 1) * Math.exp(-i / (rate * 0.0007))
  })
  for (const pipe of [0, 1] as const) {
    if (!v.fires.some(f => f[1] === pipe)) continue
    const delay = Math.max(2, Math.round(2 * v.pipes[pipe] / 480 * rate)), line = new Float32Array(delay), soft = 1 - Math.exp(-2 * Math.PI * 1500 / rate)
    let k = 0, back = 0
    // The first rounds only fill the pipe, so that the end of the loop leads into its beginning.
    const rounds = Math.ceil(delay * 10 / n) + 1
    for (let i = 0; i < n * rounds; i++) {
      back += (line[k]! - back) * soft
      const y = gas[pipe][i % n]! - 0.62 * back
      line[k] = y
      k = (k + 1) % delay
      if (i >= n * (rounds - 1)) out[i % n]! += y
    }
  }
  // The live filter in sound.ts closes further when the foot comes off. Below 150 Hz the air takes away what the pipe gives: without that it only booms.
  const low = lowpass(out, v.muffler * 3 + rpm * 0.35, rate), deep = new Float32Array(n), thin = Math.exp(-2 * Math.PI * 150 / rate)
  for (let i = 1, y = 0; i < n * 2; i++) { y = thin * (y + low[i % n]! - low[(i - 1) % n]!); if (i >= n) deep[i - n] = y }
  const mean = deep.reduce((s, x) => s + x, 0) / n
  let energy = 0
  for (let i = 0; i < n; i++) energy += (deep[i]! - mean) ** 2
  const level = Math.sqrt(energy / n) || 1
  for (let i = 0; i < n; i++) out[i] = Math.tanh(((deep[i]! - mean) / level + ticks[i]! * v.clatter * 2.4) * 0.3)
  return out
}
/** Second order, run round the loop twice so that it has no seam either. */
function lowpass(x: Float32Array, hertz: number, rate: number): Float32Array {
  const n = x.length, w = 2 * Math.PI * Math.min(hertz, rate * 0.4) / rate, a = Math.sin(w) / 1.5, c = Math.cos(w), k = 1 / (1 + a)
  const b0 = (1 - c) / 2 * k, b1 = (1 - c) * k, a1 = -2 * c * k, a2 = (1 - a) * k, y = new Float32Array(n)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < n * 2; i++) {
    const v = x[i % n]!, o = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = v; y2 = y1; y1 = o
    if (i >= n) y[i - n] = o
  }
  return y
}

/** Revs and gears of a vehicle, worked out from its speed and the foot on the pedal. Only for the ears: the tyres push as before. */
export class Motor {
  rpm: number
  /** 0 = foot off, 1 = floored. */
  load = 0
  gear = 0
  private pause = 0
  private since = 9
  /** `gears` are the speeds at the red line as shares of the top speed. */
  constructor(readonly voice: Voice, private readonly top: number, private readonly gears: readonly number[]) { this.rpm = voice.idle * 0.4 }

  update(dt: number, speed: number, throttle: number, grounded: boolean): void {
    const { voice: { idle, red }, gears, top } = this, fast = Math.abs(speed), foot = Math.abs(throttle)
    const at = (g: number) => red * fast / (gears[g]! * top)
    this.pause -= dt
    this.since += dt
    const up = red * (0.42 + 0.48 * foot)
    if (this.since > 0.7) {
      if (this.gear < gears.length - 1 && grounded && at(this.gear) > up) { this.gear++; this.since = 0; this.pause = 0.2 }
      else if (this.gear > 0 && at(this.gear - 1) < up * 0.74) { this.gear--; this.since = 0; this.pause = 0.1 }
    }
    // The clutch slips while it pulls away; wheels in the air race.
    const slip = this.gear ? 0 : idle + foot * (red * 0.45 - idle), road = at(this.gear) + (grounded ? 0 : foot * red * 0.35)
    this.load = damp(this.load, this.pause > 0 ? 0.1 : foot, 9, dt)
    this.rpm = damp(this.rpm, clamp(Math.max(idle, slip, road), idle, red * 1.03), this.pause > 0 ? 16 : 8, dt)
  }
}
