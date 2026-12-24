<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FileEntry } from '@/lib/backend'
import { thumbUrl } from '@/stores/project'
import { iconOf } from './files'
import { drawnThumb, hasDrawnThumb } from './thumbs'

const props = defineProps<{ entry: FileEntry; size: number }>()
const drawn = ref<string | null>(null)
const failed = ref(false)
// Two fixed sizes, so dragging the size slider does not generate a thumbnail per step.
const url = computed(() => (props.entry.assetType === 'texture' ? thumbUrl(props.entry, props.size * devicePixelRatio > 128 ? 256 : 128) : drawn.value))
watch(() => `${props.entry.path}|${props.entry.modified}`, async key => {
  failed.value = false
  drawn.value = null
  if (!hasDrawnThumb(props.entry)) return
  const image = await drawnThumb(props.entry)
  if (key === `${props.entry.path}|${props.entry.modified}`) drawn.value = image
}, { immediate: true })
</script>

<template>
  <img v-if="url && !failed" :src="url" alt="" draggable="false" class="h-full w-full" :class="entry.assetType === 'texture' ? 'object-contain' : 'object-cover'" @error="failed = true" />
  <i v-else :class="iconOf(entry.assetType)" :style="{ fontSize: `${Math.max(12, size * 0.42)}px` }" />
</template>
