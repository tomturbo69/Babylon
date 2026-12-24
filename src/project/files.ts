import type { AssetType } from '@/lib/backend'

export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const joinPath = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name)

const COMPOUND = ['.pbr.glsl', '.mat.json', '.prefab.json', '.scene.json', '.tex.json']
/** Splits a file name into stem and the suffix that decides its asset type. */
export function splitName(name: string, isDir = false): { stem: string; suffix: string } {
  if (isDir) return { stem: name, suffix: '' }
  const lower = name.toLowerCase()
  const compound = COMPOUND.find(s => lower.endsWith(s) && lower.length > s.length)
  const at = compound ? name.length - compound.length : name.lastIndexOf('.')
  return at > 0 ? { stem: name.slice(0, at), suffix: name.slice(at) } : { stem: name, suffix: '' }
}

/** Error text, or null when the name is valid on every platform. */
export function nameError(name: string): string | null {
  if (!name.trim()) return 'Enter a name.'
  if (/[<>:"/\\|?*]/.test(name) || [...name].some(c => c.charCodeAt(0) < 32)) return 'These characters are not allowed: < > : " / \\ | ? *'
  if (/[. ]$/.test(name) || name.startsWith('.')) return 'A name cannot start with a dot, or end with a dot or space.'
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return 'This name is reserved by Windows.'
  return name.length > 120 ? 'This name is too long.' : null
}

const ICONS: Record<AssetType, string> = {
  folder: 'fa-solid fa-folder text-amber-400', script: 'fa-solid fa-file-code text-amber-400', shader: 'fa-solid fa-wand-magic-sparkles text-violet-400',
  material: 'fa-solid fa-palette text-pink-400', prefab: 'fa-solid fa-box-archive text-sky-400', scene: 'fa-solid fa-clapperboard text-emerald-400',
  texture: 'fa-solid fa-image text-emerald-400', proctexture: 'fa-solid fa-border-all text-emerald-400', model: 'fa-solid fa-cubes text-sky-300',
  audio: 'fa-solid fa-music text-rose-300', environment: 'fa-solid fa-earth-americas text-sky-400', json: 'fa-solid fa-code text-neutral-300',
  text: 'fa-solid fa-file-lines text-neutral-300', other: 'fa-solid fa-file text-neutral-400',
}
export const iconOf = (type: AssetType): string => ICONS[type]

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024, unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}
