<script setup lang="ts">
import { computed } from 'vue'
import type { EntityDef } from '@studio/runtime/types'
import { project } from '@/stores/project'
import { entity, sceneState } from '@/stores/scene'
import Section from '@/components/inputs/Section.vue'
import AddComponent from '@/inspector/AddComponent.vue'
import ComponentSections from '@/inspector/ComponentSections.vue'
import EntityHeader from '@/inspector/EntityHeader.vue'
import EnvironmentSection from '@/inspector/EnvironmentSection.vue'
import MaterialAssetEditor from '@/inspector/MaterialAssetEditor.vue'
import ScriptsSection from '@/inspector/ScriptsSection.vue'
import TransformSection from '@/inspector/TransformSection.vue'

const selection = computed(() => sceneState.selection.map(id => entity(id)).filter((e): e is EntityDef => !!e))
const single = computed(() => selection.value.length === 1 ? selection.value[0]! : null)
const materialPath = computed(() => project.selectedPath?.endsWith('.mat.json') ? project.selectedPath : null)
// Remount on selection change so half-typed text never lands on another object.
const key = computed(() => sceneState.selection.join(','))
</script>

<template>
  <div class="h-full space-y-2.5 overflow-y-auto bg-panel p-2.5 text-xs text-neutral-200">
    <div v-if="sceneState.playState !== 'stopped' && sceneState.doc" class="rounded border border-sky-500/40 bg-sky-950/50 px-2 py-1 text-[11px] text-sky-200">Playing: edits here change the scene, not the running game.</div>
    <template v-if="selection.length">
      <EntityHeader :key="`h${key}`" :entities="selection" />
      <TransformSection :key="`t${key}`" :entities="selection" />
      <template v-if="single">
        <ComponentSections :key="`c${key}`" :entity="single" />
        <ScriptsSection :key="`s${key}`" :entity="single" />
        <AddComponent :key="`a${key}`" :entity="single" />
      </template>
      <div v-else class="px-2 text-center text-[11px] text-neutral-500">Select one object to edit its components.</div>
    </template>
    <Section v-else-if="materialPath" :title="materialPath.split('/').pop()!" icon="fa-solid fa-palette text-pink-400"><MaterialAssetEditor :key="materialPath" :path="materialPath" /></Section>
    <template v-else-if="sceneState.doc">
      <EnvironmentSection :env="sceneState.doc.environment" />
      <div class="px-2 text-center text-[11px] text-neutral-500">Select an object in the hierarchy or viewport to inspect it.</div>
    </template>
    <div v-else class="py-8 text-center text-[11px] text-neutral-500">No scene is open.</div>
  </div>
</template>
