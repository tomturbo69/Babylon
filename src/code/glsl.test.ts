import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'
import { describe as group, expect, it } from 'vitest'
import { describe, glsl, glslCompletions, glslLanguage } from './glsl'
import { canonicalizeMessage, joinUri, pathOfUri } from './uri'

const source = `// @uniform float density = 40.0 [0, 200] "Scan density"
// @texture noiseMap "Noise"
float helper(float x) { return x * x; }
void surface(inout Surface s) {
  s.albedo *= helper(density) * time;
}
`
const complete = (text: string) => {
  const pos = text.indexOf('|'), doc = text.replace('|', '')
  const state = EditorState.create({ doc, extensions: glsl() })
  return glslCompletions(new CompletionContext(state, pos, false))?.options.map(o => o.label) ?? []
}
group('GLSL mode', () => {
  it('highlights annotations, types, functions and fields', () => {
    const found: Record<string, string> = {}
    highlightTree(glslLanguage.parser.parse(source), tagHighlighter([
      { tag: tags.annotation, class: 'annotation' }, { tag: tags.typeName, class: 'type' }, { tag: tags.propertyName, class: 'property' },
      { tag: tags.special(tags.variableName), class: 'special' }, { tag: tags.keyword, class: 'keyword' }, { tag: tags.string, class: 'string' },
    ]), (from, to, cls) => { found[source.slice(from, to)] = cls })
    expect(found).toMatchObject({ '@uniform': 'annotation', float: 'type', Surface: 'type', albedo: 'property', time: 'special', inout: 'keyword', '"Scan density"': 'string' })
  })
  it('completes fields, uniforms, helpers and annotations', () => {
    expect(complete(source.replace('s.albedo', 's.al|'))).toEqual(expect.arrayContaining(['albedo', 'roughness', 'viewDirection']))
    expect(complete('void vertex(inout Vertex v) { v.p| }')).toEqual(['position', 'normal', 'uv'])
    expect(complete(source.replace('* time', '* de|'))).toEqual(expect.arrayContaining(['density', 'noiseMap', 'helper', 'smoothstep', 's']))
    expect(complete('// @u|')).toEqual(['@name', '@uniform', '@texture'])
    expect(complete('// plain te|')).toEqual([])
  })
  it('documents names on hover', () => {
    const line = '  s.albedo *= helper(density) * time;'
    expect(describe(source, line, line.indexOf('density'), 'density')).toEqual(['float', 'Scan density'])
    expect(describe(source, line, line.indexOf('helper'), 'helper')?.[0]).toBe('float helper(float x)')
    expect(describe(source, line, line.indexOf('albedo'), 'albedo')?.[0]).toBe('vec3')
    expect(describe(source, line, 0, 'constructor')).toBeNull()
  })
})
group('file URIs', () => {
  it('treats all spellings of a Windows path as one', () => {
    const root = 'file:///C:/My%20Games'
    expect(joinUri(root, 'Assets/a #1.ts')).toBe('file:///c:/My%20Games/Assets/a%20%231.ts')
    expect(pathOfUri(root, 'file:///c%3A/My%20Games/Assets/a%20%231.ts')).toEqual({ path: 'Assets/a #1.ts', external: false })
    expect(pathOfUri(root, 'file:///c%3A/lib/lib.dom.d.ts')).toEqual({ path: 'c:/lib/lib.dom.d.ts', external: true })
    expect(canonicalizeMessage('{"changes":{"file:///c%3A/a.ts":[]},"text":"see file:///c%3A/a.ts"}')).toBe('{"changes":{"file:///c:/a.ts":[]},"text":"see file:///c%3A/a.ts"}')
  })
})
