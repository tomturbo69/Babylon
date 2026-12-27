import { defaultLayer, defaultMaterial, defaultScene } from '@studio/runtime/defaults'

export type CreateKind = 'folder' | 'script' | 'shader' | 'material' | 'stack' | 'scene'
export const CREATE_KINDS: { kind: CreateKind; label: string; icon: string; stem: string; suffix: string }[] = [
  { kind: 'script', label: 'Script', icon: 'fa-solid fa-file-code text-amber-400', stem: 'NewBehaviour', suffix: '.ts' },
  { kind: 'shader', label: 'PBR Surface Shader', icon: 'fa-solid fa-wand-magic-sparkles text-violet-400', stem: 'NewShader', suffix: '.pbr.glsl' },
  { kind: 'material', label: 'Material', icon: 'fa-solid fa-palette text-pink-400', stem: 'NewMaterial', suffix: '.mat.json' },
  { kind: 'stack', label: 'Tiling Stackable Material', icon: 'fa-solid fa-layer-group text-pink-400', stem: 'TilingStackableMaterial', suffix: '.mat.json' },
  { kind: 'scene', label: 'Scene', icon: 'fa-solid fa-clapperboard text-emerald-400', stem: 'NewScene', suffix: '.scene.json' },
  { kind: 'folder', label: 'Folder', icon: 'fa-solid fa-folder text-amber-400', stem: 'NewFolder', suffix: '' },
]

/** A valid PascalCase class name from any file stem. */
export function className(stem: string): string {
  const name = stem.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join('')
  return !name ? 'NewBehaviour' : /^\p{N}/u.test(name) ? `Script${name}` : name
}

const script = (stem: string) => `import { Behaviour } from "@studio/runtime";

export default class ${className(stem)} extends Behaviour {
  /**
   * Degrees per second.
   * @range 0 360 1
   */
  speed = 45;

  onStart() {
    this.log(\`\${this.entity.name} started\`);
  }

  onUpdate(dt: number) {
    this.node.rotation.y += (this.speed * Math.PI / 180) * dt;
  }
}
`

const shader = (stem: string) => `// @name ${stem}
// @uniform color rimColor = #38bdf8 "Rim color"
// @uniform float rimPower = 3.0 [0.5, 8] "Rim power"
// @uniform float rimStrength = 1.0 [0, 4] "Rim strength"

void surface(inout Surface s) {
  float facing = clamp(dot(s.normal, s.viewDirection), 0.0, 1.0);
  s.emissive += rimColor * pow(1.0 - facing, rimPower) * rimStrength;
}
`

export function initialContent(kind: Exclude<CreateKind, 'folder'>, stem: string): string {
  switch (kind) {
    case 'script': return script(stem)
    case 'shader': return shader(stem)
    case 'scene': return JSON.stringify(defaultScene(stem), null, 2) + '\n'
    case 'material': return JSON.stringify(defaultMaterial(), null, 2) + '\n'
    case 'stack': return JSON.stringify({ ...defaultMaterial(), roughness: 1, layers: [{ ...defaultLayer(), coverage: 1 }], macroVariation: 0.25 }, null, 2) + '\n'
  }
}
