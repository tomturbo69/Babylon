<script setup lang="ts">
/** Everything there is in a tool window: one panel, connected to the main window by events. */
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { emitTo, listen } from '@tauri-apps/api/event'
import { EVENTS, toolPanels, type ToolRequest, type ToolState } from './panels'

const props = defineProps<{ id: string }>()
const load = toolPanels[props.id]
const Panel = load ? defineAsyncComponent(load) : null
const message = shallowRef<ToolState | null>(null)
const error = ref('')
const off: (() => void)[] = []
let clear: ReturnType<typeof setTimeout> | undefined
const run = (action: string, args?: unknown): void => { void emitTo('main', EVENTS.run, { id: props.id, action, args: args ?? null } satisfies ToolRequest) }
onMounted(async () => {
  off.push(
    await listen<ToolState>(EVENTS.state, e => { if (e.payload.id === props.id) { message.value = e.payload; document.title = e.payload.title } }),
    await listen<string>(EVENTS.error, e => { error.value = e.payload; clearTimeout(clear); clear = setTimeout(() => { error.value = '' }, 6000) }),
  )
  await emitTo('main', EVENTS.hello, props.id)
})
onBeforeUnmount(() => off.forEach(fn => fn()))
const onMenu = (e: MouseEvent): void => { if (!(e.target as Element | null)?.closest('input, textarea')) e.preventDefault() }
</script>

<template>
  <div class="flex h-full flex-col bg-panel" @contextmenu="onMenu">
    <div v-if="!Panel" class="grid flex-1 place-items-center p-6 text-center text-neutral-400">This version of the editor has no tool “{{ id }}”.</div>
    <div v-else-if="!message" class="grid flex-1 place-items-center text-neutral-400">Connecting to the editor…</div>
    <component :is="Panel" v-else class="min-h-0 flex-1" :state="message.state" :run="run" />
    <div v-if="error" role="alert" class="border-t border-red-500/50 bg-red-950 px-3 py-2 text-red-200">{{ error }}</div>
  </div>
</template>
