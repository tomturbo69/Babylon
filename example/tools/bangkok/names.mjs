// Names of stations and streets, 4 by 16 cells. Usage: node names.mjs <folder with the fonts> <names.json from scene.py> <Names.jpg>
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
const [, , fonts, list, out] = process.argv, names = JSON.parse(readFileSync(list, 'utf8'))
const faces = readdirSync(fonts).filter(f => /Kanit/.test(f)).map(f => `@font-face{font-family:'${f.includes('Bold') ? 'KB' : 'KM'}';src:url(data:font/ttf;base64,${readFileSync(resolve(fonts, f)).toString('base64')})}`).join('')
const cell = (n, i) => {
  const at = `left:${i % 4 * 512}px;top:${Math.floor(i / 4) * 128}px`
  if (!n) return ''
  if (n.kind === 'station') return `<div style="${at};background:#f4f5f3;color:#12352a;border-bottom:16px solid #0f7a4f"><b style="font:58px KB" data-fit=370>${n.thai}</b><i style="font:30px KM" data-fit=370>${n.name}</i><u>${n.code}</u></div>`
  if (n.kind === 'info') return `<div style="${at};background:${n.back};color:#fff"><b style="font:54px KB" data-fit=470>${n.thai}</b><i style="font:30px KM" data-fit=470>${n.name}</i></div>`
  return `<div style="${at};background:#17408f;color:#fff;box-shadow:inset 0 0 0 6px #17408f,inset 0 0 0 10px #fff"><b style="font:56px KB" data-fit=450>${n.thai}</b><i style="font:30px KM" data-fit=450>${n.name}</i></div>`
}
const html = `<style>${faces}*{margin:0;box-sizing:border-box}body{width:2048px;height:2048px;position:relative;background:#333}div{position:absolute;width:512px;height:128px;display:flex;flex-direction:column;align-items:center;justify-content:center;white-space:nowrap;overflow:hidden}div b,div i{font-style:normal;font-weight:400;line-height:1.14!important}u{position:absolute;left:14px;top:26px;width:62px;height:62px;border-radius:50%;background:#0f7a4f;color:#fff;font:34px/62px KB;text-align:center;text-decoration:none}</style>${names.map(cell).join('')}`
const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage({ viewport: { width: 2048, height: 2048 } })
await page.setContent(html); await page.evaluate(async () => { await document.fonts.ready; for (const e of document.querySelectorAll('[data-fit]')) { e.style.width = 'max-content'; const s = parseFloat(getComputedStyle(e).fontSize), w = e.getBoundingClientRect().width, m = +e.dataset.fit; if (w > m) e.style.fontSize = `${s * m / w}px` } })
await page.screenshot({ path: out, type: 'jpeg', quality: 90 }); await browser.close()
