/** Starts everything behind the editor once. Import for its side effect. */
import { watch } from 'vue'
import { closeAllDocuments } from '@/stores/documents'
import { project } from '@/stores/project'
import { registerCommand } from '@/stores/commands'
import { layoutState, codePathOf } from '@/layout'
import { openPanel } from '@/stores/ui'
import { checkProject, startLintService } from './lint'
import { restartLsp, startLspService } from './lsp'
import { installLspFeatures } from './lspFeatures'
import { format } from './format'

let root = project.info?.root
// Synchronous, and registered before the language service, so documents of the old project never reach the new server.
watch(() => project.info?.root, next => { if (next !== root) { root = next; closeAllDocuments() } }, { flush: 'sync' })
installLspFeatures()
startLspService()
startLintService()

const activeCode = (): string | null => codePathOf(layoutState.activePanel)
registerCommand({ id: 'code.restartLsp', title: 'Restart Language Server', category: 'Code', when: () => !!project.info, run: restartLsp })
registerCommand({ id: 'code.checkProject', title: 'Check All Scripts and Shaders', category: 'Code', when: () => !!project.info, run: () => { openPanel('problems'); return checkProject() } })
registerCommand({ id: 'code.format', title: 'Format Document', category: 'Code', key: 'Shift+Alt+F', when: () => !!activeCode(), run: () => format(activeCode()!) })
