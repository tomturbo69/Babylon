import { indentRange } from '@codemirror/language'
import { bufferOf, dispatchTo, documents } from '@/stores/documents'
import { toast } from '@/stores/ui'
import { formatScript } from './lspFeatures'
import { errorMessage } from '@/lib/backend'

/** Formats a whole document: scripts with the language server, JSON by re-printing, shaders by re-indenting. */
export async function format(path: string): Promise<void> {
  const doc = documents.get(path)
  const buffer = bufferOf(path)
  if (!doc || !buffer || doc.external) return
  const state = buffer.state
  const text = state.doc.toString()
  if (doc.language === 'typescript' || doc.language === 'javascript') {
    if (!await formatScript(path)) toast('The language server is not ready yet', 'warn')
  } else if (doc.language === 'json') {
    try {
      const next = `${JSON.stringify(JSON.parse(text), null, 2)}\n`
      if (next !== text) dispatchTo(path, { changes: { from: 0, to: text.length, insert: next }, userEvent: 'format' })
    } catch (e) { toast(`Not valid JSON: ${errorMessage(e)}`, 'error') }
  } else {
    if (doc.language === 'glsl') dispatchTo(path, { changes: indentRange(state, 0, state.doc.length), userEvent: 'format' })
    const trailing = [...bufferOf(path)!.state.doc.toString().matchAll(/[ \t]+$/gm)].map(m => ({ from: m.index, to: m.index + m[0].length }))
    if (trailing.length) dispatchTo(path, { changes: trailing, userEvent: 'format' })
  }
}
