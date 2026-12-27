<script setup lang="ts">
import { computed } from 'vue'
import { commands, keyLabel, runCommand } from '@/stores/commands'
import { project } from '@/stores/project'
import { sceneState, type Tool } from '@/stores/scene'
import { viewportTools } from '@/viewport/tools'
import { MOST_PLAYERS, party, type MainRole } from '@/net/party'
import MenuBar from './MenuBar.vue'

const TOOLS: { id: Tool; icon: string }[] = [
  { id: 'select', icon: 'fa-solid fa-arrow-pointer' }, { id: 'move', icon: 'fa-solid fa-arrows-up-down-left-right' },
  { id: 'rotate', icon: 'fa-solid fa-rotate' }, { id: 'scale', icon: 'fa-solid fa-up-right-and-down-left-from-center' },
]
const stopped = computed(() => sceneState.playState === 'stopped')
const hint = (id: string): string => { const c = commands.get(id); const key = keyLabel(c); return c ? c.title + (key ? ` (${key})` : '') : '' }
const toggle = (on: boolean): string => (on ? 'bg-accent text-white' : 'text-neutral-400 hover:text-white')
</script>

<template>
  <header class="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-line bg-header px-2">
    <div class="flex min-w-0 items-center gap-1.5">
      <div class="flex shrink-0 items-center gap-1.5 rounded border border-line bg-bg px-2 py-1 font-semibold text-sky-400">
        <i class="fa-solid fa-cubes" aria-hidden="true" /><span class="hidden text-neutral-100 xl:inline">BabylonUnity</span>
      </div>
      <MenuBar />
      <span v-if="project.info" class="hidden truncate px-2 text-neutral-400 lg:inline" :title="project.info.root">{{ project.info.settings.name }}</span>
    </div>

    <div v-if="project.info" class="flex items-center gap-2">
      <div role="toolbar" aria-label="Transform tools" class="flex items-center gap-0.5 rounded border border-line bg-bg p-0.5">
        <button v-for="t in TOOLS" :key="t.id" type="button" class="rounded px-2 py-1 disabled:opacity-40" :class="toggle(sceneState.tool === t.id)" :aria-pressed="sceneState.tool === t.id" :title="hint(`tool.${t.id}`)" :aria-label="hint(`tool.${t.id}`)" :disabled="!stopped" @click="sceneState.tool = t.id"><i :class="t.icon" /></button>
        <button v-for="t in viewportTools.values()" :key="t.id" type="button" class="rounded px-2 py-1 disabled:opacity-40" :class="toggle(sceneState.tool === t.id)" :aria-pressed="sceneState.tool === t.id" :title="hint(`tool.${t.id}`)" :aria-label="hint(`tool.${t.id}`)" :disabled="!stopped || !sceneState.doc" @click="runCommand(`tool.${t.id}`)"><i :class="t.icon" /></button>
        <button type="button" class="ml-0.5 w-12 border-l border-line px-2 py-1 text-[10px] font-medium text-neutral-300 hover:bg-hover" :title="hint('scene.toggleSpace')" @click="sceneState.space = sceneState.space === 'local' ? 'world' : 'local'">{{ sceneState.space === 'local' ? 'Local' : 'World' }}</button>
        <button type="button" class="rounded px-2 py-1" :class="toggle(sceneState.snap.enabled)" :aria-pressed="sceneState.snap.enabled" title="Toggle snapping" aria-label="Toggle snapping" @click="runCommand('scene.toggleSnap')"><i class="fa-solid fa-magnet" /></button>
      </div>
      <div role="toolbar" aria-label="Play controls" class="flex items-center gap-0.5 rounded border border-line bg-bg p-0.5">
        <button type="button" class="rounded px-2.5 py-1 disabled:opacity-40" :class="stopped ? 'text-emerald-400 hover:bg-hover' : 'bg-sky-600 text-white'" :disabled="!sceneState.doc || sceneState.playState === 'starting'" :title="hint('scene.play')" :aria-label="hint('scene.play')" @click="runCommand('scene.play')"><i class="fa-solid" :class="sceneState.playState === 'starting' ? 'fa-circle-notch fa-spin' : 'fa-play'" /></button>
        <button type="button" class="rounded px-2.5 py-1 disabled:opacity-40" :class="sceneState.playState === 'paused' ? 'bg-amber-600 text-white' : 'text-neutral-300 hover:bg-hover'" :disabled="stopped || sceneState.playState === 'starting'" :title="hint('scene.pause')" :aria-label="hint('scene.pause')" @click="runCommand('scene.pause')"><i class="fa-solid fa-pause" /></button>
        <button type="button" class="rounded px-2.5 py-1 text-red-400 hover:bg-hover disabled:opacity-40" :disabled="stopped" :title="hint('scene.stop')" :aria-label="hint('scene.stop')" @click="runCommand('scene.stop')"><i class="fa-solid fa-stop" /></button>
        <select class="ml-0.5 border-l border-line bg-bg px-1.5 py-1 text-[11px] text-neutral-300 outline-none hover:text-white disabled:opacity-40" aria-label="Number of players" title="Players of a network game. Each further one gets a window of its own and joins." :value="party.players" :disabled="!stopped" @change="party.players = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="n in MOST_PLAYERS" :key="n" :value="n">{{ n }} {{ n === 1 ? 'player' : 'players' }}</option>
        </select>
        <select v-if="party.players > 1 || party.role === 'server'" class="border-l border-line bg-bg px-1.5 py-1 text-[11px] text-neutral-300 outline-none hover:text-white disabled:opacity-40" aria-label="Role of the main window" title="What the main window does in a network game. As the server only, nobody plays in it, as on a dedicated server." :value="party.role" :disabled="!stopped" @change="party.role = ($event.target as HTMLSelectElement).value as MainRole">
          <option value="host">as host</option><option value="server">as server</option>
        </select>
      </div>
    </div>
    <div v-else />

    <div v-if="project.info" class="flex items-center justify-end gap-1.5">
      <div class="flex gap-0.5 rounded border border-line bg-bg p-0.5">
        <button type="button" class="rounded px-2 py-1" :class="toggle(sceneState.showGrid)" :aria-pressed="sceneState.showGrid" title="Toggle grid" aria-label="Toggle grid" @click="sceneState.showGrid = !sceneState.showGrid"><i class="fa-solid fa-border-all" /></button>
        <button type="button" class="rounded px-2 py-1" :class="toggle(sceneState.wireframe)" :aria-pressed="sceneState.wireframe" title="Toggle wireframe" aria-label="Toggle wireframe" @click="sceneState.wireframe = !sceneState.wireframe"><i class="fa-solid fa-draw-polygon" /></button>
      </div>
      <button type="button" class="btn text-emerald-300" :title="hint('build.open')" @click="runCommand('build.open')"><i class="fa-solid fa-hammer" /><span class="hidden md:inline">Build</span></button>
    </div>
  </header>
</template>
