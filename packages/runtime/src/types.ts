/** Shared scene/project data model. Everything here is plain JSON and is what is stored on disk. */
export interface Vec3 { x: number; y: number; z: number }
export type PrimitiveShape = 'box' | 'sphere' | 'cylinder' | 'cone' | 'capsule' | 'torus' | 'plane' | 'ground'
/** `drawDistance`: metres from the camera beyond which the mesh is left out while playing. Missing or 0 = never. Neighbours vanish together. */
export type MeshComponent =
  | { kind: 'primitive'; shape: PrimitiveShape; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number }
  | { kind: 'model'; src: string; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number; animation?: string; animationLoop?: boolean }
  | BuildingMesh | CarMesh
export type BuildingStyle = 'office' | 'apartment' | 'deco' | 'house' | 'warehouse'
/** A generated building. Its origin is the middle of the ground floor and its front faces +Z. Metres; `seed` varies details; `base` is how far the walls reach into the ground. */
export interface BuildingMesh { kind: 'building'; style: BuildingStyle; width: number; depth: number; floors: number; seed?: number; color?: string; base?: number; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number }
/** The engine's own car, facing +Z with its wheels on the ground. Without a colour, `seed` chooses one. */
export interface CarMesh { kind: 'car'; body?: 'sedan' | 'coupe' | 'wagon' | 'van'; color?: string; seed?: number; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number }
export type ShaderParamValue = number | boolean | string | number[]
/** Contents of a *.mat.json file, or an inline material. Colours are '#rrggbb' (sRGB). Texture values are project paths. */
export interface MaterialDef {
  color: string; emissive: string; emissiveIntensity?: number
  metallic: number; roughness: number; clearCoat?: number; clearCoatRoughness?: number; alpha: number
  /** Legacy procedural pattern from the template: 'grid' | 'checker' | 'carbon' | ''. */
  texturePattern?: string
  albedoTexture?: string; normalTexture?: string; ormTexture?: string; emissiveTexture?: string
  tiling?: { u: number; v: number }; doubleSided?: boolean; unlit?: boolean
  /** Path of a *.pbr.glsl surface shader. */
  shader?: string; shaderParams?: Record<string, ShaderParamValue>
}
export type LightKind = 'directional' | 'point' | 'spot' | 'hemispheric'
export interface LightComponent { kind: LightKind; color: string; intensity: number; range?: number; angleDeg?: number; castShadows?: boolean; groundColor?: string }
export interface PostFx {
  toneMapping: 'none' | 'standard' | 'aces' | 'neutral'; exposure: number; contrast: number
  bloom: boolean; bloomWeight: number; bloomThreshold: number
  vignette: boolean; vignetteWeight: number; fxaa: boolean; msaaSamples: 1 | 2 | 4 | 8
  chromaticAberration: number; grain: number; ssao: boolean; depthOfField: boolean; focusDistance: number
  /** Light streaming past the edges of things in front of the sun, 0 to 1. */
  sunShafts: number
  /** Crisper edges, 0 to 1. */
  sharpen: number
  /** Fog in which light and shadow can be seen, 0 to 1. */
  volumetricFog: number
  /** How much of the sky volumetric clouds cover, 0 to 1. */
  clouds: number
  /** Path of a .cube colour table, or '', and how strongly it is applied, 0 to 1. */
  lut: string; lutWeight: number
}
export interface CameraComponent { fovDeg: number; near: number; far: number; main: boolean; postFx: PostFx }
export interface PhysicsComponent { body: 'static' | 'dynamic' | 'kinematic'; shape: 'auto' | 'box' | 'sphere' | 'capsule' | 'cylinder' | 'convex' | 'mesh'; mass: number; friction: number; restitution: number; linearDamping?: number; angularDamping?: number; trigger?: boolean }
export interface AudioComponent { src: string; volume: number; loop: boolean; autoplay: boolean; spatial: boolean; maxDistance?: number }
export interface ScriptRef { src: string; enabled?: boolean; props?: Record<string, unknown> }
/** line: straight; curve: bends towards one point; bezier: two handles, one for each end. */
export type StreetCurve = 'line' | 'curve' | 'bezier'
/** auto: traffic lights where big streets meet, stop signs at small crossings, and the side street gives way where three meet. */
export type StreetControl = 'auto' | 'lights' | 'stop' | 'yield' | 'none'
/** End of streets, and where three or more meet a junction. `ground`: measured height of the ground, kept up to date by the editor. */
export interface StreetNode { id: string; position: Vec3; control?: StreetControl; ground?: number }
export interface StreetSegment {
  id: string; from: string; to: string; curve: StreetCurve
  /** One point for a curve, two for a bezier. Missing ones are chosen so that the street is straight. */
  handles?: { x: number; z: number }[]
  /** Lanes in the direction from -> to, and against it. Traffic drives on the right. */
  forward: number; backward: number
  /** Width in metres of the strip between the two directions; 0 = painted line only. */
  median?: number
  /** Width in metres of the pavement on both sides; 0 = none, as on a highway. */
  sidewalk?: number
  /** Speed limit in km/h. */
  speed?: number
  /** What the building generator puts beside it; missing = the generator's own style. */
  zone?: BuildingStyle | 'mixed' | 'none'
  /** Measured height of the ground below at equal distances from start to end, kept up to date by the editor. */
  ground?: number[]
}
export interface StreetBridge {
  /** Metres above the ground from which the street stands on pillars; below that it lies on a solid ramp. */ clearance: number
  /** Metres between pillars. */ spacing: number
  /** Thickness of the deck in metres. */ thickness: number
}
export type StreetSurface = 'asphalt' | 'sidewalk' | 'concrete' | 'marking' | 'metal'
export interface StreetTrafficDef {
  /** Cars on the streets while playing. */ count: number
  /** Models (.glb) or prefabs to drive, chosen at random; empty = built-in cars. They face +Z. A plain white material called "Paint" gets another colour in each car. */ cars: string[]
  /** Metres around the camera within which the cars stay; 0 = anywhere. */ radius: number
}
/** Settings the building generator was last run with. */
export interface StreetBuildingsDef {
  style: BuildingStyle | 'mixed'; seed: number; density: number
  minFloors: number; maxFloors: number; minWidth: number; maxWidth: number; depth: number
  /** Metres between the pavement and the front, and between neighbours. */ setback: number; gap: number
}
/** A network of streets, in the space of its entity. Streets that share a node are connected. */
export interface StreetsComponent {
  nodes: StreetNode[]; segments: StreetSegment[]
  laneWidth: number; bridge: StreetBridge
  /** Material files that replace the built-in ones. Textures repeat once per 4 metres. */
  materials?: Partial<Record<StreetSurface, string>>
  traffic: StreetTrafficDef; buildings: StreetBuildingsDef
}
/**
 * Makes an entity exist for everyone in a network game. Which fields of its scripts are sent is up to the scripts (`static synced`).
 */
export interface NetworkComponent {
  /** Whose word counts: 'owner' = the player it belongs to, 'server' = the host, whoever controls it. */
  authority: 'owner' | 'server'
  /** What is sent of its place: nothing, only the position, or position and rotation. */
  transform: 'none' | 'position' | 'full'
  /** Updates per second at most; 0 = as often as the project settings say. */
  rate: number
  /** Metres from a player beyond which it does not exist for them; 0 = it always exists. */
  range: number
  /** Whether other players may take it over: never, if its scripts agree, or always. */
  transfer: 'fixed' | 'request' | 'free'
  /** What happens to it when its owner leaves: it goes too, or the host takes care of it. */
  ownerLeft: 'destroy' | 'keep'
  /** Metres per second; a server puts back what a player moves faster than that. 0 = not checked. */
  maxSpeed: number
  /** With authority 'server': the player who controls it does not wait for the server, see `onNetInput` and `onNetStep`. */
  predict: boolean
}
export interface EntityComponents { network?: NetworkComponent; streets?: StreetsComponent; mesh?: MeshComponent; material?: string | MaterialDef; light?: LightComponent; camera?: CameraComponent; physics?: PhysicsComponent; audio?: AudioComponent; scripts?: ScriptRef[] }
/** Rotation is Euler degrees (Babylon YXZ yaw/pitch/roll order), local to the parent. +Z is forward. */
export interface Transform { position: Vec3; rotation: Vec3; scale: Vec3 }
/** `static`: never moves while playing, nor does anything above it, so the engine draws and simulates it far more cheaply. */
export interface EntityDef { id: string; name: string; parent: string | null; enabled: boolean; static?: boolean; tags?: string[]; transform: Transform; components: EntityComponents }
export interface EnvironmentDef {
  clearColor: string; ambientIntensity: number; ambientColor: string; iblIntensity: number
  /** '' = built-in procedural studio IBL; otherwise a .env/.hdr project path. */
  iblTexture: string; skybox: boolean
  fog: { enabled: boolean; color: string; density: number }
}
export interface SceneDoc { formatVersion: 1; name: string; environment: EnvironmentDef; entities: EntityDef[] }
/** *.prefab.json: entities[0] is the root (parent null). Ids are remapped at instantiation. */
export interface PrefabDoc { formatVersion: 1; name: string; entities: EntityDef[] }

export interface NetworkSettings {
  /** 'server': the host decides, everyone talks to it. 'peer': players decide about what is theirs and talk to each other directly. */
  topology: 'server' | 'peer'
  /** Address of the server where players meet, e.g. wss://play.example.com. Empty: the game itself, on this computer or in the local network. */
  server: string
  /** Port on which the game opens a server. */
  port: number
  maxPlayers: number
  /** Messages per second. */
  sendRate: number
  /** Seconds that others are shown in the past at least, so that their movement is smooth. */
  interpolation: number
  /** Bytes per second to one player at most. */
  maxBytes: number
  /** On a server: whether players may create things that belong to them. */
  clientObjects: boolean
  /** Whether players among equals connect directly (WebRTC) instead of over the server. */
  direct: boolean
  /** STUN and TURN servers, which direct connections over the internet need, e.g. stun:stun.example.com:3478. */
  iceServers: string[]
}
export interface ProjectSettings {
  formatVersion: 1; name: string; version: string; startScene: string
  window: { title: string; width: number; height: number; fullscreen: boolean; resizable: boolean }
  rendering: { antialias: boolean; maxPixelRatio: number }
  physics: { gravity: Vec3; fixedTimeStep: number }
  /** Missing in projects from before there were network games. */
  network?: Partial<NetworkSettings>
  /** icon: project path of a square image for the exported executable and the web favicon. */
  build: { includeAllAssets: boolean; maxTextureSize: number; icon?: string }
}
/** game/manifest.json in a build. */
export interface GameManifest { settings: ProjectSettings; builtAt: string; assets: string[] }

/** Output of the Rust surface-shader compiler; what a fetch of a *.pbr.glsl asset returns. */
export interface CompiledShader {
  name: string
  uniforms: ShaderUniform[]
  textures: { name: string; label: string }[]
  /** GLSL bodies. Empty string when absent. definitions = helper functions shared by both stages. */
  definitions: string; vertex: string; surface: string
  /** 1-based source line at which each block starts, for mapping GLSL compiler errors. */
  lines: { definitions: number; vertex: number; surface: number }
  /** Shader uses the built-in `time` value. */
  usesTime: boolean
}
export interface ShaderUniform { name: string; type: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'color'; label: string; default: ShaderParamValue; min?: number; max?: number }
/** Exposed fields of a script, found by static analysis in Rust. */
export interface ScriptInfo { className: string; kind: 'behaviour' | 'legacy' | 'module'; fields: ScriptField[] }
export interface ScriptField { name: string; type: 'number' | 'string' | 'boolean' | 'color' | 'vec3' | 'asset'; default: unknown; label: string; tooltip?: string; min?: number; max?: number; step?: number }
