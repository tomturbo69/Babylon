<script setup lang="ts">
import type { EnvironmentDef } from '@studio/runtime/types'
import { toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import Section from '@/components/inputs/Section.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { sceneState } from '@/stores/scene'
import { editEnv } from './edits'

defineProps<{ env: EnvironmentDef }>()
const set = <K extends keyof EnvironmentDef>(key: K, value: EnvironmentDef[K]) => editEnv(key, e => { e[key] = value })
const fog = <K extends keyof EnvironmentDef['fog']>(key: K, value: EnvironmentDef['fog'][K]) => editEnv(`fog.${key}`, e => { e.fog[key] = value })
</script>

<template>
  <Section title="Scene Environment" icon="fa-solid fa-earth-americas text-sky-400">
    <ColorField label="Sky / Clear Color" :model-value="env.clearColor" @update:model-value="set('clearColor', $event)" />
    <ColorField label="Ambient Color" :model-value="env.ambientColor" @update:model-value="set('ambientColor', $event)" />
    <SliderField label="Ambient Intensity" :max="2" :model-value="env.ambientIntensity" @update:model-value="set('ambientIntensity', $event)" />
    <AssetField label="IBL Texture" :types="['environment']" placeholder="Built-in studio" :model-value="env.iblTexture" @update:model-value="set('iblTexture', $event)" @reject="toast($event, 'warn')" />
    <SliderField label="IBL Reflection Strength" :max="3" :model-value="env.iblIntensity" @update:model-value="set('iblIntensity', $event)" />
    <CheckField label="Show as Skybox" :model-value="env.skybox" @update:model-value="set('skybox', $event)" />
    <CheckField label="Fog" :model-value="env.fog.enabled" @update:model-value="fog('enabled', $event)" />
    <template v-if="env.fog.enabled">
      <ColorField label="Fog Color" :model-value="env.fog.color" @update:model-value="fog('color', $event)" />
      <SliderField label="Fog Density" :max="0.2" :step="0.001" soft-max :model-value="env.fog.density" @update:model-value="fog('density', $event)" />
    </template>
    <CheckField label="Show Ground Grid (editor only)" :model-value="sceneState.showGrid" @update:model-value="sceneState.showGrid = $event" />
  </Section>
</template>
