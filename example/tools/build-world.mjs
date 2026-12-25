// Generates models, materials, prefabs and the city scene. Run: node tools/build-world.mjs   (Node 24+, no packages)
// Overwrites Assets/Scenes/City.scene.json, so hand edits to that scene belong in here, or stop running this.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AIRFIELD, BLOCKS, CURB, FLOODS, HALF, LAND, PIER_LAMPS, PLACES, SEA, blockCenter, blockKind, roadLine } from '../Assets/Scripts/lib/layout.ts'
import { SPECS } from '../Assets/Scripts/lib/vehicles.ts'
import { Shape, writeGlb } from './glb.mjs'
import { writeModels } from './models.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const write = (path, value) => { mkdirSync(ROOT + path.slice(0, path.lastIndexOf('/')), { recursive: true }); writeFileSync(ROOT + path, JSON.stringify(value, null, 2) + '\n') }
let seed = 20261
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
const range = (a, b) => a + random() * (b - a)
const pick = list => list[Math.floor(random() * list.length)]

writeModels(`${ROOT}Assets/Models`)

// --- Materials ----------------------------------------------------------------------------------------------------------
const base = { color: '#ffffff', emissive: '#000000', metallic: 0, roughness: 0.85, clearCoat: 0, alpha: 1 }
const material = (name, def) => { write(`Assets/Materials/${name}.mat.json`, { ...base, ...def }); return `Assets/Materials/${name}.mat.json` }
const shaded = (name, shader, shaderParams) => material(name, { shader: `Assets/Shaders/${shader}.pbr.glsl`, shaderParams })
const scan = name => `Assets/Textures/${name}.jpg`
const facade = (name, p) => shaded(`Building_${name}`, 'Building', { plasterColor: scan('Plaster_c'), plasterDetail: scan('Plaster_n'), ...p })
const block = (name, yard, p) => shaded(`Block_${name}`, 'Block', { walkColor: scan('Sidewalk_c'), walkDetail: scan('Sidewalk_n'), yardColor: scan(`${yard}_c`), yardDetail: scan(`${yard}_n`), ...p })
const M = {
  street: shaded('Street', 'Street', { asphaltColor: scan('Asphalt_c'), asphaltDetail: scan('Asphalt_n'), sandColor: scan('Sand_c'), sandDetail: scan('Sand_n'), wet: 0.12 }),
  sea: shaded('Sea', 'Sea', {}), sky: shaded('Sky', 'Sky', { dayPhoto: scan('SkyDay'), duskPhoto: scan('SkyDusk'), latePhoto: scan('SkyLate') }),
  house: shaded('Building_House', 'House', { plasterColor: scan('Plaster_c'), plasterDetail: scan('Plaster_n') }),
  concrete: block('Concrete', 'Sidewalk', { tint: '#ffffff', yardSize: 4 }),
  grass: block('Grass', 'Grass', { tint: '#b2c78e', yardSize: 1.7, organic: 1 }),
  suburb: block('Suburb', 'Grass', { tint: '#b2c78e', yardSize: 1.7, organic: 1, homes: 1 }),
  lawn: shaded('Block_Lawn', 'Lawn', { yardColor: scan('Grass_c'), tint: '#b2c78e' }), fountain: shaded('Block_Fountain', 'Fountain', {}), pool: shaded('Block_Pool', 'Fountain', { still: 1 }),
  asphalt: block('Asphalt', 'AsphaltFresh', { tint: '#ffffff', yardSize: 3, freight: 1 }),
  towers: [
    facade('Azure', { wall: '#aeb9c4', trim: '#5b6570', glass: '#6f9dc0', bay: 2.4, storey: 3.6, fill: 0.92, shops: true, mirror: true }),
    facade('Onyx', { wall: '#3a3f47', trim: '#23262b', glass: '#6b7784', bay: 2.2, storey: 3.6, fill: 0.86, shops: true, mirror: true }),
    facade('Ivory', { wall: '#d8d2c4', trim: '#8a8478', glass: '#2c4152', bay: 2.8, storey: 3.5, fill: 0.62, shops: true }),
    facade('Teal', { wall: '#d9e2de', trim: '#4d6664', glass: '#86b0aa', bay: 2.6, storey: 3.6, fill: 0.9, shops: true, mirror: true }),
    facade('Bronze', { wall: '#5a4433', trim: '#33271f', glass: '#cda677', bay: 2.4, storey: 3.6, fill: 0.9, shops: true, mirror: true }),
  ],
  mid: [
    facade('Brick', { wall: '#9c5540', trim: '#4a3a33', glass: '#26313c', bay: 3.1, storey: 3.5, fill: 0.46, shops: true, bricks: true }),
    facade('Sand', { wall: '#d3b68c', trim: '#6f5c47', glass: '#2a3946', bay: 3.4, storey: 3.5, fill: 0.5, shops: true }),
    facade('Slate', { wall: '#7e8a94', trim: '#3f474f', glass: '#22313d', bay: 3.0, storey: 3.5, fill: 0.58, shops: true }),
  ],
  deco: [
    facade('Pink', { wall: '#f0a8b8', trim: '#c65d7f', glass: '#2b4a5a', bay: 3.6, storey: 3.4, fill: 0.6, shops: true }),
    facade('Mint', { wall: '#a5dccb', trim: '#3f8f86', glass: '#264553', bay: 3.6, storey: 3.4, fill: 0.6, shops: true }),
    facade('Lemon', { wall: '#f3dd9c', trim: '#c08a3e', glass: '#2b4450', bay: 3.6, storey: 3.4, fill: 0.6, shops: true }),
  ],
  shed: [
    facade('ShedBlue', { wall: '#5f7f96', trim: '#39505f', glass: '#232a30', bay: 7.5, storey: 5.5, fill: 0.24, shops: false, corrugated: true }),
    facade('ShedRust', { wall: '#97664a', trim: '#5a4134', glass: '#232a30', bay: 7.5, storey: 5.5, fill: 0.24, shops: false, corrugated: true }),
  ],
  wall: material('Concrete', { color: '#b3ab98', roughness: 0.92, shader: 'Assets/Shaders/Concrete.pbr.glsl', shaderParams: { plasterColor: scan('Plaster_c'), top: 3 } }),
  steel: material('Steel', { color: '#ffffff', roughness: 0.6, shader: 'Assets/Shaders/Steel.pbr.glsl', shaderParams: {} }),
  containers: ['#b5432a', '#2f6f9f', '#3c7a4a', '#c99a2e', '#6d7178', '#8d3f5b'].map((color, line) => material(`Container_${line + 1}`, { color, roughness: 0.6, shader: 'Assets/Shaders/Container.pbr.glsl', shaderParams: { line, lettering: 'Assets/Textures/Containers.jpg' } })),
  army: facade('Army', { wall: '#6b6f52', trim: '#4a4d3b', glass: '#232a30', bay: 4, storey: 5, fill: 0.3, shops: false, corrugated: true }),
  white: facade('Hospital', { wall: '#eef1f2', trim: '#8fa3ad', glass: '#2e5a70', bay: 3.0, storey: 3.6, fill: 0.7, shops: false }),
  navy: facade('Police', { wall: '#54657e', trim: '#2b3648', glass: '#1d2a3a', bay: 3.2, storey: 3.6, fill: 0.6, shops: false }),
}

// --- Entities -----------------------------------------------------------------------------------------------------------
const entities = []
/** Everything below these stays where it is, which lets the engine draw it cheaply. */
const FIXED_ROOTS = new Set(['world', 'city', 'props'])
const ids = new Map()
const v = (x, y, z) => ({ x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3) })
function entity(name, parent, { at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], tags, ...components } = {}) {
  const stem = name.toLowerCase().replace(/\W+/g, '_'), n = (ids.get(stem) ?? 0) + 1
  ids.set(stem, n)
  const id = n === 1 ? stem : `${stem}_${n}`
  entities.push({ id, name: n === 1 ? name : `${name} ${n}`, parent, enabled: true, ...(FIXED_ROOTS.has(parent) && name !== 'Sky' && name !== 'Sea' ? { static: true } : {}), ...(tags ? { tags } : {}), transform: { position: v(...at), rotation: v(...rot), scale: v(...scale) }, components })
  return id
}
const FIXED = { body: 'static', shape: 'box', mass: 1, friction: 0.7, restitution: 0.05 }
const shape = (kind, castShadows = true) => ({ kind: 'primitive', shape: kind, castShadows, receiveShadows: true })
/** Metres beyond which things are only a few pixels high and not worth drawing. */
const FAR = {
  Fence: 170, Hedge: 190, Flamingo: 70, Pool: 170, PoolWater: 170, Meter: 80, NewsBoxRed: 90, NewsBoxBlue: 90, NewsBoxYellow: 90, MailBox: 120, Hydrant: 90, Bin: 110, Bench: 130, PhoneBooth: 170, CafePink: 130, CafeTeal: 130, LoungerRed: 140, LoungerBlue: 140, Planter: 140, Dumpster: 140, Pallets: 170, Drums: 150, Cargo: 190,
  ParasolPink: 260, ParasolTeal: 260, ParasolYellow: 260, Shelter: 260, AwningRed: 280, AwningTeal: 280, AwningNavy: 280, Signal: 260, Lamp: 380, RoofA: 380, RoofB: 380, BoardRoof: 420,
}
const model = (name, castShadows = true) => ({ kind: 'model', src: `Assets/Models/${name}.glb`, castShadows, receiveShadows: true, ...(FAR[name] ? { drawDistance: FAR[name] } : {}) })
const scripts = (...list) => { const found = list.map(s => (typeof s === 'string' ? { src: s } : s)).filter(s => existsSync(ROOT + `Assets/Scripts/${s.src}.ts`)).map(s => ({ src: `Assets/Scripts/${s.src}.ts`, enabled: true, ...(s.props ? { props: s.props } : {}) })); return found.length ? { scripts: found } : {} }

entity('Camera', null, {
  at: [0, 6, blockCenter(1) - 60], rot: [12, 0, 0],
  camera: { fovDeg: 60, near: 0.15, far: 1400, main: true, postFx: { toneMapping: 'aces', exposure: 1.05, contrast: 1.12, bloom: true, bloomWeight: 0.3, bloomThreshold: 0.85, vignette: true, vignetteWeight: 1.1, fxaa: true, msaaSamples: 4, chromaticAberration: 0, grain: 0, ssao: true, sunShafts: 0.6, sharpen: 0.25, depthOfField: false, focusDistance: 10 } },
  ...scripts('CameraRig'),
})
entity('Sun', null, { at: [40, 80, -60], rot: [52, -33, 0], light: { kind: 'directional', color: '#fff1da', intensity: 3.2, castShadows: true }, ...scripts('DayNight') })
entity('Game', null, scripts('Game', 'Effects', 'Traffic', 'Wanted', 'Missions', 'Explore', 'Hud'))

const world = entity('World', null)
entity('Sky', world, { scale: [1300, 1300, 1300], mesh: shape('sphere', false), material: { ...base, color: '#000000' } })
entities.at(-1).components.mesh.receiveShadows = false
entities.at(-1).transform.scale = v(-1300, 1300, 1300) // seen from inside
entities.at(-1).components.material = M.sky
entity('Sea', world, { at: [0, -1.3, 0], scale: [800, 1, 800], mesh: shape('ground', false), material: M.sea })
entity('Land', world, { at: [0, -5, 0], scale: [LAND * 2, 10, LAND * 2], mesh: shape('box', false), material: M.street, physics: FIXED })
entity('Lawn', null, { mesh: shape('plane', false), material: M.lawn, ...scripts('Lawn') })
// The seabed keeps things from falling forever; Game.ts rescues whoever lands there.
entity('Seabed', world, { at: [0, -14, 0], scale: [3000, 2, 3000], physics: FIXED })

const city = entity('City', null), decor = entity('Props', null)
/** Flat roofs that can carry a billboard. */
const roofs = []
const building = (name, mat, x, z, w, h, d, parent = city) => {
  if (name === 'Building' && h > 9 && w > 13) roofs.push({ x, z, w, h, d })
  entity(name, parent, { at: [x, CURB + h / 2 - 0.05, z], scale: [w, h, d], mesh: shape('box'), material: mat, physics: FIXED })
  entity('Parapet', parent, { at: [x, CURB + h + 0.25, z], scale: [w + 0.5, 0.95, d + 0.5], mesh: model('Parapet') })
  if (name !== 'Tower' && Math.min(w, d) > 11) entity('Roof plant', parent, { at: [x + range(-1, 1), CURB + h - 0.05, z], rot: [0, pick([0, 180]), 0], mesh: model(pick(['RoofA', 'RoofB'])) })
}

const THIN = new Set(['Meter', 'NewsBoxRed', 'NewsBoxBlue', 'NewsBoxYellow', 'Flamingo'])
const breakable = (name, file, x, z, yaw = 0, scale = 1, y = CURB) => entity(name, decor, { at: [x, y, z], rot: [0, yaw, 0], scale: [scale, scale, scale], tags: ['breakable'], mesh: model(file, !THIN.has(file)) })
const SIGNS = ['Flamingo', 'HOTEL OCEANA', 'ARCADE', 'Tropicana', 'THE PALMS', 'Cafe Sol', 'VIDEO', 'Moonlight', 'RECORDS', 'DISCO', 'Pizza', 'LIQUOR', 'HOTEL CORAL', 'Rumba', 'ELECTRONICS', 'Sunset', 'CINEMA', 'PAWN', 'Coconut', 'AEROBICS', 'bank', 'police', 'hospital', 'guns', 'garage', 'airport', 'DINER', 'marina', 'LAUNDROMAT', 'TAPES', 'Bikini', 'HOTEL AZUL']
/** Boards with a picture from an atlas. All of a district become one mesh, so that they take one draw call. */
const boards = { Neon: [], Ads: [] }
/** A neon sign from the atlas, four times as wide as it is high. */
const neon = (name, x, y, z, w, yaw = 0) => {
  const cell = SIGNS.indexOf(name), u = cell % 4 / 4, v = 1 - Math.floor(cell / 4) / 8
  boards.Neon.push({ at: [x, y, z], size: [w, w / 4, 0.24], yaw, rect: [u + 0.001, v - 0.1245, u + 0.249, v - 0.0005] })
}
const hangBoards = () => {
  for (const [kind, material, castShadows] of [['Neon', shaded('Neon', 'Neon', { atlas: scan('Neon') }), false], ['Ads', shaded('Billboard_Ads', 'Billboard', { atlas: scan('Ads') }), true]]) {
    const districts = new Map()
    for (const b of boards[kind]) { const key = [b.at[0], b.at[2]].map(c => Math.floor((c + HALF) / 180)).join('_'); if (!districts.has(key)) districts.set(key, []); districts.get(key).push(b) }
    for (const [key, list] of districts) {
      const [x, z] = key.split('_').map(c => (Number(c) + 0.5) * 180 - HALF), s = new Shape()
      for (const b of list) s.board([b.at[0] - x, b.at[1], b.at[2] - z], b.size, b.yaw, b.rect)
      writeGlb(`${ROOT}Assets/Models/Boards/${kind}_${key.replace(/-/g, 'm')}.glb`, [{ name: kind, mats: { Board: s } }], {})
      entity(kind === 'Neon' ? 'Neon signs' : 'Billboards', city, { at: [x, 0, z], mesh: { ...model(`Boards/${kind}_${key.replace(/-/g, 'm')}`), castShadows }, material })
    }
  }
}
const SHOPS = SIGNS.filter(n => n !== n.toLowerCase() && !n.startsWith('HOTEL')), HOTELS = ['HOTEL OCEANA', 'HOTEL CORAL', 'HOTEL AZUL', 'THE PALMS', 'Flamingo', 'Tropicana', 'Bikini', 'Sunset']
/** Plain glowing tube or panel. */
const sign = (x, y, z, w, h, color, yaw = 0) => entity('Neon tube', city, { at: [x, y, z], rot: [0, yaw, 0], scale: [w, h, 0.12], mesh: { ...shape('box', false), drawDistance: 420 }, material: { ...base, color, emissive: color, emissiveIntensity: 1.6 } })
let nextShop = 0, nextHotel = 0
const NEON = ['#ff3d9a', '#2de2ff', '#ffd23f', '#9b5cff', '#52ff9a']

for (let i = 0; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) {
  const x = blockCenter(i), z = blockCenter(j), kind = blockKind(i, j)
  const green = kind === 'park' || kind === 'suburb' || kind === 'beach'
  entity('Block', world, { at: [x, CURB / 2 - 0.5, z], scale: [74, 1 + CURB, 74], mesh: shape('box', false), material: kind === 'suburb' ? M.suburb : green ? M.grass : kind === 'docks' ? M.asphalt : M.concrete, physics: FIXED })
  const quarters = [[-1, -1], [1, -1], [-1, 1], [1, 1]]

  if (kind === 'downtown') {
    for (const [a, b] of quarters) {
      const w = range(22, 27), d = range(22, 27), h = range(34, 78) * (i === 3 ? 1.3 : 1), mat = pick(M.towers), px = x + a * 17, pz = z + b * 17
      building('Tower', mat, px, pz, w, h, d)
      if (random() < 0.75) building('Tower top', mat, px, pz, w * 0.7, h + range(8, 20), d * 0.7)
      if (random() < 0.5) neon(SHOPS[nextShop++ % SHOPS.length], px, range(6.5, 9), pz + b * (d / 2 + 0.2), 11)
    }
  } else if (kind === 'midtown' || kind === 'beach') {
    const set = kind === 'beach' ? M.deco : M.mid
    const depth = 20, rows = kind === 'beach' ? [1] : [-1, 1]
    for (const b of rows) {
      let left = -32
      while (left < 20) {
        const w = Math.min(range(14, 23), 32 - left), h = kind === 'beach' ? range(12, 26) : range(9, 27)
        building('Building', pick(set), x + left + w / 2, z + b * (32 - depth / 2), w - 0.6, h, depth)
        const cx = x + left + w / 2, face = z + b * 32
        if (random() < 0.7) neon(SHOPS[nextShop++ % SHOPS.length], kind === 'beach' ? cx + w * 0.29 : cx, 5.35, face + b * 0.3, Math.min(8, w * (kind === 'beach' ? 0.34 : 0.55)))
        const cloth = pick(['AwningRed', 'AwningTeal', 'AwningNavy'])
        for (let k = Math.ceil((cx - w / 2 + 3) / 5.5); k * 5.5 + 2.75 < cx + w / 2 - 2; k++) if (random() < 0.6) entity('Awning', city, { at: [k * 5.5 + 2.75, 3.95, face], rot: [0, b > 0 ? 180 : 0, 0], mesh: model(cloth) })
        if (kind === 'beach') {
          // Streamline hotels: shades over the windows, a fin in the middle, tubes under the shades.
          const white = { ...base, color: '#f3efe6' }, sea = z + 12, glow = pick(['#ff3d9a', '#2de2ff', '#52ff9a', '#ffb03d'])
          for (let f = 1; f * 3.4 + 4.3 < h - 1; f++) for (const [at, s] of [[sea, -1], [face, 1]]) {
            entity('Shade', city, { at: [cx, 4.35 + f * 3.4 - 0.25, at + s * 0.32], scale: [w - 1.6, 0.14, 0.72], mesh: { ...shape('box'), drawDistance: 420 }, material: white })
            if (f % 2) sign(cx, 4.35 + f * 3.4 - 0.36, at + s * 0.64, w - 2, 0.06, glow)
          }
          for (const [at, s] of [[sea, -1], [face, 1]]) {
            entity('Fin', city, { at: [cx, h / 2 + 3.2, at + s * 0.45], scale: [2.2, h - 3, 1], mesh: shape('box'), material: white })
            for (const e of [-0.8, 0.8]) sign(cx + e, h / 2 + 3.2, at + s * 0.98, 0.07, h - 4, glow)
            entity('Canopy', city, { at: [cx, 4.4, at + s * 1.3], scale: [w * 0.6, 0.28, 2.8], mesh: shape('box'), material: white })
          }
          neon(HOTELS[nextHotel++ % HOTELS.length], cx, h + 2.4, sea - 0.4, Math.min(11, w * 0.62))
        }
        left += w
      }
    }
    if (kind === 'beach') for (let k = -3; k <= 3; k++) breakable('Palm', k % 2 ? 'PalmTall' : 'Palm', x + k * 9 + range(-1, 1), z - range(14, 28), range(0, 360), range(0.85, 1.2))
    else for (const s of [-1, 1]) breakable('Tree', 'Tree', x + s * range(8, 25), z + range(-5, 5), range(0, 360), range(0.9, 1.3))
  } else if (kind === 'suburb') {
    for (const [a, b] of quarters) {
      entity('House', city, { at: [x + a * 17, CURB, z + b * 19], rot: [0, b > 0 ? 0 : 180, 0], scale: [1.25, 1.25, 1.25], mesh: model('House'), material: M.house, physics: FIXED })
      breakable('Tree', 'Tree', x + a * range(3, 7), z + b * range(8, 28), range(0, 360), range(0.8, 1.4))
      breakable('Tree', 'Tree', x + a * range(27, 31), z + b * range(3, 28), range(0, 360), range(0.8, 1.2))
    }
  } else if (kind === 'park') {
    entity('Fountain', city, { at: [x, CURB, z], mesh: model('Fountain'), physics: { ...FIXED, shape: 'mesh' } })
    entity('Fountain water', city, { at: [x, CURB, z], mesh: model('FountainWater', false), material: M.fountain })
    for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2, r = range(17, 29); breakable(k % 3 ? 'Tree' : 'Palm', k % 3 ? 'Tree' : 'PalmTall', x + Math.cos(a) * r, z + Math.sin(a) * r, range(0, 360), range(0.9, 1.4)) }
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; breakable('Bench', 'Bench', x + Math.sin(a) * 10.5, z + Math.cos(a) * 10.5, k * 60 + 180) }
  } else if (kind === 'docks') {
    const seaside = 1
    building('Warehouse', pick(M.shed), x - 16, z + (j % 2 ? 14 : -14), 28, range(9, 13), 34)
    for (let k = 0; k < 7; k++) {
      const row = k % 4, high = k > 3
      entity('Container', city, { at: [x + 8 + (row % 2) * 13, CURB + (high ? 3.9 : 1.3), z - 22 + Math.floor(row / 2) * 14 + (high ? 0.4 : 0)], rot: [0, 90 * (row === 3 ? 1 : 0), 0], mesh: model('Container'), material: pick(M.containers.slice(0, 5)), physics: FIXED })
    }
    if (j % 2) entity('Crane', city, { at: [x + 24 * seaside, CURB, z + 24], rot: [0, 90, 0], mesh: model('Crane'), material: M.steel, physics: { ...FIXED, shape: 'mesh' } })
  } else {
    const h = { hospital: 24, police: 16, bank: 13, guns: 9, garage: 6 }[kind]
    const mat = { hospital: M.white, police: M.navy, bank: M.towers[2], guns: M.mid[0], garage: M.shed[0] }[kind]
    if (kind === 'garage') {
      building('Garage', mat, x + 18, z - 12, 24, h, 18); building('Garage', mat, x + 18, z + 12, 24, h, 18)
      neon('garage', x + 30.3, 4.9, z - 12, 9, 90)
      building('Building', M.mid[2], x - 18, z, 26, 18, 60)
    } else {
      building(kind[0].toUpperCase() + kind.slice(1), mat, x, z - 18, 50, h, 24)
      neon(kind, x, kind === 'bank' ? 10.6 : 6.2, z - 30.3, { hospital: 12, police: 12, bank: 14, guns: 10 }[kind])
      if (kind === 'hospital') { sign(x - 14, 17, z - 30.3, 5, 1.6, '#ff4058'); sign(x - 14, 17, z - 30.35, 1.6, 5, '#ff4058') }
      if (kind === 'bank') for (let k = -4; k <= 4; k++) entity('Column', city, { at: [x + k * 5, 5, z - 31.2], scale: [1.1, 8, 1.1], mesh: shape('cylinder'), material: { ...base, color: '#e6dfcf' }, physics: { ...FIXED, shape: 'cylinder' } })
      building('Building', pick(M.mid), x - 16, z + 20, 28, range(10, 22), 22); building('Building', pick(M.mid), x + 16, z + 20, 28, range(10, 22), 22)
    }
  }

  // Street furniture along the kerb.
  for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const yaw = a ? a * 90 : b > 0 ? 0 : 180
    for (const t of [-20, 20]) breakable('Lamp post', 'Lamp', x + (a ? a * 36.2 : t), z + (b ? b * 36.2 : t), yaw)
    if (kind !== 'docks') for (const t of [-8, 8]) if (random() < 0.7) breakable(j < 2 ? 'Palm' : 'Tree', j < 2 ? (t > 0 || b > 0 ? 'PalmTall' : 'Palm') : 'Tree', x + (a ? a * 35.8 : t), z + (b ? b * 35.8 : t), range(0, 360), j < 2 ? range(0.8, 1.05) : range(0.65, 0.85))
    if (random() < 0.4) breakable('Hydrant', 'Hydrant', x + (a ? a * 36.1 : 27), z + (b ? b * 36.1 : 27))
    if (random() < 0.4) breakable('Bin', 'Bin', x + (a ? a * 35.9 : -14), z + (b ? b * 35.9 : -14))
  }
}

// Traffic lights at the inner crossings. Each faces the drivers coming towards it from their stop line.
for (let i = 1; i < BLOCKS; i++) for (let j = 1; j < BLOCKS; j++) {
  const x = roadLine(i), z = roadLine(j)
  for (const [dx, dz, yaw, axis] of [[8.8, 8.8, 0, 'ns'], [-8.8, -8.8, 180, 'ns'], [8.8, -8.8, 90, 'ew'], [-8.8, 8.8, -90, 'ew']])
    entity('Signal', decor, { at: [x + dx, CURB, z + dz], rot: [0, yaw, 0], tags: ['breakable', `signal-${axis}`], mesh: model('Signal') })
}

// Stunt ramps: [x, z, yaw, length, height]
for (const [x, z, yaw, length, height] of [[roadLine(3), blockCenter(0) - 5, 0, 13, 2.6], [blockCenter(2), -HALF - 24, 90, 13, 2.8], [blockCenter(4), -HALF - 24, -90, 13, 2.8], [HALF + 24, blockCenter(3), 0, 14, 3.4], [-HALF - 24, blockCenter(4), 180, 14, 3.2]]) {
  const slope = Math.atan2(height, length) * 180 / Math.PI
  entity('Ramp', city, { at: [x, height / 2 - 0.18, z], rot: [-slope, yaw, 0], scale: [6.5, 0.4, Math.hypot(length, height)], mesh: shape('box'), material: { ...base, color: '#e07b1f', roughness: 0.6 }, physics: FIXED })
}

// --- Airport island, army base and marina ------------------------------------------------------------------------------
const MASS = { Superbike: 235, Chopper: 290, Enduro: 140, Limo: 2100, Stiletto: 1250, Spider: 1150, Hatch: 900, Suv: 1900, Pickup: 1900, Van: 2100, Ambulance: 2400, Swatvan: 4200, Tank: 24000, Helicopter: 1500, PoliceHeli: 1500, Skyhopper: 1100, Caribe: 4800, Speedboat: 2600, ThaiTaxi: 1320, ThaiTaxiDuo: 1320, Altis: 1300, ThaiPickup: 2000, ThaiSuv: 2100, TukTuk: 420, WinBike: 105, DeliveryBike: 130, CityBus: 9500, ThaiPolice: 1380 }
const FLIES = { heli: 'Aircraft', plane: 'Aircraft', tank: 'Tank', boat: 'Boat', car: 'Vehicle' }
function vehicle(name, props = {}) {
  return { mesh: model(`Vehicles/${name}`), physics: { body: 'dynamic', shape: 'box', mass: MASS[name] ?? 1500, friction: 0.3, restitution: 0.1, linearDamping: 0.02, angularDamping: 0.4 }, ...scripts({ src: FLIES[SPECS[name].mode], props: { kind: name, ...props } }) }
}
const fleet = entity('Vehicles', null)
const parked = (name, x, y, z, yaw) => entity(SPECS[name].title, fleet, { at: [x, y, z], rot: [0, yaw, 0], ...vehicle(name, { parked: true, keep: true }) })
{
  const { x, w, l, runway } = AIRFIELD, apron = x + 5
  entity('Airport island', world, { at: [x, -5, 0], scale: [w, 10, l], mesh: shape('box', false), material: shaded('Airfield', 'Airfield', { asphaltColor: scan('Asphalt_c'), asphaltDetail: scan('Asphalt_n'), grassColor: scan('Grass_c'), grassDetail: scan('Grass_n'), runway, taxiway: runway + 45, apron }), physics: FIXED })
  const field = entity('Airport', null)
  FIXED_ROOTS.add(field)
  const wall = (name, mat, px, pz, sx, sy, sz, y = 0) => entity(name, field, { at: [px, y + sy / 2, pz], tags: ['lit'], scale: [sx, sy, sz], mesh: shape('box'), material: mat, physics: FIXED })
  // Hangars are open towards the apron.
  const hangar = (px, pz, mat) => {
    wall('Hangar', mat, px + 14, pz, 0.6, 11, 34); wall('Hangar', mat, px, pz - 17, 28, 11, 0.6); wall('Hangar', mat, px, pz + 17, 28, 11, 0.6); wall('Hangar roof', mat, px, pz, 29.5, 0.7, 36, 11)
    wall('Hangar', mat, px - 14, pz - 15.4, 0.6, 11, 3); wall('Hangar', mat, px - 14, pz + 15.4, 0.6, 11, 3); wall('Hangar lintel', mat, px - 14, pz, 0.6, 2.2, 28, 8.8)
  }
  hangar(x + 88, -70, M.shed[0]); hangar(x + 88, -118, M.shed[1 % M.shed.length]); hangar(x + 88, 70, M.shed[0])
  wall('Terminal', M.deco[0], x + 92, 0, 24, 9, 70); wall('Tower', M.white, x + 92, 24, 8, 24, 8); wall('Tower cab', M.towers[1], x + 92, 24, 11, 4, 11, 24); wall('Tower roof', M.white, x + 92, 24, 12.5, 0.6, 12.5, 28)
  neon('airport', x + 79.8, 6.4, -8, 16, 90)
  // Fort Neon, fenced, in the north.
  const olive = M.army, fence = M.wall, fx = x + 62, fz = 235
  for (const [px, pz, sx, sz] of [[fx, fz + 40, 100, 0.4], [fx - 50, fz, 0.4, 80], [fx + 50, fz, 0.4, 80], [fx - 29, fz - 40, 42, 0.4], [fx + 29, fz - 40, 42, 0.4]]) wall('Fence', fence, px, pz, sx, 3, sz)
  for (const [px, pz] of [[-28, 22], [0, 22], [28, 22]]) { wall('Barracks', olive, fx + px, fz + pz, 20, 5, 12); entity('Barracks roof', field, { tags: ['lit'], at: [fx + px, 5.6, fz + pz], rot: [0, 0, 0], scale: [21.5, 1.4, 13.5], mesh: shape('box'), material: { ...base, color: '#4a4d3b', roughness: 0.95 } }) }
  for (const s of [-1, 1]) { wall('Watch tower', olive, fx + s * 45, fz - 35, 3, 9, 3); wall('Watch tower top', olive, fx + s * 45, fz - 35, 4.6, 2.6, 4.6, 9) }
  for (let k = 0; k < 6; k++) entity('Crate', field, { tags: ['lit'], at: [fx + 36 + (k % 3) * 2.1, 0.8 + Math.floor(k / 3) * 1.6, fz + 2], rot: [0, k * 7, 0], scale: [1.8, 1.6, 1.8], mesh: shape('box'), material: { ...base, color: '#5b5a3c' }, physics: FIXED })
  parked('Tank', fx - 20, 0.1, fz - 6, 180); parked('Tank', fx - 8, 0.1, fz - 6, 180); parked('PoliceHeli', fx + 22, 0.1, fz - 10, 200)
  // Bridge to the city.
  entity('Bridge', world, { at: [-LAND, -0.45, -180], scale: [14, 1, 16], mesh: shape('box', false), material: { ...base, color: '#8f8b83' }, physics: FIXED })
  parked('Skyhopper', x + 40, 0.1, -40, 250); parked('Skyhopper', x + 40, 0.1, 40, 290); parked('Caribe', x + 34, 0.1, 100, 270); parked('Skyhopper', x + 86, 0.1, -70, 270); parked('Helicopter', x + 42, 0.1, -92, 250)
  parked('Ambulance', x + 70, 0.1, 44, 180); parked('Pickup', x + 70, 0.1, -30, 0)
  // Marina: three jetties in the south.
  const plank = { ...base, color: '#8a7356', roughness: 0.9 }
  for (const k of [-24, 0, 24]) {
    entity('Jetty', world, { tags: ['lit'], at: [k, -0.15, -LAND - 16], scale: [3, 0.3, 34], mesh: shape('box'), material: plank, physics: FIXED })
    for (const z of [2, 12, 22, 32]) for (const s of [-1.4, 1.4]) entity('Post', world, { tags: ['lit'], at: [k + s, -1.2, -LAND - z], scale: [0.28, 3.4, 0.28], mesh: shape('cylinder'), material: { ...base, color: '#5a4a38' } })
  }
  neon('marina', 0, 3.4, -LAND - 1.5, 6)
  for (const e of [-2.4, 2.4]) entity('Post', world, { at: [e, 1.6, -LAND - 1.5], scale: [0.2, 3.4, 0.2], mesh: shape('cylinder'), material: { ...base, color: '#5a4a38' } })
  parked('Speedboat', -18, -1.3, -LAND - 18, 180); parked('Speedboat', 6, -1.3, -LAND - 18, 180); parked('Speedboat', 30, -1.3, -LAND - 18, 180)
  parked('Helicopter', PLACES.hospital.x + 26, CURB + 0.05, PLACES.hospital.z + 6, 180); parked('Swatvan', PLACES.police.x - 24, 0.15, PLACES.police.z - 7, 90)
  parked('Stiletto', PLACES.start.x + 12, 0.15, PLACES.start.z - 4.5, 90); parked('Spider', PLACES.start.x - 12, 0.15, PLACES.start.z - 4.5, 90)
}

// --- The beach along Ocean Drive ----------------------------------------------------------------------------------------
{
  const huts = ['GuardHutPink', 'GuardHutTeal', 'GuardHutYellow'], shades = ['ParasolPink', 'ParasolTeal', 'ParasolYellow'], towels = ['LoungerRed', 'LoungerBlue']
  const ramps = [blockCenter(2), blockCenter(4)], taken = [0]
  ;[-255, -150, -45, 45, 150, 255].forEach((x, k) => {
    entity('Lifeguard hut', city, { tags: ['lit'], at: [x, 0, -HALF - 31], rot: [0, 180, 0], mesh: model(huts[k % 3]), physics: { ...FIXED, shape: 'mesh' } })
    taken.push(x)
  })
  // Groups of two under one parasol, all facing the sea.
  for (let x = -290; x <= 290; x += 9.5) for (const row of [0, 1]) {
    const at = x + range(-2, 2), z = -HALF - 17 - row * 9 + range(-1.5, 1.5)
    if (random() < 0.42 || taken.some(t => Math.abs(at - t) < 8) || ramps.some(t => Math.abs(at - t) < 16)) continue
    breakable('Parasol', pick(shades), at, z, range(0, 360), range(0.95, 1.1), 0)
    for (const s of [-1, 1]) if (random() < 0.85) breakable('Lounger', pick(towels), at + s * range(0.75, 1), z - 0.3, 180 + range(-14, 14), 1, 0)
  }
}

// --- Street life --------------------------------------------------------------------------------------------------------
{
  let nextAd = 0
  const hang = (x, y, z, w, yaw, thick = 0.2) => {
    const cell = nextAd++ % 8, u = cell % 2 / 2, v = 1 - Math.floor(cell / 2) / 4
    boards.Ads.push({ at: [x, y, z], size: [w, w / 2, thick], yaw, rect: [u + 0.001, v - 0.2495, u + 0.499, v - 0.0005] })
  }
  const billboard = (x, y, z, yaw, roof) => {
    const a = yaw * Math.PI / 180, lift = roof ? 1.4 : 5.5
    entity('Billboard frame', city, { at: [x, y + lift, z], rot: [0, yaw, 0], mesh: model(roof ? 'BoardRoof' : 'BoardPole'), ...(roof ? {} : { physics: { ...FIXED, shape: 'mesh' } }) })
    hang(x - Math.sin(a) * 0.08, y + lift + 2.5, z - Math.cos(a) * 0.08, 10, yaw)
  }
  const poster = (x, z, yaw) => { const a = yaw * Math.PI / 180; hang(x - Math.sin(a) * 0.58, CURB + 1.15, z - Math.cos(a) * 0.58, 3.24, yaw, 0.05) }
  for (let k = 2; k < roofs.length; k += 5) {
    const { x, z, w, h, d } = roofs[k], out = Math.sign(z - blockCenter(Math.floor((z + HALF) / 90))) || 1
    if (w > 10) billboard(x, CURB + h, z + out * (d / 2 - 1.3), out > 0 ? 0 : 180, true)
  }
  for (let j = 0; j < BLOCKS; j++) billboard(blockCenter(6) - 33, CURB, blockCenter(j) + (j % 2 ? -22 : 22), 270, false)
  billboard(-LAND - 14, 0, -160, 90, false)

  for (let i = 0; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) {
    const x = blockCenter(i), z = blockCenter(j), kind = blockKind(i, j), shops = !['docks', 'suburb', 'park'].includes(kind)
    for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const yaw = a ? a * 90 : b > 0 ? 0 : 180
      const put = (name, file, along, out, turn = 0) => breakable(name, file, x + (a ? a * out : along), z + (b ? b * out : along), yaw + turn)
      // The sea side of the beach blocks is a lawn.
      const front = shops && !(kind === 'beach' && b < 0)
      if (front && random() < 0.5) for (const t of [-1, 1]) if (random() < 0.8) put('Phone booth', 'PhoneBooth', 25 + t * 0.52, 33.1)
      if (front && random() < 0.75) for (let k = 0; k < 3; k++) if (random() < 0.75) put('Newspaper box', pick(['NewsBoxRed', 'NewsBoxBlue', 'NewsBoxYellow']), -24.5 + k * 0.52, 36.35, range(-4, 4))
      if (front) for (const t of [-29, -16.5, -4, 12, 29.5]) if (random() < 0.62) put('Parking meter', 'Meter', t, 36.5)
      if (kind !== 'docks' && random() < 0.35) put('Letter box', 'MailBox', 23.5, 36.25)
      if (kind !== 'docks' && kind !== 'beach' && random() < 0.4) {
        entity('Bus shelter', city, { at: [x + (a ? a * 33.6 : 0), CURB, z + (b ? b * 33.6 : 0)], rot: [0, yaw, 0], mesh: model('Shelter'), physics: { ...FIXED, shape: 'mesh' } })
        poster(x + (a ? a * 33.6 : 0), z + (b ? b * 33.6 : 0), yaw)
      }
    }
    if (kind === 'midtown') for (const s of [-1, 1]) for (let k = 0; k < 2; k++) if (random() < 0.7) breakable('Dumpster', 'Dumpster', x + s * range(14, 27), z + (k ? 1 : -1) * 10.6, k ? 180 : 0)
    if (kind === 'beach') {
      // Terraces in front of the hotels, behind a row of planters.
      const chairs = pick(['CafePink', 'CafeTeal']), shade = pick(['ParasolPink', 'ParasolTeal', 'ParasolYellow'])
      for (let k = -4; k <= 4; k++) {
        if (random() < 0.85) breakable('Cafe table', chairs, x + k * 6.6, z + 7.6, range(0, 180))
        if (random() < 0.7) { const px = x + k * 6.6 + range(2.7, 3.3); breakable('Cafe table', chairs, px, z + 5.4, range(0, 180)); breakable('Parasol', shade, px + 0.02, z + 5.42, range(0, 360)) }
        if (k % 2 === 0) breakable('Planter', 'Planter', x + k * 6.6, z + 3)
      }
    }
    if (kind === 'docks') {
      const low = j % 2 ? 1 : -1
      for (let k = 0; k < 9; k++) breakable(...pick([['Pallets', 'Pallets'], ['Oil drums', 'Drums'], ['Cargo', 'Cargo'], ['Cargo', 'Cargo']]), x + range(-27, -4), z + low * -range(6, 30), range(0, 360))
      for (let k = 0; k < 4; k++) breakable('Cargo', 'Cargo', x + 1.5 + range(0, 1.5), z + low * (6 + k * 2.2), range(-8, 8))
      for (let k = 0; k < 2; k++) for (let up = 0; up < (random() < 0.6 ? 2 : 1); up++) entity('Container', city, { at: [x + 33, CURB + 1.3 + up * 2.6, z - 8 + k * 13], rot: [0, 90, 0], mesh: model('Container'), material: pick(M.containers), physics: FIXED })
    }
  }
}
for (const [x, z] of FLOODS) entity('Floodlight', city, { at: [x, 0, z], rot: [0, 90, 0], mesh: model('Floodlight'), physics: { ...FIXED, shape: 'mesh' } })
// The arm of a lamp post reaches 2.2 m along its +Z.
for (const [x, z] of PIER_LAMPS) breakable('Lamp post', 'Lamp', x, z + 2.2, 180, 1, 0)

// --- Gardens ------------------------------------------------------------------------------------------------------------
for (let i = 0; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) {
  if (blockKind(i, j) !== 'suburb') continue
  const x = blockCenter(i), z = blockCenter(j)
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const roll = random(), edge = roll < 0.42 ? ['Fence', 'Fence'] : roll < 0.75 ? ['Hedge', 'Hedge'] : null
    if (edge) {
      // Open where the path and the drive reach the pavement.
      for (const k of [11, 13, 15, 19, 21, 23, 25, 27, 29, 31]) breakable(...edge, x + a * k, z + b * 32.3, b > 0 ? 0 : 180)
      for (let k = 4; k < 32; k += 2) breakable(...edge, x + a * 32.3, z + b * k, a * 90)
    }
    if (random() < 0.5) for (let k = 0, n = 1 + Math.floor(random() * 3); k < n; k++) breakable('Flamingo', 'Flamingo', x + a * (21 + k * 1.3 + range(0, 0.6)), z + b * range(26.5, 30), range(0, 360), range(0.9, 1.1))
  }
  for (const a of [-1, 1]) if (random() < 0.6) {
    const px = x + a * 18.5, yaw = random() < 0.5 ? 0 : 180, out = yaw ? -1 : 1
    entity('Pool', city, { at: [px, CURB, z], rot: [0, yaw, 0], mesh: model('Pool'), physics: { ...FIXED, shape: 'mesh' } })
    entity('Pool water', city, { at: [px, CURB, z], rot: [0, yaw, 0], mesh: model('PoolWater', false), material: M.pool, physics: { ...FIXED, shape: 'mesh' } })
    for (const k of [-1.1, 1.1]) if (random() < 0.8) breakable('Lounger', pick(['LoungerRed', 'LoungerBlue']), px + k, z + out * 4.7, out > 0 ? 0 : 180)
    if (random() < 0.7) breakable('Parasol', pick(['ParasolPink', 'ParasolTeal', 'ParasolYellow']), px, z + out * 4.7, range(0, 360))
  }
}

// --- Sea and sky --------------------------------------------------------------------------------------------------------
{
  entity('Scenery', null, scripts('Scenery'))
  const still = { ...FIXED, body: 'kinematic' }
  ;[['SailRed', -260, -455], ['SailTeal', 60, -520], ['SailGold', 280, -470], ['SailTeal', -90, -640], ['SailRed', 470, -120], ['SailGold', 500, 150]].forEach(([file, x, z]) =>
    entity('Sailing boat', null, { tags: ['sail'], at: [x, SEA, z], mesh: model(file), physics: { ...still, shape: 'box' } }))
  for (const [x, y, z] of [[-120, 17, -HALF - 45], [150, 14, -HALF - 60], [LAND + 20, 18, 120], [0, 12, -LAND - 40]]) entity('Gulls', null, { tags: ['gulls'], at: [x, y, z], mesh: { ...model('Gulls', false), drawDistance: 260 }, material: shaded('Gull', 'Gull', {}) })
  const plane = entity('Banner plane', null, { at: [-700, 55, -LAND - 25], mesh: model('Vehicles/Skyhopper', false) })
  entity('Tow line', plane, { mesh: model('TowLine', false) })
  entity('Banner', plane, { mesh: model('Banner', false), material: shaded('Banner', 'Banner', { cloth: scan('Banner') }) })
}

hangBoards()

// --- Player and prefabs -------------------------------------------------------------------------------------------------
const person = name => ({ mesh: model(`People/${name}`), physics: { body: 'dynamic', shape: 'capsule', mass: 80, friction: 0, restitution: 0, linearDamping: 0, angularDamping: 0.6 } })
entity('Player', null, { at: [PLACES.start.x, CURB + 0.05, PLACES.start.z], tags: ['player'], ...person('Hero'), ...scripts('Player') })

const prefab = (path, components, name = path.split('/').pop()) => write(`Assets/Prefabs/${path}.prefab.json`, { formatVersion: 1, name, entities: [{ id: name.toLowerCase(), name, parent: null, enabled: true, transform: { position: v(0, 0, 0), rotation: v(0, 0, 0), scale: v(1, 1, 1) }, components }] })
for (const file of readdirSync(new URL('../Assets/Models/People/', import.meta.url))) {
  const name = file.replace('.glb', '')
  if (name !== 'Hero') prefab(`People/${name}`, { ...person(name), ...scripts({ src: 'Npc', props: { look: name } }) })
}
prefab('Guns', { mesh: model('Guns') })
for (const [name, spec] of Object.entries(SPECS)) prefab(`Vehicles/${name}`, vehicle(name))

write('Assets/Scenes/City.scene.json', {
  formatVersion: 1, name: 'City',
  environment: { clearColor: '#9cc4e0', ambientIntensity: 0.55, ambientColor: '#dfeaff', iblIntensity: 0.95, iblTexture: 'Assets/Textures/IblDay.hdr', skybox: false, fog: { enabled: true, color: '#b9d9ee', density: 0.0008 } },
  entities,
})
console.log(`${entities.length} entities`)
