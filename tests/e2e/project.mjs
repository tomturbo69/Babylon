// End-to-end check of project workflows in the real editor, and of the games it exports.
// Usage: node tests/e2e/project.mjs <editor.exe> [screenshot dir] [flow,flow]   Flows run in parallel: assets, legacy, export, guard.
// Works in temporary folders. Never deletes assets through the editor (that would fill the recycle bin).
import { execFile, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { launch } from './harness.mjs'

const [exe, shots, only] = process.argv.slice(2)
const dir = await mkdtemp(join(tmpdir(), 'studio-e2e-'))
// Both were exported by the original HTML editor.
const LEGACY = resolve(fileURLToPath(new URL('../fixtures/template-export.babylonproject.json', import.meta.url)))
const LEGACY_SCENE = resolve(fileURLToPath(new URL('../fixtures/template-export.scene.json', import.meta.url)))
const MAIN = 'Assets/Scenes/Main.scene.json'
let failed = 0

async function until(what, probe, ms = 10000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await Promise.resolve().then(probe).catch(() => null)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise(r => setTimeout(r, 80))
  }
}
const assert = (ok, message) => { if (!ok) throw new Error(message) }
const exists = path => stat(path).then(() => true, () => false)

/** One flow: named steps, stopping at the first failure because later steps depend on earlier ones. */
async function flow(name, body) {
  const cleanup = []
  let page = null
  const step = async (title, run) => {
    const t = Date.now()
    try { const note = await run(); console.log(`ok    [${name}] ${title}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
    catch (e) {
      failed++
      console.log(`FAIL  [${name}] ${title}: ${e.message.split('\n').slice(0, 5).join(' | ')}`)
      if (shots && page) await page.screenshot({ path: join(shots, `fail-${name}.png`) }).catch(() => {})
      throw new Error('stopped')
    }
  }
  try { await body({ step, later: f => cleanup.push(f), watch: p => { page = p } }) }
  catch (e) { if (e.message !== 'stopped') { failed++; console.log(`FAIL  [${name}] ${e.stack}`) } }
  for (const f of cleanup.reverse()) await f().catch(e => console.log(`cleanup [${name}]: ${e.message}`))
}

/** Joins distinct problems. The one known harmless driver warning is only counted: reloading a scene mid-compile disposes programs Babylon still polls. */
function checkClean(problems) {
  const known = problems.filter(t => t.includes('glGetProgramiv: Program object expected')).length
  const rest = [...new Set(problems.filter(t => !t.includes('glGetProgramiv: Program object expected')))]
  assert(!rest.length, rest.join(' | '))
  return known ? `${known} known glGetProgramiv warnings` : ''
}
const invoke = (page, command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args])
async function openEditor(port, { later, watch }, env) {
  const app = await launch(exe, port, env)
  watch(app.page)
  let open = true
  const close = async () => { if (open) { open = false; await app.close() } }
  later(close)
  return { ...app, close }
}
async function createProject(app, name, later) {
  const p = app.page, root = join(dir, name)
  await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
  await p.getByLabel('Name').fill(name); await p.getByPlaceholder('Choose a folder').fill(dir)
  await p.getByRole('button', { name: 'Create project' }).click()
  await p.getByText('Hero Crate').waitFor({ timeout: 15000 })
  later(async () => { if (app.child.exitCode === null) await invoke(p, 'forget_recent', { root }) })
  return root
}
/** Opens a project from the welcome screen's recent list. Other running editors share that list and may have dropped the entry, so it is re-added if needed. */
async function openRecent(p, root) {
  const entry = p.getByRole('button', { name: root }).and(p.locator(':not([title])')).first()
  await p.getByRole('button', { name: 'New project' }).waitFor({ timeout: 15000 })
  for (let i = 0; i < 4 && !await entry.waitFor({ timeout: 1500 }).then(() => true, () => false); i++) { await invoke(p, 'project_open', { root }); await invoke(p, 'project_close'); await p.reload() }
  await entry.click(); await p.getByText('Hero Crate', { exact: true }).waitFor({ timeout: 15000 })
}
const showPanel = async (p, title) => { await p.keyboard.press('Control+Shift+p'); await p.keyboard.type(title); await p.waitForTimeout(150); await p.keyboard.press('Enter') }
async function build(p, target) {
  await p.keyboard.press('Control+Shift+b')
  await p.getByRole('radio', { name: new RegExp(`^${target}`) }).click()
  await p.getByRole('button', { name: `Build for ${target}` }).click()
  const outcome = p.getByText(/Build finished in|Build failed\. Fix|Build failed:/).first()
  await outcome.waitFor({ timeout: 60000 })
  return await outcome.innerText()
}
/** Opens a served web build in a separate headless browser. */
async function browse(url, later) {
  const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-gpu', '--ignore-gpu-blocklist'] })
  later(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } })
  const problems = []
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text()}`) })
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`))
  page.on('response', r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`) })
  await page.goto(url)
  return { page, problems }
}
/** Drops files on an element the way the OS does: contents, no paths. */
const drop = (page, selector, files) => page.evaluate(([sel, list]) => {
  const data = new DataTransfer()
  for (const [name, base64] of list) data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name))
  for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector(sel).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
}, [selector, files.map(([name, content]) => [name, Buffer.from(content).toString('base64')])])
/** Answers native windows; see native.ps1. */
const native = async (action, args) => (await promisify(execFile)('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./native.ps1', import.meta.url)), action, ...args])).stdout.trim()
const pickFolder = (app, path) => native('pick-folder', ['-ProcessId', String(app.child.pid), '-Path', path])
const running = page => until('the game to start', () => page.evaluate(() => !!globalThis.__WORLD__), 25000)

/** Rolls the ball through every ring using real key events, steering by velocity. */
const collectAll = page => page.evaluate(async () => {
  const world = globalThis.__WORLD__
  const find = name => [...world.entities.values()].find(e => e.def.name === name)
  const ball = find('Player').node
  const rings = () => [...world.entities.values()].filter(e => e.def.name.startsWith('Pickup ')).length
  const route = [[-13, -12], [-13, -2], [-6, 2], [-11, 10], [0, 15], [0, 6], [6, 3], [14, -2], [14, 10], [14, -2], [14, -12], [9.1, -12]]
  const held = new Set()
  const key = (code, down) => { if (held.has(code) === down) return; if (down) held.add(code); else held.delete(code); window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true })) }
  const start = performance.now(); const log = []; const before = rings(); const deadline = start + 80000
  let last = ball.absolutePosition.clone(), lastT = start, maxY = 0
  for (const [x, z] of route) {
    const until = Math.min(deadline, performance.now() + 12000)
    for (;;) {
      await Promise.race([new Promise(requestAnimationFrame), new Promise(r => setTimeout(r, 500))])
      const p = ball.absolutePosition, now = performance.now(), dt = Math.max(0.001, (now - lastT) / 1000)
      const vx = (p.x - last.x) / dt, vz = (p.z - last.z) / dt
      last = p.clone(); lastT = now; maxY = Math.max(maxY, p.y)
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz)
      if (d < 0.7) break
      if (now > until) { log.push(`missed ${x},${z} at ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`); break }
      const speed = Math.min(6, 1.2 + d * 1.4), wx = dx / d * speed - vx, wz = dz / d * speed - vz
      const f = world.scene.activeCamera.getForwardRay().direction, n = Math.hypot(f.x, f.z), fx = f.x / n, fz = f.z / n
      const ahead = wx * fx + wz * fz, right = wx * fz - wz * fx
      key('KeyW', ahead > 0.4); key('KeyS', ahead < -0.4); key('KeyD', right > 0.4); key('KeyA', right < -0.4)
    }
  }
  for (const k of [...held]) key(k, false)
  // Let it settle, then jump once.
  await new Promise(r => setTimeout(r, 900))
  const ground = ball.absolutePosition.y; let top = ground
  key('Space', true); for (const e = performance.now() + 700; performance.now() < e;) { await new Promise(requestAnimationFrame); top = Math.max(top, ball.absolutePosition.y) } key('Space', false)
  return { before, left: rings(), log, jump: top - ground, seconds: (performance.now() - start) / 1000, hud: document.body.innerText }
})
async function playThrough(page) {
  await running(page)
  const r = await collectAll(page)
  assert(r.before === 8, `expected 8 rings, found ${r.before}`)
  assert(r.left === 0, `${r.left} rings left; ${r.log.join('; ')}`)
  assert(r.hud.includes('All collected!'), `no win message: ${r.hud}`)
  assert(r.jump > 0.5, `jumped only ${r.jump.toFixed(2)} m`)
  return `8 rings and a ${r.jump.toFixed(1)} m jump in ${r.seconds.toFixed(0)} s`
}
/** Samples positions, light and material over a second to see which scripts run. */
const sample = page => page.evaluate(() => Object.fromEntries([...globalThis.__WORLD__.entities.values()].map(e => {
  e.node.computeWorldMatrix(true)
  const m = e.meshes[0]?.material
  return [e.def.name, { m: [...e.node.getWorldMatrix().asArray()].map(v => +v.toFixed(4)).join(), light: e.light ? +e.light.intensity.toFixed(4) : 0, glow: m?.emissiveColor ? m.emissiveColor.asArray().map(v => +v.toFixed(4)).join() : '' }]
})))

const flows = {
  async assets({ step, later, watch }) {
    const app = await openEditor(9450, { later, watch }), p = app.page
    let root
    const disk = async path => await readFile(join(root, path), 'utf8')
    const item = path => p.locator(`[role=option][title^="${path}"]`)
    const folder = path => p.locator(`nav[aria-label=Folders] [title="${path}"]`)
    const nameField = p.getByLabel('New name')
    await step('create project', async () => { root = await createProject(app, 'Assets1', later) })
    await step('create a script from the menu', async () => {
      await folder('Assets/Scripts').click()
      await p.getByTitle('Create an asset').click(); await p.getByRole('menuitem', { name: 'New Script' }).click()
      await nameField.fill('Bouncer'); await nameField.press('Enter')
      await until('file', async () => (await disk('Assets/Scripts/Bouncer.ts')).includes('extends Behaviour'))
      assert(/class Bouncer\b/.test(await disk('Assets/Scripts/Bouncer.ts')), 'the class kept its default name')
    })
    await step('duplicate', async () => {
      await item('Assets/Scripts/Bouncer.ts').click(); await p.keyboard.press('Control+d')
      return until('copy', async () => (await p.locator('[role=option][title*="Bouncer"]').count()) === 2 && 'two files')
    })
    await step('rename rewrites scene references and keeps the open scene usable', async () => {
      const uses = (await disk(MAIN)).split('Assets/Scripts/Pickup.ts').length - 1
      assert(uses === 8, `expected 8 uses, found ${uses}`)
      await item('Assets/Scripts/Pickup.ts').click(); await p.keyboard.press('F2'); await nameField.fill('Ring'); await nameField.press('Enter')
      await until('references', async () => (await disk(MAIN)).split('Assets/Scripts/Ring.ts').length - 1 === 8)
      assert(!await p.getByText('changed by another program').isVisible(), 'conflict prompt')
      await p.getByText('Chrome Orb', { exact: true }).click()
      const x = p.locator('input[aria-label*="osition" i]').first(); await x.fill('4'); await x.press('Enter'); await x.blur()
      await p.keyboard.press('Control+s')
      await until('saved edit', async () => JSON.parse(await disk(MAIN)).entities.find(e => e.name === 'Chrome Orb').transform.position.x === 4)
      assert(!(await disk(MAIN)).includes('Scripts/Pickup.ts'), 'saving brought the old path back')
    })
    await step('move by dragging updates relative imports', async () => {
      await folder('Assets/Scripts').click()
      await p.getByTitle('Create an asset').click(); await p.getByRole('menuitem', { name: 'New Folder' }).click(); await nameField.fill('Items'); await nameField.press('Enter')
      await item('Assets/Scripts/Items').waitFor()
      await item('Assets/Scripts/Ring.ts').dragTo(folder('Assets/Scripts/Items').or(item('Assets/Scripts/Items')).first())
      await until('moved file', () => exists(join(root, 'Assets/Scripts/Items/Ring.ts')))
      await until('updated import', async () => /from '\.\.\/events'/.test(await disk('Assets/Scripts/Items/Ring.ts')))
      await until('updated scene', async () => (await disk(MAIN)).split('Assets/Scripts/Items/Ring.ts').length - 1 === 8)
    })
    await step('delete asks first and names the users', async () => {
      await folder('Assets/Scripts').click(); await item('Assets/Scripts/SpinFloat.ts').click(); await p.keyboard.press('Delete')
      const box = p.getByRole('dialog'); await box.waitFor(); const text = await box.innerText()
      assert(/Still used by/.test(text), text); await box.getByRole('button', { name: 'Cancel' }).click()
      assert(await exists(join(root, 'Assets/Scripts/SpinFloat.ts')), 'file is gone')
    })
    await step('dropped file is imported into the current folder', async () => {
      await folder('Assets/Textures').click()
      await p.evaluate(async () => {
        const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); g.fillStyle = 'red'; g.fillRect(0, 0, 32, 32)
        const blob = await new Promise(r => c.toBlob(r)); const data = new DataTransfer(); data.items.add(new File([blob], 'dropped image.png', { type: 'image/png' }))
        const target = document.querySelector('[role=listbox][aria-label=Assets]')
        for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
      })
      const file = item('Assets/Textures/dropped image.png'); await file.waitFor({ timeout: 6000 })
      assert((await readFile(join(root, 'Assets/Textures/dropped image.png'))).subarray(1, 4).toString() === 'PNG', 'content differs')
      await until('thumbnail', () => file.locator('img').evaluate(i => i.naturalWidth > 0))
    })
    await step('a .tga shows in the preview', async () => {
      const header = Buffer.alloc(18); header[2] = 2; header.writeUInt16LE(8, 12); header.writeUInt16LE(8, 14); header[16] = 24
      await writeFile(join(root, 'Assets/Textures/paint.tga'), Buffer.concat([header, Buffer.alloc(8 * 8 * 3, 200)]))
      await item('Assets/Textures/paint.tga').dblclick({ timeout: 6000 })
      const image = p.locator('img[alt="paint.tga"].object-contain')
      await until('decoded image', () => image.evaluate(i => i.naturalWidth === 8)); await p.getByRole('button', { name: 'Close preview' }).click()
    })
    await step('settings are validated and saved', async () => {
      await p.keyboard.press('Control+,')
      const title = p.getByLabel('Title', { exact: true }); await title.fill('My Window'); await title.press('Tab')
      const size = p.getByLabel('Max texture size'); await size.fill('0'); await size.press('Tab')
      await until('saved', async () => { const s = JSON.parse(await disk('project.studio.json')); return s.window.title === 'My Window' && s.build.maxTextureSize === 0 })
      const width = p.getByLabel(/^Width/); await width.fill('5'); await width.press('Tab')
      await p.getByText('Enter a whole number from 200').waitFor()
      assert(JSON.parse(await disk('project.studio.json')).window.width !== 5, 'invalid value was saved'); await width.fill('1024'); await width.press('Tab')
      await until('fixed value', async () => JSON.parse(await disk('project.studio.json')).window.width === 1024)
    })
    const spin = () => join(root, 'Assets/Scripts/SpinFloat.ts')
    let good
    await step('build failure lists the error and opens its line', async () => {
      good = await readFile(spin(), 'utf8'); await writeFile(spin(), `${good}\nconst broken = = 1\n`)
      const line = good.split('\n').length + 1
      const text = await build(p, 'Web'); assert(/Build failed/.test(text), text)
      assert(!await exists(join(root, 'Builds/web/index.html')), 'a failed build produced output')
      await p.getByRole('button', { name: new RegExp(`SpinFloat\\.ts:${line}`) }).first().click()
      await p.getByText(new RegExp(`Ln ${line}, Col`)).first().waitFor({ timeout: 6000 })
      return `line ${line}`
    })
    await step('SunCycle and CameraOrbitFX run in a rebuilt game', async () => {
      await writeFile(spin(), good)
      const doc = JSON.parse(await disk(MAIN))
      for (const e of doc.entities) for (const s of e.components.scripts ?? []) if (/SunCycle|CameraOrbitFX/.test(s.src)) s.enabled = true; else if (/FollowCamera/.test(s.src)) s.enabled = false
      await writeFile(join(root, MAIN), JSON.stringify(doc, null, 2)); await p.waitForTimeout(700)
      const text = await build(p, 'Web'); assert(/finished/.test(text), text)
      const { page, problems } = await browse(await invoke(p, 'preview_start', { dir: join(root, 'Builds', 'web') }), later)
      await running(page); const a = await sample(page); await page.waitForTimeout(1200); const b = await sample(page)
      assert(a['Main Camera'].m !== b['Main Camera'].m, 'the camera did not orbit')
      assert(a['Sun Directional Light'].m !== b['Sun Directional Light'].m && a['Sun Directional Light'].light !== b['Sun Directional Light'].light, 'the sun did not move')
      if (shots) await page.screenshot({ path: join(shots, 'orbit.png') })
      return checkClean(problems)
    })
    await step('no console problems', () => checkClean(app.problems))
  },

  async legacy({ step, later, watch }) {
    const app = await openEditor(9451, { later, watch }), p = app.page
    let root
    const parent = join(dir, 'Imported'); await mkdir(parent)
    const ask = p.getByRole('dialog').filter({ hasText: 'Import template project' })
    const scenes = async () => (await readdir(join(root, 'Assets/Scenes'))).filter(f => f.endsWith('.scene.json'))
    const allFiles = async () => (await readdir(join(root, 'Assets'), { recursive: true })).sort().join()
    later(async () => { for (const name of await readdir(parent)) await invoke(p, 'forget_recent', { root: join(parent, name) }) })
    await step('welcome screen: a scene export or an asset needs a project', async () => {
      await p.getByRole('button', { name: 'New project' }).waitFor({ timeout: 15000 })
      await drop(p, 'body', [['Level.scene.json', await readFile(LEGACY_SCENE)]]); await p.getByText('holds only a scene').first().waitFor({ timeout: 4000 })
      await drop(p, 'body', [['a.png', 'x']]); await p.getByText('before dropping assets').first().waitFor({ timeout: 4000 })
    })
    await step('welcome screen: a dropped project export becomes a project', async () => {
      await drop(p, 'body', [['Old.babylonproject.json', await readFile(LEGACY)]])
      await ask.getByRole('button', { name: 'Import…' }).click({ timeout: 5000 }); await pickFolder(app, parent)
      await p.getByText('Energy Ring', { exact: true }).waitFor({ timeout: 15000 }); await p.waitForTimeout(1500)
      const made = await readdir(parent); assert(made.length === 1, `made ${made}`); root = join(parent, made[0])
      if (shots) await p.screenshot({ path: join(shots, 'legacy-edit.png') })
      return made[0]
    })
    await step('plays in the editor', async () => {
      app.problems.length = 0
      await p.keyboard.press('F5'); await p.getByText('Playing', { exact: true }).waitFor({ timeout: 10000 }); await p.waitForTimeout(1500)
      if (shots) await p.screenshot({ path: join(shots, 'legacy-play.png') })
      await showPanel(p, 'Console'); await p.getByText('SunCycle started').first().waitFor({ timeout: 4000 }); await p.getByText('CameraOrbitFX active').first().waitFor({ timeout: 4000 })
      await p.keyboard.press('F5'); return checkClean(app.problems)
    })
    await step('all four template scripts run in the web build', async () => {
      const text = await build(p, 'Web'); assert(/finished/.test(text), text)
      await p.getByText('Full Babylon.js').waitFor({ timeout: 3000 })
      const { page, problems } = await browse(await invoke(p, 'preview_start', { dir: join(root, 'Builds', 'web') }), later)
      await running(page); const a = await sample(page); await page.waitForTimeout(1200); const b = await sample(page)
      if (shots) await page.screenshot({ path: join(shots, 'legacy-web.png') })
      const changed = (name, key) => assert(a[name][key] !== b[name][key], `${name}: ${key} did not change (${a[name][key]})`)
      changed('Hero Crate', 'm'); changed('Energy Ring', 'glow'); changed('Sun Directional Light', 'light'); changed('Main Camera', 'm')
      return checkClean(problems)
    })
    const isConverted = async (before, name) => {
      const added = await until('a new scene', async () => { const now = (await scenes()).filter(f => !before.includes(f)); return now.length && now })
      assert(added.length === 1 && added[0].startsWith(name), `added ${added}`)
      const doc = JSON.parse(await readFile(join(root, 'Assets/Scenes', added[0]), 'utf8'))
      assert(doc.formatVersion === 1 && doc.entities.some(e => e.name === 'Hero Crate'), 'not converted')
      await until('the scene to open', () => p.evaluate(n => document.body.innerText.includes(n), added[0].replace('.scene.json', '')))
      await p.getByText('Hero Crate', { exact: true }).waitFor({ timeout: 5000 })
      return added[0]
    }
    await step('a dropped scene export is converted and opened', async () => {
      app.problems.length = 0
      const before = await scenes(); await drop(p, 'body', [['Level Two.scene.json', await readFile(LEGACY_SCENE)]])
      const added = await isConverted(before, 'Level Two'); if (shots) await p.waitForTimeout(1200).then(() => p.screenshot({ path: join(shots, 'legacy-scene.png') }))
      return added
    })
    const choose = async file => { const [chooser] = await Promise.all([p.waitForEvent('filechooser', { timeout: 8000 }), showPanel(p, 'Import Template Export')]); await chooser.setFiles(file) }
    await step('File > Import Template Export takes a scene export', async () => { const before = await scenes(); await choose(LEGACY_SCENE); return isConverted(before, 'template-export') })
    await step('File > Import Template Export refuses other JSON', async () => {
      const before = await allFiles(); await choose(join(root, 'project.studio.json')); await p.getByText('is not a project or scene exported').first().waitFor({ timeout: 4000 })
      assert(await allFiles() === before, 'files changed')
    })
    await step('a project export dropped on an open project: Cancel copies nothing', async () => {
      const before = await allFiles(); await drop(p, 'body', [['Old.babylonproject.json', await readFile(LEGACY)]])
      await ask.getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 }); await p.waitForTimeout(500)
      assert(await allFiles() === before, 'files changed')
    })
    await step('the same, accepted, offers to save first', async () => {
      const files = await allFiles()
      await p.getByText('Hero Crate', { exact: true }).click(); const x = p.locator('input[aria-label*="osition" i]').first(); await x.fill('3'); await x.press('Enter'); await x.blur()
      const save = p.getByRole('dialog').filter({ hasText: 'Save changes?' })
      const offer = async () => { await drop(p, 'body', [['Old.babylonproject.json', await readFile(LEGACY)]]); await ask.getByRole('button', { name: 'Import…' }).click({ timeout: 5000 }); await pickFolder(app, parent); await save.waitFor({ timeout: 8000 }) }
      await offer(); await save.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(500)
      assert((await readdir(parent)).length === 1, 'imported after Cancel')
      await offer(); await save.getByRole('button', { name: "Don't save" }).click()
      const made = await until('a second project, without leftovers', async () => { const m = await readdir(parent); return m.length === 2 && !m.some(n => n.startsWith('.')) && m })
      const second = join(parent, made.find(n => join(parent, n) !== root))
      await until('the second project to open', async () => (await invoke(p, 'recent_projects')).some(r => r.root === second) && !await invoke(p, 'fs_list').then(l => l.some(f => f.name === 'Level Two.scene.json')))
      await p.getByText('Energy Ring', { exact: true }).waitFor({ timeout: 15000 }); assert(await allFiles() === files, 'the first project changed')
      return made.join(', ')
    })
    await step('no console problems after importing', () => checkClean(app.problems))
  },

  async export({ step, later, watch }) {
    const app = await openEditor(9452, { later, watch }), p = app.page
    let root
    await step('create project', async () => { root = await createProject(app, 'Export1', later) })
    let url
    await step('web build', async () => {
      const text = await build(p, 'Web'); assert(/finished/.test(text), text); await p.getByText('Lean (only').waitFor({ timeout: 3000 })
      url = await invoke(p, 'preview_start', { dir: join(root, 'Builds', 'web') })
      return (await p.locator('dd').nth(1).innerText())
    })
    await step('desktop build', async () => {
      const text = await build(p, 'Desktop'); assert(/finished/.test(text), text)
      return (await p.locator('dd').nth(1).innerText())
    })
    await step('Run Game and Open Folder', async () => {
      const out = await realpath(join(root, 'Builds/desktop')), name = (await readdir(out)).find(f => f.endsWith('.exe'))
      await p.getByRole('button', { name: 'Run Game' }).click(); const ran = await native('stop-game', ['-Path', join(out, name)])
      await p.getByRole('button', { name: 'Open Folder' }).click(); return `${ran}; Explorer ${await native('close-explorer', ['-Path', out])}`
    })
    const game = (await import('node:fs')).readdirSync(join(root, 'Builds/desktop')).find(f => f.endsWith('.exe'))
    await Promise.all([
      step('web game can be won', async () => {
        const { page, problems } = await browse(url, later); const note = await playThrough(page)
        if (shots) await page.screenshot({ path: join(shots, 'web-won.png') })
        checkClean(problems); return note
      }),
      step('desktop game can be won', async () => {
        const run = await launch(join(root, 'Builds/desktop', game), 9453); later(run.close)
        const note = await playThrough(run.page); if (shots) await run.page.screenshot({ path: join(shots, 'exe-won.png') })
        checkClean(run.problems)
        await run.page.evaluate(() => window.studioHost.quit()).catch(() => {}); await until('exit', () => run.child.exitCode === 0)
        return `${game}, ${note}`
      }),
    ])
  },

  async guard({ step, later, watch }) {
    const env = { WEBVIEW2_USER_DATA_FOLDER: join(dir, 'guard-profile') }
    let app = await openEditor(9454, { later, watch }, env), p = app.page
    let root
    const dialog = () => p.getByRole('dialog').filter({ hasText: 'Save changes?' })
    const x = () => p.locator('input[aria-label*="osition" i]').first()
    const makeDirty = async value => { await p.getByText('Hero Crate', { exact: true }).click(); await x().fill(value); await x().press('Enter'); await x().blur() }
    const saved = async () => JSON.parse(await readFile(join(root, MAIN), 'utf8')).entities.find(e => e.name === 'Hero Crate').transform.position.x
    // The same message a click on the window's X sends.
    const closeWindow = () => execFileSync('powershell', ['-NoProfile', '-Command', `if (-not (Get-Process -Id ${app.child.pid}).CloseMainWindow()) { exit 1 }`])
    await step('create project', async () => { root = await createProject(app, 'Guard1', later) })
    await step('switching projects offers to save; Cancel stays', async () => {
      await makeDirty('1.5'); await showPanel(p, 'Close Project'); await dialog().waitFor({ timeout: 5000 })
      await dialog().getByRole('button', { name: 'Cancel' }).click(); assert(await p.getByText('Hero Crate', { exact: true }).isVisible(), 'project closed anyway')
      await showPanel(p, 'Close Project'); await dialog().getByRole('button', { name: "Don't save" }).click()
      await p.getByRole('button', { name: 'New project' }).waitFor({ timeout: 6000 }); assert(await saved() === 0, 'discarded change was written')
    })
    await step('window close offers to save; Cancel keeps it open', async () => {
      await openRecent(p, root)
      await showPanel(p, 'Search'); await p.waitForTimeout(700)
      await makeDirty('2.25'); closeWindow(); await dialog().waitFor({ timeout: 5000 })
      await dialog().getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(400); assert(app.child.exitCode === null, 'the app closed')
    })
    let before
    await step('Save on close writes the scene and exits', async () => {
      before = await p.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /layout/i.test(k))))
      closeWindow(); await dialog().getByRole('button', { name: 'Save', exact: true }).click()
      await until('exit', () => app.child.exitCode !== null); assert(await saved() === 2.25, `disk has ${await saved()}`); return `exit code ${app.child.exitCode}`
    })
    await step('layout survives a restart', async () => {
      await app.close(); app = await openEditor(9454, { later, watch }, env); p = app.page
      await openRecent(p, root)
      assert(before !== '[]', 'no layout stored')
      await p.getByPlaceholder(/search|find/i).last().waitFor({ state: 'visible', timeout: 4000 })
      if (shots) await p.screenshot({ path: join(shots, 'restarted.png') })
      await invoke(p, 'forget_recent', { root })
      closeWindow(); await until('clean exit without a prompt', () => app.child.exitCode !== null)
    })
  },
}

const names = only ? only.split(',') : Object.keys(flows)
await Promise.all(names.map(n => flow(n, flows[n])))
await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(e => console.log(`left ${dir}: ${e.message}`))
process.exit(failed ? 1 : 0)
