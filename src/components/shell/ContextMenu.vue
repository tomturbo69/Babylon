<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ui } from '@/stores/ui'
import MenuList from './MenuList.vue'

const box = ref<HTMLElement>()
const menu = ref<InstanceType<typeof MenuList>>()
const position = ref({ left: 0, top: 0 })
watch(() => ui.contextMenu, async request => {
  if (!request) return
  position.value = { left: request.x, top: request.y }
  await nextTick()
  const rect = box.value?.getBoundingClientRect()
  if (rect) position.value = { left: Math.max(4, Math.min(request.x, innerWidth - rect.width - 4)), top: Math.max(4, Math.min(request.y, innerHeight - rect.height - 4)) }
})
function close(restoreFocus: boolean): void {
  if (restoreFocus) menu.value?.restoreFocus()
  ui.contextMenu = null
}
</script>

<template>
  <div v-if="ui.contextMenu" ref="box" class="fixed z-[1000]" :style="{ left: `${position.left}px`, top: `${position.top}px` }">
    <!-- Keyed so a second right-click elsewhere remounts the menu and focuses it again. -->
    <MenuList ref="menu" :key="`${ui.contextMenu.x},${ui.contextMenu.y}`" :entries="ui.contextMenu.entries" label="Context menu" @close="close" />
  </div>
</template>
