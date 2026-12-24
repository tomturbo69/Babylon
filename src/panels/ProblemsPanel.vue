<script setup lang="ts">
import { computed, reactive } from 'vue'
import { checkProject, checkState } from '@/code/lint'
import { openFile, problems } from '@/stores/documents'
import { project } from '@/stores/project'
import type { Diagnostic } from '@/lib/backend'
import '@/code/services'

const shown = reactive({ error: true, warning: true, info: true })
const icons = { error: 'fa-solid fa-circle-xmark text-red-400', warning: 'fa-solid fa-triangle-exclamation text-amber-400', info: 'fa-solid fa-circle-info text-sky-400' } as const
const counts = computed(() => {
  const n = { error: 0, warning: 0, info: 0 }
  for (const list of problems.values()) for (const d of list) n[d.severity]++
  return n
})
const files = computed(() => [...problems].map(([path, list]) => ({ path, list: list.filter(d => shown[d.severity]) })).filter(f => f.list.length).sort((a, b) => a.path.localeCompare(b.path)))
const total = computed(() => counts.value.error + counts.value.warning + counts.value.info)
const open = (d: Diagnostic): void => { void openFile(d.path, { line: d.line, column: d.column }) }
</script>

<template>
  <div class="flex h-full flex-col bg-panel text-xs">
    <div class="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2">
      <button v-for="(icon, severity) in icons" :key="severity" type="button" :aria-pressed="shown[severity]" class="rounded px-2 py-0.5" :class="shown[severity] ? 'bg-bg text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'" :title="`Show or hide: ${severity}`" @click="shown[severity] = !shown[severity]">
        <i :class="icon" /> {{ counts[severity] }}
      </button>
      <span class="grow" />
      <button type="button" :disabled="!project.info || checkState.running" class="rounded border border-line bg-bg px-2 py-0.5 text-neutral-200 hover:bg-hover disabled:opacity-40" @click="checkProject()">
        <i class="fa-solid mr-1" :class="checkState.running ? 'fa-circle-notch fa-spin' : 'fa-list-check'" />Check all files
      </button>
    </div>
    <div class="min-h-0 grow overflow-y-auto py-1">
      <div v-for="file in files" :key="file.path" class="mb-1">
        <div class="truncate px-2 py-0.5 font-medium text-neutral-300" :title="file.path">{{ file.path }}</div>
        <button v-for="(d, i) in file.list" :key="i" type="button" class="flex w-full items-baseline gap-2 px-5 py-0.5 text-left hover:bg-hover" @click="open(d)">
          <i :class="icons[d.severity]" />
          <span class="min-w-0 grow whitespace-pre-wrap text-neutral-200">{{ d.message }}</span>
          <span class="shrink-0 font-mono text-[10px] text-neutral-500">{{ d.source }} {{ d.line }}:{{ d.column }}</span>
        </button>
      </div>
      <div v-if="!files.length" class="py-6 text-center text-neutral-500">{{ total ? 'Hidden by the filters above.' : 'No problems in open files.' }}</div>
    </div>
  </div>
</template>
