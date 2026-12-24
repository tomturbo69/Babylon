import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { CompiledShader } from '@studio/runtime/types'
import type { Diagnostic } from '@/lib/backend'
import { assetUrl, onFilesChanged } from '@/stores/project'

/** Metadata of the surface shader at `path()`, refreshed when the file changes. */
export function useCompiledShader(path: () => string | undefined) {
  const shader = shallowRef<CompiledShader | null>(null)
  const error = ref('')
  let ticket = 0
  async function load() {
    const p = path(), mine = ++ticket
    if (!p) { shader.value = null; error.value = ''; return }
    try {
      const res = await fetch(assetUrl(p))
      if (res.status === 422) {
        const first = ((await res.json()) as Diagnostic[])[0]
        throw new Error(first ? `Line ${first.line}: ${first.message}` : 'The shader does not compile')
      }
      if (!res.ok) throw new Error(res.status === 404 ? 'Shader file not found' : `HTTP ${res.status}`)
      const data = (await res.json()) as CompiledShader
      if (mine === ticket) { shader.value = data; error.value = '' }
    } catch (e) { if (mine === ticket) { shader.value = null; error.value = e instanceof Error ? e.message : String(e) } }
  }
  watch(path, load, { immediate: true })
  onScopeDispose(onFilesChanged(changes => { if (changes.some(c => c.path === path())) void load() }))
  return { shader, error }
}
