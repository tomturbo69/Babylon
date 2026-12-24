<script setup lang="ts">
import { computed } from 'vue'
import { codePathOf, layoutState } from '@/layout'
import { mcp } from '@/mcp/state'
import { documents, problems } from '@/stores/documents'
import { sceneState } from '@/stores/scene'
import { openPanel } from '@/stores/ui'

const counts = computed(() => {
  let errors = 0
  let warnings = 0
  for (const list of problems.values()) for (const d of list) { if (d.severity === 'error') errors++; else if (d.severity === 'warning') warnings++ }
  return { errors, warnings }
})
const doc = computed(() => { const path = codePathOf(layoutState.activePanel); return path ? documents.get(path) : undefined })
</script>

<template>
  <footer class="flex h-6 shrink-0 items-center gap-4 border-t border-line bg-header px-3 text-[11px] text-neutral-400">
    <span v-if="sceneState.doc" class="truncate">
      <i class="fa-solid fa-cube mr-1 text-sky-400" aria-hidden="true" />{{ sceneState.path ?? `${sceneState.doc.name} (not saved yet)` }}<span v-if="sceneState.dirty" class="ml-1 text-amber-400">modified</span>
    </span>
    <span v-if="sceneState.selection.length">{{ sceneState.selection.length }} selected</span>
    <span v-if="sceneState.playState !== 'stopped'" class="font-semibold text-emerald-400">{{ sceneState.playState }}</span>
    <span class="ml-auto" />
    <button v-if="mcp.status?.running" type="button" class="font-semibold text-sky-400 hover:text-white" title="MCP clients such as Claude can use this editor" aria-label="MCP server is running. Open its settings." @click="mcp.dialogOpen = true"><i class="fa-solid fa-plug mr-1" aria-hidden="true" />MCP</button>
    <span v-if="doc" class="font-mono">Ln {{ doc.cursor.line }}, Col {{ doc.cursor.column }}</span>
    <button type="button" class="hover:text-white" :aria-label="`${counts.errors} errors, ${counts.warnings} warnings. Open problems.`" @click="openPanel('problems')">
      <i class="fa-solid fa-circle-xmark mr-1" :class="{ 'text-red-400': counts.errors }" />{{ counts.errors }}
      <i class="fa-solid fa-triangle-exclamation ml-2 mr-1" :class="{ 'text-amber-400': counts.warnings }" />{{ counts.warnings }}
    </button>
  </footer>
</template>
