/** MCP tools for streets, tool windows and mouse input. Places are in world space, as everywhere in MCP. */
import type { FurnitureDef, StreetCurve, ScatterDef, StreetsComponent, StreetSegment, Vec3 } from '@studio/runtime/types'
import type { Args } from '@/mcp/validate'
import * as check from '@/mcp/validate'
import { entity, sceneState, subtree } from '@/stores/scene'
import { activeTool, viewportTools } from '@/viewport/tools'
import { aimViewport, sendViewportInput, type SyntheticInput, toolView } from '@/viewport/viewport'
import { editorTools, openTool } from '@/windows/registry'
import { openPanel } from '@/stores/ui'
import { BUILDING_STYLES } from './generate'
import { addStreet, drape, followGround, LIFT, moveNode, nodeOf, removeNode, removeSegments, segmentOf, setCurve, STYLES, type StreetStyle } from './ops'
import { applySettings, type Settings } from './panel'
import { buildingsGroup, clearBuildings, editStreets, facts, layoutOf, placeBuildings, probeFor, streetsOf, streetTool, toLocal, toWorld } from './state'
import { streetsTool } from './tool'
import { CULTURES } from '@studio/runtime/streets/culture'

const { fail } = check
const CURVES = ['line', 'curve', 'bezier'] as const, CONTROLS = ['auto', 'lights', 'stop', 'yield', 'none'] as const, ZONES = [...BUILDING_STYLES, 'mixed', 'none'] as const
const between = (min: number, max: number) => (v: unknown, what: string) => check.number(v, what, min, max)
const whole = (min: number, max: number) => (v: unknown, what: string) => check.integer(v, what, min, max)
const round = (v: number) => Math.round(v * 100) / 100
const roundAll = (p: Vec3): Vec3 => ({ x: round(p.x), y: round(p.y), z: round(p.z) })
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function editable(): void {
  if (!sceneState.doc) fail('No scene is open. Open one with open_scene.')
  if (sceneState.playState !== 'stopped') fail('The game is running, and streets cannot be changed meanwhile. Stop it first with set_play_state { "state": "stopped" }.')
}
function network(id: unknown): { id: string; def: StreetsComponent } {
  if (!sceneState.doc) fail('No scene is open. Open one with open_scene.')
  if (id !== undefined && !entity(check.string(id, 'entity'))?.components.streets) fail(`Entity ${JSON.stringify(id)} has no streets.`)
  return streetsOf(id as string | undefined) ?? fail('This scene has no streets yet. Make some with create_street.')
}
const flat = (v: unknown, what: string) => { const p = check.fields<{ x: number; z: number }>(check.object(v, what), what, { x: check.number, z: check.number }); return p.x === undefined || p.z === undefined ? fail(`${what} needs x and z.`) : { x: p.x, z: p.z } }
const STYLE_FIELDS = { forward: whole(0, 6), backward: whole(0, 6), median: between(0, 30), sidewalk: between(0, 20), speed: between(5, 300) }
function lanes(v: StreetStyle): void { if (v.forward + v.backward < 1) fail('A street needs at least one lane, forward or backward.') }

function describe({ id, def }: { id: string; def: StreetsComponent }): unknown {
  const layout = layoutOf(def)
  return {
    entity: id, name: entity(id)?.name,
    nodes: def.nodes.map(n => { const l = layout.nodes.get(n.id), p = toWorld(id, n.position); return { id: n.id, position: roundAll(p), ...(n.ground === undefined ? {} : { aboveGround: round(n.position.y - n.ground - LIFT) }), kind: l?.kind ?? 'loose', ...(l?.kind === 'junction' ? { control: l.control } : {}) } }),
    streets: def.segments.map(({ ground: _, handles, ...s }) => ({ ...s, ...(handles ? { handles: handles.map(h => { const p = toWorld(id, { ...h, y: 0 }); return { x: round(p.x), z: round(p.z) } }) } : {}), ...facts(def, s.id) })),
    settings: { laneWidth: def.laneWidth, bridge: def.bridge, traffic: def.traffic, buildings: def.buildings, ...(def.materials ? { materials: def.materials } : {}) },
  }
}
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** `y` is a height in the world, `height` one above the ground. */
function place(v: unknown, what: string): { x: number; z: number; y?: number; height?: number } {
  const p = check.fields<{ x: number; z: number; y: number; height: number }>(check.object(v, what), what, { x: check.number, z: check.number, y: check.number, height: check.number })
  if (p.y !== undefined && p.height !== undefined) fail(`${what}: give either y (world) or height (above the ground), not both.`)
  return p.x === undefined || p.z === undefined ? fail(`${what} needs x and z.`) : p as { x: number; z: number }
}
const standing = (p: { x: number; z: number; y?: number; height?: number }, base = 0): Vec3 => ({ x: p.x, z: p.z, y: p.y ?? (probeFor(null)?.(p.x, p.z) ?? 0) + LIFT + (p.height ?? base) })

function settings(v: unknown): Settings {
  const s = check.object(v, 'settings')
  check.only(s, 'settings', ['laneWidth', 'bridge', 'traffic', 'buildings'])
  return {
    ...(s.laneWidth === undefined ? {} : { laneWidth: check.number(s.laneWidth, 'settings.laneWidth', 2, 6) }),
    ...(s.bridge === undefined ? {} : { bridge: check.fields<StreetsComponent['bridge']>(check.object(s.bridge, 'settings.bridge'), 'settings.bridge', { clearance: between(0.3, 50), spacing: between(5, 200), thickness: between(0.2, 6) }) }),
    ...(s.traffic === undefined ? {} : { traffic: check.fields<StreetsComponent['traffic']>(check.object(s.traffic, 'settings.traffic'), 'settings.traffic', { count: whole(0, 300), cars: check.strings, radius: between(0, 5000) }) }),
    ...(s.buildings === undefined ? {} : { buildings: buildingSettings(check.object(s.buildings, 'settings.buildings'), 'settings.buildings') }),
  }
}
/** Sizes, densities and how far grass or pebbles are seen; what is left out keeps its default. */
const scatter = (v: unknown, what: string) => check.fields<ScatterDef>(check.object(v, what), what, { minSize: between(0.005, 2), maxSize: between(0.005, 2), density: between(0, 1000), density10: between(0, 1000), density50: between(0, 1000), hideAt: between(0, 500) }) as ScatterDef
const buildingSettings = (v: Args, what: string): Partial<StreetsComponent['buildings']> => check.fields<StreetsComponent['buildings']>(v, what, {
  furniture: (x, w) => check.fields<FurnitureDef>(check.object(x, w), w, { lamps: (v, k) => check.boolean(v, k), spacing: between(5, 200), bins: between(0, 50), bags: between(0, 50), benches: between(0, 50), planters: between(0, 50), seed: whole(1, 1e6) }) as FurnitureDef,
  grass: (x, w) => check.boolean(x, w), lawn: scatter, pebbles: scatter, culture: (x, w) => check.oneOf(x, w, CULTURES), style: (x, w) => check.oneOf(x, w, [...BUILDING_STYLES, 'mixed'] as const), seed: whole(1, 1e6), density: between(0, 1), minFloors: whole(1, 60), maxFloors: whole(1, 60), minWidth: between(4, 200), maxWidth: between(4, 200), depth: between(5, 200), setback: between(0, 100), gap: between(0, 100),
})

const getStreets = (args: Args) => { check.only(args, 'arguments', ['entity']); return plain(describe(network(args.entity))) }

const createStreet = (args: Args) => {
  check.only(args, 'arguments', ['entity', 'points', 'curve', 'handles', 'height', 'style', 'join', 'followGround', ...Object.keys(STYLE_FIELDS)])
  editable()
  if (args.entity !== undefined) network(args.entity)
  if (!Array.isArray(args.points) || args.points.length < 2) return fail('points must be an array of at least two { x, z, height? } or { x, z, y? }.')
  const { points, style: preset, points: _p, entity: _e, curve: c, handles: h, height, join, followGround: follow, ...own } = args
  const base = height === undefined ? 0 : check.number(height, 'height', -100, 1000), at = (points as unknown[]).map((p, i) => standing(place(p, `points[${i}]`), base))
  const curve: StreetCurve = c === undefined ? 'line' : check.oneOf(c, 'curve', CURVES), handles = h === undefined ? undefined : Array.isArray(h) ? h.map((p, i) => flat(p, `handles[${i}]`)) : fail('handles must be an array of { x, z }.')
  if (handles && (at.length !== 2 || handles.length !== { line: 0, curve: 1, bezier: 2 }[curve])) fail('handles are for a street of two points: one for "curve", two for "bezier". Leave them out and the curve runs smoothly through all points.')
  const style: StreetStyle = { ...STYLES.find(s => s.id === (preset === undefined ? 'street' : check.oneOf(preset, 'style', STYLES.map(x => x.id))))!.style, ...check.fields<Required<StreetStyle>>(own, 'arguments', STYLE_FIELDS) }
  lanes(style)
  let made!: ReturnType<typeof addStreet>, id = ''
  editStreets('Draw street', (def, network) => {
    id = network
    // The entity may be new and then stands at the origin.
    const own = (p: Vec3) => (streetsOf(network) ? toLocal(network, p) : p)
    made = addStreet(def, at.map(own), curve, style, { handles: handles?.map(p => own({ ...p, y: 0 })), join: join === undefined ? true : check.boolean(join, 'join') })
    const probe = follow === undefined || check.boolean(follow, 'followGround') ? probeFor(streetsOf(network) ? network : null) : null
    if (probe) {
      const before = new Set(def.segments.map(s => s.id))
      followGround(def, made.segments, probe)
      made.segments.push(...def.segments.filter(s => !before.has(s.id)).map(s => s.id))
    }
  }, { id: args.entity as string | undefined })
  const { def } = streetsOf(id)!
  return plain({ entity: id, nodes: made.nodes, junctions: made.junctions, streets: made.segments.map(s => ({ id: s, ...facts(def, s) })) })
}

const updateStreets = (args: Args) => {
  check.only(args, 'arguments', ['entity', 'streets', 'nodes', 'settings', 'layOnGround'])
  editable()
  const found = network(args.entity), list = (v: unknown, what: string): Args[] => (v === undefined ? [] : Array.isArray(v) ? v.map((x, i) => check.object(x, `${what}[${i}]`)) : fail(`${what} must be an array.`))
  const streets = list(args.streets, 'streets').map((v, i) => {
    const what = `streets[${i}]`, { id, curve, handles, ...rest } = v, s = segmentOf(found.def, check.string(id, `${what}.id`)) ?? fail(`${what}: there is no street ${JSON.stringify(id)}. get_streets lists them.`)
    const values = check.fields<Required<Omit<StreetSegment, 'id' | 'from' | 'to' | 'curve' | 'handles' | 'ground'>>>(rest, what, { ...STYLE_FIELDS, zone: (x, w) => check.oneOf(x, w, ZONES) })
    lanes({ ...s, ...values })
    const kind = curve === undefined ? undefined : check.oneOf(curve, `${what}.curve`, CURVES), need = { line: 0, curve: 1, bezier: 2 }[kind ?? s.curve]
    const points = handles === undefined ? undefined : Array.isArray(handles) && handles.length === need ? handles.map((h, j) => flat(h, `${what}.handles[${j}]`)) : fail(`${what}.handles needs ${need} points for a ${kind ?? s.curve}.`)
    return { id: s.id, values, kind, points }
  })
  const nodes = list(args.nodes, 'nodes').map((v, i) => {
    const what = `nodes[${i}]`, { id, control, ...rest } = v, n = nodeOf(found.def, check.string(id, `${what}.id`)) ?? fail(`${what}: there is no node ${JSON.stringify(id)}. get_streets lists them.`), now = toWorld(found.id, n.position)
    const moved = Object.keys(rest).length ? place({ x: now.x, z: now.z, ...rest }, what) : null
    // Moved without a height, it keeps its height above the ground.
    return { id: n.id, control: control === undefined ? undefined : check.oneOf(control, `${what}.control`, CONTROLS), to: moved && standing(moved, n.ground === undefined ? 0 : n.position.y - n.ground - LIFT) }
  })
  const change = args.settings === undefined ? null : settings(args.settings), ground = args.layOnGround === undefined ? false : check.boolean(args.layOnGround, 'layOnGround')
  editStreets('Change streets', (def, id) => {
    for (const s of streets) {
      const target = segmentOf(def, s.id)!
      Object.assign(target, s.values)
      if (s.kind) setCurve(def, s.id, s.kind)
      if (s.points) { target.handles = s.points.map(p => { const l = toLocal(id, { ...p, y: 0 }); return { x: l.x, z: l.z } }); delete target.ground }
    }
    for (const n of nodes) {
      if (n.to) moveNode(def, n.id, toLocal(id, n.to))
      if (n.control) { const target = nodeOf(def, n.id)!; if (n.control === 'auto') delete target.control; else target.control = n.control }
    }
    if (change) applySettings(def, change)
    const probe = ground && probeFor(id)
    if (probe) drape(def, def.nodes.map(n => n.id), probe)
  }, { id: found.id })
  return plain(describe(network(found.id)))
}

const deleteStreets = (args: Args) => {
  check.only(args, 'arguments', ['entity', 'streets', 'nodes'])
  editable()
  const found = network(args.entity), streets = args.streets === undefined ? [] : check.strings(args.streets, 'streets'), nodes = args.nodes === undefined ? [] : check.strings(args.nodes, 'nodes')
  if (!streets.length && !nodes.length) fail('Name at least one of streets or nodes.')
  for (const s of streets) if (!segmentOf(found.def, s)) fail(`There is no street ${JSON.stringify(s)}. get_streets lists them.`)
  for (const n of nodes) if (!nodeOf(found.def, n)) fail(`There is no node ${JSON.stringify(n)}. get_streets lists them.`)
  editStreets('Delete streets', def => { removeSegments(def, streets); for (const n of nodes) if (nodeOf(def, n)) removeNode(def, n) }, { id: found.id })
  const { def } = streetsOf(found.id)!
  return { streets: def.segments.length, nodes: def.nodes.length }
}

const generateBuildingsTool = (args: Args) => {
  check.only(args, 'arguments', ['streets', 'remove', 'lawn', 'pebbles', 'grass', 'culture', 'style', 'seed', 'density', 'minFloors', 'maxFloors', 'minWidth', 'maxWidth', 'depth', 'setback', 'gap'])
  editable()
  const { streets, remove, ...own } = args
  if (remove !== undefined && check.boolean(remove, 'remove')) return { removed: clearBuildings() }
  const { def } = network(undefined), only = streets === undefined ? undefined : check.strings(streets, 'streets')
  for (const s of only ?? []) if (!segmentOf(def, s)) fail(`There is no street ${JSON.stringify(s)}. get_streets lists them.`)
  const made = placeBuildings({ ...(only ? { segments: only } : {}), settings: buildingSettings(own, 'arguments') }), group = buildingsGroup()
  return { made, group: group?.id ?? null, total: group ? subtree([group.id]).length - 1 : 0 }
}

const openToolWindow = async (args: Args) => {
  check.only(args, 'arguments', ['tool', 'docked'])
  const id = check.oneOf(args.tool, 'tool', [...editorTools.keys()]), docked = args.docked === undefined ? false : check.boolean(args.docked, 'docked')
  await openTool(id, !docked)
  return { tool: id, docked }
}

const TYPES = ['down', 'move', 'up', 'click', 'doubleClick', 'key'] as const
const viewportInput = async (args: Args) => {
  check.only(args, 'arguments', ['tool', 'mode', 'camera', 'events'])
  editable()
  if (args.camera !== undefined) {
    const c = check.object(args.camera, 'camera')
    check.only(c, 'camera', ['from', 'at'])
    const from = check.vec3(c.from, 'camera.from'), at = check.vec3(c.at, 'camera.at')
    try { aimViewport(from, at) } catch (e) { fail(e instanceof Error ? e.message : String(e)) }
  }
  if (args.tool !== undefined) { sceneState.tool = check.oneOf(args.tool, 'tool', ['select', 'move', 'rotate', 'scale', ...viewportTools.keys()]); openPanel('viewport') }
  if (args.mode !== undefined) { const mode = check.oneOf(args.mode, 'mode', ['draw', 'edit'] as const); if (sceneState.tool !== 'streets') fail('mode is for the tool "streets".'); streetsTool.finish(); streetTool.mode = mode }
  // The view takes up a new tool with its next frame.
  await sleep(120)
  const events = args.events === undefined ? [] : Array.isArray(args.events) ? args.events : fail('events must be an array.')
  for (const [i, v] of events.entries()) {
    const what = `events[${i}]`, e = check.object(v, what)
    check.only(e, what, ['type', 'x', 'y', 'at', 'button', 'shift', 'ctrl', 'alt', 'key'])
    const type = check.oneOf(e.type, `${what}.type`, TYPES), flag = (k: 'shift' | 'ctrl' | 'alt') => (e[k] === undefined ? false : check.boolean(e[k], `${what}.${k}`))
    const mods = { shift: flag('shift'), ctrl: flag('ctrl'), alt: flag('alt') }
    if (type === 'key') { activeTool()?.keyDown?.(new KeyboardEvent('keydown', { key: check.string(e.key, `${what}.key`, true), shiftKey: mods.shift, ctrlKey: mods.ctrl, altKey: mods.alt })); continue }
    let x: number, y: number
    if (e.at !== undefined) {
      const view = toolView() ?? fail('The 3D view is not visible. Ask the user to show it (Window > Scene).'), p = view.project(check.vec3(e.at, `${what}.at`)), canvas = view.scene.getEngine().getRenderingCanvas()!
      if (!p) return fail(`${what}.at is behind the camera.`)
      x = p.x / canvas.clientWidth; y = p.y / canvas.clientHeight
      if (x < 0 || x > 1 || y < 0 || y > 1) fail(`${what}.at is outside the picture.`)
    } else { x = check.number(e.x, `${what}.x`, 0, 1); y = check.number(e.y, `${what}.y`, 0, 1) }
    try { sendViewportInput({ type, x, y, button: e.button === undefined ? 0 : check.integer(e.button, `${what}.button`, 0, 2), ...mods } satisfies SyntheticInput) } catch (error) { fail(error instanceof Error ? error.message : String(error)) }
    await sleep(20)
  }
  return { tool: sceneState.tool, hint: activeTool()?.hint?.() ?? '', selection: [...sceneState.selection], ...(sceneState.tool === 'streets' ? { mode: streetTool.mode, node: streetTool.node, street: streetTool.segment } : {}) }
}

export const streetTools = {
  get_streets: getStreets, create_street: createStreet, update_streets: updateStreets, delete_streets: deleteStreets, generate_buildings: generateBuildingsTool, open_tool_window: openToolWindow, viewport_input: viewportInput,
}
