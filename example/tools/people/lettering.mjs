// node lettering.mjs <out folder> <texts.json>   Draws lettering through Edge, because Thai needs a real text shaper. texts: { name: { html, w, h } }, transparent PNG.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const [out, list] = process.argv.slice(2), texts = JSON.parse(readFileSync(list, 'utf8'))
const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage()
for (const [name, { html, w, h }] of Object.entries(texts)) {
  await page.setViewportSize({ width: w, height: h })
  await page.setContent(`<style>*{margin:0}body{width:${w}px;height:${h}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:'Leelawadee UI',Leelawadee,Tahoma,sans-serif}</style>${html}`)
  await page.screenshot({ path: `${out}/${name}.png`, omitBackground: true })
}
await browser.close()
