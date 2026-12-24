export interface DiffLine { kind: 'same' | 'add' | 'del' | 'skip'; text: string }

/** Line diff (LCS after trimming the common prefix and suffix), with unchanged runs collapsed. */
export function lineDiff(before: string, after: string, context = 3): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n'), b = after.replace(/\r\n/g, '\n').split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const n = endA - start, m = endB - start
  const lines: DiffLine[] = a.slice(0, start).map(text => ({ kind: 'same', text }))
  if (n * m > 4_000_000) {
    // Too large for the quadratic table: show it as a replacement, which is still correct.
    for (let i = start; i < endA; i++) lines.push({ kind: 'del', text: a[i]! })
    for (let j = start; j < endB; j++) lines.push({ kind: 'add', text: b[j]! })
  } else {
    const width = m + 1
    const lcs = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
    }
    let i = 0, j = 0
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) { lines.push({ kind: 'same', text: a[start + i]! }); i++; j++ }
      else if (i < n && (j === m || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) lines.push({ kind: 'del', text: a[start + i++]! })
      else lines.push({ kind: 'add', text: b[start + j++]! })
    }
  }
  for (const text of a.slice(endA)) lines.push({ kind: 'same', text })
  return collapse(lines, context)
}

function collapse(lines: DiffLine[], context: number): DiffLine[] {
  const keep = new Uint8Array(lines.length)
  lines.forEach((line, i) => { if (line.kind !== 'same') keep.fill(1, Math.max(0, i - context), Math.min(lines.length, i + context + 1)) })
  const out: DiffLine[] = []
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) { out.push(lines[i++]!); continue }
    const from = i
    while (i < lines.length && !keep[i]) i++
    out.push({ kind: 'skip', text: `${i - from} unchanged line${i - from === 1 ? '' : 's'}` })
  }
  return out
}
