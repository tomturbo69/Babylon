import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { ShadowDepthWrapper } from '@babylonjs/core/Materials/shadowDepthWrapper'
import type { ShadowController } from './shadows'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Scene } from '@babylonjs/core/scene'
import { buildingRandom } from './streets/buildings'
import type { GrassPatchDef } from './types'

const TILE = 4
const bounded = (v: number, min: number, max: number) => Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min

/** 0 is a folded, curved blade of fourteen triangles, 1 a flat one of three, 2 a single broad one. */
export type GrassLevel = 0 | 1 | 2
export interface GrassShape { /** Heights in metres, instead of those around the blade height. */ min?: number; max?: number; level?: GrassLevel }

/** One draw per visible tile. Far LOD draws a deterministic prefix of its index buffer. */
export function grassTile(width: number, depth: number, count: number, def: GrassPatchDef, seed: number, shape: GrassShape = {}): VertexData {
  const level = shape.level ?? 0, { rows, triangles } = BLADES[level]
  const roll = buildingRandom(seed)
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = []
  // The wind reads each corner's height above its root from the alpha of its colour, so that grass can stand on any level.
  const perTuft = Math.round(bounded(def.bladesPerTuft, 1, 12))
  const low = shape.min ?? 0, high = shape.max ?? 0
  const nominalHeight = shape.max ? (low+high)/2 : bounded(def.bladeHeight, 0.03, 1.5), nominalWidth = bounded(def.bladeWidth, 0.005, 0.15)
  const spread = Math.min(nominalHeight * 0.35, width / 2, depth / 2)
  let cx = 0, cz = 0
  for (let i = 0; i < count; i++) {
    if (i % perTuft === 0) {
      cx = (roll()-0.5) * (width - 2*spread)
      cz = (roll()-0.5) * (depth - 2*spread)
    }
    const angle = roll()*Math.PI*2, radius = Math.sqrt(roll())*spread
    const x = def.single ? 0 : cx + Math.cos(angle)*radius
    const z = def.single ? 0 : cz + Math.sin(angle)*radius
    const turn = roll()*Math.PI*2, dx = Math.cos(turn), dz = Math.sin(turn)
    const t = def.single ? 0 : roll()
    const h = shape.max ? low + t*(high-low) : nominalHeight * (def.single ? 1 : 0.72 + t*0.56)
    const w = nominalWidth * (def.single ? 0.5 : 0.35 + roll()*0.3) * BLADES[level].broad
    const lean = roll(), bend = h*(0.12 + lean*lean*0.62), kind = roll()
    const first = positions.length / 3
    // A folded cross section catches light differently on its two sides.
    for (const [up, side, taper] of rows) {
      const forward = bend*up*up + (side === 0 ? w*0.42*taper : 0)
      positions.push(x+dx*w*side*taper-dz*forward, h*up, z+dz*w*side*taper+dx*forward)
      const nx = -dz+dx*side*0.45, ny = 1.2+up, nz = dx+dz*side*0.45
      const invLength = 1/Math.hypot(nx,ny,nz)
      normals.push(nx*invLength, ny*invLength, nz*invLength)
      // The shader paints the blade from these: across it, along it, and which one it is.
      colors.push(0.5+side*0.5, up, kind, h*up)
    }
    for (const index of triangles) indices.push(first+index)
  }
  const data = new VertexData()
  data.positions = positions; data.normals = normals; data.colors = colors; data.indices = indices
  return data
}
const LEAF = [[0,0.8],[0.22,1],[0.5,0.88],[0.78,0.52]] as const
/** Corners of one blade at each level. */
export const bladeCorners = (level: number): number => BLADES[level]!.rows.length
const PROFILE = [...LEAF.flatMap(([up,taper]) => [-1,0,1].map(side => [up,side,taper] as const)), [1,0,0] as const]
const INDICES = [0,3,6].flatMap(a => [a,a+3,a+1,a+1,a+3,a+4,a+1,a+4,a+2,a+2,a+4,a+5]).concat(9,12,10,10,12,11)
const BLADES = [
  { rows: PROFILE, triangles: INDICES, broad: 1 },
  { rows: [[0,-1,1],[0,1,1],[0.5,-1,0.8],[0.5,1,0.8],[1,0,0]], triangles: [0,2,1,1,2,3,2,4,3], broad: 1.3 },
  { rows: [[0,-1,1],[0,1,1],[1,0,0]], triangles: [0,2,1], broad: 2.4 },
] as const

// The root stays fixed. Gusts vary across the landscape, taper smoothly to rest,
// and never run in the static material used beyond the animation radius.
const BEND = `{
  vec3 grassWorld = (world * vec4(positionUpdated, 1.0)).xyz;
  float fade = 1.0 - smoothstep(grassWind.w * 0.75, grassWind.w, distance(vEyePosition.xyz, grassWorld));
  float phase = dot(grassWorld.xz, vec2(0.73, 0.39));
  float gust = sin(phase + grassWind.x * 1.8) * 0.68 + sin(phase * 1.79 - grassWind.x * 2.4) * 0.32;
  float bend = color.a * color.a / grassWind.z;
  positionUpdated.xz += vec2(0.94, 0.34) * bend * gust * fade * grassWind.y;
}`
// A lighter rib with fine veins beside it, worn tips, pale roots, and here and there a dry blade. Veins fade out before they are thinner than a pixel.
const LOOK = `{
  float across = vColor.r * 2.0 - 1.0, up = vColor.g, kind = vColor.b;
  float fine = 1.0 - smoothstep(0.12, 0.5, fwidth(vColor.r));
  float shade = fract(kind * 7.31), wear = fract(kind * 23.7), dry = smoothstep(0.93, 0.96, fract(kind * 57.1));
  vec3 leaf = vAlbedoColor.rgb, straw = vec3(0.36, 0.27, 0.09);
  leaf *= mix(vec3(0.72, 0.8, 0.62), vec3(1.12, 1.0, 0.8), shade);
  leaf = mix(leaf, straw, max(dry * 0.85, smoothstep(0.72 + wear * 0.2, 1.05, up) * wear * 0.75));
  leaf = mix(leaf, leaf * 0.6 + vec3(0.1, 0.12, 0.045), (1.0 - smoothstep(0.0, 0.2, up)) * 0.6);
  float rib = exp(-across * across * 60.0), veins = sin(across * 26.0 + kind * 9.0);
  leaf *= 1.0 + fine * (rib * 0.4 + veins * 0.13 + (fract(sin(floor(up * 24.0) * 12.99 + kind * 78.2) * 43758.5) - 0.5) * 0.1);
  // Less light reaches the ground between the blades.
  surfaceAlbedo = leaf * (0.34 + 0.66 * up);
  vec3 sideways = dFdx(vPositionW) * dFdx(vColor.r) + dFdy(vPositionW) * dFdy(vColor.r);
  float size = dot(sideways, sideways);
  if (size > 0.0) normalW = normalize(normalW + sideways * inversesqrt(size) * fine * (across * 0.35 + cos(across * 26.0 + kind * 9.0) * 0.16));
}`
class GrassLook extends MaterialPluginBase {
  constructor(material: PBRMaterial) { super(material, 'StudioGrassLook', 220, {}, true, true) }
  override getClassName() { return 'GrassLook' }
  override getCustomCode(stage: string) { return stage === 'fragment' ? { CUSTOM_FRAGMENT_BEFORE_LIGHTS: LOOK } : null }
}
class GrassWind extends MaterialPluginBase {
  constructor(material: PBRMaterial, private readonly settings: GrassPatchDef) {
    super(material, 'StudioGrassWind', 230, {}, true, true)
  }
  override getClassName() { return 'GrassWind' }
  override getUniforms() { return { ubo: [{ name:'grassWind', size:4, type:'vec4' }], vertex:'uniform vec4 grassWind;' } }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat4('grassWind', performance.now()/1000, bounded(this.settings.windStrength,0,1),
      bounded(this.settings.bladeHeight,0.03,1.5), Math.max(0.001,this.settings.windDistance))
  }
  override getCustomCode(stage: string) { return stage === 'vertex' ? { CUSTOM_VERTEX_UPDATE_POSITION:BEND } : null }
}

/** The same colour twice: with wind for what is near, and without. The wind reads the settings as they are. */
export function grassMaterials(scene: Scene, def: GrassPatchDef): { still: PBRMaterial; moving: PBRMaterial } {
  const material = (name: string) => {
    const m = new PBRMaterial(name,scene)
    m.albedoColor = Color3.FromHexString(def.color).toLinearSpace()
    m.metallic = 0; m.roughness = 0.75; m.backFaceCulling = false
    // Waxy, but far from the mirror that a smooth surface is against the sun.
    m.metallicF0Factor = 0.3
    new GrassLook(m)
    return m
  }
  const still = material('Grass'), moving = material('Grass in wind')
  new GrassWind(moving,def)
  // Its shadow has to sway with it.
  moving.shadowDepthWrapper = new ShadowDepthWrapper(moving,scene)
  return { still, moving }
}

/** Materials leave their shadow wrapper behind. */
export function disposeGrassMaterial(material: PBRMaterial): void { material.shadowDepthWrapper?.dispose(); material.shadowDepthWrapper = null; material.dispose() }

export class GrassPatch {
  private readonly tiles: { mesh: Mesh; count: number }[] = []
  private readonly still: PBRMaterial
  private readonly moving: PBRMaterial
  private readonly observer: Observer<Scene>
  private readonly def: GrassPatchDef
  constructor(private readonly root: Mesh, def: GrassPatchDef, private readonly pickable: boolean, private readonly shadows: Pick<ShadowController,'setFineCaster'>) {
    this.def = {...def}
    const scene = root.getScene()
    ;({ still: this.still, moving: this.moving } = grassMaterials(scene,this.def))
    this.observer = scene.onBeforeActiveMeshesEvaluationObservable.add(()=>this.update())
    const w = def.single ? 1 : bounded(def.width,0.25,32), d = def.single ? 1 : bounded(def.depth,0.25,32)
    const cols = Math.ceil(w/TILE), rows = Math.ceil(d/TILE)
    const total = def.single ? 1 : Math.round(w*d*bounded(def.density,0,256))
    for (let i = 0; i < rows*cols; i++) {
      const count = Math.round(total*(i+1)/(rows*cols)) - Math.round(total*i/(rows*cols))
      if (!count) continue
      const mesh = this.blades()
      mesh.position.set(((i%cols+0.5)/cols-0.5)*w,0,((Math.floor(i/cols)+0.5)/rows-0.5)*d)
      grassTile(w/cols,d/rows,count,def,(def.seed|0)^Math.imul(i,73856093)).applyToMesh(mesh)
      this.pad(mesh)
      this.shadows.setFineCaster(mesh,true)
      this.tiles.push({mesh,count})
    }
  }
  private blades(): Mesh {
    const mesh = new Mesh('Grass blades',this.root.getScene())
    mesh.parent = this.root; mesh.isPickable = this.pickable; mesh.metadata = {entityId: this.root.metadata.entityId}
    mesh.receiveShadows = true; mesh.material = this.still
    return mesh
  }
  /** Frustum bounds must include the tips at maximum shader displacement. */
  private pad(mesh: Mesh): void {
    const box = mesh.getBoundingInfo().boundingBox, sway = bounded(this.def.bladeHeight,0.03,1.5)*1.65
    const pad = new Vector3(sway,0,sway)
    mesh.setBoundingInfo(new BoundingInfo(box.minimum.subtract(pad),box.maximum.add(pad)))
  }
  /** Wind, visibility and colour edits keep the uploaded vertex buffers. */
  reconfigure(next: GrassPatchDef): boolean {
    const geometry = ['single','width','depth','density','bladesPerTuft','bladeHeight','bladeWidth','seed'] as const
    if (geometry.some(k => this.def[k] !== next[k])) return false
    Object.assign(this.def,next)
    const color = Color3.FromHexString(next.color).toLinearSpace()
    this.still.albedoColor.copyFrom(color)
    this.moving.albedoColor.copyFrom(color)
    return true
  }
  private update(): void {
    const eye = this.root.getScene().activeCamera?.globalPosition
    if (!eye || !this.root.isEnabled()) return
    for (const {mesh,count} of this.tiles) this.show(mesh,count)
  }
  private show(mesh: Mesh, count: number): void {
    const eye = this.root.getScene().activeCamera!.globalPosition
    mesh.computeWorldMatrix()
    const box = mesh.getBoundingInfo().boundingBox
    const distance = Math.hypot(Math.max(0,box.minimumWorld.x-eye.x,eye.x-box.maximumWorld.x),
      Math.max(0,box.minimumWorld.y-eye.y,eye.y-box.maximumWorld.y),Math.max(0,box.minimumWorld.z-eye.z,eye.z-box.maximumWorld.z))
    mesh.isVisible = distance < this.def.drawDistance
    if (!mesh.isVisible) return
    const blades = distance < this.def.lodDistance ? count : Math.ceil(count/4)
    mesh.subMeshes[0]!.indexCount = blades*INDICES.length
    const wanted = this.def.windStrength > 0 && distance < this.def.windDistance ? this.moving : this.still
    if (mesh.material !== wanted) mesh.material = wanted
  }
  dispose(): void {
    this.root.getScene().onBeforeActiveMeshesEvaluationObservable.remove(this.observer)
    for (const {mesh} of this.tiles) { this.shadows.setFineCaster(mesh,false); mesh.dispose() }
    disposeGrassMaterial(this.moving); this.still.dispose()
  }
}
