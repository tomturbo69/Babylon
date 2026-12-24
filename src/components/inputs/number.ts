/** Parses user text. Returns null rather than NaN/Infinity for anything that is not a finite number. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
export function clamp(n: number, min?: number, max?: number): number {
  if (min !== undefined && n < min) return min
  if (max !== undefined && n > max) return max
  return n
}
/** Removes float noise such as 0.30000000000000004. */
export const tidy = (n: number, decimals = 4): number => { const f = 10 ** decimals; const r = Math.round(n * f) / f; return Object.is(r, -0) ? 0 : r }
export const formatNumber = (n: number, decimals = 4): string => Number.isFinite(n) ? String(tidy(n, decimals)) : '0'
