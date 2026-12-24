import { describe, expect, it } from 'vitest'
import { applyError, parseSegments } from './assistant'
import { lineDiff } from './diff'
import { nameError, splitName } from './files'
import { className } from './templates'

describe('assistant replies', () => {
  it('extracts file blocks, text and code containing shorter fences', () => {
    const reply = 'Hi\n```ts:Assets/Scripts/A.ts\nconst a = 1\n```\nmid\n````md\n```js\nx\n```\n````\nend'
    expect(parseSegments(reply)).toEqual([
      { type: 'text', text: 'Hi' }, { type: 'code', lang: 'ts', path: 'Assets/Scripts/A.ts', code: 'const a = 1' },
      { type: 'text', text: 'mid' }, { type: 'code', lang: 'md', path: '', code: '```js\nx\n```' }, { type: 'text', text: 'end' },
    ])
  })
  it('never offers a cut-off block as a file', () => {
    expect(parseSegments('```ts:Assets/A.ts\nhalf')).toEqual([{ type: 'code', lang: 'ts', path: '', code: 'half' }])
  })
  it('limits writes to text files in Assets', () => {
    expect(applyError('Assets/Scripts/A.ts')).toBeNull()
    for (const path of ['project.studio.json', 'Assets/../x.ts', 'C:/x.ts', 'Assets/a\\..\\b.ts', 'Assets//a.ts', 'Assets/a.exe', '/Assets/a.ts', 'Assets/a.ts:x.ts']) expect(applyError(path)).not.toBeNull()
  })
})

describe('line diff', () => {
  const rebuild = (before: string, after: string, side: 'del' | 'add') => lineDiff(before, after, 1e9).filter(l => l.kind === 'same' || l.kind === side).map(l => l.text).join('\n')
  it('reproduces both sides', () => {
    const cases: [string, string][] = [['', ''], ['a\nb\nc', 'a\nx\nc'], ['a\nb', ''], ['', 'a\nb'], ['a\na\nb', 'a\nb\nb'], ['1\n2\n3\n4\n5', '0\n2\n4\n3\n5\n6']]
    for (const [a, b] of cases) { expect(rebuild(a, b, 'del')).toBe(a); expect(rebuild(a, b, 'add')).toBe(b) }
  })
  it('collapses unchanged runs', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `l${i}`)
    const diff = lineDiff(lines.join('\n'), lines.with(25, 'new').join('\n'))
    expect(diff.map(l => l.kind)).toEqual(['skip', 'same', 'same', 'same', 'del', 'add', 'same', 'same', 'same', 'skip'])
    expect(diff[0]!.text).toBe('22 unchanged lines')
  })
})

describe('names', () => {
  it('keeps compound suffixes together', () => {
    expect(splitName('Glow.pbr.glsl')).toEqual({ stem: 'Glow', suffix: '.pbr.glsl' })
    expect(splitName('a.b.png')).toEqual({ stem: 'a.b', suffix: '.png' })
    expect(splitName('my.dir', true).suffix).toBe('')
  })
  it('rejects names that are invalid somewhere', () => {
    for (const name of ['', 'a/b', 'CON.ts', 'x.', '.x', 'a:b']) expect(nameError(name)).not.toBeNull()
    expect(nameError('Player 2.ts')).toBeNull()
  })
  it('makes valid class names', () => {
    expect(className('my-cool script')).toBe('MyCoolScript')
    expect(className('2fast')).toBe('Script2fast')
  })
})
