/** Language selection and the editor extensions every document shares. */
import { autocompletion } from '@codemirror/autocomplete'
import { indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { indentUnit } from '@codemirror/language'
import { lintGutter } from '@codemirror/lint'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap, tooltips } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { glsl } from './glsl'

export type LanguageId = 'typescript' | 'javascript' | 'glsl' | 'json' | 'text'
export const languageLabel: Record<LanguageId, string> = { typescript: 'TypeScript', javascript: 'JavaScript', glsl: 'GLSL surface shader', json: 'JSON', text: 'Plain text' }

export function languageOf(path: string): LanguageId {
  if (/\.[cm]?tsx?$/i.test(path)) return 'typescript'
  if (/\.[cm]?jsx?$/i.test(path)) return 'javascript'
  if (/\.(glsl|vert|frag)$/i.test(path)) return 'glsl'
  if (/\.(json|gltf)$/i.test(path)) return 'json'
  return 'text'
}
export const isScript = (path: string): boolean => { const l = languageOf(path); return l === 'typescript' || l === 'javascript' }

function languageExtension(id: LanguageId): Extension {
  switch (id) {
    case 'typescript': return javascript({ typescript: true })
    case 'javascript': return javascript()
    case 'glsl': return glsl()
    case 'json': return json()
    default: return []
  }
}

/** Swapped when the language server starts, stops or restarts. */
export const lspCompartment = new Compartment()

const appearance = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px' },
  '.cm-scroller': { overflow: 'auto', fontFamily: '"JetBrains Mono", monospace', lineHeight: '1.55' },
  '.cm-tooltip': { maxWidth: '640px', zIndex: '10000' },
  '.cm-tooltip-hover': { maxHeight: '320px', overflow: 'auto' },
  '.cm-lsp-documentation': { fontSize: '12px', padding: '4px 8px' },
  '.cm-lsp-documentation pre, .cm-lsp-documentation code': { fontFamily: '"JetBrains Mono", monospace', whiteSpace: 'pre-wrap' },
}, { dark: true })

/** Dock panels clip their content, so popups live on the body and may extend past the panel. */
const popups = typeof document === 'undefined' ? [] : tooltips({ position: 'fixed', parent: document.body })

/** Parsing an 8 MB declaration file eagerly would stall the UI, so very large files are shown as plain text. */
const HIGHLIGHT_LIMIT = 12_000_000

export function createState(path: string, content: string, options: { readOnly: boolean; onUpdate: Extension }): EditorState {
  return EditorState.create({
    doc: content,
    extensions: [
      basicSetup,
      autocompletion({ activateOnTyping: true, maxRenderedOptions: 80 }),
      keymap.of([indentWithTab]),
      indentUnit.of('  '), EditorState.tabSize.of(2),
      content.length < HIGHLIGHT_LIMIT ? languageExtension(languageOf(path)) : [],
      oneDark, appearance, popups, lintGutter(),
      EditorState.readOnly.of(options.readOnly),
      lspCompartment.of([]),
      options.onUpdate,
    ],
  })
}
