/** Canvas thumbnails for assets that are not images. Cached by path + modification time. */
import { backend, type FileEntry } from '@/lib/backend'
import type { MaterialDef, PrefabDoc } from '@studio/runtime/types'

const SIZE = 128
const MAX_SOURCE = 512 * 1024
const MAX_CACHED = 600
const DRAWN = new Set(['material', 'prefab', 'shader', 'script', 'proctexture'])
const cache = new Map<string, Promise<string | null>>()

export const hasDrawnThumb = (entry: FileEntry): boolean => DRAWN.has(entry.assetType) && entry.size <= MAX_SOURCE

export function drawnThumb(entry: FileEntry): Promise<string | null> {
  const key = `${entry.path}|${entry.modified}`
  let thumb = cache.get(key)
  if (!thumb) {
    // A malformed or vanished file simply keeps its icon.
    thumb = render(entry).catch(() => null)
    cache.set(key, thumb)
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
  }
  return thumb
}

const colour = (value: unknown, fallback: string) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback)

async function render(entry: FileEntry): Promise<string | null> {
  const { content } = await backend.readText(entry.path)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#18181b'
  ctx.fillRect(0, 0, SIZE, SIZE)
  switch (entry.assetType) {
    case 'material': {
      const m = JSON.parse(content) as Partial<MaterialDef>
      ball(ctx, colour(m.color, '#38bdf8'), colour(m.emissive, '#000000'), m.roughness ?? 0.5, m.metallic ?? 0)
      break
    }
    case 'shader': {
      const colours = [...content.matchAll(/@uniform\s+color\s+\w+\s*=\s*(#[0-9a-f]{6})/gi)].map(m => m[1]!)
      ball(ctx, colours[0] ?? '#8b5cf6', colours[1] ?? colours[0] ?? '#4c1d95', 0.2, 0.6)
      ctx.strokeStyle = colours[0] ?? '#8b5cf6'
      ctx.globalAlpha = 0.35
      for (let y = 20; y < 112; y += 7) { ctx.beginPath(); ctx.moveTo(18, y); ctx.lineTo(110, y); ctx.stroke() }
      break
    }
    case 'prefab': prefab(ctx, JSON.parse(content) as PrefabDoc); break
    case 'proctexture': {
      const t = JSON.parse(content) as { pattern?: string; primary?: string; secondary?: string }
      pattern(ctx, t.pattern ?? 'grid', colour(t.primary, '#38bdf8'), colour(t.secondary, '#0f172a'))
      break
    }
    default: code(ctx, content)
  }
  return canvas.toDataURL()
}

function ball(ctx: CanvasRenderingContext2D, base: string, emissive: string, roughness: number, metallic: number): void {
  const body = ctx.createRadialGradient(46, 42, 4, 64, 64, 48)
  body.addColorStop(0, base)
  body.addColorStop(metallic > 0.5 ? 0.55 : 0.7, base)
  body.addColorStop(1, '#09090b')
  ctx.beginPath(); ctx.arc(64, 64, 46, 0, Math.PI * 2)
  ctx.fillStyle = body; ctx.fill()
  ctx.save(); ctx.clip()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = 0.7; ctx.fillStyle = emissive; ctx.fillRect(0, 0, SIZE, SIZE)
  const gloss = 1 - Math.min(1, Math.max(0, roughness))
  const shine = ctx.createRadialGradient(47, 42, 0, 47, 42, 10 + 26 * (1 - gloss))
  shine.addColorStop(0, '#ffffff'); shine.addColorStop(1, '#00000000')
  ctx.globalAlpha = 0.25 + gloss * 0.65; ctx.fillStyle = shine; ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.restore()
}

function prefab(ctx: CanvasRenderingContext2D, doc: PrefabDoc): void {
  const bg = ctx.createLinearGradient(0, 0, 0, SIZE)
  bg.addColorStop(0, '#1e293b'); bg.addColorStop(1, '#0f172a')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, SIZE, SIZE)
  const shown = doc.entities.find(e => e.components.mesh) ?? doc.entities[0]
  const material = shown?.components.material
  const fill = colour(typeof material === 'object' ? material.color : undefined, '#38bdf8')
  const mesh = shown?.components.mesh
  const shape = mesh?.kind === 'primitive' ? mesh.shape : 'model'
  ctx.fillStyle = ctx.strokeStyle = fill
  if (shape === 'sphere') { ctx.beginPath(); ctx.arc(64, 60, 34, 0, Math.PI * 2); ctx.fill() }
  else if (shape === 'torus') { ctx.lineWidth = 15; ctx.beginPath(); ctx.ellipse(64, 60, 34, 26, 0, 0, Math.PI * 2); ctx.stroke() }
  else if (shape === 'cone') { ctx.beginPath(); ctx.moveTo(64, 24); ctx.lineTo(98, 94); ctx.lineTo(30, 94); ctx.fill() }
  else if (shape === 'cylinder' || shape === 'capsule') { ctx.beginPath(); ctx.roundRect(42, 24, 44, 72, shape === 'capsule' ? 22 : 8); ctx.fill() }
  else if (shape === 'plane' || shape === 'ground') { ctx.beginPath(); ctx.moveTo(64, 38); ctx.lineTo(110, 62); ctx.lineTo(64, 86); ctx.lineTo(18, 62); ctx.fill() }
  else {
    const face = (points: number[][], shade: string) => {
      ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x!, y!) : ctx.moveTo(x!, y!))); ctx.closePath()
      ctx.fillStyle = fill; ctx.fill(); ctx.fillStyle = shade; ctx.fill()
    }
    face([[64, 22], [98, 40], [64, 58], [30, 40]], '#ffffff44')
    face([[30, 40], [64, 58], [64, 98], [30, 80]], '#00000000')
    face([[98, 40], [64, 58], [64, 98], [98, 80]], '#00000055')
  }
}

function pattern(ctx: CanvasRenderingContext2D, kind: string, primary: string, secondary: string): void {
  ctx.fillStyle = secondary; ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.fillStyle = ctx.strokeStyle = primary
  if (kind === 'grid') {
    ctx.lineWidth = 2
    for (let i = 0; i <= SIZE; i += 16) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, SIZE); ctx.moveTo(0, i); ctx.lineTo(SIZE, i); ctx.stroke() }
  } else {
    const step = kind === 'carbon' ? 8 : 16
    if (kind === 'carbon') ctx.fillStyle = '#374151'
    for (let y = 0; y < SIZE; y += step) for (let x = 0; x < SIZE; x += step) if ((x + y) / step % 2 === 0) ctx.fillRect(x, y, step - (kind === 'carbon' ? 1 : 0), step - (kind === 'carbon' ? 1 : 0))
  }
}

function code(ctx: CanvasRenderingContext2D, source: string): void {
  ctx.fillStyle = '#1e222a'; ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.fillStyle = '#f59e0b'; ctx.fillRect(0, 0, SIZE, 5)
  ctx.font = '9px "JetBrains Mono", monospace'
  source.split('\n').filter(l => l.trim() && !l.startsWith('import')).slice(0, 9).forEach((line, i) => {
    ctx.fillStyle = /^\s*(\/\/|\/?\*)/.test(line) ? '#6b7280' : /\b(class|function|const|let)\b/.test(line) ? '#c4b5fd' : '#9ca3af'
    ctx.fillText(line.replace(/\t/g, '  ').slice(0, 24), 7, 20 + i * 12)
  })
}
