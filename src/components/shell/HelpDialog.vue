<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { commands, keysOf } from '@/stores/commands'
import { version } from '../../../package.json'
import { shellDialogs } from './appCommands'

const element = ref<HTMLDialogElement>()
watch(() => shellDialogs.open, async open => { await nextTick(); if (open) element.value?.showModal() })
const shortcuts = computed(() => [...commands.values()].filter(c => c.key).sort((a, b) => (a.category ?? '').localeCompare(b.category ?? '') || a.title.localeCompare(b.title)))
</script>

<template>
  <dialog ref="element" class="w-full max-w-lg overflow-hidden rounded-lg border border-line bg-panel shadow-2xl" aria-labelledby="help-title" @close="shellDialogs.open = null" @click.self="element?.close()" @keydown.stop>
    <div v-if="shellDialogs.open">
      <h2 id="help-title" class="border-b border-line bg-header px-4 py-2.5 text-sm font-semibold text-white">{{ shellDialogs.open === 'about' ? 'About BabylonUnity Studio' : 'Keyboard shortcuts' }}</h2>
      <div v-if="shellDialogs.open === 'about'" class="selectable space-y-2 p-4 text-neutral-300">
        <p>Version {{ version }}</p>
        <p>Built with Tauri, Rust, Vue, Babylon.js, CodeMirror and Dockview.</p>
      </div>
      <table v-else class="block max-h-[60vh] w-full overflow-y-auto p-4">
        <tbody>
          <tr v-for="c in shortcuts" :key="c.id"><td class="w-24 py-0.5 text-neutral-500">{{ c.category }}</td><td class="w-full py-0.5">{{ c.title }}</td><td class="whitespace-nowrap py-0.5 text-right"><kbd v-for="k in keysOf(c)" :key="k" class="ml-1 rounded border border-line bg-bg px-1.5 font-sans text-[11px]">{{ k }}</kbd></td></tr>
        </tbody>
      </table>
      <div class="flex justify-end border-t border-line px-4 py-2.5"><button type="button" class="btn" autofocus @click="element?.close()">Close</button></div>
    </div>
  </dialog>
</template>
