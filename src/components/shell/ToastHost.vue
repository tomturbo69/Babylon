<script setup lang="ts">
import { dismissToast, openPanel, ui } from '@/stores/ui'
</script>

<template>
  <div class="pointer-events-none fixed bottom-9 right-4 z-[1100] flex w-80 flex-col gap-2" role="status" aria-live="polite">
    <div
      v-for="t in ui.toasts" :key="t.id" class="pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 font-medium shadow-xl"
      :class="t.level === 'error' ? 'border-red-500 bg-red-950 text-red-100' : t.level === 'warn' ? 'border-amber-500 bg-amber-950 text-amber-100' : 'border-sky-500 bg-sky-950 text-white'"
    >
      <i class="mt-0.5" :class="t.level === 'error' ? 'fa-solid fa-circle-xmark' : t.level === 'warn' ? 'fa-solid fa-triangle-exclamation' : 'fa-solid fa-circle-check'" aria-hidden="true" />
      <span class="selectable min-w-0 flex-1 break-words">{{ t.message }}</span>
      <button v-if="t.level === 'error'" type="button" class="shrink-0 underline" @click="openPanel('console'); dismissToast(t.id)">Console</button>
      <button type="button" class="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss" @click="dismissToast(t.id)"><i class="fa-solid fa-xmark" /></button>
    </div>
  </div>
</template>
