/** The street panel's data and actions. The panel itself only draws them, docked or in its own window. */
import type { StreetControl, StreetCurve, StreetsComponent, StreetSegment } from '@studio/runtime/types'
import { sceneState } from '@/stores/scene'
import { openPanel } from '@/stores/ui'
import type { EditorTool } from '@/windows/registry'
import { drape, followGround, moveNode, nodeOf, reverse, segmentOf, setCurve, splitSegment, STYLES, type StreetStyle } from './ops'
import { furnitureOf } from './furniture'
import { buildingsGroup, clearBuildings, clearFurniture, furnitureGroup, furnitureIn, placeFurniture, editStreets, facts, layoutOf, placeBuildings, probeFor, scatterOf, setScatter, streetsEntity, streetTool as tool } from './state'
import { streetsTool } from './tool'
import { brush, chooseArea, clearAreas } from './areas'
import { fleet, fleetOf, hasFleet } from './fleet'
import type { Culture, FurnitureDef, ScatterDef } from '@studio/runtime/types'
import { GENERATED_TAG } from './generate'

const round = (v: number) => Math.round(v * 100) / 100
export type SegmentChange = Partial<Pick<StreetSegment, 'forward' | 'backward' | 'median' | 'sidewalk' | 'speed' | 'zone'>>
export type Settings = Partial<Pick<StreetsComponent, 'laneWidth'>> & { bridge?: Partial<StreetsComponent['bridge']>; traffic?: Partial<StreetsComponent['traffic']>; buildings?: Partial<StreetsComponent['buildings']> }

export function streetPanelState() {
  const e = streetsEntity.value, def = e?.components.streets, layout = def && layoutOf(def), node = def && tool.node ? nodeOf(def, tool.node) : undefined, segment = def && tool.segment ? segmentOf(def, tool.segment) : undefined
  const laid = node && layout?.nodes.get(node.id), group = buildingsGroup()
  return {
    brush: { ...brush }, furniture: def ? furnitureOf(def.buildings) : null, furnished: furnitureGroup() ? furnitureIn(furnitureGroup()!.id).length : 0, areas: def?.areas?.length ?? 0, scatter: def ? scatterOf(def.buildings) : null, vehicles: fleetOf(def?.traffic.cars ?? []), thaiVehicles: hasFleet('Thai'), painting: sceneState.tool === 'building-areas', open: !!sceneState.doc, locked: sceneState.playState !== 'stopped', name: e?.name ?? null, active: sceneState.tool === 'streets',
    mode: tool.mode, curve: tool.curve, height: tool.height, style: { ...tool.style },
    streets: def?.segments.length ?? 0, junctions: layout ? [...layout.nodes.values()].filter(n => n.kind === 'junction').length : 0,
    node: node ? { id: node.id, junction: laid?.kind === 'junction', control: node.control ?? 'auto', effective: laid?.control ?? 'none', height: node.ground === undefined ? null : round(node.position.y - node.ground), y: round(node.position.y) } : null,
    segment: segment ? { ...segment, ground: undefined, handles: undefined, ...facts(def!, segment.id) } : null,
    settings: def ? { laneWidth: def.laneWidth, bridge: { ...def.bridge }, traffic: { ...def.traffic }, buildings: { ...def.buildings } } : null,
    generated: group ? sceneState.doc!.entities.filter(b => b.parent === group.id && b.tags?.includes(GENERATED_TAG)).length : 0,
  }
}
export type StreetPanelState = ReturnType<typeof streetPanelState>

export function applySettings(def: StreetsComponent, s: Settings): void {
  if (s.laneWidth) def.laneWidth = s.laneWidth
  Object.assign(def.bridge, s.bridge); Object.assign(def.traffic, s.traffic); Object.assign(def.buildings, s.buildings)
  // A change of culture takes the cars along, unless someone chose their own.
  const { culture } = s.buildings ?? {}
  if (culture && !s.traffic?.cars && fleetOf(def.traffic.cars) !== 'own') def.traffic.cars = fleet(culture)
}
const chosen = (): string => { if (!tool.segment) throw new Error('Select a street first'); return tool.segment }
const change = (label: string, key: string, fn: (def: StreetsComponent) => void): void => { stopped(); editStreets(label, fn, { key: `streets.${key}` }) }
/** The scene of a running game is not edited. */
const stopped = (): void => { if (sceneState.playState !== 'stopped') throw new Error('Stop the game first') }

export const streetPanel: EditorTool<StreetPanelState> = {
  id: 'streets', title: 'Streets', icon: 'fa-solid fa-road', width: 360, height: 820, state: streetPanelState,
  actions: {
    mode: (mode: 'draw' | 'edit') => { stopped(); streetsTool.finish(); tool.mode = mode; sceneState.tool = 'streets'; openPanel('viewport') },
    brush: chooseArea,
    scatter: ({ kind, values }: { kind: 'lawn' | 'pebbles'; values: Partial<ScatterDef> }) => { stopped(); setScatter(kind, values) },
    clearAreas: () => { stopped(); clearAreas() },
    vehicles: (culture: Culture) => change('Change vehicles', 'vehicles', def => { def.traffic.cars = fleet(culture) }),
    paint: () => { stopped(); sceneState.tool = 'building-areas'; openPanel('viewport') },
    leave: () => { sceneState.tool = 'move' },
    curve: (curve: StreetCurve) => { if (tool.mode === 'edit' && tool.segment) stopped(); streetsTool.chooseCurve(curve) },
    height: (metres: number) => { tool.height = metres },
    style: (style: Partial<StreetStyle>) => { Object.assign(tool.style, style) },
    preset: (id: string) => {
      const style = STYLES.find(s => s.id === id)?.style
      if (!style) return
      tool.style = { ...style }
      const { segment } = tool
      if (tool.mode === 'edit' && segment) change('Change street', `preset:${segment}`, def => Object.assign(segmentOf(def, segment)!, style))
    },
    segment: (values: SegmentChange) => { const id = chosen(); change('Change street', `segment:${id}:${Object.keys(values).join()}`, def => Object.assign(segmentOf(def, id)!, values)) },
    segmentCurve: (curve: StreetCurve) => { const id = chosen(); change('Change kind of curve', `curve:${id}`, def => setCurve(def, id, curve)) },
    node: ({ control, height }: { control?: StreetControl; height?: number }) => {
      const id = tool.node
      if (!id) throw new Error('Select a point first')
      change(control ? 'Change junction' : 'Change height of street', `node:${id}:${control ? 'control' : 'height'}`, def => {
        const n = nodeOf(def, id)!
        if (control) { if (control === 'auto') delete n.control; else n.control = control }
        if (height !== undefined) moveNode(def, id, { ...n.position, y: (n.ground ?? 0) + height })
      })
    },
    raise: (by: number) => { stopped(); streetsTool.raise(by) },
    reverse: () => { const id = chosen(); stopped(); editStreets('Turn street round', def => reverse(def, id)) },
    split: () => { const id = chosen(); stopped(); tool.node = editStreets('Add point to street', def => splitSegment(def, id, layoutOf(def).segments.get(id)!.path.length / 2)); tool.segment = null },
    drape: () => {
      stopped()
      const { node, segment } = tool
      editStreets('Lay street on ground', (def, id) => { const probe = probeFor(id), s = segment && segmentOf(def, segment); if (probe) drape(def, node ? [node] : s ? [s.from, s.to] : def.nodes.map(n => n.id), probe) })
    },
    follow: () => { stopped(); const { segment } = tool; editStreets('Follow the ground', (def, id) => { const probe = probeFor(id); if (probe) followGround(def, segment ? [segment] : def.segments.map(s => s.id), probe) }) },
    remove: () => { stopped(); streetsTool.remove() },
    settings: (values: Settings) => change('Street settings', `settings:${JSON.stringify(values, (_, v: unknown) => (typeof v === 'object' ? v : 0))}`, def => applySettings(def, values)),
    generate: ({ selected }: { selected?: boolean } = {}) => { stopped(); return placeBuildings(selected ? { segments: [chosen()] } : {}) },
    newSeed: () => { stopped(); return placeBuildings({ settings: { seed: 1 + Math.floor(Math.random() * 9999) } }) },
    clear: () => { stopped(); return clearBuildings() },
    furniture: (values: Partial<FurnitureDef>) => change('Furniture settings', `furniture:${Object.keys(values).join()}`, def => { def.buildings.furniture = { ...def.buildings.furniture, ...values } }),
    furnish: () => { stopped(); return placeFurniture() },
    newFurnitureSeed: () => { stopped(); return placeFurniture({ seed: 1 + Math.floor(Math.random() * 9999) }) },
    clearFurniture: () => { stopped(); return clearFurniture() },
  },
}
