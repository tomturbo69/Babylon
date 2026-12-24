// Launches the real Tauri app and attaches to its webview over CDP (Windows / WebView2).
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chromium } from 'playwright-core'

/**
 * Runs a copy with its own browser profile, so several instances can run and the original can be rebuilt meanwhile. Use a unique port.
 * STUDIO_E2E_IN_PLACE=1 runs the exe where it is: an installed app finds its resources next to itself.
 */
export async function launch(original, port, env = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'studio-run-'))
  const exe = process.env.STUDIO_E2E_IN_PLACE ? original : join(temp, basename(original))
  if (exe !== original) await copyFile(original, exe)
  const child = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(temp, 'profile'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d }); child.stderr.on('data', d => { output += d })
  let browser
  for (let i = 0; i < 60 && !browser; i++) {
    if (child.exitCode !== null) throw new Error(`${exe} exited with ${child.exitCode}: ${output}`)
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
    if (!browser) await new Promise(r => setTimeout(r, 250))
  }
  if (!browser) { child.kill(); throw new Error('webview did not open its debugging port') }
  let page
  for (let i = 0; i < 40 && !(page = browser.contexts()[0]?.pages()[0]); i++) await new Promise(r => setTimeout(r, 100))
  const problems = []
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()} @ ${m.location().url}:${m.location().lineNumber}`) })
  page.on('pageerror', e => problems.push(`pageerror: ${e.stack ?? e.message}`))
  page.on('response', r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`) })
  return { child, browser, page, problems, output: () => output, close: async () => {
    await browser.close().catch(() => {}); child.kill()
    await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(e => console.log(`left ${temp}: ${e.message}`))
  } }
}
