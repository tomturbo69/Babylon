// Viewport, hierarchy and inspector interactions in the real editor.
// Usage: node tests/e2e/viewport.mjs <editor.exe> [screenshot dir] [port]
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './harness.mjs'

const [exe, shots, port = '9460'] = process.argv.slice(2)
const dir = await mkdtemp(join(tmpdir(), 'studio-vp-'))
const root = join(dir, 'VP')
const app = await launch(exe, Number(port))
const p = app.page
p.setDefaultTimeout(5000)
// Never leave an editor behind when something hangs.
setTimeout(async () => { console.log('ABORTED: over time'); await app.close(); process.exit(1) }, 110_000).unref()
let failed = 0
const shot = name => shots ? p.screenshot({ path: join(shots, `${name}.png`) }) : null
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message.split('\n').slice(0, 5).join(' | ')}`); await shot(`fail-${failed}`); await p.keyboard.press('Escape').catch(() => {}) }
}
const until = async (what, probe, ms = 6000) => {
  const end = Date.now() + ms
  for (;;) { const v = await probe(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await p.waitForTimeout(60) }
}
const assert = (ok, message) => { if (!ok) throw new Error(message) }
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps

// ---- fixtures -----------------------------------------------------------------------------------------------------
const at = (x, y, z) => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
const plain = color => ({ color, emissive: '#000000', metallic: 0, roughness: 0.8, alpha: 1 })
const box = (id, name, x, color) => ({ id, name, parent: null, enabled: true, transform: at(x, 1, 0), components: { mesh: { kind: 'primitive', shape: 'box' }, material: plain(color) } })
const SCENE = {
  formatVersion: 1, name: 'Test',
  environment: { clearColor: '#171b24', ambientIntensity: 0.6, ambientColor: '#ffffff', iblIntensity: 1, iblTexture: '', skybox: false, fog: { enabled: false, color: '#888888', density: 0.01 } },
  entities: [
    { id: 'sun', name: 'Sun', parent: null, enabled: true, transform: { ...at(6, 10, -6), rotation: { x: 50, y: -30, z: 0 } }, components: { light: { kind: 'directional', color: '#ffffff', intensity: 1.5, castShadows: true } } },
    { id: 'cam', name: 'Cam', parent: null, enabled: true, transform: at(0, 2, -9), components: {} },
    box('a', 'BoxA', 0, '#cc3333'), box('b', 'BoxB', 3, '#33cc33'),
  ],
}
const PROBE = `import { Behaviour } from '@studio/runtime'
export default class Probe extends Behaviour {
  /** @range 0 10 1 */
  speed = 3
  title = 'hello'
  private t = 0
  onStart() { this.log(\`probe v1 speed=\${this.speed} title=\${this.title}\`) }
  onUpdate(dt: number) { this.t += dt; if (this.t > 0.2) { this.t = 0; this.log('tick') } }
}
`
/** One red triangle, as a minimal glTF binary. */
function triangleGlb() {
  const bin = Buffer.alloc(36); [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => bin.writeFloatLE(v, i * 4))
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Tri' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }] }))
  const pad = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)])
  const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b }
  return Buffer.concat([u32(0x46546c67, 2, 12 + 8 + pad.length + 8 + 36, pad.length, 0x4e4f534a), pad, u32(36, 0x004e4942), bin])
}

// ---- driving the editor -------------------------------------------------------------------------------------------
const file = path => join(root, path)
const scenePath = 'Assets/Scenes/Test.scene.json'
const canvas = p.locator('canvas[aria-label="3D view"]')
const inspector = p.locator('section', { has: p.locator('header') })
const section = title => inspector.filter({ has: p.locator('header button', { hasText: title }) }).first()
const row = name => p.getByRole('treeitem').filter({ hasText: name }).first()
const center = async () => { const b = await canvas.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
/** Saves and returns the scene on disk, which is the document as the user would get it. */
async function saved() {
  // Pressed again if an edit that was still on its way made the scene dirty after the first save.
  await until('save', async () => (await p.keyboard.press('Control+s'), await p.waitForTimeout(80), !(await p.locator('footer, body').getByText('modified', { exact: true }).count())))
  return JSON.parse(await readFile(file(scenePath), 'utf8'))
}
const find = (doc, name) => doc.entities.find(e => e.name === name)
const get = async name => find(await saved(), name)
/** Selects by row and centres the view, so the entity is under the canvas centre, seen from the front. */
async function focus(name) {
  await row(name).click(); await p.keyboard.press('f'); await p.getByRole('button', { name: 'Front', exact: true }).click(); await p.waitForTimeout(150)
}
async function showFolder(name) {
  await p.locator('.dv-default-tab, .dv-tab').filter({ hasText: 'Project' }).first().click()
  await p.getByRole('navigation', { name: 'Folders' }).getByText(name, { exact: true }).click(); await p.waitForTimeout(100)
}
const asset = name => p.getByRole('listbox', { name: 'Assets' }).locator('[draggable="true"]').filter({ hasText: name }).first()
async function dropOnCanvas(name, dx = 0, dy = 0) {
  const b = await canvas.boundingBox()
  await asset(name).dragTo(canvas, { targetPosition: { x: b.width / 2 + dx, y: b.height / 2 + dy } })
}
async function drag(from, to, { steps = 8, key } = {}) {
  await p.mouse.move(from.x, from.y); await p.waitForTimeout(60); await p.mouse.down(); if (key) await p.keyboard.down(key)
  await p.mouse.move(to.x, to.y, { steps }); await p.waitForTimeout(60); await p.mouse.up(); if (key) await p.keyboard.up(key)
  await p.waitForTimeout(80)
}
/** Mean colour of a small square of the page. */
async function colour(x, y) {
  const png = (await p.screenshot({ clip: { x: x - 3, y: y - 3, width: 6, height: 6 } })).toString('base64')
  return p.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0)
    const d = c.getImageData(0, 0, image.width, image.height).data; const s = [0, 0, 0]
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) s[i % 4] += d[i]
    return s.map(v => Math.round(v / (d.length / 4)))
  }, png)
}
const consoleText = async () => { await p.locator('.dv-default-tab, .dv-tab').filter({ hasText: 'Console' }).first().click(); await p.waitForTimeout(80); return p.locator('[role=log]').evaluate(e => e.textContent) }
const undo = async (n = 1) => { for (let i = 0; i < n; i++) await p.keyboard.press('Control+z') }

try {
  await p.getByRole('button', { name: 'New project' }).waitFor({ timeout: 15000 })
  // Counts live WebGL objects, and records who queries a dead program.
  await p.evaluate(() => {
    const gl = WebGL2RenderingContext.prototype
    const live = window.__gl = { texture: 0, buffer: 0, program: 0, vao: 0, bad: [], pending: 0 }
    const compiling = new WeakSet()
    for (const [make, kill, key] of [['createTexture', 'deleteTexture', 'texture'], ['createBuffer', 'deleteBuffer', 'buffer'], ['createProgram', 'deleteProgram', 'program'], ['createVertexArray', 'deleteVertexArray', 'vao']]) {
      const a = gl[make], b = gl[kill], dead = new WeakSet()
      gl[make] = function () { live[key]++; return a.call(this) }
      gl[kill] = function (o) { if (o && !dead.has(o)) { dead.add(o); live[key]--; if (compiling.has(o)) { live.pending++; live.why = new Error().stack } } return b.call(this, o) }
    }
    const query = gl.getProgramParameter
    gl.getProgramParameter = function (program, name) { if (!this.isContextLost() && !this.isProgram(program)) live.bad.push(`${name}: ${new Error().stack}`); const value = query.call(this, program, name); if (name === 0x91B1) value ? compiling.delete(program) : compiling.add(program); return value }
  })

  await step('open a test scene', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('VP'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 })
    await mkdir(file('Assets/Models'), { recursive: true })
    await writeFile(file('Assets/Models/Tri.glb'), triangleGlb())
    await writeFile(file('Assets/Scripts/Probe.ts'), PROBE)
    await writeFile(file('Assets/Materials/Shared.mat.json'), JSON.stringify(plain('#3333cc'), null, 2))
    await writeFile(file(scenePath), JSON.stringify(SCENE, null, 2))
    await until('new files', async () => { await p.keyboard.press('Control+p'); await p.keyboard.type('Test.scene'); await p.waitForTimeout(200); if (await p.getByText('Test.scene.json').count()) return true; await p.keyboard.press('Escape') })
    await p.keyboard.press('Enter'); await row('BoxA').waitFor()
    await p.waitForTimeout(600)
  })

  // ---- drag and drop
  await step('drop a material on an object', async () => {
    await focus('BoxA'); await showFolder('Materials'); await dropOnCanvas('Shared.mat')
    await until('assignment', async () => (await get('BoxA')).components.material === 'Assets/Materials/Shared.mat.json')
    await until('blue pixels', async () => { const c = await center(); const [r, , b] = await colour(c.x - 30, c.y + 30); return b > r + 30 })
  })
  await step('drop a procedural texture', async () => {
    await focus('BoxB'); await showFolder('Textures'); await dropOnCanvas('Checker.tex')
    await until('texture', async () => (await get('BoxB')).components.material.albedoTexture === 'Assets/Textures/Checker.tex.json')
    await shot('texture')
  })
  await step('drop a shader', async () => {
    await focus('BoxB'); await showFolder('Shaders'); await dropOnCanvas('Hologram')
    await until('shader', async () => (await get('BoxB')).components.material.shader === 'Assets/Shaders/Hologram.pbr.glsl')
    await section('PBR Material').getByText('Scan density').waitFor(); await shot('shader')
  })
  await step('drop a script on an object and in the hierarchy', async () => {
    await focus('BoxA'); await showFolder('Scripts'); await dropOnCanvas('Probe.ts')
    await until('script', async () => (await get('BoxA')).components.scripts?.[0]?.src === 'Assets/Scripts/Probe.ts')
    await asset('SpinFloat').dragTo(row('Cam')); await until('hierarchy drop', async () => (await get('Cam')).components.scripts?.length === 1)
    await undo(); await until('undo', async () => !(await get('Cam')).components.scripts?.length)
  })
  await step('drop a prefab on empty space and on an object', async () => {
    await focus('BoxA'); await showFolder('Prefabs'); await dropOnCanvas('NeonCrate', 330, 90)
    const placed = await until('prefab', async () => get('Neon Crate'))
    await dropOnCanvas('NeonCrate', 0, 0)
    const onBox = await until('second prefab', async () => get('Neon Crate (1)'))
    assert(near(onBox.transform.position.z, -0.5, 0.02), `should land on BoxA's front face, z=${onBox.transform.position.z}`)
    await undo(2); await until('undo', async () => !(await get('Neon Crate')))
    return JSON.stringify(placed.transform.position)
  })
  await step('drop a model', async () => {
    await focus('BoxA'); await showFolder('Models'); await dropOnCanvas('Tri.glb', -330, 60)
    const m = await until('model', async () => get('Tri')); assert(m.components.mesh.src === 'Assets/Models/Tri.glb', 'src')
    await p.waitForTimeout(400); await shot('model'); await undo()
  })

  // ---- hot reload
  await step('material edited on disk updates the view', async () => {
    await focus('BoxA'); await writeFile(file('Assets/Materials/Shared.mat.json'), JSON.stringify(plain('#ffcc00'), null, 2))
    await until('yellow pixels', async () => { const c = await center(); const [r, , b] = await colour(c.x - 30, c.y + 30); return r > b + 60 })
  })
  await step('shader edited on disk updates the view', async () => {
    const path = file('Assets/Shaders/Hologram.pbr.glsl'), good = await readFile(path, 'utf8')
    await focus('BoxB')
    await writeFile(path, good.replace(/(void surface\([^)]*\)\s*\{)/, '$1 s.emissive = vec3(1.0, 0.0, 0.0); s.albedo = vec3(0.0); s.alpha = 1.0; return;'))
    await until('red pixels', async () => { const c = await center(); const [r, g] = await colour(c.x - 30, c.y + 30); return r > g + 120 })
    await writeFile(path, good)
    await until('back to normal', async () => { const c = await center(); const [r, g] = await colour(c.x - 30, c.y + 30); return r < g + 60 })
  })

  // ---- gizmos
  const gizmo = async (tool) => { await canvas.focus(); await p.keyboard.press({ move: 'w', rotate: 'e', scale: 'r', select: 'q' }[tool]); await p.waitForTimeout(120) }
  const right = async (pixels, offset = 66) => { const c = await center(); await drag({ x: c.x + offset, y: c.y }, { x: c.x + offset + pixels, y: c.y }) }
  await step('move gizmo with snapping and multi-select, one undo step', async () => {
    await focus('BoxA'); await gizmo('move')
    const before = await saved(), a0 = find(before, 'BoxA').transform.position, b0 = find(before, 'BoxB').transform.position
    await right(90); const free = (await get('BoxA')).transform.position
    assert(free.x > 0.2 && near(free.y, a0.y) && near(free.z, a0.z), `free move ${JSON.stringify(free)}`)
    await undo(); assert(near((await get('BoxA')).transform.position.x, a0.x), 'one undo reverts the drag')
    await p.getByLabel('Toggle snapping').click()
    await right(130); const x = (await get('BoxA')).transform.position.x
    assert(x > 0.4 && near(x / 0.5, Math.round(x / 0.5)), `snapped to ${x}`); await undo()
    await p.getByLabel('Toggle snapping').click()
    await row('BoxB').click({ modifiers: ['Control'] }); await canvas.focus()
    await right(90); const after = await saved()
    const da = find(after, 'BoxA').transform.position.x - a0.x, db = find(after, 'BoxB').transform.position.x - b0.x
    assert(da > 0.2 && near(da, db), `moved by ${da} and ${db}`)
    await undo(); const back = await saved(); assert(near(find(back, 'BoxA').transform.position.x, a0.x) && near(find(back, 'BoxB').transform.position.x, b0.x), 'one undo reverts both')
    return `free ${free.x.toFixed(3)}, snapped ${x}`
  })
  await step('rotate gizmo, free and snapped', async () => {
    await focus('BoxA'); await gizmo('rotate'); const c = await center(), r = 63, on = d => ({ x: c.x + r * Math.cos(d * Math.PI / 180), y: c.y - r * Math.sin(d * Math.PI / 180) })
    await drag(on(20), on(60)); const free = (await get('BoxA')).transform.rotation
    assert(Math.abs(Math.abs(free.z) - 40) < 8 && Math.abs(free.x) < 0.1 && Math.abs(free.y) < 0.1, JSON.stringify(free)); await undo()
    await p.getByLabel('Toggle snapping').click(); await drag(on(20), on(58)); const z = (await get('BoxA')).transform.rotation.z
    assert(Math.abs(z) > 1 && near(z / 15, Math.round(z / 15), 0.01), `snapped to ${z}`); await undo(); await p.getByLabel('Toggle snapping').click()
    assert((await get('BoxA')).transform.rotation.z === 0, 'undo'); return `${free.z.toFixed(1)}°, snapped ${z}°`
  })
  await step('scale gizmo, free and snapped', async () => {
    await focus('BoxA'); await gizmo('scale'); await right(60, 63); const free = (await get('BoxA')).transform.scale
    assert(free.x > 1.05 && free.y === 1 && free.z === 1, JSON.stringify(free)); await undo()
    await p.getByLabel('Toggle snapping').click(); await right(60, 63); const x = (await get('BoxA')).transform.scale.x
    assert(x > 1.05 && near(x * 10, Math.round(x * 10), 0.01), `snapped to ${x}`); await undo(); await p.getByLabel('Toggle snapping').click(); await gizmo('move')
    return `${free.x}, snapped ${x}`
  })

  // ---- hierarchy
  const menu = async (name, item) => { await row(name).click({ button: 'right' }); await p.getByRole('menuitem', { name: item }).click() }
  await step('hierarchy context menu', async () => {
    await menu('BoxB', 'Duplicate'); await row('BoxB (1)').waitFor()
    await menu('BoxB (1)', 'Rename'); await p.keyboard.press('Control+a'); await p.keyboard.type('Twin'); await p.keyboard.press('Enter'); await row('Twin').waitFor()
    await menu('Twin', 'Create child'); await p.getByRole('menuitem', { name: 'Sphere' }).click(); await row('Sphere').waitFor()
    let d = await saved(); assert(find(d, 'Sphere').parent === find(d, 'Twin').id, 'child parent')
    await menu('Sphere', 'Move to top level'); d = await saved(); const s = find(d, 'Sphere')
    assert(s.parent === null && near(s.transform.position.x, 3), 'top level keeps its place')
    await undo(); await menu('Twin', 'Delete'); d = await saved(); assert(!find(d, 'Twin') && !find(d, 'Sphere'), 'delete removes the subtree')
    await undo(); d = await saved(); assert(find(d, 'Sphere').parent === find(d, 'Twin').id, 'undo restores it'); await menu('Twin', 'Delete')
  })
  await step('save as prefab and instantiate it', async () => {
    await menu('BoxB', 'Save as prefab'); await until('file', () => access(file('Assets/Prefabs/BoxB.prefab.json')).then(() => true, () => false))
    await showFolder('Prefabs'); await asset('BoxB.prefab').waitFor(); await focus('BoxA'); await dropOnCanvas('BoxB.prefab', -330, 90)
    const d = await until('instance', async () => { const x = await saved(); return find(x, 'BoxB (1)') && x })
    const a = find(d, 'BoxB'), b = find(d, 'BoxB (1)'); assert(a.id !== b.id && JSON.stringify(a.components) === JSON.stringify(b.components), 'copy differs')
    await undo()
  })

  await step('renaming ends without stealing the focus', async () => {
    await row('BoxB').click(); await p.keyboard.press('F2'); await p.keyboard.press('Control+a'); await p.keyboard.type('Renamed')
    const x = p.locator('input[aria-label*="osition" i]').first(); await x.click()
    assert(await x.evaluate(e => e === document.activeElement), 'the clicked field lost the focus')
    await row('Renamed').waitFor(); await p.keyboard.press('Delete'); assert(await row('Renamed').count(), 'Delete reached the scene')
    await p.keyboard.press('Escape'); await row('Renamed').click(); await undo(); await row('BoxB').waitFor()
  })
  await step('hierarchy by keyboard: active row, menu, Move under', async () => {
    const tree = p.getByRole('tree', { name: 'Scene objects' }); await row('BoxB').click(); await tree.focus()
    const active = await tree.getAttribute('aria-activedescendant'); assert(active && (await p.locator(`[id="${active}"]`).innerText()).includes('BoxB'), `active row ${active}`)
    // What Windows sends for the menu key and Shift+F10; CDP keys do not produce it.
    await tree.evaluate(e => e.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, button: 0 })))
    await p.keyboard.type('move under'); await p.keyboard.press('Enter'); await p.getByText('Move under', { exact: true }).waitFor(); await shot('move-under')
    await p.keyboard.type('BoxA'); await p.keyboard.press('Enter'); await p.waitForTimeout(100)
    const d = await saved(); assert(find(d, 'BoxB').parent === find(d, 'BoxA').id && near(find(d, 'BoxB').transform.position.x, 3), 'moved, keeping its place')
    assert(await tree.evaluate(e => e === document.activeElement), 'focus returns to the tree'); await undo()
  })

  // ---- inspector
  const slider = (title, label) => section(title).getByRole('slider', { name: label, exact: true })
  const slide = async (loc, from, to) => { await loc.evaluate(e => {
      // Mid-panel, clear of toasts; scrollIntoView would also scroll the window's own frame.
      let box = e.parentElement; while (getComputedStyle(box).overflowY !== 'auto') box = box.parentElement
      box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2
    }); const b = await loc.boundingBox(); await drag({ x: b.x + b.width * from, y: b.y + b.height / 2 }, { x: b.x + b.width * to, y: b.y + b.height / 2 }, { steps: 12 }) }
  await step('slider drag is one undo step', async () => {
    await row('BoxB').click(); const s = slider('PBR Material', 'Metallic'); await slide(s, 0.03, 0.7)
    const v = (await get('BoxB')).components.material.metallic; assert(v > 0.5, `metallic ${v}`)
    await undo(); assert((await get('BoxB')).components.material.metallic === 0, 'one undo'); return `0 -> ${v} -> 0`
  })
  await step('shader parameter reaches the file and the view', async () => {
    await focus('BoxB'); const s = slider('PBR Material', 'Glow'); const c = await center()
    await slide(s, 0.3, 0.02); await p.waitForTimeout(200); const dark = await colour(c.x + 100, c.y + 100)
    await slide(s, 0.02, 0.98); await p.waitForTimeout(200); const bright = await colour(c.x + 100, c.y + 100)
    const v = (await get('BoxB')).components.material.shaderParams.glow
    assert(v > 4 && bright[2] > dark[2] + 20, `glow=${v} ${dark} -> ${bright}`); await undo(2); return `${dark} -> ${bright}`
  })
  await step('shared material: autosave, revert, make unique', async () => {
    await row('BoxA').click(); const path = file('Assets/Materials/Shared.mat.json'), disk = async () => JSON.parse(await readFile(path, 'utf8'))
    await slide(slider('PBR Material', 'Metallic'), 0.03, 0.6); await until('autosave', async () => (await disk()).metallic > 0.4, 3000)
    await section('PBR Material').getByRole('button', { name: 'Revert' }).click(); await until('revert', async () => (await disk()).metallic === 0, 3000)
    await section('PBR Material').getByRole('button', { name: 'Make unique' }).click()
    await until('inline', async () => typeof (await get('BoxA')).components.material === 'object'); await undo()
    assert((await get('BoxA')).components.material === 'Assets/Materials/Shared.mat.json', 'undo')
  })
  await step('add and remove a component', async () => {
    await row('BoxB').click(); await p.getByRole('button', { name: 'Add Component' }).click(); await p.getByRole('button', { name: 'Physics', exact: true }).click()
    assert((await get('BoxB')).components.physics?.body, 'added'); await p.getByTitle('Remove Physics').click()
    assert(!(await get('BoxB')).components.physics, 'removed'); await undo(2)
  })

  // ---- play mode
  await step('the game, not the gizmo, gets the mouse while playing', async () => {
    await focus('BoxA'); await gizmo('move'); const before = JSON.stringify(await get('BoxA'))
    await p.keyboard.press('F5'); await until('playing', async () => p.getByText('Playing', { exact: true }).count())
    await right(90); await p.keyboard.press('F5'); await until('stopped', async () => p.getByRole('button', { name: 'Front', exact: true }).count())
    assert(JSON.stringify(await get('BoxA')) === before, 'dragging in the game moved the object'); await right(90)
    assert(JSON.stringify(await get('BoxA')) !== before, 'the gizmo works again after Stop'); await undo()
  })
  await step('script field reaches the running script; pause and resume', async () => {
    await row('BoxA').click(); await slide(slider('Scripts', 'Speed'), 0.3, 0.8)
    const speed = (await get('BoxA')).components.scripts[0].props.speed; assert(speed === 8 || speed === 7, `speed ${speed}`)
    await consoleText(); await p.getByRole('button', { name: 'Clear', exact: true }).click()
    await p.keyboard.press('F5'); await until('playing', async () => p.getByText('Playing', { exact: true }).count())
    // Repeats are merged into one row with a counter.
    const ticks = async () => { await consoleText(); return p.locator('[role=log] > div').evaluateAll(rows => rows.filter(r => r.children[2]?.textContent === 'tick').reduce((n, r) => n + Number(r.querySelector('.rounded-full')?.textContent ?? 1), 0)) }
    await until('log', async () => (await consoleText()).includes(`probe v1 speed=${speed} title=hello`)); await shot('console')
    await p.waitForTimeout(400); await p.keyboard.press('F6'); await until('paused', async () => p.getByText('Paused', { exact: true }).count())
    const n = await ticks(); await p.waitForTimeout(900); const same = await ticks(); await p.keyboard.press('F6'); await p.waitForTimeout(900); const more = await ticks()
    assert(n > 0 && same === n && more > n, `ticks ${n} paused ${same} resumed ${more}`); await p.keyboard.press('F5'); return `speed=${speed}, ticks ${n}/${same}/${more}`
  })
  await step('script edited on disk is used by the next play', async () => {
    await writeFile(file('Assets/Scripts/Probe.ts'), PROBE.replace('probe v1', 'probe v2')); await p.waitForTimeout(600)
    await p.keyboard.press('F5'); await until('new code', async () => (await consoleText()).includes('probe v2')); await p.keyboard.press('F5')
  })
  await step('ten play/stop cycles do not leak GPU objects', async () => {
    await p.locator('.dv-default-tab, .dv-tab').filter({ hasText: 'Project' }).first().click()
    const cycle = async () => { await p.keyboard.press('F5'); await until('playing', async () => p.getByText('Playing', { exact: true }).count()); await p.waitForTimeout(150); await p.keyboard.press('F5'); await until('stopped', async () => p.getByRole('button', { name: 'Front', exact: true }).count()); await p.waitForTimeout(100) }
    const count = () => p.evaluate(() => { const { texture, buffer, program, vao } = window.__gl; return { texture, buffer, program, vao } })
    await cycle(); await cycle(); const a = await count(); for (let i = 0; i < 10; i++) await cycle(); const b = await count()
    for (const k of Object.keys(a)) assert(b[k] <= a[k] + 2, `${k} grew ${a[k]} -> ${b[k]}`); return `${JSON.stringify(a)} -> ${JSON.stringify(b)}`
  })

  await step('drag 500 selected objects', async () => {
    const many = structuredClone(SCENE); many.name = 'Many'; for (let i = 0; i < 500; i++) many.entities.push(box(`m${i}`, `M${i}`, (i % 50) * 2, '#888888'))
    many.entities.slice(-500).forEach((e, i) => { e.transform.position.z = 5 + Math.floor(i / 50) * 2 })
    await writeFile(file('Assets/Scenes/Many.scene.json'), JSON.stringify(many)); await saved()
    const open = async name => { await until(name, async () => { await p.keyboard.press('Control+p'); await p.keyboard.type(name); await p.waitForTimeout(200); if (await p.getByText(`${name}.json`).count()) return true; await p.keyboard.press('Escape') }); await p.keyboard.press('Enter') }
    await open('Many.scene'); await row('M0').waitFor({ timeout: 15000 }); await row('M3').click(); await focus('M3'); await p.waitForTimeout(400); await shot('one-of-many')
    await focus('BoxA'); await gizmo('move'); await p.keyboard.press('Control+a'); await p.waitForTimeout(500)
    await p.evaluate(() => { const w = window; w.__frames = []; let last = performance.now(); const f = t => { w.__frames.push(t - last); last = t; w.__raf = requestAnimationFrame(f) }; w.__raf = requestAnimationFrame(f) })
    await right(90); const frames = (await p.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames })).sort((a, b) => a - b)
    await undo(); await open('Test.scene'); if (await p.getByRole('button', { name: 'Discard' }).count()) await p.getByRole('button', { name: 'Discard' }).click()
    await until('test scene', async () => !(await row('M0').count()) && await row('BoxB').count(), 15000)
    const worst = frames.at(-1); assert(worst < 1500, `worst frame ${worst.toFixed(0)} ms`); return `median ${frames[frames.length >> 1].toFixed(0)} ms, worst ${worst.toFixed(0)} ms`
  })

  // ---- save conflict
  await step('deleted scene file is noticed and can be written again', async () => {
    await saved(); await rm(file(scenePath)); await until('unsaved mark', async () => p.getByText('modified', { exact: true }).count())
    await saved(); await access(file(scenePath)); assert(!(await p.getByRole('dialog').count()), 'no dialog expected')
  })
  await step('scene changed on disk: reload when clean, ask when dirty', async () => {
    const disk = await saved(); find(disk, 'BoxB').name = 'BoxB2'; await writeFile(file(scenePath), JSON.stringify(disk, null, 2)); await row('BoxB2').waitFor({ timeout: 4000 })
    await menu('BoxB2', 'Duplicate'); disk.name = 'External'; await writeFile(file(scenePath), JSON.stringify(disk, null, 2)); await p.waitForTimeout(500)
    await p.keyboard.press('Control+s'); const dialog = p.getByRole('dialog'); await dialog.getByText('Scene changed on disk').waitFor({ timeout: 4000 }); await shot('conflict')
    await dialog.getByRole('button', { name: 'Cancel' }).click(); assert(JSON.parse(await readFile(file(scenePath), 'utf8')).name === 'External', 'cancel must not write')
    await p.keyboard.press('Control+s'); await dialog.getByRole('button', { name: 'Overwrite' }).click()
    await until('overwrite', async () => !!find(JSON.parse(await readFile(file(scenePath), 'utf8')), 'BoxB2 (1)'))
  })
  await step('a new scene cannot replace Main by being called "main"', async () => {
    const main = file('Assets/Scenes/Main.scene.json'), before = await readFile(main, 'utf8')
    await p.keyboard.press('Control+n'); await until('new scene', async () => p.getByText('New Scene (not saved yet)').count())
    await p.keyboard.press('Control+s'); const dialog = p.getByRole('dialog'); await dialog.getByRole('textbox').fill('main')
    await dialog.getByText('already exists').waitFor(); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    assert(await readFile(main, 'utf8') === before, 'Main was overwritten'); await dialog.getByRole('textbox').fill('Second'); await p.keyboard.press('Enter')
    await until('new file', () => access(file('Assets/Scenes/Second.scene.json')).then(() => true, () => false))
  })
} catch (e) { console.log('ABORTED', e.message); failed++ } finally {
  const gl = await p.evaluate(() => window.__gl).catch(() => null)
  if (gl) console.log(`programs deleted while still compiling: ${gl.pending}${gl.pending ? ` (Chromium then warns "Program object expected"; harmless)\n${gl.why}` : ''}`)
  if (gl?.bad.length) console.log(`dead program queried ${gl.bad.length}x, first: ${gl.bad[0]}`)
  console.log(app.problems.length ? `console problems:\n${[...new Set(app.problems)].join('\n')}` : 'no console problems')
  await p.evaluate(r => window.__TAURI_INTERNALS__.invoke('forget_recent', { root: r }), root).catch(() => {})
  await app.close(); await new Promise(r => setTimeout(r, 500)); await rm(dir, { recursive: true, force: true }).catch(e => console.log(`left ${dir}: ${e.message}`))
}
process.exit(failed ? 1 : 0)
