// Builds the scene Streets in the running editor through its MCP server: town grid, river bridges, elevated highway, hill roads, buildings, traffic.
// Usage: node example/tools/build-streets.mjs [url] [token]   (address and token are in Help > Connect Claude)
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SCENE = 'Assets/Scenes/Streets.scene.json', VEHICLES = ['Sedan', 'Coupe', 'Hatch', 'Pickup', 'Van', 'Muscle', 'Suv', 'Sedan', 'Limo']
export async function connect(url, token) {
  const client = new Client({ name: 'streets', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  return {
    client, close: () => client.close(),
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 }), text = result.content.find(c => c.type === 'text')?.text ?? ''
      if (result.isError) throw new Error(`${name}: ${text}`)
      try { return JSON.parse(text) } catch { return text }
    },
  }
}
export async function build({ call }) {
  const postFx = { toneMapping: 'aces', exposure: 1.05, contrast: 1.12, bloom: true, bloomWeight: 0.3, bloomThreshold: 0.85, vignette: true, vignetteWeight: 1.1, fxaa: true, msaaSamples: 4, ssao: true, sunShafts: 0.5, sharpen: 0.25 }
  const at = (x, y, z) => ({ position: { x, y, z } }), entity = (id, name, transform, components, more = {}) => ({ id, name, parent: null, enabled: true, transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, ...transform }, components, ...more })
  const scene = {
    formatVersion: 1, name: 'Streets',
    environment: { clearColor: '#9cc4e0', ambientIntensity: 0.3, ambientColor: '#dfeaff', iblIntensity: 0.95, iblTexture: 'Assets/Textures/IblDay.hdr', skybox: false, fog: { enabled: true, color: '#b9d9ee', density: 0.0008 } },
    entities: [
      entity('camera', 'Camera', { ...at(-440, 6, -14), rotation: { x: 8, y: 90, z: 0 } }, { camera: { fovDeg: 60, near: 0.15, far: 1600, main: true, postFx } }),
      entity('sun', 'Sun', { ...at(40, 80, -60), rotation: { x: 48, y: -33, z: 0 } }, { light: { kind: 'directional', color: '#fff1da', intensity: 3.6, castShadows: true }, scripts: [{ src: 'Assets/Scripts/DayNight.ts', enabled: true, props: { hour: 15.5 } }] }),
      entity('sky', 'Sky', { scale: { x: -1500, y: 1500, z: 1500 } }, { mesh: { kind: 'primitive', shape: 'sphere', castShadows: false, receiveShadows: false }, material: 'Assets/Materials/Sky.mat.json' }, { tags: ['not-ground'] }),
      entity('land', 'Land', {}, { mesh: { kind: 'model', src: 'Assets/Models/Land.glb', castShadows: false, receiveShadows: true }, material: 'Assets/Materials/Land.mat.json', physics: { body: 'static', shape: 'mesh', mass: 1, friction: 0.8, restitution: 0 } }, { static: true, tags: ['ground'] }),
      entity('water', 'Water', { ...at(0, -3.6, 0), scale: { x: 300, y: 1, z: 300 } }, { mesh: { kind: 'primitive', shape: 'ground', castShadows: false, receiveShadows: true }, material: 'Assets/Materials/Water.mat.json' }, { static: true, tags: ['not-ground'] }),
      entity('drive', 'Your Car', { ...at(-372, 0.3, -4.9), rotation: { x: 0, y: 90, z: 0 } }, { mesh: { kind: 'model', src: 'Assets/Models/Vehicles/Stiletto.glb', castShadows: true, receiveShadows: true }, physics: { body: 'kinematic', shape: 'box', mass: 1200, friction: 0.4, restitution: 0.1 }, scripts: [{ src: 'Assets/Scripts/StreetDrive.ts', enabled: true, props: { centerX: -60, centerZ: -20 } }] }, { tags: ['player'] }),
    ],
  }
  writeFileSync(fileURLToPath(new URL(`../${SCENE}`, import.meta.url)), `${JSON.stringify(scene, null, 2)}\n`)
  await new Promise(r => setTimeout(r, 800))
  await call('open_scene', { path: SCENE, discardChanges: true })
  await new Promise(r => setTimeout(r, 2500))

  const street = (points, options = {}) => call('create_street', { points: points.map(([x, z, height]) => ({ x, z, ...(height === undefined ? {} : { height }) })), ...options })
  // The town: avenues from west to east, streets across them. Junctions come by themselves, and so does the bridge over the river.
  const main = await street([[-540, 0], [540, 0]], { style: 'avenue' })
  const south = await street([[-420, -160], [180, -160]], { style: 'avenue', median: 0, speed: 50 })
  const upper = await street([[-300, 115], [170, 115]])
  for (const x of [-300, -180, -60, 60, 170]) await street([[x, -260], [x, 115]])
  await street([[-420, -160], [-420, 0]])
  // An elevated highway through the town and over the river. It comes down to the ends of the main avenue.
  const highway = await street([[-540, 0, 0], [-500, -66, 3], [-400, -84, 7.2], [-120, -80, 7.2], [120, -76, 7.2], [330, -80, 7.2], [470, -72, 4.4], [540, 0, 0]], { style: 'highway', curve: 'bezier', speed: 90 })
  // Roads into the hills follow the ground.
  const west = await street([[-60, 115], [-80, 220], [-190, 300], [-330, 310], [-450, 230], [-470, 110], [-420, 0]], { style: 'country', curve: 'bezier', speed: 60 })
  const north = await street([[60, 115], [80, 220], [40, 330], [-70, 380], [-190, 300]], { style: 'country', curve: 'bezier', speed: 60 })
  await street([[170, 115], [190, 200], [80, 220]], { curve: 'bezier' })
  await street([[540, 0], [560, 130], [470, 250], [360, 180], [400, 0]], { style: 'country', curve: 'bezier', speed: 60 })

  const net = await call('get_streets'), zone = (list, z) => list.map(({ id }) => ({ id, zone: z })), has = new Set(net.streets.map(s => s.id))
  const high = net.streets.filter(s => s.forward === 3).map(({ id }) => ({ id, zone: 'none' })), country = net.streets.filter(s => !s.sidewalk && s.forward === 1).map(({ id }) => ({ id, zone: 'house' }))
  await call('update_streets', {
    streets: [...high, ...country, ...zone([...south.streets, ...upper.streets].filter(s => has.has(s.id)), 'deco')],
    settings: { traffic: { count: 48, cars: VEHICLES.map(v => `Assets/Models/Vehicles/${v}.glb`), radius: 260 }, buildings: { style: 'mixed', minFloors: 2, maxFloors: 12, minWidth: 14, maxWidth: 26, depth: 16, density: 0.92, setback: 1.5, gap: 3, seed: 5 } },
  })
  const buildings = await call('generate_buildings')
  // Palms along the main avenue, on the pavement.
  const palms = await call('create_entity', { name: 'Palms', static: true })
  let planted = 0
  for (let x = -520; x < 520; x += 26) for (const side of [-1, 1]) {
    if ([-420, -300, -180, -60, 60, 170, 400].some(c => Math.abs(x - c) < 16) || Math.abs(x - 245) < 48 || Math.abs(x) > 505) continue
    await call('create_entity', { name: `Palm ${++planted}`, parent: palms.id, static: true, transform: { position: { x, y: 0.15, z: side * 9.4 }, rotation: { y: (x * 37) % 360 }, scale: { x: 1, y: 0.92 + ((x * 7 + side) % 10) / 60, z: 1 } }, components: { mesh: { kind: 'model', src: planted % 3 ? 'Assets/Models/PalmTall.glb' : 'Assets/Models/Palm.glb' } } })
  }
  return { net: await call('get_streets'), buildings, planted, highway, main, west, north }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const editor = await connect(process.argv[2] ?? 'http://127.0.0.1:39217/mcp', process.argv[3] ?? process.env.STUDIO_MCP_TOKEN)
  const r = await build(editor)
  await editor.call('save_all'); await editor.close()
  console.log(`${r.net.streets.length} streets, ${r.net.nodes.filter(n => n.kind === 'junction').length} junctions, ${r.buildings.made} buildings, ${r.planted} palms`)
}
