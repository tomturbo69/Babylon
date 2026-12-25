/** Shared scene/project data model. Everything here is plain JSON and is what is stored on disk. */
export interface Vec3 { x: number; y: number; z: number }
export type PrimitiveShape = 'box' | 'sphere' | 'cylinder' | 'cone' | 'capsule' | 'torus' | 'plane' | 'ground'
/** `drawDistance`: metres from the camera beyond which the mesh is left out while playing. Missing or 0 = never. Neighbours vanish together. */
export type MeshComponent =
  | { kind: 'primitive'; shape: PrimitiveShape; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number }
  | { kind: 'model'; src: string; castShadows?: boolean; receiveShadows?: boolean; drawDistance?: number; animation?: string; animationLoop?: boolean }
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
}
export interface CameraComponent { fovDeg: number; near: number; far: number; main: boolean; postFx: PostFx }
export interface PhysicsComponent { body: 'static' | 'dynamic' | 'kinematic'; shape: 'auto' | 'box' | 'sphere' | 'capsule' | 'cylinder' | 'convex' | 'mesh'; mass: number; friction: number; restitution: number; linearDamping?: number; angularDamping?: number; trigger?: boolean }
export interface AudioComponent { src: string; volume: number; loop: boolean; autoplay: boolean; spatial: boolean; maxDistance?: number }
export interface ScriptRef { src: string; enabled?: boolean; props?: Record<string, unknown> }
export interface EntityComponents { mesh?: MeshComponent; material?: string | MaterialDef; light?: LightComponent; camera?: CameraComponent; physics?: PhysicsComponent; audio?: AudioComponent; scripts?: ScriptRef[] }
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

export interface ProjectSettings {
  formatVersion: 1; name: string; version: string; startScene: string
  window: { title: string; width: number; height: number; fullscreen: boolean; resizable: boolean }
  rendering: { antialias: boolean; maxPixelRatio: number }
  physics: { gravity: Vec3; fixedTimeStep: number }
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
