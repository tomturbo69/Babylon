import { LAYERS, VOICES, layerRpm, renderEngine, type VoiceName } from './engine'
import { Band, STATIONS } from './radio'

/** Every sound of the game, synthesised with Web Audio, so there are no audio files to load. */
export interface Loop { set(volume: number, pitch: number, extra: number): void; stop(): void }
/** What an engine and its tyres sound like at this moment. */
export interface Drive {
  /** 0 to 1. */
  volume: number
  rpm: number; /** 0 to 1. */ load: number
  /** Metres per second. */
  speed: number; /** 0 to 1. */ squeal: number
  /** -1 = left, 1 = right. */
  pan: number
  /** Pitch from coming nearer or going away. */
  doppler: number
  /** 1 = right here, 0 = far away: the high notes get lost on the way. */
  near: number
}
export interface Engine { set(now: Drive): void; stop(): void }

let context: AudioContext | null = null
let master: GainNode
let noise: AudioBuffer
let users = 0

const ready = (): AudioContext | null => (context?.state === 'running' ? context : null)
const SILENT: Loop = { set() {}, stop() {} }
/** Loops of every engine at LAYERS speeds, worked out when first needed. */
const recorded = new Map<VoiceName, AudioBuffer[]>()
function record(c: AudioContext, name: VoiceName): AudioBuffer[] {
  let list = recorded.get(name)
  if (!list) recorded.set(name, list = Array.from({ length: LAYERS }, (_, k) => {
    // Nothing above 11 kHz is left behind a silencer.
    const data = renderEngine(VOICES[name], layerRpm(VOICES[name], k), 22050), buffer = c.createBuffer(1, data.length, 22050)
    buffer.copyToChannel(data, 0)
    return buffer
  }))
  return list
}

function burst(c: AudioContext, { volume, length, from, to, type = 'lowpass', q = 0.7, delay = 0 }: { volume: number; length: number; from: number; to: number; type?: BiquadFilterType; q?: number; delay?: number }): void {
  if (volume < 0.003) return
  const t = c.currentTime + delay, source = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain()
  source.buffer = noise
  filter.type = type; filter.Q.value = q
  filter.frequency.setValueAtTime(from, t); filter.frequency.exponentialRampToValueAtTime(to, t + length)
  gain.gain.setValueAtTime(volume, t); gain.gain.exponentialRampToValueAtTime(0.0005, t + length)
  source.connect(filter).connect(gain).connect(master)
  source.start(t, Math.random()); source.stop(t + length)
}
function tone(c: AudioContext, volume: number, from: number, to: number, length: number, type: OscillatorType = 'sine', delay = 0): void {
  if (volume < 0.003) return
  const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain()
  o.type = type
  o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length)
  g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0005, t + length)
  o.connect(g).connect(master)
  o.start(t); o.stop(t + length)
}

const SILENT_ENGINE: Engine = { set() {}, stop() {} }

export const Sound = {
  /** Call from an input event: browsers keep audio off until then. */
  unlock(): void {
    if (!context) {
      context = new AudioContext()
      const limiter = context.createDynamicsCompressor()
      master = context.createGain()
      master.gain.value = 0.7
      master.connect(limiter).connect(context.destination)
      noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
      const data = noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      // One engine at a time, so that nothing stutters when the first one of its kind drives past.
      const c = context, names = Object.keys(VOICES) as VoiceName[], next = () => { const name = names.pop(); if (name && context === c) { record(c, name); setTimeout(next, 60) } }
      setTimeout(next, 200)
    }
    void context.resume()
  },
  open(): void { users++ },
  close(): void { if (--users <= 0 && context) { void context.close(); context = null; users = 0 } },
  quiet(on: boolean): void { if (context) master.gain.setTargetAtTime(on ? 0 : 0.7, context.currentTime, 0.05) },
  falloff: (distance: number, range: number): number => Math.max(0, 1 - distance / range) ** 2,

  shot(weapon: string, volume: number): void {
    const c = ready()
    if (!c) return
    const heavy = weapon === 'shotgun' ? 1.5 : weapon === 'sniper' ? 1.7 : weapon === 'magnum' ? 1.4 : weapon === 'rifle' ? 1.2 : weapon === 'smg' ? 0.8 : 1
    if (weapon === 'launcher') { burst(c, { volume: volume * 0.9, length: 0.9, from: 2600, to: 160 }); return }
    burst(c, { volume: volume * heavy * 0.8, length: 0.16 * heavy, from: 5200, to: 300 })
    burst(c, { volume: volume * 0.3, length: 0.5, from: 900, to: 120, delay: 0.02 })
    tone(c, volume * heavy * 0.7, 190, 42, 0.11 * heavy)
  },
  explosion(volume: number): void {
    const c = ready()
    if (!c) return
    burst(c, { volume: volume * 1.4, length: 1.9, from: 1700, to: 50 })
    burst(c, { volume: volume * 0.6, length: 0.25, from: 7000, to: 700 })
    tone(c, volume, 90, 24, 1.1)
  },
  crash(volume: number): void {
    const c = ready()
    if (!c) return
    burst(c, { volume: volume * 0.9, length: 0.35, from: 2600, to: 190 })
    burst(c, { volume: volume * 0.35, length: 0.5, from: 4200, to: 2600, type: 'bandpass', q: 5, delay: 0.03 })
  },
  thud(volume: number): void { const c = ready(); if (c) { burst(c, { volume: volume * 0.6, length: 0.12, from: 700, to: 90 }); tone(c, volume * 0.5, 130, 50, 0.12) } },
  /** Fist or shoe on a body: the slap, the thump below it and, when it was a heavy one, something that cracks. */
  smack(volume: number, power: number, kick: boolean): void {
    const c = ready()
    if (!c) return
    burst(c, { volume: volume * 0.75, length: 0.05 + power * 0.03, from: kick ? 2400 : 4200, to: 500 })
    burst(c, { volume: volume * 0.8, length: 0.13 + power * 0.1, from: 620, to: 70 })
    tone(c, volume * (0.6 + power * 0.4), kick ? 118 : 150, 38, 0.14 + power * 0.1)
    if (power > 0.55) for (let k = 0; k < 3; k++) burst(c, { volume: volume * 0.4, length: 0.022, from: 3000 + Math.random() * 2500, to: 1500, type: 'bandpass', q: 5, delay: 0.012 + k * 0.014 })
    if (power > 0.9) burst(c, { volume: volume * 0.35, length: 0.6, from: 240, to: 40, delay: 0.03 })
  },
  /** A limb cutting the air. */
  swing(volume: number, power: number): void { const c = ready(); if (c) burst(c, { volume: volume * (0.12 + power * 0.16), length: 0.13 + power * 0.1, from: 500 + 500 * power, to: 2600, type: 'bandpass', q: 1.6 }) },
  /** Forearms take the blow. */
  guard(volume: number): void { const c = ready(); if (c) { burst(c, { volume: volume * 0.55, length: 0.07, from: 1300, to: 180 }); tone(c, volume * 0.35, 190, 90, 0.07) } },
  /** The breath a blow or an effort drives out. `pitch` is the voice in hertz. */
  grunt(volume: number, pitch: number, long = 0.2): void {
    const c = ready()
    if (!c || volume < 0.01) return
    const t = c.currentTime, voice = c.createOscillator(), low = c.createBiquadFilter(), high = c.createBiquadFilter(), gain = c.createGain(), second = c.createGain()
    voice.type = 'sawtooth'
    voice.frequency.setValueAtTime(pitch * 1.15, t); voice.frequency.exponentialRampToValueAtTime(pitch * 0.72, t + long)
    low.type = high.type = 'bandpass'; low.frequency.value = 480 + pitch; high.frequency.value = 1100 + pitch * 1.5; low.Q.value = 5; high.Q.value = 7
    second.gain.value = 0.5
    gain.gain.setValueAtTime(0.0005, t); gain.gain.exponentialRampToValueAtTime(volume, t + 0.02); gain.gain.exponentialRampToValueAtTime(0.0005, t + long)
    voice.connect(low).connect(gain); voice.connect(high).connect(second).connect(gain); gain.connect(master)
    voice.start(t); voice.stop(t + long)
    burst(c, { volume: volume * 0.3, length: long, from: 1500, to: 500, type: 'bandpass', q: 1.2 })
  },
  /** Onlookers. */
  crowd(volume: number): void {
    const c = ready()
    if (!c) return
    for (let k = 0; k < 7; k++) { const f = 170 + Math.random() * 230; this.grunt(volume * 0.22, f, 0.5 + Math.random() * 0.5) }
    burst(c, { volume: volume * 0.3, length: 1.3, from: 900, to: 1300, type: 'bandpass', q: 0.8 })
  },
  ricochet(volume: number): void { const c = ready(); if (c) burst(c, { volume: volume * 0.3, length: 0.14, from: 5200, to: 1800, type: 'bandpass', q: 6 }) },
  step(volume: number): void { const c = ready(); if (c) burst(c, { volume: volume * 0.2, length: 0.07, from: 700, to: 200 }) },
  click(): void { const c = ready(); if (c) burst(c, { volume: 0.16, length: 0.05, from: 3600, to: 1800, type: 'bandpass', q: 3 }) },
  reload(): void { const c = ready(); if (c) { burst(c, { volume: 0.22, length: 0.06, from: 2800, to: 1200, type: 'bandpass', q: 3 }); burst(c, { volume: 0.25, length: 0.07, from: 3400, to: 1500, type: 'bandpass', q: 3, delay: 0.28 }) } },
  door(): void { const c = ready(); if (c) { burst(c, { volume: 0.4, length: 0.12, from: 900, to: 120 }); tone(c, 0.2, 120, 60, 0.1) } },
  /** Two steel trumpets a third apart. They stay on as long as somebody presses, they do not ring out like a bell. */
  horn(volume = 1, long = 0.45, pitch = 1): void {
    const c = ready()
    if (!c || volume < 0.01) return
    const t = c.currentTime, throat = c.createBiquadFilter(), low = c.createBiquadFilter(), gain = c.createGain()
    throat.type = 'peaking'; throat.frequency.value = 1500 * pitch; throat.Q.value = 1.4; throat.gain.value = 9
    low.type = 'lowpass'; low.frequency.value = 3200
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.055 * volume, t + 0.018); gain.gain.setValueAtTime(0.055 * volume, t + long); gain.gain.linearRampToValueAtTime(0, t + long + 0.05)
    for (const f of [349, 440, 441.5]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f * pitch * 0.97, t); o.frequency.linearRampToValueAtTime(f * pitch, t + 0.03); o.connect(throat); o.start(t); o.stop(t + long + 0.06) }
    throat.connect(low).connect(gain).connect(master)
  },
  /** The starter turns the engine over. */
  starter(): void { const c = ready(); if (c) for (let k = 0; k < 4; k++) { burst(c, { volume: 0.16, length: 0.1, from: 900, to: 420, type: 'bandpass', q: 3, delay: k * 0.1 }); tone(c, 0.05, 210, 170, 0.09, 'triangle', k * 0.1) } },
  /** Boot on the kick starter or the stand of a motorbike. */
  stand(): void { const c = ready(); if (c) { burst(c, { volume: 0.3, length: 0.05, from: 2600, to: 900, type: 'bandpass', q: 4 }); burst(c, { volume: 0.3, length: 0.09, from: 600, to: 120, delay: 0.02 }) } },
  /** A pane: the blow, then splinters that ring as they fall. */
  glass(volume: number, whole: boolean): void {
    const c = ready()
    if (!c || volume < 0.01) return
    burst(c, { volume: volume * 0.55, length: 0.06, from: 6500, to: 2600, type: 'bandpass', q: 1.5 })
    if (!whole) return
    burst(c, { volume: volume * 0.6, length: 0.32, from: 7500, to: 3800, type: 'highpass' })
    for (let k = 0; k < 9; k++) tone(c, volume * 0.035, 2600 + Math.random() * 4200, 2500 + Math.random() * 3000, 0.05 + Math.random() * 0.09, 'triangle', 0.05 + Math.random() * 0.45)
  },
  /** A bullet in a body: a dull, wet slap. */
  flesh(volume: number): void { const c = ready(); if (c && volume > 0.01) { burst(c, { volume: volume * 0.6, length: 0.05, from: 1900, to: 260 }); burst(c, { volume: volume * 0.4, length: 0.11, from: 520, to: 90, delay: 0.008 }) } },
  /** Pain. `pitch` is the voice in hertz. */
  scream(volume: number, pitch: number): void { this.grunt(volume, pitch * 1.9, 0.32 + Math.random() * 0.35) },
  pickup(): void { const c = ready(); if (c) { tone(c, 0.16, 660, 665, 0.1, 'triangle'); tone(c, 0.16, 990, 995, 0.16, 'triangle', 0.08) } },
  passed(): void { const c = ready(); if (c) [392, 494, 587, 784, 988].forEach((f, i) => { tone(c, 0.16, f, f, 0.7, 'triangle', i * 0.13); tone(c, 0.05, f / 2, f / 2, 0.7, 'sawtooth', i * 0.13) }) },
  failed(): void { const c = ready(); if (c) [330, 277, 220, 147].forEach((f, i) => tone(c, 0.18, f, f * 0.97, 0.8, 'sawtooth', i * 0.24)) },

  engine(name: VoiceName): Engine {
    const c = ready()
    if (!c) return SILENT_ENGINE
    const voice = VOICES[name], start = c.currentTime + 0.01
    const muffler = c.createBiquadFilter(), gain = c.createGain(), pan = c.createStereoPanner(), out = c.createGain()
    muffler.type = 'lowpass'; muffler.frequency.value = 800; muffler.Q.value = 0.4
    gain.gain.value = 0
    // All layers start together and speed up together, so their beats stay in step while one fades into the next.
    const layers = record(c, name).map((buffer, k) => {
      const source = c.createBufferSource(), share = c.createGain()
      source.buffer = buffer; source.loop = true; share.gain.value = 0
      source.playbackRate.value = voice.idle / layerRpm(voice, k)
      source.connect(share).connect(muffler)
      source.start(start)
      return { source, share, rpm: layerRpm(voice, k) }
    })
    muffler.connect(gain).connect(out)
    // Rubber on asphalt: a low hiss that grows with the speed, and the squeal of tyres that slide.
    const rubber = c.createBufferSource(), road = c.createBiquadFilter(), hiss = c.createGain(), squeal = c.createGain(), scrub = c.createGain()
    rubber.buffer = noise; rubber.loop = true; rubber.loopStart = Math.random()
    road.type = 'lowpass'; road.frequency.value = 420
    hiss.gain.value = squeal.gain.value = 0; scrub.gain.value = 0.35
    const notes = [[760, 22, 1], [1130, 26, 0.8], [2240, 16, 0.35]].map(([hertz, q, level]) => {
      const band = c.createBiquadFilter(), part = c.createGain()
      band.type = 'bandpass'; band.frequency.value = hertz!; band.Q.value = q!; part.gain.value = level! * 3
      rubber.connect(band).connect(part).connect(squeal)
      return { band, hertz: hertz! }
    })
    rubber.connect(road); road.connect(hiss).connect(out); road.connect(scrub).connect(squeal)
    squeal.connect(out)
    rubber.start()
    out.connect(pan).connect(master)
    return {
      set({ volume, rpm, load, speed, squeal: slide, pan: side, doppler, near }) {
        const t = c.currentTime, turns = rpm * doppler
        for (let k = 0; k < layers.length; k++) {
          const l = layers[k]!
          l.source.playbackRate.setTargetAtTime(turns / l.rpm, t, 0.03)
          // Two neighbours share the sound, by how near they are on a scale of ratios.
          const step = Math.log(layers[1]!.rpm / layers[0]!.rpm), far = Math.abs(Math.log(rpm / l.rpm)) / step, edge = (k === 0 && rpm < l.rpm) || (k === layers.length - 1 && rpm > l.rpm)
          l.share.gain.setTargetAtTime(edge ? 1 : Math.max(0, 1 - far), t, 0.03)
        }
        const share = (rpm - voice.idle) / (voice.red - voice.idle)
        muffler.frequency.setTargetAtTime((voice.muffler * (1 + 2.6 * load) + 2600 * share) * (0.3 + 0.7 * near), t, 0.05)
        gain.gain.setTargetAtTime(volume * (0.5 + 0.3 * load + 0.35 * share), t, 0.05)
        hiss.gain.setTargetAtTime(volume * Math.min(1, (speed / 38) ** 1.6) * 0.9, t, 0.1)
        road.frequency.setTargetAtTime(260 + speed * 16, t, 0.1)
        squeal.gain.setTargetAtTime(volume * slide * 0.9, t, slide > 0.02 ? 0.05 : 0.09)
        for (const { band, hertz } of notes) band.frequency.setTargetAtTime(hertz * (0.86 + 0.2 * slide + Math.random() * 0.05) * doppler, t, 0.08)
        pan.pan.setTargetAtTime(side, t, 0.06)
      },
      stop() { const t = c.currentTime; out.gain.setTargetAtTime(0, t, 0.07); for (const n of [rubber, ...layers.map(l => l.source)]) n.stop(t + 0.5) },
    }
  },
  siren(): Loop {
    const c = ready()
    if (!c) return SILENT
    const o = c.createOscillator(), lfo = c.createOscillator(), depth = c.createGain(), gain = c.createGain()
    o.type = 'triangle'; o.frequency.value = 950
    lfo.type = 'triangle'; lfo.frequency.value = 0.55 + Math.random() * 0.15; depth.gain.value = 380
    gain.gain.value = 0
    lfo.connect(depth).connect(o.frequency); o.connect(gain).connect(master)
    o.start(); lfo.start()
    return { set(volume) { gain.gain.setTargetAtTime(volume, c.currentTime, 0.1) }, stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.05); o.stop(c.currentTime + 0.3); lfo.stop(c.currentTime + 0.3) } }
  },
  rotor(): Loop {
    const c = ready()
    if (!c) return SILENT
    const source = c.createBufferSource(), filter = c.createBiquadFilter(), chop = c.createGain(), lfo = c.createOscillator(), depth = c.createGain(), gain = c.createGain()
    source.buffer = noise; source.loop = true
    filter.type = 'lowpass'; filter.frequency.value = 420
    lfo.type = 'sawtooth'; lfo.frequency.value = 13; depth.gain.value = 0.5; chop.gain.value = 0.5; gain.gain.value = 0
    lfo.connect(depth).connect(chop.gain); source.connect(filter).connect(chop).connect(gain).connect(master)
    source.start(); lfo.start()
    return { set(volume) { gain.gain.setTargetAtTime(volume, c.currentTime, 0.1) }, stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.1); source.stop(c.currentTime + 0.5); lfo.stop(c.currentTime + 0.5) } }
  },

  propeller(): Loop {
    const c = ready()
    if (!c) return SILENT
    const a = c.createOscillator(), b = c.createOscillator(), source = c.createBufferSource(), filter = c.createBiquadFilter(), air = c.createGain(), gain = c.createGain()
    a.type = 'sawtooth'; b.type = 'sawtooth'; source.buffer = noise; source.loop = true
    filter.type = 'lowpass'; filter.frequency.value = 700; air.gain.value = 0.5; gain.gain.value = 0
    a.connect(filter); b.connect(filter); source.connect(air).connect(filter); filter.connect(gain).connect(master)
    a.start(); b.start(); source.start()
    return {
      set(volume, pitch) { const t = c.currentTime; a.frequency.setTargetAtTime(74 * pitch, t, 0.1); b.frequency.setTargetAtTime(75.7 * pitch, t, 0.1); filter.frequency.setTargetAtTime(420 + 420 * pitch, t, 0.1); gain.gain.setTargetAtTime(volume * 0.6, t, 0.1) },
      stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.1); for (const n of [a, b, source]) n.stop(c.currentTime + 0.5) },
    }
  },

  /** Wheels on rails and the motors, which sing higher the faster they turn. `pitch` is the share of the top speed. */
  train(): Loop {
    const c = ready()
    if (!c) return SILENT
    const source = c.createBufferSource(), low = c.createBiquadFilter(), rolling = c.createGain(), a = c.createOscillator(), b = c.createOscillator(), song = c.createGain(), gain = c.createGain()
    source.buffer = noise; source.loop = true; a.type = 'triangle'; b.type = 'sine'
    low.type = 'lowpass'; low.frequency.value = 300; rolling.gain.value = song.gain.value = gain.gain.value = 0
    source.connect(low).connect(rolling).connect(gain); a.connect(song); b.connect(song); song.connect(gain); gain.connect(master)
    source.start(); a.start(); b.start()
    return {
      set(volume, pitch) {
        const t = c.currentTime
        low.frequency.setTargetAtTime(180 + 900 * pitch, t, 0.1); rolling.gain.setTargetAtTime(pitch * 0.8, t, 0.1); song.gain.setTargetAtTime(pitch > 0.01 ? 0.05 * (1 - pitch * 0.6) : 0, t, 0.1)
        a.frequency.setTargetAtTime(180 + 720 * pitch, t, 0.1); b.frequency.setTargetAtTime(362 + 1430 * pitch, t, 0.1); gain.gain.setTargetAtTime(volume * 0.5, t, 0.1)
      },
      stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.1); for (const n of [source, a, b]) n.stop(c.currentTime + 0.5) },
    }
  },

  rain(): Loop {
    const c = ready()
    if (!c) return SILENT
    const source = c.createBufferSource(), high = c.createBiquadFilter(), low = c.createBiquadFilter(), gain = c.createGain()
    source.buffer = noise; source.loop = true
    high.type = 'highpass'; high.frequency.value = 500
    low.type = 'lowpass'; low.frequency.value = 6500
    gain.gain.value = 0
    source.connect(high).connect(low).connect(gain).connect(master)
    source.start()
    return {
      set(volume) { gain.gain.setTargetAtTime(volume * 0.075, c.currentTime, 0.3) },
      stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.3); source.stop(c.currentTime + 1.5) },
    }
  },
  /** Air rushing past; 1 is a fall from high up. */
  wind(): Loop {
    const c = ready()
    if (!c) return SILENT
    const source = c.createBufferSource(), band = c.createBiquadFilter(), gain = c.createGain()
    source.buffer = noise; source.loop = true
    band.type = 'bandpass'; band.frequency.value = 400; band.Q.value = 0.6
    gain.gain.value = 0
    source.connect(band).connect(gain).connect(master)
    source.start()
    return {
      set(volume) { gain.gain.setTargetAtTime(volume * 0.42, c.currentTime, 0.15); band.frequency.setTargetAtTime(260 + 900 * volume, c.currentTime, 0.2) },
      stop() { gain.gain.setTargetAtTime(0, c.currentTime, 0.15); source.stop(c.currentTime + 0.9) },
    }
  },
  /** A parachute fills with air. */
  canopy(): void {
    const c = ready()
    if (!c) return
    burst(c, { volume: 0.5, length: 0.5, from: 1600, to: 180 })
    burst(c, { volume: 0.55, length: 0.35, from: 500, to: 60, delay: 0.32 })
  },
  thunder(): void {
    const c = ready()
    if (!c) return
    burst(c, { volume: 0.5, length: 3.8, from: 420, to: 40 })
    burst(c, { volume: 0.35, length: 2.4, from: 180, to: 45, delay: 0.7 })
  },

  /** Car radio. Returns a function that switches it off. */
  radio(station: number): () => void {
    const c = ready()
    if (!c) return () => {}
    const band = new Band(c, master, noise, STATIONS[station % STATIONS.length]!), timer = setInterval(() => band.fill(c.currentTime + 0.35), 90)
    return () => { clearInterval(timer); band.stop() }
  },
}
