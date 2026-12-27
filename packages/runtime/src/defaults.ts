import type { CameraComponent, EntityComponents, EntityDef, EnvironmentDef, FurnitureDef, GrassPatchDef, LightComponent, LightKind, MaterialDef, MaterialLayer, NetworkComponent, NetworkSettings, PhysicsComponent, PostFx, ProjectSettings, ScatterDef, SceneDoc, StreetsComponent, Transform } from './types'

export const newId = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 16)

export const defaultTransform = (): Transform => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })

export function createEntity(partial: Partial<Omit<EntityDef, 'transform'>> & { transform?: Partial<Transform> } = {}): EntityDef {
  return {
    id: partial.id ?? newId(),
    name: partial.name ?? 'Entity',
    parent: partial.parent ?? null,
    enabled: partial.enabled ?? true,
    ...(partial.static ? { static: true } : {}),
    ...(partial.tags ? { tags: [...partial.tags] } : {}),
    transform: { ...defaultTransform(), ...partial.transform },
    components: partial.components ?? {},
  }
}

export const defaultMaterial = (): MaterialDef => ({ color: '#38bdf8', emissive: '#000000', emissiveIntensity: 1, metallic: 0.45, roughness: 0.28, clearCoat: 0.3, clearCoatRoughness: 0.05, alpha: 1 })

export function defaultLight(kind: LightKind = 'point'): LightComponent {
  switch (kind) {
    case 'directional': return { kind, color: '#fff7ed', intensity: 1.6, castShadows: true }
    case 'spot': return { kind, color: '#ffffff', intensity: 200, range: 30, angleDeg: 45, castShadows: true }
    case 'hemispheric': return { kind, color: '#ffffff', intensity: 0.5, groundColor: '#1a1f2e' }
    case 'point': return { kind, color: '#38bdf8', intensity: 60, range: 25, castShadows: false }
  }
}

export const defaultPostFx = (): PostFx => ({
  toneMapping: 'aces', exposure: 1.1, contrast: 1.15,
  bloom: true, bloomWeight: 0.32, bloomThreshold: 0.72,
  vignette: true, vignetteWeight: 1.4, fxaa: true, msaaSamples: 4,
  chromaticAberration: 0, grain: 0, ssao: false, depthOfField: false, focusDistance: 10, sunShafts: 0, sharpen: 0, volumetricFog: 0, clouds: 0, lut: '', lutWeight: 1,
})

export const defaultCamera = (): CameraComponent => ({ fovDeg: 60, near: 0.1, far: 500, main: true, postFx: defaultPostFx() })
export const defaultPhysics = (): PhysicsComponent => ({ body: 'dynamic', shape: 'auto', mass: 1, friction: 0.5, restitution: 0.1, linearDamping: 0, angularDamping: 0.05 })
export const defaultNetwork = (): NetworkComponent => ({ authority: 'owner', transform: 'full', rate: 0, range: 0, transfer: 'request', ownerLeft: 'destroy', maxSpeed: 0, predict: false })
export const defaultNetworkSettings = (): NetworkSettings => ({ topology: 'server', server: '', port: 7777, maxPlayers: 8, sendRate: 20, interpolation: 0.1, maxBytes: 128 * 1024, clientObjects: true, direct: true, iceServers: [] })
export const defaultGrass = (): GrassPatchDef => ({
  single: false, width: 4, depth: 4, density: 240, bladesPerTuft: 2, bladeHeight: 0.14, bladeWidth: 0.016,
  color: '#699342', seed: 1, windStrength: 0.35, windDistance: 16, lodDistance: 15, drawDistance: 55,
})

/** What Generate sows: blades by their height, pebbles by their width. */
export const defaultLawn = (): ScatterDef => ({ minSize: 0.08, maxSize: 0.18, density: 240, density10: 80, density50: 15, hideAt: 90 })
export const defaultFurniture = (): FurnitureDef => ({ lamps: true, spacing: 25, bins: 2, bags: 2, benches: 1, planters: 2, seed: 1 })
export const defaultPebbles = (): ScatterDef => ({ minSize: 0.025, maxSize: 0.1, density: 8, density10: 3, density50: 0.3, hideAt: 70 })
export const defaultStreets = (): StreetsComponent => ({
  nodes: [], segments: [], laneWidth: 3.5, bridge: { clearance: 2.5, spacing: 24, thickness: 1 },
  traffic: { count: 12, cars: [], radius: 250 },
  buildings: { style: 'mixed', seed: 1, density: 0.9, minFloors: 2, maxFloors: 8, minWidth: 12, maxWidth: 24, depth: 14, setback: 2, gap: 2 },
})
export const defaultEnvironment = (): EnvironmentDef => ({
  clearColor: '#171b24', ambientIntensity: 0.45, ambientColor: '#ffffff', iblIntensity: 1, iblTexture: '', skybox: false,
  fog: { enabled: false, color: '#171b24', density: 0.01 },
})

export const defaultSettings = (name: string): ProjectSettings => ({
  formatVersion: 1, name, version: '1.0.0', startScene: 'Assets/Scenes/Main.scene.json',
  window: { title: name, width: 1280, height: 720, fullscreen: false, resizable: true },
  rendering: { antialias: true, maxPixelRatio: 2 },
  physics: { gravity: { x: 0, y: -9.81, z: 0 }, fixedTimeStep: 1 / 60 },
  network: defaultNetworkSettings(),
  build: { includeAllAssets: false, maxTextureSize: 4096, icon: '' },
})

/** A new scene with a camera and a sun, so that it renders and plays immediately. */
export const defaultScene = (name = 'Main'): SceneDoc => ({
  formatVersion: 1, name, environment: defaultEnvironment(),
  entities: [
    createEntity({ name: 'Main Camera', transform: { position: { x: 0, y: 3, z: -10 }, rotation: { x: 10, y: 0, z: 0 } }, components: { camera: defaultCamera() } }),
    createEntity({ name: 'Sun', transform: { position: { x: 8, y: 12, z: -8 }, rotation: { x: 50, y: -40, z: 0 } }, components: { light: defaultLight('directional') } }),
  ],
})

/** Overlays only the defined values, so `undefined` and missing keys both mean "default". */
function merge<T extends object>(defaults: T, value: Partial<T> | null | undefined): T {
  const out = { ...defaults }
  for (const [k, v] of Object.entries(value ?? {})) if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v
  return out
}
/** Fills what hand-written or older files leave out. Unknown values would otherwise reach the GPU as NaN. */
export function completeEnvironment(e: Partial<EnvironmentDef> | null | undefined): EnvironmentDef {
  const base = defaultEnvironment()
  return { ...merge(base, e), fog: merge(base.fog, e?.fog) }
}
export function completeNetworkSettings(n: Partial<NetworkSettings> | null | undefined): NetworkSettings {
  const s = merge(defaultNetworkSettings(), n)
  return { ...s, sendRate: Math.min(60, Math.max(1, s.sendRate)), maxPlayers: Math.min(64, Math.max(1, Math.round(s.maxPlayers))), maxBytes: Math.max(8192, s.maxBytes) }
}
export const MAX_LAYERS = 4
export const defaultLayer = (): MaterialLayer => ({
  albedo: '', normal: '', roughness: '', metallic: '', height: '', size: 3, offsetX: 0, offsetZ: 0, rotation: 0, opacity: 1,
  coverage: 0.4, patchSize: 4, heightBlend: 0.6, relief: 0.02, tint: '#ffffff', untile: true, normalStrength: 1, roughnessScale: 1, specular: 1,
})
export const completeLayer = (l: Partial<MaterialLayer> | null | undefined): MaterialLayer => merge(defaultLayer(), l)
export const completeMaterial = (m: Partial<MaterialDef> | null | undefined): MaterialDef => merge({ ...defaultMaterial(), clearCoat: 0, clearCoatRoughness: 0 }, m)
/** Also drops segments whose ends do not exist and joins that lead back to where they start. */
export function completeStreets(value: Partial<StreetsComponent>): StreetsComponent {
  const base = defaultStreets(), s = merge(base, value)
  const nodes = (Array.isArray(s.nodes) ? s.nodes : []).filter(n => n?.id && n.position), known = new Set(nodes.map(n => n.id))
  return {
    ...s, nodes, bridge: merge(base.bridge, s.bridge), traffic: merge(base.traffic, s.traffic), buildings: merge(base.buildings, s.buildings),
    segments: (Array.isArray(s.segments) ? s.segments : []).filter(g => g?.id && g.from !== g.to && known.has(g.from) && known.has(g.to)),
  }
}
export function completeEntity(e: Partial<EntityDef> & { id: string }): EntityDef {
  const t = e.transform, base = defaultTransform(), c: EntityComponents = { ...e.components }
  if (c.light) c.light = merge<LightComponent>(defaultLight(c.light.kind), c.light)
  if (c.camera) c.camera = { ...merge(defaultCamera(), c.camera), postFx: merge(defaultPostFx(), c.camera.postFx) }
  if (c.physics) c.physics = merge(defaultPhysics(), c.physics)
  if (c.network) c.network = merge(defaultNetwork(), c.network)
  if (c.grass) c.grass = merge(defaultGrass(), c.grass)
  if (c.streets) c.streets = completeStreets(c.streets)
  return {
    ...e, id: e.id, name: e.name ?? 'Entity', parent: e.parent ?? null, enabled: e.enabled ?? true, components: c,
    transform: { position: merge(base.position, t?.position), rotation: merge(base.rotation, t?.rotation), scale: merge(base.scale, t?.scale) },
  }
}
