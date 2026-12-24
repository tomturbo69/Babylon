// Checks that scripts which work in the editor also work in the lean player: everything the full player's Babylon classes can do
// must exist in the lean bundle, and a list of methods that rely on side-effect imports must really work.
// Usage: node player/build.mjs && node tests/e2e/player.mjs [dist-player]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const dist = resolve(process.argv[2] ?? fileURLToPath(new URL('../../dist-player', import.meta.url)))
const names = JSON.parse(await readFile(join(dist, 'lean-names.json'), 'utf8'))

/** Missing from the lean bundle on purpose: WebGPU, WebXR and Physics v1, none of which a player uses. */
const NOT_NEEDED = /[Mm]ultiview|_transformMatrixR|SpaceWarp|[Cc]ompute|\.applyImpulse$/

const vec = (x, y, z) => ({ x, y, z })
const transform = (x, y, z) => ({ position: vec(x, y, z), rotation: vec(0, 0, 0), scale: vec(1, 1, 1) })
const entity = (id, at, components) => ({ id, name: id, parent: null, enabled: true, transform: at, components })
const game = {
  'manifest.json': { settings: { formatVersion: 1, name: 'T', version: '1', startScene: 'Assets/A.scene.json', window: { title: 'T', width: 640, height: 360, fullscreen: false, resizable: true }, rendering: { antialias: true, maxPixelRatio: 1 }, physics: { gravity: vec(0, -9.81, 0), fixedTimeStep: 1 / 60 }, build: { includeAllAssets: false, maxTextureSize: 4096 } }, builtAt: '', assets: [] },
  'Assets/A.scene.json': {
    formatVersion: 1, name: 'A',
    environment: { clearColor: '#171b24', ambientIntensity: 0.4, ambientColor: '#ffffff', iblIntensity: 1, iblTexture: '', skybox: false, fog: { enabled: false, color: '#000000', density: 0 } },
    entities: [
      entity('cam', transform(0, 0, -6), { camera: { fovDeg: 50, near: 0.1, far: 100, main: true } }),
      entity('box', transform(0, 0, 0), { mesh: { kind: 'primitive', shape: 'box', castShadows: true, receiveShadows: true }, physics: { body: 'static', shape: 'auto', mass: 1, friction: 0.5, restitution: 0 } }),
    ],
  },
}

/** A second of silence is enough: only the state of the audio device is checked. */
const wav = Buffer.alloc(44 + 16000)
wav.write('RIFF', 0); wav.writeUInt32LE(36 + 16000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
game['Assets/s.wav'] = wav
game['Assets/A.scene.json'].entities.push(entity('music', transform(0, 0, 0), { audio: { src: 'Assets/s.wav', volume: 1, loop: true, autoplay: true, spatial: false } }))

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = createServer(async (q, r) => {
  const path = decodeURIComponent(q.url.split('?')[0]), asset = /^\/\w+\/game\/(.+)$/.exec(path)
  const body = asset ? Buffer.isBuffer(game[asset[1]]) ? game[asset[1]] : game[asset[1]] && JSON.stringify(game[asset[1]]) : await readFile(join(dist, path)).catch(() => null)
  r.writeHead(body ? 200 : 404, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream' })
  r.end(body)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=document-user-activation-required'] })

/** Runs in the page: the members of every lean class, plus the engine's. */
function collectMembers(names) {
  const B = __STUDIO__.babylon, out = [], skip = new Set([Object.prototype, Function.prototype])
  const walk = (label, o) => { for (let p = o; p && !skip.has(p); p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) out.push(label + '.' + k) }
  for (const n of names) if (typeof B[n] === 'function') { walk(`${n}`, B[n].prototype); walk(`${n}:static`, B[n]) }
  walk('Engine', Object.getPrototypeOf(__WORLD__.options.engine))
  return [...new Set(out)]
}

/** Runs in the page. Each case renders a few frames afterwards, because most missing parts only show then. */
async function runMethods() {
  const B = __STUDIO__.babylon, w = __WORLD__, s = w.scene, engine = w.options.engine
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const need = (ok, what) => { if (!ok) throw new Error(`silently ignored: ${what}`) }
  const frames = async n => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)) }
  const until = async (what, probe) => { const end = performance.now() + 4000; while (!probe()) { need(performance.now() < end, what); await frames(1) } }
  const box = (name = 'b') => B.MeshBuilder.CreateBox(name, {}, s)
  const pixels = async () => { s.render(); return [...new Uint8Array((await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight())).buffer)] }
  /** A visual option has to change the picture. */
  const visible = async (what, change) => {
    const mesh = box()
    mesh.rotation.y = 0.6
    mesh.material = new B.StandardMaterial('m', s)
    s.render(); await s.whenReadyAsync()
    const before = await pixels()
    change(mesh)
    const end = performance.now() + 4000
    for (;;) {
      const now = await pixels()
      if (now.filter((v, i) => Math.abs(v - before[i]) > 8).length > 100) return
      need(performance.now() < end, what)
      await frames(2)
    }
  }
  const cases = {
    async GPUParticleSystem() {
      const p = new B.GPUParticleSystem('p', { capacity: 50 }, s)
      p.particleTexture = new B.Texture(png, s); p.emitter = B.Vector3.Zero(); p.start()
      await until('GPU particles', () => p.isReady() && p.isStarted()); p.dispose()
    },
    async ParticleSystem() {
      const p = new B.ParticleSystem('p', 50, s)
      p.particleTexture = new B.Texture(png, s); p.emitter = B.Vector3.Zero(); p.start()
      await until('particles', () => p.getActiveCount() > 0); p.dispose()
    },
    moveWithCollisions() {
      const wall = box('wall'); wall.position.set(20, 0, 3); wall.checkCollisions = true
      const m = box(); m.position.set(20, 0, 0); s.collisionsEnabled = true
      for (const x of [wall, m]) x.computeWorldMatrix(true)
      m.moveWithCollisions(new B.Vector3(0, 0, 10))
      need(m.position.z > 0.5 && m.position.z < 3, `collision (z ${m.position.z})`)
    },
    enableEdgesRendering: () => visible('edges', m => { m.enableEdgesRendering(); m.edgesWidth = 20; m.edgesColor = new B.Color4(0, 1, 0, 1) }),
    renderOutline: () => visible('outline', m => { m.renderOutline = true; m.outlineWidth = 0.3; m.outlineColor = new B.Color3(0, 1, 0) }),
    renderOverlay: () => visible('overlay', m => { m.renderOverlay = true; m.overlayColor = new B.Color3(0, 1, 0) }),
    showBoundingBox: () => visible('bounding box', m => { m.showBoundingBox = true }),
    HighlightLayer: () => visible('highlight', m => new B.HighlightLayer('h', s).addMesh(m, new B.Color3(0, 1, 0))),
    updateVideoTexture() {
      const t = new B.DynamicTexture('v', 16, s)
      engine.updateVideoTexture(t.getInternalTexture(), document.createElement('video'), false)
    },
    async occlusionQuery() {
      const m = box(); m.occlusionType = B.AbstractMesh.OCCLUSION_TYPE_OPTIMISTIC
      const near = box('near'); near.position.z = -2; near.scaling.setAll(3)
      await until('occlusion query', () => m.isOccluded)
    },
    gpuTiming() { engine.captureGPUFrameTime(true); need(engine.getGPUFrameTimeCounter(), 'GPU timing'); engine.captureGPUFrameTime(false) },
    thinInstances() { const m = box(); m.thinInstanceAdd(B.Matrix.Identity()); need(m.thinInstanceCount === 1, 'thin instances') },
    createInstance: () => box().createInstance('i'),
    pick: () => need(s.pickWithRay(new B.Ray(new B.Vector3(0, 0, -5), new B.Vector3(0, 0, 1)))?.hit, 'pick'),
    sprites() {
      const m = new B.SpriteManager('sm', png, 5, 1, s), sprite = new B.Sprite('x', m)
      sprite.isPickable = m.isPickable = true
      s.render()
      need(s.pickSpriteWithRay(new B.Ray(new B.Vector3(0, 0, -5), new B.Vector3(0, 0, 1)))?.hit, 'sprite picking')
    },
    glow: () => { new B.GlowLayer('g', s) },
    trail: () => { new B.TrailMesh('t', box(), s, { diameter: 1, length: 10 }) },
    renderTarget() { const r = new B.RenderTargetTexture('r', 64, s); r.renderList = [box()]; s.customRenderTargets.push(r) },
    actions() { const m = box(); m.actionManager = new B.ActionManager(s); m.actionManager.registerAction(new B.ExecuteCodeAction(B.ActionManager.OnPickTrigger, () => {})) },
    shadows() { const light = new B.DirectionalLight('q', new B.Vector3(0, -1, 0), s); new B.ShadowGenerator(256, light).addShadowCaster(box()) },
    async animations() {
      const m = box(); m.animations = [new B.Animation('a', 'position.x', 60, 0, 1)]
      m.animations[0].setKeys([{ frame: 0, value: 0 }, { frame: 60, value: 9 }])
      s.beginAnimation(m, 0, 60, true)
      B.Animation.CreateAndStartAnimation('x', m, 'scaling.y', 60, 9, 1, 2)
      await frames(5); need(m.position.x > 0, 'animation')
    },
    depthRenderer: () => { s.enableDepthRenderer() },
    geometryBuffer: () => { need(s.enableGeometryBufferRenderer(), 'geometry buffer') },
    octree: () => { s.createOrUpdateSelectionOctree() },
    defaultSkybox: () => { s.createDefaultSkybox() },
    postProcess: () => { new B.BlurPostProcess('b', new B.Vector2(1, 0), 8, 1, s.activeCamera) },
    screenshot: async () => { need((await B.Tools.CreateScreenshotUsingRenderTargetAsync(engine, s.activeCamera, 32)).startsWith('data:image/png'), 'screenshot') },
    async simplify() { const m = B.MeshBuilder.CreateSphere('s', { segments: 8 }, s); let done = false; m.simplify([{ quality: 0.5, distance: 10 }], false, 0, () => { done = true }); await until('simplify', () => done) },
    characterController: () => { new B.PhysicsCharacterController(new B.Vector3(0, 5, 0), { capsuleHeight: 1.8, capsuleRadius: 0.5 }, s) },
    observableCoroutine: () => s.onBeforeRenderObservable.runCoroutineAsync((function* () { yield })()),
  }
  const out = {}
  for (const [name, run] of Object.entries(cases)) {
    const known = { meshes: new Set(s.meshes), layers: new Set(s.effectLayers) }
    try { await run(); for (let i = 0; i < 4; i++) { s.render(); await frames(1) } out[name] = 'ok' } catch (e) { out[name] = String(e?.message ?? e).slice(0, 200) }
    // A system that failed to start cannot be disposed either; it must not spoil the next case.
    for (const p of s.particleSystems.splice(0)) { try { p.dispose() } catch { /* reported above */ } }
    for (const l of [...(s.effectLayers ?? [])]) if (!known.layers.has(l)) l.dispose()
    for (const m of [...s.meshes]) if (!known.meshes.has(m)) m.dispose()
  }
  return out
}

/** Playwright's evaluate() counts as user input, so the state before any input has to be reported by the page itself. */
function reportAudio() {
  const timer = setInterval(async () => {
    const { session } = globalThis.__WORLD__ ?? {}
    if (!session?.audio.sound('music')) return
    clearInterval(timer)
    await new Promise(r => setTimeout(r, 500))
    const state = `${session.audio.context.state} ${[...session.audio.sound('music')._instances][0]?.state}`
    console.log('AUDIO ' + JSON.stringify({ 'before input': state, 'effect before input': await session.playSound('Assets/s.wav') !== null }))
  }, 50)
}
/** Sound must wait for permission, start with a key press, and stay off during a pause. */
async function checkAudio(page, before) {
  const seen = { ...before }
  const look = async label => { await page.waitForTimeout(300); seen[label] = await page.evaluate(() => { const { audio } = __WORLD__.session; return `${audio.context?.state} ${[...audio.sound('music')._instances][0]?.state}` }) }
  await page.keyboard.press('KeyK'); await look('after a key')
  seen['effect after a key'] = await page.evaluate(async () => await __WORLD__.session.playSound('Assets/s.wav') !== null)
  await page.evaluate(() => { __WORLD__.paused = true }); await look('paused')
  await page.mouse.click(50, 50); await page.waitForTimeout(1200); await look('clicked while paused')
  await page.evaluate(() => { __WORLD__.paused = false }); await look('resumed')
  return seen
}

let failed = 0
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}`) }
try {
  const [lean, full] = await Promise.all(['lean', 'full'].map(async variant => {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    page.on('pageerror', e => { console.log(`     ${variant}: ${e.message.slice(0, 300)}`) })
    await page.addInitScript(reportAudio)
    const report = page.waitForEvent('console', { predicate: m => m.text().startsWith('AUDIO '), timeout: 30000 })
    await page.goto(`http://127.0.0.1:${server.address().port}/${variant}/index.html`)
    const before = JSON.parse((await report).text().slice(6))
    const audio = await checkAudio(page, before)
    return { audio, members: await page.evaluate(collectMembers, names), methods: await page.evaluate(runMethods) }
  }))
  // States of the playing instance (the sound itself keeps an outdated one): 2 = starting, 3 = started.
  const audio = { 'before input': 'suspended 2', 'effect before input': false, 'after a key': 'running 3', 'effect after a key': true, paused: 'suspended 3', 'clicked while paused': 'suspended 3', resumed: 'running 3' }
  for (const [label, expected] of Object.entries(audio)) check(lean.audio[label] === expected && full.audio[label] === expected, `audio ${label}: ${lean.audio[label]}${full.audio[label] === lean.audio[label] ? '' : `, full: ${full.audio[label]}`}`)
  const have = new Set(lean.members), missing = full.members.filter(m => !have.has(m) && !NOT_NEEDED.test(m))
  check(!missing.length, `lean classes have every member of the full ones${missing.length ? `; missing ${missing.length}: ${missing.join(' ')}` : ''}`)
  for (const [name, result] of Object.entries(full.methods)) {
    check(result === 'ok' && lean.methods[name] === 'ok', `${name}${result === 'ok' && lean.methods[name] === 'ok' ? '' : ` lean: ${lean.methods[name]} | full: ${result}`}`)
  }
} finally { await browser.close(); server.close() }
process.exit(failed ? 1 : 0)
