import { Engine } from '@babylonjs/core/Engines/engine'
import { AssetSource, installHostGlobals, World } from '@studio/runtime'
import { pauseWhileHidden } from './visibility'
import type { GameManifest, SceneDoc } from '@studio/runtime/types'

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

function progress(fraction: number): void { el('bar').firstElementChild!.setAttribute('style', `width:${Math.round(fraction * 100)}%`) }

function fail(error: unknown): void {
  console.error(error)
  const screen = el('screen')
  screen.className = 'error'
  screen.setAttribute('role', 'alert')
  el('title').textContent = 'The game could not start'
  el('detail').textContent = location.protocol === 'file:'
    ? 'Browsers block games opened directly from disk. Serve this folder with a web server instead.'
    : error instanceof Error ? error.message : String(error)
}

/** `?quality=low|medium|high` caps the pixel ratio on slow machines. */
function pixelRatio(max: number): number {
  const cap = { low: 0.75, medium: 1 }[new URLSearchParams(location.search).get('quality') ?? '']
  return Math.min(window.devicePixelRatio || 1, max || 1, cap ?? Infinity)
}

export async function startPlayer(babylon: object): Promise<void> {
  try {
    installHostGlobals(babylon)
    const assets = new AssetSource(new URL('game/', document.baseURI).href, { builtScripts: true })
    const response = await fetch(assets.url('manifest.json')).catch(() => null)
    if (!response?.ok) throw new Error('game/manifest.json is missing. Copy the whole build folder to the server.')
    const { settings } = await response.json() as GameManifest
    document.title = settings.window.title || settings.name
    el('title').textContent = settings.name
    progress(0.2)

    const canvas = el<HTMLCanvasElement>('game')
    let engine: Engine
    try {
      engine = new Engine(canvas, settings.rendering.antialias, { stencil: true, powerPreference: 'high-performance', audioEngine: false }, false)
    } catch { throw new Error('This device or browser does not support WebGL 2, which the game needs.') }
    if (engine.webGLVersion < 2) throw new Error('This device or browser does not support WebGL 2, which the game needs.')

    const resize = () => { engine.setHardwareScalingLevel(1 / pixelRatio(settings.rendering.maxPixelRatio)); engine.resize() }
    resize()
    new ResizeObserver(resize).observe(canvas)

    const world = await World.create({
      engine, canvas, assets, mode: 'play', settings,
      onLog: (level, message) => console[level](message),
    })
    progress(0.4)
    await world.load(await assets.json<SceneDoc>(settings.startScene))
    progress(0.8)
    await world.start()
    // Render behind the loading screen until shaders are compiled; the game holds still until then as well.
    // A broken material never gets ready, hence the limit.
    progress(0.9)
    world.tick()
    engine.runRenderLoop(() => world.tick())
    for (const end = performance.now() + 8000; performance.now() < end && !world.scene.isReady();) await new Promise(r => setTimeout(r, 30))
    progress(1)

    pauseWhileHidden(world)
    window.addEventListener('pagehide', e => { if (!e.persisted) { world.dispose(); engine.dispose() } })
    el('screen').className = 'done'
    canvas.focus({ preventScroll: true })
    // For automated checks of a build.
    Object.assign(globalThis, { __WORLD__: world })
  } catch (e) { fail(e) }
}
