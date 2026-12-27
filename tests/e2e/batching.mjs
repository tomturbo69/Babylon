// Real WebGL2 checks for what NullEngine cannot show: pixels while meshes join and leave batches, and TGA textures.
// Usage: node tests/e2e/batching.mjs [runtime source folder]   Needs Microsoft Edge; takes about ten seconds.
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const root = fileURLToPath(new URL('../..', import.meta.url)), runtime = resolve(process.argv[2] ?? join(root, 'packages/runtime/src'))
const temp = await mkdtemp(join(tmpdir(), 'studio-batching-'))
/** The same 300x200 picture, a different colour in each quarter, as TGA and as BMP. Both store the bottom row first. */
const pictures = (() => {
  const w = 300, h = 200, rows = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(y < h / 2 ? (x < w / 2 ? [0, 0, 255] : [0, 255, 0]) : (x < w / 2 ? [255, 0, 0] : [0, 255, 255]), (y * w + x) * 3)
  const tga = Buffer.alloc(18), bmp = Buffer.alloc(54)
  tga[2] = 2; tga.writeUInt16LE(w, 12); tga.writeUInt16LE(h, 14); tga[16] = 24
  bmp.write('BM'); bmp.writeUInt32LE(54 + rows.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(w, 18); bmp.writeInt32LE(h, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28)
  return { 'odd.tga': Buffer.concat([tga, rows]), 'odd.bmp': Buffer.concat([bmp, rows]) }
})()
const files = {
  ...pictures,
  'red.tex.json': { pattern: 'checker', primary: '#ff2020', secondary: '#ff2020' },
  'green.mat.json': { color: '#00ff00', unlit: true },
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const server = createServer(async (q, r) => {
  const path = decodeURIComponent(q.url.split('?')[0]).slice(1), asset = path.startsWith('game/') ? files[path.slice(5)] : undefined
  const body = asset ? (Buffer.isBuffer(asset) ? asset : JSON.stringify(asset)) : await readFile(join(temp, 'dist', path)).catch(() => null)
  r.writeHead(body ? 200 : 404, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body)
})
let browser, failed = 0
const check = (name, ok, detail) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name}: ${detail}`); if (!ok) failed++ }
try {
  await writeFile(join(temp, 'index.html'), '<!doctype html><body style="margin:0"><canvas id="c" width="640" height="360" style="width:640px;height:360px"></canvas><script type="module" src="./entry.js"></script>')
  await writeFile(join(temp, 'entry.js'), `import { Engine } from '@babylonjs/core/Engines/engine'\nimport { leanBabylon } from '@studio/runtime/babylon-lean'\nimport * as RT from '@studio/runtime/index'\nRT.installHostGlobals(leanBabylon)\nObject.assign(globalThis, { Engine, RT, ready: true })`)
  await build({
    configFile: false, root: temp, logLevel: 'error',
    // The temporary folder has no node_modules of its own.
    plugins: [{ name: 'project-modules', enforce: 'pre', resolveId(id, from) { if (from && !/^[./\0]|^\w:|^@studio/.test(id) && !resolve(from).startsWith(root)) return this.resolve(id, join(root, 'packages/runtime/src/index.ts'), { skipSelf: true }) } }],
    resolve: { alias: { '@studio/runtime': runtime } }, build: { outDir: 'dist', minify: false, target: 'esnext', chunkSizeWarningLimit: 9000 },
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage(); page.setDefaultTimeout(20000)
  page.on('pageerror', e => check('page', false, e.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`)
  await page.waitForFunction(() => globalThis.ready)
  const r = await page.evaluate(async () => {
    const W = 640, H = 360, out = {}
    const engine = new Engine(document.getElementById('c'), true, { preserveDrawingBuffer: true, stencil: true, audioEngine: false }, false)
    engine.getDeltaTime = () => 0
    const material = over => ({ ...RT.defaultMaterial(), clearCoat: 0, metallic: 0, ...over })
    const mesh = (id, x, over, shape = 'box') => RT.createEntity({ id, transform: { position: { x, y: 0, z: 0 } }, components: { mesh: { kind: 'primitive', shape }, material: typeof over === 'string' ? over : material(over) } })
    let world
    const frame = async () => { world.tick(); const d = await engine.readPixels(0, 0, W, H); await new Promise(r => setTimeout(r, 2)); return new Uint8Array(d.buffer.slice(0)) }
    const frames = async n => { let d; for (let i = 0; i < n; i++) d = await frame(); return d }
    const pixel = d => [...d.slice((H / 2 * W + W / 2) * 4, (H / 2 * W + W / 2) * 4 + 3)]
    const open = async (entities, fog = {}) => {
      world?.dispose()
      world = await RT.World.create({ engine, canvas: engine.getRenderingCanvas(), assets: new RT.AssetSource('/game/'), mode: 'play', settings: RT.defaultSettings('t') })
      const scene = RT.defaultScene()
      const cam = RT.createEntity({ id: 'cam', transform: { position: { x: 0, y: 0, z: -6 } }, components: { camera: { ...RT.defaultCamera(), postFx: { ...RT.defaultPostFx(), bloom: false, vignette: false } } } })
      await world.load({ ...scene, environment: { ...scene.environment, fog: { enabled: false, color: '#000000', density: 0, ...fog } }, entities: [cam, RT.createEntity({ id: 'sun', components: { light: RT.defaultLight('directional') } }), ...entities] })
      await world.start()
      for (let i = 0; i < 1000 && !world.scene.isReady(); i++) await frame()
      return frames(40)
    }
    /** Frames that differ from `base`, which nothing here is supposed to change. */
    const wrong = async base => {
      let count = 0
      for (let i = 0; i < 60; i++) { const d = await frame(); for (let j = 0; j < d.length; j++) if (Math.abs(d[j] - base[j]) > 6) { count++; break } }
      return count
    }
    const row = over => ['a', 'b', 'c'].map((id, i) => mesh(id, (i - 1) * 1.5, over))
    let base = await open(row({ albedoTexture: 'red.tex.json' }))
    void world.getNode('b').material
    out.read = await wrong(base)
    world.getNode('a').onBeforeRenderObservable.add(() => {})
    out.observer = await wrong(base)

    const grey = { color: '#cccccc', unlit: true }
    base = pixel(await open(row(grey), { enabled: true, color: '#ff0000', density: 0.5 }))
    world.getNode('b').applyFog = false
    out.fog = [base, pixel(await frames(40))]
    base = pixel(await open([mesh('a', 0, grey, 'plane'), mesh('b', 2, grey, 'plane')]))
    world.getNode('a').sideOrientation = 0
    out.side = [base, pixel(await frames(40))]

    // The outline of a mesh in a batch must look like the outline Babylon draws for a mesh of its own.
    const outline = []
    for (const others of [0, 1]) {
      await open([mesh('a', 0, { color: '#3344ff', unlit: true }, 'sphere'), ...(others ? [mesh('b', 40, { color: '#3344ff', unlit: true }, 'sphere')] : [])])
      const n = world.getNode('a'); n.renderOutline = true; n.outlineColor.set(1, 0.5, 0); n.outlineWidth = 0.05
      const d = await frames(60); let count = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 2] < 90) count++
      outline.push(count)
    }
    out.outline = outline

    // Same wall and lighting in both frames. Only the baked plinth patch changes.
    const building = RT.createEntity({ id: 'house', static: true, components: { mesh:
      { kind: 'building', style: 'house', width: 5, depth: 4, floors: 1, seed: 3 } } })
    const clean = await open([building])
    building.components.mesh.weathering = { cleanness: 0, decals: [
      { side: 2, left: 1, bottom: 0, width: 3, height: 0.35, offset: 0.06, tile: 0, opacity: 1, mirror: false }
    ] }
    const stained = await open([building])
    out.stainedPixels = 0
    for (let i = 0; i < clean.length; i += 4) if (clean[i] - stained[i] > 4) out.stainedPixels++
    const patch = RT.createEntity({id:'patch', transform:{position:{x:0,y:-0.2,z:0}}, components:{
      grass:{width:2,depth:2,density:32,bladesPerTuft:3,bladeHeight:0.45,bladeWidth:0.045,
        seed:19,color:'#8dad50',windStrength:0.9,windDistance:12,lodDistance:15,drawDistance:35,single:false}
    }})
    const windy = await open([patch])
    const tile = world.getNode('patch').getChildMeshes()[0], nearIndices = tile.subMeshes[0].indexCount
    await new Promise(r => setTimeout(r,200))
    const next = await frame()
    let motion = 0
    for(let i=0;i<next.length;i+=4) if(Math.abs(next[i+1]-windy[i+1])>8) motion++
    world.getNode('patch').position.z = 18
    // The shadow of the resting grass has a shader of its own, which is compiled meanwhile.
    const still = await frames(80), staticMaterial = tile.material.name
    const farIndices = tile.subMeshes[0].indexCount
    const stable = await wrong(still)
    world.getNode('patch').position.z = 60
    await frames(2)
    out.grass = {motion, nearIndices, farIndices, staticMaterial, stable, hidden: !tile.isVisible}
    out.pictures = []
    for (const name of ['odd.tga', 'odd.bmp']) {
      const d = await open([mesh('a', 0, { color: '#ffffff', unlit: true, albedoTexture: name }, 'plane')])
      out.pictures.push([[-18, 18], [18, 18], [-18, -18], [18, -18]].map(([x, y]) => [...d.slice(((H / 2 + y) * W + W / 2 + x) * 4, ((H / 2 + y) * W + W / 2 + x) * 4 + 3)].join()))
    }
    world.dispose()
    return out
  })
  check('no wrong frame when a script reads the material', r.read === 0, `${r.read} of 60 frames`)
  check('no wrong frame when a mesh leaves for an observer', r.observer === 0, `${r.observer} of 60 frames`)
  check('applyFog = false removes the fog', r.fog[0][1] < 60 && r.fog[1][1] > 150, r.fog.join(' -> '))
  check('sideOrientation turns the plane away', r.side[0][0] > 150 && r.side[1][0] < 60, r.side.join(' -> '))
  check('outline in a batch equals an outline alone', r.outline[0] > 50 && Math.abs(r.outline[0] - r.outline[1]) <= 4, r.outline.join(' / ') + ' px')
  check('baked weathering darkens part of the wall', r.stainedPixels > 50 && r.stainedPixels < 15000, r.stainedPixels + ' px')
  check('grass sways nearby, thins and rests at distance, then disappears',
    r.grass.motion > 40 && r.grass.farIndices * 4 === r.grass.nearIndices &&
    r.grass.staticMaterial === 'Grass' && r.grass.stable === 0 && r.grass.hidden, JSON.stringify(r.grass))
  check('a 300x200 TGA looks like the same BMP', r.pictures[0].join() === r.pictures[1].join() && new Set(r.pictures[0]).size === 4, r.pictures.map(p => p.join(' ')).join(' / '))
} finally {
  await browser?.close(); server.close()
  await rm(temp, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
