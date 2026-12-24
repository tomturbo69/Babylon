<script setup lang="ts">
defineProps<{ label: string; tooltip?: string }>()
</script>

<template>
  <div class="flex min-h-6 items-center justify-between gap-2" :title="tooltip">
    <span class="min-w-0 shrink-0 truncate text-[11px] text-neutral-400">{{ label }}</span>
    <div class="flex min-w-0 items-center justify-end gap-1.5"><slot /></div>
  </div>
</template>
