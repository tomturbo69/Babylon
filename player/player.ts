import { Engine } from '@babylonjs/core/Engines/engine'
import { AssetSource, installHostGlobals, parseLaunch, World, type NetProgram } from '@studio/runtime'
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

/** The desktop build can open a server for others; a web page cannot. */
function program(): NetProgram | null {
  const host = (globalThis as { studioHost?: Partial<NetProgram> }).studioHost
  return host?.openServer && host.closeServer ? host as NetProgram : null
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

    const launch = parseLaunch(location.search), dedicated = launch?.role === 'server'
    // Nobody looks at a server, but scripts, physics and loading are tied to frames, so a few small ones are drawn.
    if (dedicated) engine.maxFPS = Math.min(60, Math.max(30, settings.network?.sendRate ?? 0))
    const resize = () => { engine.setHardwareScalingLevel(dedicated ? 8 : 1 / pixelRatio(settings.rendering.maxPixelRatio)); engine.resize() }
    resize()
    new ResizeObserver(resize).observe(canvas)

    const world = await World.create({
      engine, canvas, assets, mode: 'play', settings, launch, program: program(),
      onLog: (level, message) => console[level](message),
    })
    if (dedicated) world.detail = 0.1
    progress(0.4)
    await world.load(await assets.json<SceneDoc>(settings.startScene))
    progress(0.8)
    await world.start()
    // Render behind the loading screen until shaders are compiled and scripts have created their first prefabs.
    progress(0.9)
    world.tick()
    // Already here: a server may be started in a hidden window.
    const hidden = pauseWhileHidden(world, () => { engine.beginFrame(); world.tick(); engine.endFrame() })
    engine.runRenderLoop(() => { if (!hidden.running) world.tick() })
    while (!world.warm) await new Promise(r => setTimeout(r, 30))
    progress(1)

    window.addEventListener('pagehide', e => { if (!e.persisted) { world.dispose(); engine.dispose() } })
    el('screen').className = 'done'
    canvas.focus({ preventScroll: true })
    // For automated checks of a build.
    Object.assign(globalThis, { __WORLD__: world })
  } catch (e) { fail(e) }
}
