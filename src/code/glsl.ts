/** GLSL mode for surface shaders: highlighting, indentation, folding, completion and hover. */
import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { foldService, LanguageSupport, StreamLanguage, type StringStream } from '@codemirror/language'
import { hoverTooltip } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { annotations, functions, globals, keywords, surfaceFields, types, variables, vertexFields, type Docs } from './glslData'

interface State { block: boolean; annotation: false | 'head' | 'type' | 'rest'; depth: number; line: number; afterDot: boolean }
const typeSet = new Set(types), keywordSet = new Set(keywords), variableSet = new Set([...variables, ...Object.keys(globals)]), functionSet = new Set(Object.keys(functions))
const constants = new Set(['true', 'false'])

function annotationToken(stream: StringStream, state: State): string | null {
  if (stream.eatSpace()) return null
  if (state.annotation === 'head') { stream.match(/^@\w+/); state.annotation = stream.current() === '@uniform' ? 'type' : 'rest'; return 'annotation' }
  if (state.annotation === 'type') { stream.match(/^\S+/); state.annotation = 'rest'; return 'typeName' }
  if (stream.match(/^"[^"]*"?/)) return 'string'
  if (stream.match(/^#[0-9a-fA-F]+/)) return 'color'
  if (stream.match(/^-?(\d+\.?\d*|\.\d+)/)) return 'number'
  if (stream.match(/^\w+/)) return constants.has(stream.current()) ? 'bool' : 'variableName.definition'
  stream.next()
  return 'punctuation'
}

function token(stream: StringStream, state: State): string | null {
  if (stream.sol()) { state.annotation = false; state.afterDot = false }
  if (state.block) {
    if (stream.match(/^.*?\*\//)) state.block = false; else stream.skipToEnd()
    return 'comment'
  }
  if (state.annotation) return annotationToken(stream, state)
  if (stream.eatSpace()) return null
  if (stream.match(/^\/\/\s*(?=@(name|uniform|texture)\b)/)) { state.annotation = 'head'; return 'comment' }
  if (stream.match('//')) { stream.skipToEnd(); return 'comment' }
  if (stream.match('/*')) { state.block = !stream.match(/^.*?\*\//); if (state.block) stream.skipToEnd(); return 'comment' }
  if (stream.match(/^#\s*\w+/)) return 'processingInstruction'
  if (stream.match(/^(0[xX][\da-fA-F]+[uU]?|(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?([fFuU]|lf|LF)?)/)) { state.afterDot = false; return 'number' }
  if (stream.match(/^[A-Za-z_]\w*/)) {
    const word = stream.current(), member = state.afterDot
    state.afterDot = false
    if (member) return 'propertyName'
    if (typeSet.has(word)) return 'typeName'
    if (keywordSet.has(word)) return 'keyword'
    if (constants.has(word)) return 'bool'
    if (variableSet.has(word)) return 'variableName.special'
    if (stream.match(/^\s*\(/, false)) return functionSet.has(word) ? 'variableName.function.standard' : 'variableName.function'
    return 'variableName'
  }
  const ch = stream.next()
  if (ch === '.') { state.afterDot = true; return 'punctuation' }
  if (ch === '{' || ch === '(' || ch === '[') { state.depth++; return 'bracket' }
  if (ch === '}' || ch === ')' || ch === ']') { state.depth = Math.max(0, state.depth - 1); return 'bracket' }
  return ch && ';,:'.includes(ch) ? 'punctuation' : 'operator'
}

export const glslLanguage = StreamLanguage.define<State>({
  name: 'glsl',
  startState: () => ({ block: false, annotation: false, depth: 0, line: 0, afterDot: false }),
  token,
  indent: (state, textAfter, cx) => state.block ? null : Math.max(0, state.depth - (/^\s*[})\]]/.test(textAfter) ? 1 : 0)) * cx.unit,
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } }, closeBrackets: { brackets: ['(', '[', '{', '"'] }, indentOnInput: /^\s*[})\]]$/ },
  tokenTable: { annotation: t.annotation, color: t.color },
})

// --- what the document itself declares ------------------------------------------------------------------------------

export interface ShaderSymbols { uniforms: Docs; textures: Docs; functions: Docs; structs: Map<string, 'Surface' | 'Vertex'> }

export function shaderSymbols(source: string): ShaderSymbols {
  const uniforms: Record<string, readonly [string, string]> = {}, textures: Record<string, readonly [string, string]> = {}, own: Record<string, readonly [string, string]> = {}
  for (const m of source.matchAll(/^\s*\/\/\s*@uniform\s+(\w+)\s+(\w+)(.*)$/gm)) uniforms[m[2]!] = [m[1] === 'color' ? 'vec3 (color)' : m[1]!, /"([^"]*)"/.exec(m[3]!)?.[1] ?? 'Material parameter']
  for (const m of source.matchAll(/^\s*\/\/\s*@texture\s+(\w+)(.*)$/gm)) textures[m[1]!] = ['sampler2D', /"([^"]*)"/.exec(m[2]!)?.[1] ?? 'Texture slot']
  const structs = new Map<string, 'Surface' | 'Vertex'>()
  for (const m of source.matchAll(/\b([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/g)) {
    if (keywordSet.has(m[1]!)) continue
    if (m[2] !== 'surface' && m[2] !== 'vertex') own[m[2]!] = [`${m[1]} ${m[2]}(${m[3]!.replace(/\s+/g, ' ').trim()})`, 'Defined in this file']
  }
  for (const m of source.matchAll(/\b(Surface|Vertex)\s+([A-Za-z_]\w*)/g)) structs.set(m[2]!, m[1] as 'Surface' | 'Vertex')
  return { uniforms, textures, functions: own, structs }
}

const toOptions = (docs: Docs, type: string, boost = 0): Completion[] => Object.entries(docs).map(([label, [detail, info]]) => ({ label, detail, info, type, boost }))
const fieldsOf = (symbols: ShaderSymbols, name: string): Docs | null => {
  const struct = symbols.structs.get(name)
  return struct === 'Surface' ? surfaceFields : struct === 'Vertex' ? vertexFields : null
}
const fixed: Completion[] = [
  ...toOptions(functions, 'function'), ...toOptions(globals, 'variable', 2),
  ...types.map(label => ({ label, type: 'type' })), ...keywords.map(label => ({ label, type: 'keyword' })), ...variables.map(label => ({ label, type: 'variable' })),
  snippetCompletion('void surface(inout Surface s) {\n  ${}\n}', { label: 'surface', detail: 'entry point', info: 'Runs per fragment, before lighting.', type: 'function' }),
  snippetCompletion('void vertex(inout Vertex v) {\n  ${}\n}', { label: 'vertex', detail: 'entry point', info: 'Runs per vertex, in object space.', type: 'function' }),
]
const annotationOptions: Completion[] = [
  snippetCompletion('@name ${Name}', { label: '@name', type: 'keyword', info: annotations['@name']![1] }),
  snippetCompletion('@uniform ${float} ${name} = ${0.5} [${0}, ${1}] "${Label}"', { label: '@uniform', type: 'keyword', info: annotations['@uniform']![1] }),
  snippetCompletion('@texture ${name} "${Label}"', { label: '@texture', type: 'keyword', info: annotations['@texture']![1] }),
]
const annotationTypes: Completion[] = ['float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'color'].map(label => ({ label, type: 'type' }))

export function glslCompletions(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos)
  const before = line.text.slice(0, context.pos - line.from)
  const comment = before.indexOf('//')
  if (comment >= 0) {
    const tag = /@\w*$/.exec(before)
    if (tag) return { from: context.pos - tag[0].length, options: annotationOptions, validFor: /^@\w*$/ }
    const type = /@uniform\s+(\w*)$/.exec(before)
    return type ? { from: context.pos - type[1]!.length, options: annotationTypes, validFor: /^\w*$/ } : null
  }
  const symbols = shaderSymbols(context.state.doc.toString())
  const member = /([A-Za-z_]\w*)\.(\w*)$/.exec(before)
  if (member) {
    const fields = fieldsOf(symbols, member[1]!)
    return fields && { from: context.pos - member[2]!.length, options: toOptions(fields, 'property'), validFor: /^\w*$/ }
  }
  const word = context.matchBefore(/[A-Za-z_]\w*$/)
  if (!word && !context.explicit) return null
  return {
    from: word?.from ?? context.pos, validFor: /^\w*$/,
    options: [...toOptions(symbols.uniforms, 'variable', 5), ...toOptions(symbols.textures, 'variable', 5), ...toOptions(symbols.functions, 'function', 3), ...[...symbols.structs].map(([label, detail]) => ({ label, detail, type: 'variable', boost: 4 })), ...fixed],
  }
}

/** Documentation for the word at a position, or null. */
export function describe(source: string, lineText: string, start: number, word: string): readonly [string, string] | null {
  if (lineText[start - 1] === '@') return annotations[`@${word}`] ?? null
  const symbols = shaderSymbols(source)
  const owner = /([A-Za-z_]\w*)\.$/.exec(lineText.slice(0, start))
  const find = (docs: Docs) => Object.hasOwn(docs, word) ? docs[word]! : null
  if (owner) { const fields = fieldsOf(symbols, owner[1]!); return fields && find(fields) }
  return find(symbols.uniforms) ?? find(symbols.textures) ?? find(symbols.functions) ?? find(globals) ?? find(functions)
}

const hover = hoverTooltip((view, pos) => {
  const range = view.state.wordAt(pos)
  if (!range) return null
  const line = view.state.doc.lineAt(pos)
  const word = view.state.sliceDoc(range.from, range.to)
  const found = describe(view.state.doc.toString(), line.text, range.from - line.from, word)
  if (!found) return null
  return {
    pos: range.from, end: range.to, above: true,
    create() {
      const dom = document.createElement('div')
      dom.className = 'cm-lsp-documentation'
      const code = dom.appendChild(document.createElement('pre'))
      code.textContent = /[(/]/.test(found[0]) ? found[0] : `${found[0]} ${word}`
      dom.appendChild(document.createElement('div')).textContent = found[1]
      return { dom }
    },
  }
})

/** Folds a block from its opening brace to the matching close. */
const folding = foldService.of((state, from, to) => {
  const text = state.sliceDoc(from, to)
  if (!/\{\s*(\/\/.*)?$/.test(text)) return null
  const start = from + text.lastIndexOf('{') + 1
  let depth = 1, offset = start
  for (const chunk of state.doc.iterRange(start)) {
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] === '{') depth++
      else if (chunk[i] === '}' && --depth === 0) return offset + i > to ? { from: start, to: offset + i } : null
    }
    offset += chunk.length
  }
  return null
})

export const glsl = (): LanguageSupport => new LanguageSupport(glslLanguage, [glslLanguage.data.of({ autocomplete: glslCompletions }), hover, folding])
