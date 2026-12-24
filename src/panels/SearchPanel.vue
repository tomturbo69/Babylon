<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { searchResults, showHits } from '@/code/searchResults'
import { backend, errorMessage, type SearchHit } from '@/lib/backend'
import { isDirty, openFile, saveAll } from '@/stores/documents'
import { project } from '@/stores/project'

const MAX = 2000
const query = ref('')
const options = reactive({ caseSensitive: false, wholeWord: false, regex: false })
const toggles = [['caseSensitive', 'Aa', 'Match case'], ['wholeWord', 'W', 'Whole word'], ['regex', '.*', 'Regular expression']] as const
let timer: ReturnType<typeof setTimeout> | undefined
let ticket = 0

async function search(): Promise<void> {
  clearTimeout(timer)
  const mine = ++ticket
  if (!query.value || !project.info) { showHits('', []); return }
  searchResults.busy = true
  try {
    const hits = await backend.search(query.value, { ...options, maxResults: MAX })
    if (mine === ticket) showHits(`"${query.value}"`, hits)
  } catch (e) {
    if (mine === ticket) Object.assign(searchResults, { hits: [], title: '', busy: false, error: errorMessage(e) })
  }
}
watch([query, options], () => { clearTimeout(timer); timer = setTimeout(search, 220) })
watch(() => project.info?.root, () => { ticket++; query.value = ''; showHits('', []) })

const groups = computed(() => {
  const map = new Map<string, SearchHit[]>()
  for (const hit of searchResults.hits) { const list = map.get(hit.path); if (list) list.push(hit); else map.set(hit.path, [hit]) }
  return [...map]
})
const collapsed = reactive(new Set<string>())
const toggle = (path: string): void => { if (!collapsed.delete(path)) collapsed.add(path) }
/** Splits a line around the match, dropping indentation and far-away text. */
function parts(hit: SearchHit): [string, string, string] {
  const start = Math.min(hit.column - 1, hit.preview.length)
  const before = hit.preview.slice(0, start).trimStart()
  return [before.length > 60 ? `…${before.slice(-60)}` : before, hit.preview.slice(start, start + hit.length), hit.preview.slice(start + hit.length, start + hit.length + 160)]
}
async function saveAndSearch(): Promise<void> { if (await saveAll()) await search() }
</script>

<template>
  <div class="flex h-full flex-col bg-panel text-xs">
    <form class="flex shrink-0 items-center gap-1 border-b border-line p-1.5" @submit.prevent="search">
      <input v-model="query" type="text" spellcheck="false" placeholder="Search in all files" aria-label="Search in all files" class="min-w-0 grow rounded border border-line bg-input px-2 py-1 focus:border-sky-500 focus:outline-none" />
      <button v-for="[key, label, title] in toggles" :key="key" type="button" :title="title" :aria-label="title" :aria-pressed="options[key]" class="w-7 rounded py-1 font-mono" :class="options[key] ? 'bg-accent text-white' : 'text-neutral-400 hover:bg-hover'" @click="options[key] = !options[key]">{{ label }}</button>
    </form>
    <div class="flex shrink-0 items-center gap-2 px-2 py-1 text-[11px] text-neutral-400">
      <i v-if="searchResults.busy" class="fa-solid fa-circle-notch fa-spin" />
      <span v-if="searchResults.error" class="text-red-300">{{ searchResults.error }}</span>
      <span v-else-if="searchResults.title">{{ searchResults.title }}: {{ searchResults.hits.length }}{{ searchResults.hits.length >= MAX ? '+' : '' }} in {{ groups.length }} file{{ groups.length === 1 ? '' : 's' }}</span>
      <button v-if="query && isDirty()" type="button" class="text-amber-300 hover:text-amber-200" @click="saveAndSearch">Unsaved edits are not searched. Save all</button>
    </div>
    <div class="min-h-0 grow overflow-y-auto pb-2">
      <div v-for="[path, hits] in groups" :key="path">
        <button type="button" class="flex w-full items-center gap-1.5 px-2 py-0.5 text-left font-medium text-neutral-300 hover:bg-hover" :aria-expanded="!collapsed.has(path)" @click="toggle(path)">
          <i class="fa-solid w-2.5 text-[9px]" :class="collapsed.has(path) ? 'fa-chevron-right' : 'fa-chevron-down'" /><span class="truncate">{{ path }}</span><span class="text-neutral-500">{{ hits.length }}</span>
        </button>
        <template v-if="!collapsed.has(path)">
          <button v-for="(hit, i) in hits" :key="i" type="button" class="flex w-full gap-2 px-6 py-0.5 text-left font-mono text-[11px] hover:bg-hover" @click="openFile(hit.path, { line: hit.line, column: hit.column })">
            <span class="w-8 shrink-0 text-right text-neutral-500">{{ hit.line }}</span>
            <span class="truncate whitespace-pre text-neutral-300">{{ parts(hit)[0] }}<mark class="rounded-sm bg-amber-500/40 text-white">{{ parts(hit)[1] }}</mark>{{ parts(hit)[2] }}</span>
          </button>
        </template>
      </div>
      <div v-if="!groups.length && !searchResults.busy && !searchResults.error" class="py-6 text-center text-neutral-500">{{ query ? 'No matches.' : 'Type to search scripts, shaders, scenes and other text files.' }}</div>
    </div>
  </div>
</template>
