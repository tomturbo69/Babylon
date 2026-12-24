import type { AudioEngineV2 } from '@babylonjs/core/AudioV2/abstractAudio/audioEngineV2'
import type { StaticSound } from '@babylonjs/core/AudioV2/abstractAudio/staticSound'
import type { StaticSoundBuffer } from '@babylonjs/core/AudioV2/abstractAudio/staticSoundBuffer'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Camera } from '@babylonjs/core/Cameras/camera'
import { CreateAudioEngineAsync } from '@babylonjs/core/AudioV2/webAudio/webAudioEngine'
import type { AudioComponent } from './types'

interface EntitySound { sound: StaticSound; autoplay: boolean }
export interface PlaySoundOptions { volume?: number; loop?: boolean; /** Emit from this node instead of everywhere. */ at?: TransformNode; maxDistance?: number }

/** Input that browsers accept as permission to play sound. */
const GESTURES = ['pointerdown', 'pointerup', 'keydown', 'click'] as const

/**
 * Web Audio, created on first use. Browsers keep it silent until the first click, touch or key press. Looping sounds start then;
 * others are skipped, since playing a second-old footstep would be wrong.
 */
export class AudioWorld {
  private engine: Promise<AudioEngineV2> | null = null
  /** Decoded once per path, however often it is played. */
  private readonly buffers = new Map<string, Promise<StaticSoundBuffer>>()
  private readonly entitySounds = new Map<string, EntitySound>()
  private readonly silenced = new Set<string>()
  private readonly oneShots = new Set<StaticSound>()
  private context: AudioContext | null = null
  private paused = false
  private disposed = false

  constructor(private readonly url: (path: string) => string, private camera: Camera | null) {}

  sound(id: string): StaticSound | null { return this.entitySounds.get(id)?.sound ?? null }

  /** Creates an entity's sound and starts it if it is set to autoplay. */
  async addEntity(id: string, node: TransformNode, cfg: AudioComponent): Promise<void> {
    if (!cfg.src) return
    const sound = await this.create(cfg.src, { volume: cfg.volume, loop: cfg.loop, ...(cfg.spatial ? { at: node, maxDistance: cfg.maxDistance } : {}) })
    if (!sound) return
    if (node.isDisposed()) { sound.dispose(); return }
    this.entitySounds.get(id)?.sound.dispose()
    // Also covers scripts that kept a reference to the sound.
    const play = sound.play.bind(sound)
    sound.play = options => { if (!this.silenced.has(id)) play(options) }
    this.entitySounds.set(id, { sound, autoplay: cfg.autoplay })
    if (cfg.autoplay && (cfg.loop || await this.audible()) && this.entitySounds.get(id)?.sound === sound) sound.play()
  }
  removeEntity(id: string): void { this.entitySounds.get(id)?.sound.dispose(); this.entitySounds.delete(id); this.silenced.delete(id) }

  /**
   * A disabled entity is silent: its sound stops and cannot be started. Enabling it again starts an autoplay sound from the
   * beginning; other sounds wait for a script. May be called before the sound has loaded.
   */
  setEnabled(id: string, enabled: boolean): void {
    if (enabled !== this.silenced.has(id)) return
    const entry = this.entitySounds.get(id)
    if (enabled) { this.silenced.delete(id); if (entry?.autoplay) entry.sound.play() }
    else { this.silenced.add(id); entry?.sound.stop() }
  }

  /** Forgets a changed file. Sounds that already exist keep the old data. */
  invalidate(path: string): void { this.buffers.delete(path) }

  /** Plays a sound once (or looping) and returns it so the caller can stop it. Null if it could not be heard now. */
  async play(path: string, options: PlaySoundOptions = {}): Promise<StaticSound | null> {
    const sound = await this.create(path, options)
    if (!sound) return null
    if (!options.loop && !await this.audible()) { sound.dispose(); return null }
    this.oneShots.add(sound)
    if (!options.loop) sound.onEndedObservable.addOnce(() => { this.oneShots.delete(sound); sound.dispose() })
    sound.play()
    return sound
  }

  async setCamera(camera: Camera | null): Promise<void> {
    this.camera = camera
    if (this.engine && camera) { const e = await this.engine; if (!this.disposed) e.listener.attach(camera) }
  }
  async setPaused(paused: boolean): Promise<void> {
    this.paused = paused
    // Resuming stays pending until the browser allows sound, which `unlock` takes care of.
    if (this.context && this.context.state !== 'closed') await (paused ? this.context.suspend() : this.context.resume())
  }
  private readonly unlock = (): void => { if (!this.paused && this.context && !['running', 'closed'].includes(this.context.state)) void this.context.resume().catch(() => {}) }
  /** A context takes a moment to start, also when it is allowed to. */
  private async audible(): Promise<boolean> {
    const { context } = this
    if (!context || this.paused) return false
    if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), new Promise(r => setTimeout(r, 300))])
    return !this.disposed && !this.paused && (context.state as string) === 'running'
  }
  dispose(): void {
    this.disposed = true
    for (const type of GESTURES) globalThis.removeEventListener?.(type, this.unlock, true)
    for (const s of [...[...this.entitySounds.values()].map(e => e.sound), ...this.oneShots]) s.dispose()
    this.entitySounds.clear(); this.oneShots.clear(); this.buffers.clear(); this.silenced.clear()
    void this.engine?.then(e => e.dispose()).catch(() => {})
  }

  private async create(path: string, o: PlaySoundOptions): Promise<StaticSound | null> {
    if (this.disposed) return null
    this.engine ??= this.start().then(e => {
      if (this.camera) e.listener.attach(this.camera)
      return e
    })
    const engine = await this.engine
    if (this.disposed) return null
    const buffer = await this.buffer(engine, path)
    if (this.disposed) return null
    const sound = await engine.createSoundAsync(path, buffer, {
      volume: o.volume ?? 1, loop: o.loop ?? false,
      ...(o.at ? { spatialEnabled: true, spatialDistanceModel: 'linear' as const, spatialMinDistance: 1, spatialMaxDistance: o.maxDistance ?? 50 } : {}),
    })
    if (this.disposed) { sound.dispose(); return null }
    if (o.at && !o.at.isDisposed()) sound.spatial.attach(o.at)
    return sound
  }
  /** Babylon would resume on any click, also while the game is paused, and on nothing else. */
  private async start(): Promise<AudioEngineV2> {
    this.context = new AudioContext()
    if (this.paused) void this.context.suspend().catch(() => {})
    for (const type of GESTURES) globalThis.addEventListener(type, this.unlock, true)
    return CreateAudioEngineAsync({ audioContext: this.context, disableDefaultUI: true, resumeOnInteraction: false, resumeOnPause: false })
  }
  private buffer(engine: AudioEngineV2, path: string): Promise<StaticSoundBuffer> {
    const cached = this.buffers.get(path)
    if (cached) return cached
    const decoded = (async () => {
      const response = await fetch(this.url(path))
      if (!response.ok) throw new Error(`Cannot load ${path} (HTTP ${response.status})`)
      return engine.createSoundBufferAsync(await response.arrayBuffer())
    })()
    this.buffers.set(path, decoded)
    decoded.catch(() => { if (this.buffers.get(path) === decoded) this.buffers.delete(path) })
    return decoded
  }
}
