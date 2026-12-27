import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as babylon from '@babylonjs/core'
import havokWasm from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url'
import { AssetSource, installHostGlobals, World } from '@studio/runtime'
import { AudioWorld } from '@studio/runtime/audio'
import { completeNetworkSettings } from '@studio/runtime/defaults'
import type { NetHostOptions } from '@studio/runtime/net/session'
import { localRelay } from '@studio/runtime/net/transport'
import { loadHavok } from '@studio/runtime/physics'
import type { GameManifest, SceneDoc } from '@studio/runtime/types'
import dracoWasm from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'
import dracoWrapper from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'
import { FetchRequest, fileFetch } from './files'
import type { Log } from './log'
import { DEFAULT_PORT, type ServerOptions } from './options'
import { openGate, type Gate } from './gate'
import { installStandIns } from './standins'
import { RATE, startTicker } from './ticker'

export interface Running { gate: Gate; name: string; about: string[]; stop(): Promise<void> }

/** What the game's own server may send in one second. Players have the limits of the relay, see gate.ts. */
const UNLIMITED = 1e12

export async function readManifest(folder: string): Promise<GameManifest> {
  let text: string
  try { text = await readFile(join(folder, 'manifest.json'), 'utf8') } catch { throw new Error(`${join(folder, 'manifest.json')} is missing. Copy the whole build folder to the server.`) }
  return JSON.parse(text) as GameManifest
}

/** Babylon's engine without a screen, told how long a step is instead of measuring it. */
class SteadyEngine extends babylon.NullEngine {
  override getDeltaTime(): number { return 1000 / RATE }
  override getFps(): number { return RATE }
}

/** Nothing is drawn: no visibility, no batches, no shaders. Animations, cameras and observers of a frame go on. */
function skipDrawing(engine: babylon.NullEngine): void {
  engine.onNewSceneAddedObservable.add(scene => {
    scene.customRenderFunction = () => { scene.onBeforeRenderObservable.notifyObservers(scene) }
    // Shaders are never compiled here, so nobody has to wait for them.
    scene.isReady = () => scene.getWaitingItemsCount() === 0
  })
}

async function prepare(folder: string, base: string): Promise<HTMLCanvasElement> {
  const canvas = installStandIns(base)
  globalThis.fetch = fileFetch(folder, base)
  babylon.Logger.LogLevels = babylon.Logger.WarningLogLevel | babylon.Logger.ErrorLogLevel
  installHostGlobals(babylon)
  globalThis.XMLHttpRequest = FetchRequest as unknown as typeof XMLHttpRequest
  const read = async (url: string) => { const b = await readFile(fileURLToPath(url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }
  const [havok, draco, wrapper] = await Promise.all([read(havokWasm), read(dracoWasm), readFile(fileURLToPath(dracoWrapper), 'utf8')])
  await loadHavok(havok)
  // Browsers load the decoder as a classic script into a worker; here it runs in place. Without `process` it does not ask for `require`.
  let decoder: ((o: object) => Promise<unknown>) | undefined
  const jsModule = (o: object) => (decoder ??= new Function('exports', 'module', 'process', `${wrapper}\nreturn DracoDecoderModule`)() as (o: object) => Promise<unknown>)(o)
  babylon.DracoDecoder.DefaultConfiguration = { wasmUrl: 'draco', wasmBinaryUrl: 'draco', wasmBinary: draco, jsModule, numWorkers: 0 }
  // Nobody listens. The game treats it like a browser that does not allow sound yet.
  ;(AudioWorld.prototype as unknown as { create(): Promise<null> }).create = async () => null
  return canvas
}

/** Runs a built game and lets players in. Resolves when they can join. */
export async function runGame(o: ServerOptions, folder: string, log: Log, quit: () => void): Promise<Running> {
  const { settings } = await readManifest(folder), base = pathToFileURL(join(folder, '/')).href
  const canvas = await prepare(folder, base)
  const network = settings.network = completeNetworkSettings(settings.network)
  if (o.topology) network.topology = o.topology
  if (o.max) network.maxPlayers = o.max

  // Players must not open rooms of their own here: then "the only room there is" would not be clear any more. Hence none, except while the game opens its own.
  const relay = localRelay('local:'), { rate, burst } = { ...relay.limits }
  Object.assign(relay.limits, { rate: UNLIMITED, burst: UNLIMITED, rooms: 0 })

  const engine = new SteadyEngine()
  skipDrawing(engine)
  const world = await World.create({
    engine, canvas, assets: new AssetSource(base, { builtScripts: true }), mode: 'play', settings,
    onLog: (level, message, source) => log(level, source?.path && !message.includes(source.path) ? `${source.path}: ${message}` : message),
    launch: { role: 'server', url: 'local:', room: o.room, password: o.password, topology: network.topology },
  })
  const { net } = world
  let room = o.room, stopped = false, hosting: Promise<string> | null = null
  // Whoever opens the room, the start of the game or a script: it is this one, and nobody plays here.
  const open = net.host.bind(net)
  net.host = (wish: NetHostOptions = {}) => {
    if (stopped) return Promise.reject(new Error('The server is stopping'))
    if (hosting && net.online) return hosting
    const maxPlayers = o.max ?? wish.maxPlayers ?? network.maxPlayers
    // The server itself takes a place in the room.
    Object.assign(relay.limits, { rooms: 1, members: maxPlayers + 1 })
    return hosting = open({ ...wish, url: 'local:', dedicated: true, room: room ?? wish.room, password: o.password ?? wish.password, topology: o.topology ?? wish.topology, meta: { ...wish.meta, ...o.meta }, maxPlayers })
      .then(code => room = code).finally(() => { relay.limits.rooms = 0 })
  }
  const nameOf = (p: { id: number; info: Record<string, unknown> }) => (typeof p.info.name === 'string' && p.info.name.trim() ? `"${p.info.name.trim().slice(0, 40)}" (player ${p.id})` : `Player ${p.id}`)
  net.on('playerJoined', p => log('info', `${nameOf(p)} has joined. Players: ${net.players.size}`))
  net.on('playerLeft', p => log('info', `${nameOf(p)} has left. Players: ${net.players.size}`))
  net.on('disconnected', (_, why) => {
    if (stopped) return
    log('warn', `The room was closed: ${why}. It opens again.`)
    // Among equals the players would go on by themselves, in a room that this server could neither enter nor open again.
    relay.closeRooms()
    const again = () => { if (!stopped && !net.busy) net.host().catch(e => { log('error', `The room cannot be opened: ${(e as Error).message}`); setTimeout(again, 5000) }) }
    setTimeout(again, 1000)
  })
  globalThis.addEventListener('studio:quit', () => { log('info', 'The game has ended itself.'); quit() })

  await world.load(await world.assets.json<SceneDoc>(settings.startScene), settings.startScene)
  await world.start()
  // The first seconds are always bumpy.
  let told = performance.now() - 40_000
  const stopTicker = startTicker(() => world.tick(), ms => {
    if (performance.now() - told < 60_000) return
    told = performance.now()
    log('warn', `The server cannot keep up: ${Math.round(ms)} ms were skipped. The game runs slower than it should.`)
  })
  const stop = async () => {
    stopped = true
    stopTicker()
    // Tells the players. What it says is under way before the connections close.
    // Scripts get to their `onDestroy`; taking a large world apart as well would only keep everyone waiting.
    try { net.leave(); (world as unknown as { session: { dispose(): void } | null }).session?.dispose() } catch (e) { log('error', (e as Error).message) }
    await new Promise(r => setTimeout(r, 50))
    await gate?.close()
  }
  let gate: Gate | undefined
  try {
    if (!hosting) throw new Error('The game did not open a room.')
    await hosting
    gate = await openGate(relay, { port: o.port ?? network.port ?? DEFAULT_PORT, bind: o.bind, tls: o.tls, greeting: `This is a game server of ${settings.name}. Join it from within the game.`, rate, burst, most: relay.limits.members * 2 + 32 })
  } catch (e) { await stop(); throw e }
  return {
    gate, stop, name: `${settings.name} ${settings.version}`,
    about: [`Room ${net.room}, up to ${relay.limits.members - 1} players${o.password ? ', with a password' : ''}, ${net.topology === 'peer' ? 'players decide about what is theirs' : 'the server decides'}`],
  }
}
