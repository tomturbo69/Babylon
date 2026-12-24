// End-to-end check of the code editor in the real app. Usage: node tests/e2e/code.mjs <editor.exe> [screenshot dir] [port]
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './harness.mjs'

const [exe, shots, port = 9420] = process.argv.slice(2)
const dir = await mkdtemp(join(tmpdir(), 'studio-code-'))
const root = join(dir, 'E2E')
const app = await launch(exe, Number(port))
const p = app.page
let failed = 0
const shot = name => shots ? p.screenshot({ path: join(shots, `code-${name}.png`) }) : null
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message.split('\n').slice(0, 4).join(' | ')}`); await shot(`fail-${failed}`); await p.keyboard.press('Escape') }
}
const until = async (what, probe, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) { const v = await probe(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await p.waitForTimeout(80) }
}
const file = name => join(root, 'Assets/Scripts', name)
const disk = name => readFile(file(name), 'utf8')
const editor = () => p.locator('.cm-content:visible').first()
const text = () => editor().innerText()
const header = title => p.locator(`[title="${title}"]:visible`)
const ready = () => until('language server', () => p.locator('button:visible', { hasText: /^TypeScript$/ }).count(), 15000)
async function open(name) {
  await p.keyboard.press('Control+p'); await p.keyboard.type(name, { delay: 5 }); await p.waitForTimeout(250); await p.keyboard.press('Enter')
  await header(`Assets/Scripts/${name}`).first().waitFor({ timeout: 5000 }); await editor().waitFor(); await p.waitForTimeout(200)
}
/** Screen position of the middle of `word` on the first line containing `line`. */
async function at(line, word) {
  const point = await editor().evaluate((el, [line, word]) => {
    const row = [...el.querySelectorAll('.cm-line')].find(l => l.textContent.includes(line))
    if (!row) return null
    let start = row.textContent.indexOf(line) + line.indexOf(word), end = start + word.length
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT), range = document.createRange()
    let seen = 0, begun = false
    for (let n; (n = walker.nextNode());) {
      if (!begun && start < seen + n.length) { range.setStart(n, start - seen); begun = true }
      if (begun && end <= seen + n.length) { range.setEnd(n, end - seen); break }
      seen += n.length
    }
    const r = range.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, [line, word])
  if (!point) throw new Error(`line not visible: ${line}`)
  return point
}
const click = async (line, word) => { const c = await at(line, word); await p.mouse.click(c.x, c.y) }
const modified = () => p.getByText('modified', { exact: true }).locator('visible=true').count()
const undoAll = async () => { for (let i = 0; i < 30 && await modified(); i++) { await p.keyboard.press('Control+z'); await p.waitForTimeout(30) } if (await modified()) throw new Error('undo did not restore the saved text') }
/** Popups must be fully inside the window and really on top. */
async function unclipped(selector) {
  await until(selector, () => p.locator(selector).count())
  await p.waitForTimeout(150)
  const bad = await p.locator(selector).last().evaluate(el => {
    const r = el.getBoundingClientRect()
    if (r.height < 10 || r.top < 0 || r.left < 0 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1) return `box ${JSON.stringify(r)}`
    for (const [x, y] of [[r.left + 4, r.top + 4], [r.right - 4, r.bottom - 4]]) { const hit = document.elementFromPoint(x, y); if (!el.contains(hit)) return `covered at ${x},${y} by ${hit?.className}` }
    return ''
  })
  if (bad) throw new Error(`${selector} clipped: ${bad}`)
}
const tscPid = () => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${app.child.pid}" | Where-Object Name -like 'tsc*' | Select-Object -ExpandProperty ProcessId`], { encoding: 'utf8', windowsHide: true })
  return Number(out.trim().split(/\s+/)[0]) || 0
}

try {
  await step('create project and open scripts', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('E2E'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 })
    await open('Pickup.ts'); await ready()
  })
  await step('completion popup is not clipped at the panel bottom', async () => {
    await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\n\n\n\nMath.', { delay: 40 })
    await unclipped('.cm-tooltip-autocomplete'); await shot('completion')
    if (await p.locator('.cm-tooltip-autocomplete li').count() < 8) throw new Error('too few options')
    await p.keyboard.press('Escape')
    await undoAll()
  })
  await step('hover shows type and docs', async () => {
    await p.keyboard.press('Control+Home')
    const c = await at('this.node.rotate(', 'rotate'); await p.mouse.move(c.x - 40, c.y); await p.mouse.move(c.x, c.y, { steps: 4 })
    await until('hover', async () => (await p.locator('.cm-tooltip-hover').allInnerTexts()).join().includes('rotate('))
    await unclipped('.cm-tooltip-hover'); await shot('hover'); await p.mouse.move(5, 5)
  })
  await step('signature help', async () => {
    await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\nemit(', { delay: 40 })
    await until('signature', async () => (await p.locator('.cm-tooltip').allInnerTexts()).join().includes('payload'))
    await unclipped('.cm-tooltip'); await shot('signature'); await p.keyboard.press('Escape')
    await undoAll()
  })
  await step('F12 into another script', async () => {
    await p.keyboard.press('Control+Home'); await click("emit('pickup'", 'emit'); await p.keyboard.press('F12')
    await header('Assets/Scripts/events.ts').first().waitFor({ timeout: 6000 })
    await until('cursor on emit', async () => (await p.getByText(/^Ln \d+, Col \d+$/).locator('visible=true').first().innerText()).startsWith('Ln 18,'))
  })
  await step('Ctrl+click into babylon.d.ts, read only', async () => {
    await open('Pickup.ts'); await p.keyboard.down('Control'); await click('Vector3.UpReadOnly', 'UpReadOnly'); await p.keyboard.up('Control')
    await until('declaration', async () => await p.getByText('read only').locator('visible=true').count(), 15000)
    await until('position', async () => (await text()).includes('UpReadOnly'), 8000); await shot('declaration')
    const before = await text(); await p.keyboard.type('x'); if (await text() !== before) throw new Error('declaration is editable')
  })
  await step('find references across files', async () => {
    await open('events.ts'); await click('export function emit', 'emit'); await p.keyboard.press('Shift+F12')
    await until('references', async () => { const t = await p.locator('body').innerText(); return t.includes('References to emit') && t.includes('PlayerController.ts') })
    await shot('references')
  })
  await step('rename across open and closed files', async () => {
    await open('events.ts'); await click('export function emit', 'emit'); await p.keyboard.press('F2')
    const input = p.locator('dialog input'); await input.waitFor({ timeout: 5000 })
    await input.fill('not valid'); await input.press('Enter')
    if (!await p.getByText('Not a valid identifier').isVisible()) throw new Error('bad name accepted')
    await input.fill('broadcast'); await input.press('Enter')
    await until('open file edited', async () => (await text()).includes('export function broadcast'))
    await until('closed file written', async () => (await disk('PlayerController.ts')).includes("import { broadcast } from './events'"))
    if ((await disk('Pickup.ts')).includes('broadcast')) throw new Error('open file was written to disk')
    await p.keyboard.press('Control+Shift+s')
    await until('saved', async () => (await disk('Pickup.ts')).includes("broadcast('pickup'") && (await disk('events.ts')).includes('function broadcast'))
  })
  await step('format', async () => {
    await open('Pickup.ts'); await editor().click(); await p.keyboard.press('Control+End')
    await p.keyboard.insertText('\nexport   const  spaced={a:1,b :2}\n'); await p.getByRole('button', { name: 'Format' }).locator('visible=true').click()
    await until('formatted', async () => /export const spaced = \{ a: 1, b: 2 \}/.test(await text()))
    await p.keyboard.press('Control+s')
    await until('saved', async () => (await disk('Pickup.ts')).includes('spaced = {'))
  })
  await step('find in files opens at the match', async () => {
    await p.getByText('Search', { exact: true }).last().click()
    await p.getByPlaceholder('Search in all files').fill('collectorTag')
    const hit = p.locator('button', { hasText: 'hasTag(this.collectorTag)' }); await hit.waitFor({ timeout: 6000 })
    await open('events.ts'); await hit.click()
    await until('right file', () => header('Assets/Scripts/Pickup.ts').count())
    await until('cursor', async () => await editor().evaluate(el => el.querySelector('.cm-activeLine')?.textContent.includes('hasTag(this.collectorTag)')))
  })
  await step('Problems panel jumps to an error in a closed file', async () => {
    await writeFile(file('Broken.ts'), 'export const fine = 1\n\nexport const bad: number = "x"\n')
    await p.waitForTimeout(700); await p.getByText('Problems', { exact: true }).last().click()
    await p.getByRole('button', { name: 'Check all files' }).click()
    const row = p.locator('button', { hasText: "Type 'string' is not assignable to type 'number'" }); await row.waitFor({ timeout: 10000 }); await shot('problems'); await row.first().click()
    await header('Assets/Scripts/Broken.ts').first().waitFor({ timeout: 5000 })
    await until('cursor on line 3', async () => (await p.getByText(/^Ln \d+, Col \d+$/).locator('visible=true').first().innerText()).startsWith('Ln 3,'))
    await writeFile(file('Broken.ts'), 'export const fine = 1\n'); await until('problem gone', async () => await row.count() === 0)
  })
  for (const [choice, expected] of [['Use version on disk', 'theirs'], ['Keep mine', 'mine']]) await step(`conflict banner: ${choice}`, async () => {
    await open('Broken.ts'); await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('// mine')
    await writeFile(file('Broken.ts'), `export const fine = 2 // ${expected}\n// theirs\n`)
    const button = p.getByRole('button', { name: choice }); await button.waitFor({ timeout: 6000 }); await shot('conflict'); await button.click()
    await until('banner gone', async () => await button.count() === 0)
    await until('content', async () => (await text()).includes(`// ${expected}`) && (await disk('Broken.ts')).includes(`// ${expected}`))
  })
  await step('deleted-file banner restores the file', async () => {
    await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\n// precious'); await unlink(file('Broken.ts'))
    const save = p.getByRole('button', { name: 'Save it again' }); await save.waitFor({ timeout: 6000 }); await shot('deleted'); await save.click()
    await until('file back', async () => (await disk('Broken.ts').catch(() => '')).includes('// precious'))
    await until('banner gone', async () => await save.count() === 0)
  })
  await step('language server restarts after a crash', async () => {
    const pid = tscPid(); if (!pid) throw new Error('tsc child not found')
    process.kill(pid)
    const next = await until('new server', () => { const n = tscPid(); return n !== pid && n }, 12000); await ready()
    await editor().click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\nconst again: number = "x"')
    await until('diagnostics again', () => p.locator('.cm-lintRange-error:visible').count(), 10000)
    return `${pid} -> ${next}`
  })
  await step('popup in a floating panel is not clipped', async () => {
    const tab = p.locator('.dv-tab', { hasText: 'Broken.ts' }).first(), box = await tab.boundingBox()
    await p.keyboard.down('Shift'); await p.mouse.move(box.x + 20, box.y + 10); await p.mouse.down(); await p.mouse.move(700, 420, { steps: 12 }); await p.mouse.up(); await p.keyboard.up('Shift')
    await until('floating', () => p.locator('.dv-resize-container').count(), 4000)
    const content = p.locator('.cm-content:visible', { hasText: 'precious' }); await content.click(); await p.keyboard.press('Control+End'); await p.keyboard.type('\nMath.', { delay: 40 })
    await unclipped('.cm-tooltip-autocomplete'); await shot('floating')
  })
  const known = /ERR_CONNECTION|language server/i
  const other = app.problems.filter(x => !known.test(x))
  console.log(other.length ? `console problems:\n${other.join('\n')}` : 'no console problems')
} finally {
  await p.evaluate(r => window.__TAURI_INTERNALS__.invoke('forget_recent', { root: r }), root).catch(() => {})
  await app.close(); await new Promise(r => setTimeout(r, 500)); await rm(dir, { recursive: true, force: true }).catch(e => console.log(`left ${dir}: ${e.message}`))
}
process.exit(failed ? 1 : 0)
