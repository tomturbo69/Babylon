type Wave = OscillatorType
interface Voice { wave: Wave; volume: number; length: number; bright: number; octave: number; detune?: number }
/** Drum and bass patterns have one letter for each sixteenth: x loud, o soft, - silent. Bass digits are steps of the chord. */
interface Station {
  name: string; tempo: number; swing: number; key: number
  /** One chord a bar, in semitones from the key. The song plays part A twice, then B. */
  a: readonly (readonly number[])[]; b: readonly (readonly number[])[]
  kick: string; snare: string; hat: string; extra?: string; bass: string; stabs: string
  bassVoice: Voice; stabVoice: Voice; leadVoice: Voice
  /** Where the lead may start a note. */
  lead: string; scale: readonly number[]
}

const minor = (r: number) => [r, r + 3, r + 7, r + 10], major = (r: number) => [r, r + 4, r + 7, r + 11], seventh = (r: number) => [r, r + 4, r + 7, r + 10]

export const STATIONS: readonly Station[] = [
  {
    name: 'Neon FM', tempo: 112, swing: 0, key: 33,
    a: [minor(0), major(-4), major(3), seventh(-2)], b: [major(-4), seventh(-2), minor(0), minor(0)],
    kick: 'x---x---x---x---', snare: '----x-------x---', hat: '--o---o---o---oo', bass: '0-0-0-0-0-0-0-2-', stabs: 'x---------------',
    bassVoice: { wave: 'sawtooth', volume: 0.16, length: 0.13, bright: 700, octave: 0 }, stabVoice: { wave: 'sawtooth', volume: 0.026, length: 2.0, bright: 1500, octave: 2, detune: 9 },
    leadVoice: { wave: 'square', volume: 0.034, length: 0.34, bright: 2600, octave: 3 }, lead: 'x--x--x---x-x---', scale: [0, 3, 5, 7, 10],
  },
  {
    name: 'Disco 80', tempo: 122, swing: 0.04, key: 36,
    a: [minor(9), minor(2), seventh(7), major(0)], b: [major(5), seventh(7), minor(4), minor(9)],
    kick: 'x---x---x---x---', snare: '----x-------x---', hat: 'o-x-o-x-o-x-o-x-', bass: '0-4-0-4-0-4-2-4-', stabs: '--x--x----x--x--',
    bassVoice: { wave: 'triangle', volume: 0.30, length: 0.15, bright: 1100, octave: 0 }, stabVoice: { wave: 'sawtooth', volume: 0.03, length: 0.09, bright: 3400, octave: 2, detune: 6 },
    leadVoice: { wave: 'sawtooth', volume: 0.028, length: 0.4, bright: 3000, octave: 3, detune: 11 }, lead: 'x-----x-x---x---', scale: [0, 2, 4, 7, 9],
  },
  {
    name: 'Radio Habana', tempo: 98, swing: 0.02, key: 38,
    a: [minor(0), minor(5), seventh(7), minor(0)], b: [major(-4), seventh(-2), major(3), seventh(7)],
    kick: 'x-----x-x-----x-', snare: '---o--o----o--o-', hat: 'o-oxo-oxo-oxo-ox', extra: 'x--x--x---x-x---', bass: '---0--2----0--2-', stabs: 'x-x--x-x-x-x--x-',
    bassVoice: { wave: 'triangle', volume: 0.34, length: 0.24, bright: 700, octave: 0 }, stabVoice: { wave: 'triangle', volume: 0.05, length: 0.16, bright: 4200, octave: 2 },
    leadVoice: { wave: 'sawtooth', volume: 0.026, length: 0.3, bright: 2300, octave: 3, detune: 5 }, lead: 'x--xx-x--x--x-x-', scale: [0, 2, 3, 5, 7, 8, 11],
  },
  {
    name: 'After Midnight', tempo: 78, swing: 0.1, key: 29,
    a: [major(0), minor(9), minor(2), seventh(7)], b: [major(5), minor(4), minor(2), seventh(7)],
    kick: 'x------x--x-----', snare: '----x-------x---', hat: 'o-o-o-o-o-o-o-oo', bass: '0-----0---2---4-', stabs: 'x-----------x---',
    bassVoice: { wave: 'sine', volume: 0.30, length: 0.5, bright: 600, octave: 0 }, stabVoice: { wave: 'triangle', volume: 0.036, length: 1.5, bright: 1700, octave: 2, detune: 5 },
    leadVoice: { wave: 'sine', volume: 0.075, length: 0.75, bright: 2400, octave: 3 }, lead: 'x-----x---x-----', scale: [0, 2, 4, 7, 9],
  },
]

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)
/** The same number for the same place in the song, so that tunes come back. */
const dice = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

/** Plays a station into `out`. Works in an OfflineAudioContext too. */
export class Band {
  private step = 0
  private at: number
  private last = 2
  private readonly bus: GainNode

  constructor(private readonly c: BaseAudioContext, out: AudioNode, private readonly noise: AudioBuffer, private readonly station: Station) {
    this.at = c.currentTime + 0.08
    this.bus = c.createGain()
    this.bus.gain.value = 0.8
    // A little echo, as if it had been mixed in 1980.
    const echo = c.createDelay(1), back = c.createGain(), wet = c.createGain()
    echo.delayTime.value = 60 / station.tempo * 0.75
    back.gain.value = 0.3
    wet.gain.value = 0.22
    this.bus.connect(out)
    this.bus.connect(echo).connect(wet).connect(out)
    echo.connect(back).connect(echo)
  }
  /** Writes all notes up to the given time of the context. */
  fill(until: number) {
    const beat = 60 / this.station.tempo / 4
    // After a pause of the page, go on from now instead of catching up.
    if (this.at < this.c.currentTime - 0.2) this.at = this.c.currentTime + 0.05
    while (this.at < until) {
      this.sixteenth(this.step, this.at + (this.step % 2 ? beat * this.station.swing * 2 : 0), beat)
      this.step++
      this.at += beat
    }
  }
  stop() { this.bus.gain.setTargetAtTime(0, this.c.currentTime, 0.05); setTimeout(() => this.bus.disconnect(), 700) }

  private sixteenth(step: number, t: number, beat: number) {
    const s = this.station, k = step % 16, bar = Math.floor(step / 16), part = Math.floor(bar / 4) % 3 === 2 ? s.b : s.a, chord = part[bar % 4]!
    const fill = bar % 8 === 7 && k >= 12
    if (s.kick[k] !== '-' && !fill) this.drum(t, 125, 42, 0.17, 0.42)
    if (s.snare[k] !== '-' || fill) this.hiss(t, 1900, 0.15, s.snare[k] === 'o' ? 0.06 : 0.16, 0.8)
    if (s.hat[k] !== '-') this.hiss(t, 8200, s.hat[k] === 'x' ? 0.09 : 0.035, 0.05, 1.2)
    if (s.extra?.[k] === 'x') this.drum(t, 2450, 2380, 0.045, 0.05)
    const low = s.bass[k]!
    if (low !== '-') { const n = Number(low); this.note(s.bassVoice, t, s.key + (n === 4 ? chord[0]! + 12 : chord[n]!)) }
    if (s.stabs[k] !== '-') for (const n of chord) this.note(s.stabVoice, t, s.key + n)
    // Two bars of question, two bars of answer; the tune is the same whenever its part returns. It rests in the first four bars.
    if (bar % 24 < 4 || s.lead[k] === '-') return
    const phrase = (part === s.b ? 900 : 0) + (bar % 2) * 16 + k + (bar % 4 === 3 ? 400 : 0)
    if (dice(phrase) < 0.22) return
    this.last = Math.max(0, Math.min(s.scale.length + 2, this.last + Math.round((dice(phrase + 50) - 0.5) * 4)))
    if (k === 0) this.last = Math.floor(dice(phrase + 70) * s.scale.length)
    const n = s.scale[this.last % s.scale.length]! + 12 * Math.floor(this.last / s.scale.length)
    // On the beat the tune leans on the chord.
    const near = k % 8 === 0 ? chord.map(x => x + 12 * Math.round((n - x) / 12)).sort((x, y) => Math.abs(x - n) - Math.abs(y - n))[0]! : n
    this.note(s.leadVoice, t, s.key + near, beat * 0.02)
  }
  private note(v: Voice, t: number, note: number, attack = 0.004) {
    const { c } = this, g = c.createGain(), f = c.createBiquadFilter(), pitch = hz(note + v.octave * 12)
    f.type = 'lowpass'
    f.Q.value = 1.2
    f.frequency.setValueAtTime(v.bright * 1.6, t)
    f.frequency.exponentialRampToValueAtTime(v.bright * 0.6, t + v.length)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(v.volume, t + 0.004 + attack)
    g.gain.exponentialRampToValueAtTime(0.0004, t + v.length)
    f.connect(g).connect(this.bus)
    for (const d of v.detune ? [-v.detune, v.detune] : [0]) {
      const o = c.createOscillator()
      o.type = v.wave
      o.frequency.value = pitch
      o.detune.value = d
      o.connect(f)
      o.start(t); o.stop(t + v.length + 0.02)
    }
  }
  private drum(t: number, from: number, to: number, length: number, volume: number) {
    const { c } = this, o = c.createOscillator(), g = c.createGain()
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length * 0.6)
    g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0005, t + length)
    o.connect(g).connect(this.bus)
    o.start(t); o.stop(t + length)
  }
  private hiss(t: number, frequency: number, length: number, volume: number, q: number) {
    const { c } = this, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain()
    n.buffer = this.noise
    f.type = frequency > 5000 ? 'highpass' : 'bandpass'; f.frequency.value = frequency; f.Q.value = q
    g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0005, t + length)
    n.connect(f).connect(g).connect(this.bus)
    n.start(t, dice(t) * 0.5); n.stop(t + length)
  }
}
