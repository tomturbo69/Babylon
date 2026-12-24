import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { beforeEach, expect, it, vi } from 'vitest'

const engine = vi.hoisted(() => ({ decoded: 0, sounds: [] as { source: unknown; playing: boolean; disposed: boolean }[] }))
vi.mock('@babylonjs/core/AudioV2/webAudio/webAudioEngine', () => ({
  CreateAudioEngineAsync: async () => ({
    listener: { attach() {} }, dispose() {},
    createSoundBufferAsync: async (b: unknown) => { if (!(b instanceof ArrayBuffer)) throw new Error('bytes expected'); return { id: ++engine.decoded } },
    createSoundAsync: async (_: string, source: unknown) => {
      const s = { source, playing: false, disposed: false, onEndedObservable: { addOnce() {} }, play() { s.playing = true }, stop() { s.playing = false }, dispose() { s.disposed = true } }
      engine.sounds.push(s)
      return s
    },
  }),
}))
import { AudioWorld } from '../src/audio'

/** Like a browser: a context only starts once the page has been clicked or typed in. */
const page = { allowed: true, contexts: [] as FakeContext[], events: new EventTarget() }
class FakeContext {
  state = 'suspended'
  constructor() { page.contexts.push(this) }
  resume(): Promise<void> { if (!page.allowed) return new Promise(() => {}); this.state = 'running'; return Promise.resolve() }
  suspend(): Promise<void> { this.state = 'suspended'; return Promise.resolve() }
}
const gesture = (type: string) => { page.allowed = true; page.events.dispatchEvent(new Event(type)) }

const node = { isDisposed: () => false } as TransformNode
const cfg = { src: 'a.wav', volume: 1, loop: true, autoplay: true, spatial: false }
const fetched = vi.fn(async () => new Response(new Uint8Array(4)))
let audio: AudioWorld
beforeEach(() => { engine.decoded = 0; engine.sounds.length = 0; fetched.mockClear(); vi.stubGlobal('fetch', fetched); Object.assign(page, { allowed: true, contexts: [], events: new EventTarget() })
  vi.stubGlobal('AudioContext', FakeContext)
  for (const m of ['addEventListener', 'removeEventListener'] as const) vi.stubGlobal(m, page.events[m].bind(page.events))
  audio = new AudioWorld(p => p, null) })

it('decodes a file once, however often it is played', async () => {
  await Promise.all([audio.play('a.wav'), audio.play('a.wav'), audio.addEntity('e', node, cfg)])
  await audio.play('a.wav')
  expect([engine.decoded, fetched.mock.calls.length, engine.sounds.length]).toEqual([1, 1, 4])
  expect(new Set(engine.sounds.map(s => s.source)).size).toBe(1)
  audio.invalidate('a.wav'); await audio.play('a.wav')
  expect(engine.decoded).toBe(2)
  audio.dispose()
  expect(engine.sounds.every(s => s.disposed)).toBe(true)
})
it('retries after a failed load', async () => {
  fetched.mockResolvedValueOnce(new Response('', { status: 404 }))
  await expect(audio.play('a.wav')).rejects.toThrow('404')
  await expect(audio.play('a.wav')).resolves.toBeTruthy()
})
it('keeps a disabled entity silent and restarts autoplay when it is enabled', async () => {
  audio.setEnabled('e', false) // before the sound has loaded
  await audio.addEntity('e', node, cfg)
  const [sound] = engine.sounds
  expect(sound!.playing).toBe(false)
  audio.sound('e')!.play()
  expect(sound!.playing).toBe(false)
  audio.setEnabled('e', true); expect(sound!.playing).toBe(true)
  audio.sound('e')!.stop(); audio.setEnabled('e', true) // no change: must not restart
  expect(sound!.playing).toBe(false)
  audio.sound('e')!.play(); audio.setEnabled('e', false); expect(sound!.playing).toBe(false)
})
it('leaves non-autoplay sounds to scripts when enabled again', async () => {
  await audio.addEntity('e', node, { ...cfg, autoplay: false })
  audio.setEnabled('e', false); audio.setEnabled('e', true)
  expect(engine.sounds[0]!.playing).toBe(false)
  audio.sound('e')!.play(); expect(engine.sounds[0]!.playing).toBe(true)
})
it('starts at the first key press, and skips one-shots until then', async () => {
  page.allowed = false
  await audio.addEntity('e', node, cfg)
  expect(await audio.play('a.wav')).toBeNull()
  expect(engine.sounds[1]!.disposed).toBe(true)
  expect(await audio.play('a.wav', { loop: true })).not.toBeNull()
  gesture('keydown')
  expect(page.contexts[0]!.state).toBe('running')
  expect(await audio.play('a.wav')).not.toBeNull()
})
it('stays silent while paused, whatever is clicked', async () => {
  await audio.play('a.wav')
  await audio.setPaused(true)
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) gesture(type)
  expect(page.contexts[0]!.state).toBe('suspended')
  await audio.setPaused(false)
  expect(page.contexts[0]!.state).toBe('running')
})
it('honours a pause that came before the first sound', async () => {
  await audio.setPaused(true)
  await audio.addEntity('e', node, cfg)
  gesture('click')
  expect(page.contexts[0]!.state).toBe('suspended')
})
it('opens no audio device after it has been disposed', async () => {
  audio.dispose()
  expect(await audio.play('a.wav')).toBeNull()
  expect(page.contexts).toHaveLength(0)
})
