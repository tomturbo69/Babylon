<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import type { IDockviewHeaderActionsProps } from 'dockview-vue'

const props = defineProps<{ params: IDockviewHeaderActionsProps }>()
const { containerApi, group, api } = props.params
const maximized = ref(false)
const location = ref(api.location.type)
const subscriptions = [
  containerApi.onDidMaximizedGroupChange(() => { maximized.value = api.isMaximized() }),
  api.onDidLocationChange(e => { location.value = e.location.type }),
]
onBeforeUnmount(() => { for (const s of subscriptions) s.dispose() })
const toggle = (): void => { if (api.isMaximized()) api.exitMaximized(); else api.maximize() }
const dockBack = (): void => { group.api.moveTo({ position: 'right' }) }
</script>

<template>
  <div class="flex h-full items-center px-1.5">
    <button v-if="location === 'grid'" type="button" class="flex size-5 items-center justify-center rounded text-neutral-400 hover:bg-hover hover:text-white" :title="maximized ? 'Restore' : 'Maximize'" :aria-label="maximized ? 'Restore group' : 'Maximize group'" @click="toggle"><i class="text-[10px]" :class="maximized ? 'fa-solid fa-compress' : 'fa-solid fa-expand'" /></button>
    <button v-else type="button" class="flex size-5 items-center justify-center rounded text-neutral-400 hover:bg-hover hover:text-white" title="Dock" aria-label="Dock group" @click="dockBack"><i class="fa-solid fa-thumbtack text-[10px]" /></button>
  </div>
</template>
