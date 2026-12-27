/** The game in the window of a further player. Like the player of a build, but with the assets and the scene of the editor. */
import * as BABYLON from '@babylonjs/core'
import { AssetSource, installHostGlobals, World, type NetProgram } from '@studio/runtime'
import { Heartbeat } from './heartbeat'
import type { BadConnection, PlayerLog, PlayerStart } from './share'

export interface Game { readonly world: World; pause(paused: boolean): void; simulate(connection: BadConnection): void; dispose(): void }

export async function runGame(canvas: HTMLCanvasElement, start: PlayerStart, onLog: (level: PlayerLog['level'], message: string, source?: PlayerLog['source']) => void, cancelled: () => boolean): Promise<Game | null> {
  installHostGlobals(BABYLON)
  const { settings, launch } = start, url = launch.url ?? ''
  const engine = new BABYLON.Engine(canvas, settings.rendering.antialias, { stencil: true, powerPreference: 'high-performance', audioEngine: false })
  const resize = (): void => {
    // A minimised window has no size.
    if (!canvas.clientWidth || !canvas.clientHeight) return
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, settings.rendering.maxPixelRatio))
    engine.resize()
  }
  // Everyone uses the one relay of the test, also a player whose script hosts.
  const program: NetProgram = { openServer: async () => ({ url, addresses: [url.replace(/^ws:\/\//, '')] }), closeServer: () => {} }
  let world: World | null = null, heart: Heartbeat | null = null
  const observer = new ResizeObserver(resize)
  const dispose = (): void => { heart?.dispose(); observer.disconnect(); world?.dispose(); engine.dispose() }
  try {
    resize()
    observer.observe(canvas)
    const w = world = await World.create({ engine, canvas, assets: new AssetSource(start.assets), mode: 'play', settings, launch, program, onLog })
    if (cancelled()) { dispose(); return null }
    Object.assign(w.net.simulate, start.simulate)
    await w.load(start.doc, start.path ?? undefined)
    if (cancelled()) { dispose(); return null }
    await w.start()
    if (cancelled()) { dispose(); return null }
    w.paused = start.paused
    const beat = heart = new Heartbeat(() => { engine.beginFrame(); w.tick(); engine.endFrame() })
    engine.runRenderLoop(() => { w.tick(); beat.beat() })
    // Bounded, because a hidden window may compile no shaders.
    for (const end = Date.now() + 32000; Date.now() < end && !w.warm;) {
      await new Promise(resolve => setTimeout(resolve, 30))
      if (cancelled()) { dispose(); return null }
    }
    return { world: w, dispose, pause: paused => { w.paused = paused }, simulate: connection => { Object.assign(w.net.simulate, connection) } }
  } catch (e) { dispose(); throw e }
}
