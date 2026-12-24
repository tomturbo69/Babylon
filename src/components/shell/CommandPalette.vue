<script setup lang="ts">
/** Ctrl+P finds files, Ctrl+Shift+P (or a leading '>') finds commands. */
import { computed, nextTick, ref, watch } from 'vue'
import { commands, isEnabled, keyLabel, runCommand } from '@/stores/commands'
import { project } from '@/stores/project'
import { ui } from '@/stores/ui'
import { openAsset } from './lifecycle'

interface Row { id: string; label: string; detail: string; run: () => unknown }
const element = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const query = ref('')
const index = ref(0)

watch(() => ui.palette, async mode => {
  if (!mode) { element.value?.close(); return }
  query.value = mode === 'commands' ? '>' : ''
  await nextTick()
  element.value?.showModal()
  input.value?.focus()
})

/** Subsequence match; lower is better, -1 is no match. Prefers contiguous runs and early hits in the file name. */
function score(text: string, q: string): number {
  if (!q) return 0
  const haystack = text.toLowerCase()
  const direct = haystack.indexOf(q)
  if (direct >= 0) return direct - (haystack.lastIndexOf('/') < direct ? 1000 : 500)
  let from = 0
  let cost = 0
  for (const c of q) {
    if (c === ' ') continue
    const at = haystack.indexOf(c, from)
    if (at < 0) return Infinity
    cost += at - from
    from = at + 1
  }
  return cost
}
const rows = computed<Row[]>(() => {
  if (!ui.palette) return []
  const isCommand = query.value.startsWith('>')
  const q = (isCommand ? query.value.slice(1) : query.value).trim().toLowerCase()
  const all: Row[] = isCommand
    ? [...commands.values()].filter(isEnabled).map(c => ({ id: c.id, label: c.category ? `${c.category}: ${c.title}` : c.title, detail: keyLabel(c), run: () => runCommand(c.id) }))
    : project.files.filter(f => !f.isDir).map(f => ({ id: f.path, label: f.name, detail: f.path.slice(0, -f.name.length - 1), run: () => openAsset(f) }))
  return all
    .map(row => ({ row, rank: score(isCommand ? row.label : row.id, q) }))
    .filter(r => r.rank !== Infinity)
    .sort((a, b) => a.rank - b.rank || a.row.label.localeCompare(b.row.label))
    .slice(0, 100).map(r => r.row)
})
watch(query, () => { index.value = 0 })

function accept(row: Row | undefined): void {
  if (!row) return
  ui.palette = null
  element.value?.close()
  void row.run()
}
async function move(step: number): Promise<void> {
  if (!rows.value.length) return
  index.value = (index.value + step + rows.value.length) % rows.value.length
  await nextTick()
  document.getElementById(`palette-${index.value}`)?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <dialog ref="element" class="mt-16 w-full max-w-xl overflow-hidden rounded-lg border border-line bg-panel shadow-2xl" aria-label="Command palette" @close="ui.palette = null" @click.self="element?.close()" @keydown.stop>
    <div v-if="ui.palette">
      <input
        ref="input" v-model="query" class="w-full border-b border-line bg-input px-3 py-2 text-[13px] text-white outline-none" spellcheck="false" placeholder="Search files by name, or type > for commands"
        role="combobox" aria-expanded="true" aria-controls="palette-list" :aria-activedescendant="rows.length ? `palette-${index}` : undefined" aria-label="Search files and commands"
        @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="accept(rows[index])"
      />
      <ul id="palette-list" role="listbox" aria-label="Results" class="max-h-96 overflow-y-auto py-1">
        <li
          v-for="(row, i) in rows" :id="`palette-${i}`" :key="row.id" role="option" :aria-selected="i === index" class="flex cursor-pointer items-center gap-3 px-3 py-1.5"
          :class="i === index ? 'bg-accent text-white' : 'text-neutral-300'" @pointermove="index = i" @click="accept(row)"
        >
          <span class="shrink-0">{{ row.label }}</span><span class="ml-auto truncate text-[11px] text-neutral-400">{{ row.detail }}</span>
        </li>
        <li v-if="!rows.length" class="px-3 py-3 text-neutral-500">No matches</li>
      </ul>
    </div>
  </dialog>
</template>
