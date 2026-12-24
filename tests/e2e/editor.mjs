// End-to-end check of the real editor. Usage: node tests/e2e/editor.mjs <editor.exe> [screenshot dir]
// Works in a temporary project folder and removes its entry from the recent list.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './harness.mjs'

const [exe, shots] = process.argv.slice(2)
const dir = await mkdtemp(join(tmpdir(), 'studio-e2e-'))
const root = join(dir, 'E2E')
const app = await launch(exe, 9412)
const p = app.page
let failed = 0
const shot = name => shots ? p.screenshot({ path: join(shots, `${name}.png`) }) : null
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message.split('\n').slice(0, 4).join(' | ')}`); await shot(`fail-${failed}`) }
}
const until = async (what, probe, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) { const v = await probe(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await p.waitForTimeout(100) }
}
const scene = async () => JSON.parse(await readFile(join(root, 'Assets/Scenes/Main.scene.json'), 'utf8'))
const openByName = async (name) => { await p.keyboard.press('Control+p'); await p.keyboard.type(name, { delay: 5 }); await p.waitForTimeout(250); await p.keyboard.press('Enter') }
const editor = () => p.locator('.cm-content:visible').first()

try {
  await step('create project', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('E2E'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 }); await p.waitForTimeout(1500)
  })
  await step('edit transform, undo, redo, save to disk', async () => {
    await p.getByText('Hero Crate', { exact: true }).click()
    const x = p.locator('input[aria-label*="osition" i]').first(); await x.waitFor({ timeout: 4000 })
    const before = await x.inputValue()
    await x.fill('2.5'); await x.press('Enter'); await x.blur()
    await p.keyboard.press('Control+z'); await until('undo', async () => await x.inputValue() === before)
    await p.keyboard.press('Control+y'); await until('redo', async () => await x.inputValue() === '2.5')
    await p.keyboard.press('Control+s')
    await until('save', async () => (await scene()).entities.find(e => e.name === 'Hero Crate').transform.position.x === 2.5)
    return `${before} -> 2.5`
  })
  await shot('selected')
  await step('script opens with syntax highlighting', async () => {
    await openByName('SpinFloat.ts'); await editor().waitFor({ timeout: 5000 })
    await until('highlighted tokens', async () => await editor().locator('span[class]').count() > 20)
  })
  await step('language server reports a type error', async () => {
    await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\nconst broken: number = "text"\n')
    await until('diagnostic', async () => (await p.locator('.cm-lintRange-error:visible').count()) > 0, 15000)
  })
  await step('completion of engine types', async () => {
    await p.keyboard.type('Math.fl', { delay: 60 })
    await until('completion list', async () => (await p.locator('.cm-tooltip-autocomplete').innerText().catch(() => '')).includes('floor'), 8000)
    await shot('completion'); await p.keyboard.press('Escape')
  })
  await step('undo in the editor clears the error', async () => {
    for (let i = 0; i < 12 && (await editor().innerText()).match(/broken|Math\.f/); i++) await p.keyboard.press('Control+z')
    await until('clean', async () => await p.locator('.cm-lintRange-error:visible').count() === 0, 10000)
    await p.keyboard.press('Control+s')
  })
  await step('GPU shader error is reported on its line', async () => {
    await openByName('Hologram.pbr.glsl'); await p.waitForTimeout(800)
    const path = join(root, 'Assets/Shaders/Hologram.pbr.glsl'); const good = await readFile(path, 'utf8')
    const bad = good.replace(/(void surface\([^)]*\)\s*\{)/, '$1 s.albedo = undefinedThing;')
    if (bad === good) throw new Error('no surface function to break')
    await writeFile(path, bad) // changed outside the editor: must hot reload too
    await until('reload from disk', async () => (await editor().innerText()).includes('undefinedThing'))
    await until('shader diagnostic', async () => await p.locator('.cm-lintRange-error:visible').count() > 0, 10000); await shot('shader-error')
    await writeFile(path, good)
    await until('fixed', async () => await p.locator('.cm-lintRange-error:visible').count() === 0, 10000)
  })
  const beforePlay = JSON.stringify(await scene())
  await step('play mode runs scripts and physics', async () => {
    app.problems.length = 0
    await p.keyboard.press('F5'); await p.waitForTimeout(3500); await shot('play-1')
    await p.locator('canvas:visible').first().click({ position: { x: 300, y: 300 } })
    await p.keyboard.down('KeyW'); await p.waitForTimeout(1200); await p.keyboard.up('KeyW'); await shot('play-2')
    if (app.problems.length) throw new Error(app.problems.join(' | '))
  })
  await step('stop leaves the scene untouched', async () => {
    await p.keyboard.press('F5'); await p.waitForTimeout(1200); await shot('stopped')
    await p.keyboard.press('Control+s'); await p.waitForTimeout(400)
    if (JSON.stringify(await scene()) !== beforePlay) throw new Error('scene changed during play')
  })
  console.log(app.problems.length ? `console problems:\n${app.problems.join('\n')}` : 'no console problems')
} finally {
  await p.evaluate(r => window.__TAURI_INTERNALS__.invoke('forget_recent', { root: r }), root).catch(() => {})
  await app.close(); await new Promise(r => setTimeout(r, 500)); await rm(dir, { recursive: true, force: true }).catch(e => console.log(`left ${dir}: ${e.message}`))
}
process.exit(failed ? 1 : 0)
