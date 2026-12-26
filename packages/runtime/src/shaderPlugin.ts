import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { CompiledShader, ShaderParamValue, ShaderUniform } from './types'

/** GLSL source-string number given to user code with #line, so that driver errors can be told apart from engine code. */
export const USER_SOURCE_ID = 7
const PREFIX = 'su_'
const STRUCTS = `struct ${PREFIX}Vertex { vec3 position; vec3 normal; vec2 uv; };
struct ${PREFIX}Surface { vec3 albedo; float alpha; float metallic; float roughness; float occlusion; vec3 normal; vec3 emissive; vec2 uv; vec3 worldPosition; vec3 viewDirection; };`
const SIZES: Record<ShaderUniform['type'], number> = { float: 1, int: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, color: 3 }
const GLSL_TYPES = ['', 'float', 'vec2', 'vec3', 'vec4'] as const

/** Shader source with every user-chosen global renamed, so it can never collide with Babylon's own names. */
interface Mangled { definitions: string; vertex: string; surface: string }

function mangle(shader: CompiledShader): Mangled {
  // '$' is not GLSL, but inside a comment it would be read as a substitution by the code injection.
  const clean = (s: string) => s.replaceAll('\r\n', '\n').replaceAll('$', ' ')
  const definitions = clean(shader.definitions)
  const replacements = new Map<string, string>([['time', PREFIX + 'time'], ['Vertex', PREFIX + 'Vertex'], ['Surface', PREFIX + 'Surface']])
  const declared = [
    /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)/gm,
    /\bstruct\s+([A-Za-z_]\w*)/g,
    /\bconst\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+([A-Za-z_]\w*)/g,
    /\b(?!return\b|else\b)[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*\([^(){};]*\)\s*\{/g,
  ]
  for (const pattern of declared) for (const match of definitions.matchAll(pattern)) replacements.set(match[1]!, PREFIX + match[1])
  for (const u of shader.uniforms) {
    const name = PREFIX + u.name
    replacements.set(u.name, u.type === 'bool' ? `(${name} > 0.5)` : u.type === 'int' ? `int(${name})` : name)
  }
  for (const t of shader.textures) replacements.set(t.name, PREFIX + t.name)
  // Not preceded by '.', so struct members such as `s.albedo` keep their name even if a uniform is called `albedo`.
  const rename = (s: string) => s.replace(/(?<![\w.])[A-Za-z_]\w*/g, word => replacements.get(word) ?? word)
  return { definitions: rename(definitions), vertex: rename(clean(shader.vertex)), surface: rename(clean(shader.surface)) }
}

const block = (line: number, code: string) => (code.trim() ? `#line ${Math.max(1, line)} ${USER_SOURCE_ID}\n${code}\n#line 1 0\n` : '')
const uniformList = (shader: CompiledShader) => [
  ...shader.uniforms.map(u => ({ name: PREFIX + u.name, size: SIZES[u.type], type: GLSL_TYPES[SIZES[u.type]]! as string })),
  { name: PREFIX + 'time', size: 1, type: 'float' },
]
const samplerDeclarations = (shader: CompiledShader) => shader.textures.map(t => `uniform sampler2D ${PREFIX}${t.name};\n`).join('')

// The compiler returns bodies without signatures; their parameters are always `v` and `s`.
const vertexFunction = (s: CompiledShader, m: Mangled) =>
  // Helpers are shared by both stages but derivatives do not exist in the vertex stage.
  `#define dFdx(x) ((x)*0.0)\n#define dFdy(x) ((x)*0.0)\n#define fwidth(x) ((x)*0.0)\n${block(s.lines.definitions, m.definitions)}void studioVertex(inout ${PREFIX}Vertex v) {\n${block(s.lines.vertex, m.vertex)}}\n#undef dFdx\n#undef dFdy\n#undef fwidth\n`
const surfaceFunction = (s: CompiledShader, m: Mangled) =>
  `${block(s.lines.definitions, m.definitions)}void studioSurface(inout ${PREFIX}Surface s) {\n${block(s.lines.surface, m.surface)}}\n`

/** Removes the internal prefix and splits a WebGL info log into errors positioned in the user's file (line 0 = engine code). */
export function parseShaderLog(log: string): { line: number; message: string }[] {
  const errors: { line: number; message: string }[] = []
  for (const raw of log.split(/\r?\n|\0/)) {
    const match = /ERROR:\s*(\d+):(\d+):\s*(.*)/.exec(raw)
    if (match) errors.push({ line: Number(match[1]) === USER_SOURCE_ID ? Number(match[2]) : 0, message: match[3]!.replaceAll(PREFIX, '').trim() })
  }
  return errors
}

/** A self-contained WebGL2 program containing the user's code, for linting. Parse its info logs with parseShaderLog. */
export function compileSurfaceShaderHarness(shader: CompiledShader): { vertex: string; fragment: string } {
  const m = mangle(shader)
  const head = `#version 300 es\nprecision highp float;\nprecision highp int;\n#define texture2D texture\n${uniformList(shader).map(u => `uniform ${u.type} ${u.name};\n`).join('')}${samplerDeclarations(shader)}${STRUCTS}\n`
  return {
    vertex: `${head}in vec3 position; in vec3 normal; in vec2 uv;\nout vec3 vP; out vec3 vN; out vec2 vU;\n${vertexFunction(shader, m)}void main() { ${PREFIX}Vertex v; v.position = position; v.normal = normal; v.uv = uv; studioVertex(v); vP = v.position; vN = v.normal; vU = v.uv; gl_Position = vec4(v.position, 1.0); }\n`,
    fragment: `${head}in vec3 vP; in vec3 vN; in vec2 vU;\nout vec4 fragColor;\n${surfaceFunction(shader, m)}void main() { ${PREFIX}Surface s; s.albedo = vec3(0.5); s.alpha = 1.0; s.metallic = 0.0; s.roughness = 0.5; s.occlusion = 1.0; s.normal = normalize(vN); s.emissive = vec3(0.0); s.uv = vU; s.worldPosition = vP; s.viewDirection = vec3(0.0, 0.0, 1.0); studioSurface(s); fragColor = vec4(s.albedo + s.emissive + s.normal * s.metallic * s.roughness * s.occlusion, s.alpha); }\n`,
  }
}

const validated = new WeakMap<CompiledShader, { line: number; message: string }[]>()
/**
 * Compiles the harness on the live WebGL2 context. Attaching a broken shader instead would make Babylon retry with ever fewer
 * features, burying the real error, and leave the mesh invisible meanwhile. Returns one error per line; empty = valid.
 */
export function validateSurfaceShader(shader: CompiledShader, gl: WebGL2RenderingContext | undefined): { line: number; message: string }[] {
  if (!gl) return []
  const known = validated.get(shader)
  if (known) return known
  const { vertex, fragment } = compileSurfaceShaderHarness(shader)
  const errors = new Map<number, string>()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const object = gl.createShader(type)
    if (!object) return [] // context lost
    gl.shaderSource(object, source)
    gl.compileShader(object)
    if (!gl.getShaderParameter(object, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(object) ?? ''
      const parsed = parseShaderLog(log)
      for (const e of parsed.length ? parsed : [{ line: 0, message: log.trim() || 'compilation failed' }]) if (!errors.has(e.line)) errors.set(e.line, e.message)
    }
    gl.deleteShader(object)
  }
  const result = [...errors].map(([line, message]) => ({ line, message }))
  if (!gl.isContextLost()) validated.set(shader, result)
  return result
}

/** Whether the surface function assigns alpha, which requires blending. */
export const writesAlpha = (shader: CompiledShader): boolean => /\.\s*alpha\s*(?:[-+*/]?=)(?!=)/.test(shader.surface + shader.definitions)

function hash(text: string): string {
  let a = 0x811c9dc5, b = 0x1b873593
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b + text.charCodeAt(i), 0x85ebca6b) ^ (b >>> 13)
  }
  return `H${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`
}

const NAME = 'StudioSurface'
const DEFINE = 'STUDIO_SURFACE'

/** Runs a compiled surface shader inside Babylon's PBR material. One instance per material; the shader is fixed for its lifetime. */
export class SurfaceShaderPlugin extends MaterialPluginBase {
  /** Seconds shown to shaders as `time`. */
  timeSource: () => number = () => 0
  private readonly textures = new Map<string, BaseTexture>()
  private readonly values = new Map<string, number[]>()
  private readonly code: { vertex: Record<string, string> | null; fragment: Record<string, string> }
  private readonly signature: string
  private enabled = true

  constructor(material: PBRMaterial, readonly shader: CompiledShader, private readonly fallback: BaseTexture) {
    super(material, NAME, 200, { [DEFINE]: '0' }, false, false)
    this.doNotSerialize = true
    this._bindsMaterialValuesOnly = true
    const m = mangle(shader)
    const samplers = samplerDeclarations(shader)
    this.code = {
      vertex: shader.vertex.trim() ? {
        CUSTOM_VERTEX_DEFINITIONS: `${samplers}${STRUCTS}\n${vertexFunction(shader, m)}`,
        CUSTOM_VERTEX_UPDATE_POSITION: `{
${PREFIX}Vertex studioV; studioV.position = positionUpdated; studioV.normal = vec3(0.0, 1.0, 0.0); studioV.uv = vec2(0.0);
#ifdef NORMAL
studioV.normal = normalUpdated;
#endif
#ifdef UV1
studioV.uv = uvUpdated;
#endif
studioVertex(studioV);
positionUpdated = studioV.position;
#ifdef NORMAL
normalUpdated = studioV.normal;
#endif
#ifdef UV1
uvUpdated = studioV.uv;
#endif
}`,
      } : null,
      fragment: {
        CUSTOM_FRAGMENT_DEFINITIONS: `${samplers}${STRUCTS}\n${PREFIX}Surface studioS;\n${surfaceFunction(shader, m)}`,
        // Normal and albedo are final here, and nothing has been lit yet.
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: `studioS.albedo = surfaceAlbedo; studioS.alpha = alpha; studioS.normal = normalW;
studioS.worldPosition = vPositionW; studioS.viewDirection = viewDirectionW; studioS.uv = vec2(0.0);
#ifdef MAINUV1
studioS.uv = vMainUV1;
#endif
studioS.metallic = vReflectivityColor.r; studioS.roughness = vReflectivityColor.g;
#if defined(REFLECTIVITY) && !defined(UNLIT)
{ vec4 studioOrm = texture2D(reflectivitySampler, vReflectivityUV + uvOffset); studioS.metallic *= studioOrm.b; studioS.roughness *= studioOrm.g; }
#endif
studioS.occlusion = 1.0; studioS.emissive = vEmissiveColor;
#ifdef EMISSIVE
{ vec3 studioE = texture2D(emissiveSampler, vEmissiveUV + uvOffset).rgb;
#ifdef GAMMAEMISSIVE
studioE = toLinearSpace(studioE);
#endif
studioS.emissive *= studioE * vEmissiveInfos.y; }
#endif
studioSurface(studioS);
surfaceAlbedo = max(studioS.albedo, vec3(0.0)); normalW = normalize(studioS.normal);
#ifdef ALPHABLEND
alpha = clamp(studioS.alpha, 0.0, 1.0);
#endif`,
        CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: 'metallicRoughness = clamp(vec2(studioS.metallic, studioS.roughness), 0.0, 1.0);',
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive = max(studioS.emissive, vec3(0.0)) * vLightingIntensity.y;
{ float studioO = clamp(studioS.occlusion, 0.0, 1.0); finalAmbient *= studioO; finalDiffuse *= mix(1.0, studioO, 0.45);
#ifdef REFLECTION
finalIrradiance *= studioO; finalRadianceScaled *= studioO;
#endif
}`,
      },
    }
    this.signature = hash(JSON.stringify([this.code, shader.uniforms.map(u => [u.name, u.type])]))
    this.setParams({})
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  /** Turns the custom code off, leaving a plain PBR material. Used when the driver rejects the shader. */
  disable(): void {
    if (!this.enabled) return
    this.enabled = false
    this.markAllDefinesAsDirty()
  }
  get isEnabled(): boolean { return this.enabled }

  /** Unknown names are ignored; missing or malformed ones take the shader's default. */
  setParams(params: Record<string, ShaderParamValue>): void {
    for (const u of this.shader.uniforms) this.values.set(u.name, toNumbers(u, params[u.name]) ?? toNumbers(u, u.default) ?? new Array<number>(SIZES[u.type]).fill(0))
  }
  setTexture(name: string, texture: BaseTexture | null): void {
    if (texture) this.textures.set(name, texture)
    else this.textures.delete(name)
  }

  override getClassName(): string { return 'StudioSurfaceShaderPlugin' }
  override getCustomCode(stage: string): Record<string, string> | null {
    if (!this.enabled) return null
    return stage === 'vertex' ? this.code.vertex : stage === 'fragment' ? this.code.fragment : null
  }
  override getUniforms() {
    const ubo = uniformList(this.shader)
    // Declarations are only used on engines without uniform buffers.
    const plain = ubo.map(u => `uniform ${u.type} ${u.name};\n`).join('')
    return { ubo, vertex: plain, fragment: plain }
  }
  override getSamplers(samplers: string[]): void { for (const t of this.shader.textures) samplers.push(PREFIX + t.name) }
  override prepareDefinesBeforeAttributes(defines: MaterialDefines, _scene: Scene, mesh: AbstractMesh): void {
    defines[DEFINE] = this.enabled ? this.signature : '0'
    if (!this.enabled) return
    // Ask for the UV attribute and varying even when no texture needs them.
    defines._needUVs = true
    if (mesh.isVerticesDataPresent('uv')) defines.MAINUV1 = true
  }
  override isReadyForSubMesh(_defines: MaterialDefines, _scene: Scene, _engine: AbstractEngine, _subMesh: SubMesh): boolean {
    for (const t of this.textures.values()) if (!t.isReadyOrNotBlocking()) return false
    return true
  }
  override bindForSubMesh(buffer: UniformBuffer, _scene: Scene, _engine: AbstractEngine, _subMesh: SubMesh): void {
    for (const u of this.shader.uniforms) {
      const v = this.values.get(u.name)!, name = PREFIX + u.name
      if (v.length === 1) buffer.updateFloat(name, v[0]!)
      else if (v.length === 2) buffer.updateFloat2(name, v[0]!, v[1]!)
      else if (v.length === 3) buffer.updateFloat3(name, v[0]!, v[1]!, v[2]!)
      else buffer.updateFloat4(name, v[0]!, v[1]!, v[2]!, v[3]!)
    }
    buffer.updateFloat(PREFIX + 'time', this.timeSource())
    if (!this.enabled) return
    for (const t of this.shader.textures) buffer.setTexture(PREFIX + t.name, this.textures.get(t.name) ?? this.fallback)
  }
  override hasTexture(texture: BaseTexture): boolean { return [...this.textures.values()].includes(texture) }
  override getActiveTextures(active: BaseTexture[]): void { active.push(...this.textures.values()) }
}

function toNumbers(u: ShaderUniform, value: ShaderParamValue | undefined): number[] | null {
  const size = SIZES[u.type]
  if (u.type === 'color') {
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return Color3.FromHexString(value).toLinearSpace().asArray()
    return null
  }
  if (size === 1) return typeof value === 'boolean' ? [value ? 1 : 0] : typeof value === 'number' && Number.isFinite(value) ? [value] : null
  return Array.isArray(value) && value.length === size && value.every(Number.isFinite) ? [...value] : null
}
