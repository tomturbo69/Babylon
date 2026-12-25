/** Pictures of all lettering on the vehicles of thai.py, one sheet for each vehicle.   node tools/vehicles/thai-labels.mjs <folder>
 *  The browser sets the text, because Thai vowels and tone marks stack. `ink` colours the clear pixels around loose letters, `glow` also lights the label at night. */
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'

const [out = 'labels'] = process.argv.slice(2), CITY = 'กรุงเทพมหานคร'
const text = (lines, color, extra = '') => `<div class="mid" style="color:${color};${extra}">${lines.map(([t, size, css = '']) => `<div style="font-size:${size}px;${css}">${t}</div>`).join('')}</div>`
const plate = (number, back, ink) => ({ w: 192, h: 84, html: `<div class="mid" style="background:${back};color:${ink};border:3px solid ${ink};border-radius:8px;box-sizing:border-box;width:192px;height:84px"><div style="font-size:${number.length > 7 ? 38 : 45}px;line-height:44px">${number}</div><div style="font-size:19px;line-height:20px">${CITY}</div></div>` })
const YELLOW = '#f5bd16'
/** A round seal: petals round a ring with letters. */
const seal = (color, inside, words = '') => `<svg width="128" height="128" viewBox="-64 -64 128 128">${Array.from({ length: 20 }, (_, i) => `<circle cx="${Math.cos(i / 10 * Math.PI) * 55}" cy="${Math.sin(i / 10 * Math.PI) * 55}" r="8" fill="${color}"/>`).join('')}<circle r="50" fill="none" stroke="${color}" stroke-width="8"/><circle r="36" fill="none" stroke="${color}" stroke-width="3.5"/>${inside}<text y="29" text-anchor="middle" font-size="13" font-weight="700" fill="${color}">${words}</text></svg>`
const shield = c => `<svg width="110" height="128" viewBox="0 0 110 128"><path d="M55 3 L68 20 L103 24 C104 74 88 106 55 125 C22 106 6 74 7 24 L42 20 Z" fill="none" stroke="${c}" stroke-width="7"/><circle cx="55" cy="62" r="25" fill="none" stroke="${c}" stroke-width="6"/>${Array.from({ length: 8 }, (_, i) => `<path d="M55 62 L${55 + Math.cos(i * Math.PI / 4) * 22} ${62 + Math.sin(i * Math.PI / 4) * 22}" stroke="${c}" stroke-width="5"/>`).join('')}</svg>`
const box = (w, h, back, ink, inner, css = '') => `<div class="mid" style="width:${w}px;height:${h}px;background:${back};color:${ink};${css}">${inner}</div>`
const led = (w, h, t, size, color) => ({ w, h, glow: true, html: box(w, h, '#0b0606', color, `<div style="font-size:${size}px;text-shadow:0 0 5px ${color}">${t}</div>`) })
const taxi = (door, number) => ({
  plate: plate(number, YELLOW, '#17130a'),
  door: { w: 400, h: 190, ink: '#ffffff', html: text(door, '#fff') },
  roof: { w: 384, h: 72, glow: true, html: box(384, 72, '#f6f4ec', '#d21a1f', '<div style="font-family:Georgia,serif;font-size:54px;font-weight:700;letter-spacing:1px">TAXI-METER</div>') },
  vacant: led(128, 64, 'ว่าง', 44, '#ff2a1c'),
})
const SHEETS = {
  Altis: { plate: plate('3ขก 8214', '#eceae2', '#15161a') },
  ThaiTaxi: { ...taxi([['สหกรณ์แท็กซี่สีลม จำกัด', 34], ['ทฉ 2746', 42], ['ร้องเรียนแท็กซี่ โทร. 1584', 31]], 'ทฉ 2746'), seal: { w: 128, h: 128, ink: '#ffffff', html: seal('#fff', '<text y="12" text-anchor="middle" font-size="42" font-weight="700" fill="#fff">ท</text>', 'TAXI') } },
  ThaiTaxiDuo: { ...taxi([['แท็กซี่บุคคล', 62], ['มร 9358', 46], ['โทร. 1584', 34]], 'มร 9358') },
  ThaiPolice: {
    plate: plate('โล่ 06182', '#eceae2', '#7a1220'),
    police: { w: 320, h: 84, ink: '#1a1d22', html: text([['POLICE', 74, 'letter-spacing:3px']], '#1a1d22', 'font-family:Arial,sans-serif;') },
    thai: { w: 320, h: 100, ink: '#1a1d22', html: text([['ตำรวจ', 78]], '#1a1d22') },
    station: { w: 512, h: 56, ink: '#f4f2ea', html: text([['ตำรวจนครบาล กรุงเทพ', 40]], '#f4f2ea') },
    shield: { w: 110, h: 128, ink: '#e9e4d4', html: shield('#e9e4d4') },
  },
  ThaiPickup: { plate: plate('1ฒท 5067', '#eceae2', '#12603a') },
  ThaiSuv: { plate: plate('4กฬ 731', '#eceae2', '#15161a') },
  TukTuk: {
    plate: plate('สก 1244', YELLOW, '#17130a'),
    taxi: { w: 192, h: 64, glow: true, html: box(192, 64, '#fff3c4', '#c4161c', '<div style="font-family:Arial;font-size:52px">TAXI</div>') },
    oval: { w: 192, h: 72, ink: '#f7d238', html: `<svg width="192" height="72"><ellipse cx="96" cy="36" rx="93" ry="34" fill="#f7d238" stroke="#b8231b" stroke-width="4"/><text x="96" y="51" text-anchor="middle" font-size="42" font-weight="700" fill="#173a8c">สก-1244</text></svg>` },
    roof: { w: 400, h: 84, ink: '#ffffff', html: text([['ตุ๊กตุ๊ก สีลม ✦ บางรัก', 42], ['BANGKOK', 26, 'letter-spacing:9px;font-family:Arial']], '#fff') },
    scroll: { w: 512, h: 64, ink: '#ffd95a', html: `<svg width="512" height="64" fill="none" stroke="#ffd95a" stroke-width="5">${Array.from({ length: 8 }, (_, i) => `<path transform="translate(${i * 64} 0)" d="M2 32 C10 6 40 4 44 24 C47 40 26 44 24 31 M62 32 C54 58 24 60 20 40"/><circle cx="${i * 64 + 32}" cy="32" r="3" fill="#ff5a4a" stroke="none"/>`).join('')}</svg>` },
  },
  WinBike: { plate: plate('1กด 3981', YELLOW, '#17130a'), stripe: { w: 320, h: 64, ink: '#ffffff', html: `<svg width="320" height="64"><path d="M4 52 L150 22 L316 6 L300 16 L160 36 L30 58 Z" fill="#fff"/><path d="M60 58 L190 38 L300 26 L286 34 L196 48 L84 62 Z" fill="#e8872a"/></svg>` } },
  DeliveryBike: {
    plate: plate('5ขย 2290', '#eceae2', '#15161a'),
    logo: { w: 288, h: 224, ink: '#ffffff', html: `<div class="mid" style="color:#fff"><svg width="120" height="112" viewBox="0 0 120 112" fill="none" stroke="#fff" stroke-width="8"><path d="M24 34 C24 -6 96 -6 96 34"/><rect x="22" y="34" width="76" height="20" rx="6"/><rect x="22" y="58" width="76" height="20" rx="6"/><rect x="22" y="82" width="76" height="22" rx="7"/></svg><div style="font-size:62px;line-height:68px">ปิ่นโต</div><div style="font:700 25px Arial;letter-spacing:5px">PINTO GO</div></div>` },
  },
  CityBus: {
    plate: plate('11-8 2076', '#eceae2', '#15161a'),
    route: { w: 160, h: 128, glow: true, html: box(160, 128, '#101114', '#fff', '<div style="font:700 112px Arial;line-height:128px">76</div>') },
    front: { w: 512, h: 88, html: box(512, 88, '#1a4fae', '#fff', '<div style="font-size:38px;line-height:44px">สาทร - สีลม - ประตูน้ำ</div><div style="font:700 22px Arial;color:#ffe45a">SATHON - SILOM - PRATUNAM</div>') },
    side: { w: 512, h: 72, html: box(512, 72, '#f6f2e4', '#b31217', '<div style="font-size:34px;line-height:38px"><b style="font-family:Arial;font-size:40px">76</b> &nbsp;สาทร - สีลม - ประตูน้ำ</div><div style="font-size:16px;line-height:20px;color:#234">รถโดยสารธรรมดา &nbsp; ORDINARY BUS</div>') },
    number: { w: 192, h: 48, ink: '#b31217', html: text([['8-67014', 40, 'font-family:Arial']], '#b31217') },
    cream: { w: 192, h: 48, ink: '#fff6d8', html: text([['8-67014', 40, 'font-family:Arial']], '#fff6d8') },
    door: { w: 128, h: 48, ink: '#fff6d8', html: text([['ทางขึ้น-ลง', 25]], '#fff6d8') },
  },
  TrainHead: train(true), TrainMid: train(false),
}
function train(head) {
  const stops = ['สนามกีฬา', 'สยาม', 'ราชดำริ', 'ศาลาแดง', 'ช่องนนทรี', 'เซนต์หลุยส์', 'สุรศักดิ์', 'สะพานตากสิน']
  return {
    ...(head && { dest: { ...led(320, 48, '<span style="letter-spacing:2px">02 &nbsp; ศาลาแดง &nbsp; SALA DAENG</span>', 17, '#ffb02a') } }),
    number: { w: 128, h: 40, ink: '#12419c', html: text([[head ? '1107' : '2107', 34, 'font-family:Arial']], '#12419c') },
    map: { w: 512, h: 56, html: `<svg width="512" height="56"><rect width="512" height="56" fill="#f2f4f5"/><path d="M24 17 H488" stroke="#0a7f5c" stroke-width="7"/>${stops.map((s, i) => `<circle cx="${24 + i * 66.3}" cy="17" r="7" fill="#fff" stroke="#0a7f5c" stroke-width="4"/><text x="${Math.min(478, Math.max(32, 24 + i * 66.3))}" y="45" text-anchor="middle" font-size="13.5" font-weight="700" fill="#223">${s}</text>`).join('')}</svg>` },
    sticker: { w: 96, h: 48, html: box(96, 48, '#f3c21b', '#1a1a1a', '<div style="font-size:15px;line-height:19px">ระวังช่องว่าง</div><div style="font:700 12px Arial">MIND THE GAP</div>') },
  }
}
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage({ deviceScaleFactor: 1 })
for (const [name, items] of Object.entries(SHEETS)) {
  // Shelves of a sheet whose sides are powers of two.
  const list = Object.entries(items).sort((a, b) => b[1].h - a[1].h), area = list.reduce((s, [, i]) => s + (i.w + 4) * (i.h + 4), 0), W = Math.max(256, 2 ** Math.ceil(Math.log2(Math.max(...list.map(([, i]) => i.w + 4), Math.sqrt(area)))))
  let x = 0, y = 0, shelf = 0; const at = {}
  for (const [id, i] of list) { if (x + i.w + 4 > W) { x = 0; y += shelf; shelf = 0 } at[id] = [x + 2, y + 2]; x += i.w + 4; shelf = Math.max(shelf, i.h + 4) }
  const H = 2 ** Math.ceil(Math.log2(y + shelf)), sheet = lit => `<style>*{margin:0;padding:0}body{width:${W}px;height:${H}px;font-family:'Leelawadee UI',Leelawadee,Tahoma,sans-serif;font-weight:700;${lit ? 'background:#000' : ''}}.mid{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;white-space:nowrap;text-align:center}</style>${list.filter(([, i]) => !lit || i.glow).map(([id, i]) => `<div style="position:absolute;left:${at[id][0]}px;top:${at[id][1]}px;width:${i.w}px;height:${i.h}px;overflow:hidden">${i.html}</div>`).join('')}`
  await page.setViewportSize({ width: W, height: H })
  await page.setContent(sheet(false)); await page.screenshot({ path: `${out}/${name}.png`, omitBackground: true })
  if (list.some(([, i]) => i.glow)) { await page.setContent(sheet(true)); await page.screenshot({ path: `${out}/${name}_glow.png` }) }
  writeFileSync(`${out}/${name}.json`, JSON.stringify(Object.fromEntries(list.map(([id, i]) => [id, { uv: [at[id][0] / W, 1 - (at[id][1] + i.h) / H, (at[id][0] + i.w) / W, 1 - at[id][1] / H], ink: i.ink ?? null }]))))
  console.log(name, W, H)
}
await browser.close()
