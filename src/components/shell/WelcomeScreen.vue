<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { backend, type RecentProject } from '@/lib/backend'
import { reportError } from '@/stores/ui'
import { busy, creating, enterNewProject, enterProject, PARENT_KEY, pickAndOpenProject, pickParentFolder } from './lifecycle'
import { pickAndImportTemplate } from './templateImport'

const recent = ref<RecentProject[]>([])
const name = ref('MyGame')
const parent = ref(localStorage.getItem(PARENT_KEY) ?? '')
const nameInput = ref<HTMLInputElement>()
const nameError = computed(() => {
  const value = name.value.trim()
  if (!value) return 'Enter a name'
  if (/[\\/:*?"<>|]/.test(value) || /[. ]$/.test(value)) return 'Not a valid folder name'
  return ''
})

async function load(): Promise<void> {
  try { recent.value = await backend.recentProjects() } catch (e) { reportError('Loading recent projects', e) }
}
onMounted(load)
watch(creating, async on => { if (on) { await nextTick(); nameInput.value?.select() } }, { immediate: true, flush: 'post' })
watch(busy, now => { if (!now) void load() })

async function guarded(context: string, run: () => Promise<unknown>): Promise<void> { try { await run() } catch (e) { reportError(context, e) } }
const browse = (): Promise<void> => guarded('Choosing a folder', async () => { parent.value = await pickParentFolder(parent.value) ?? parent.value })
async function create(): Promise<void> {
  if (nameError.value || !parent.value) return
  localStorage.setItem(PARENT_KEY, parent.value)
  await enterNewProject(parent.value, name.value.trim())
}
const forget = (root: string): Promise<void> => guarded('Removing from the list', async () => { await backend.forgetRecent(root); await load() })
const when = (t: number): string => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
</script>

<template>
  <main class="flex h-full items-center justify-center overflow-y-auto bg-bg p-8">
    <div class="grid w-full max-w-4xl gap-10 md:grid-cols-[18rem_1fr]" :inert="!!busy">
      <section>
        <h1 class="flex items-center gap-3 text-xl font-semibold text-white"><i class="fa-solid fa-cubes text-2xl text-sky-400" aria-hidden="true" />BabylonUnity Studio</h1>
        <p class="mt-1 text-neutral-400">3D game editor</p>
        <div class="mt-6 flex flex-col gap-2">
          <button type="button" class="btn btn-primary justify-start py-2" :aria-expanded="creating" @click="creating = !creating"><i class="fa-solid fa-plus w-4" />New project</button>
          <button type="button" class="btn justify-start py-2" @click="guarded('Opening a project', pickAndOpenProject)"><i class="fa-solid fa-folder-open w-4 text-amber-400" />Open project folder…</button>
          <button type="button" class="btn justify-start py-2" @click="guarded('Importing a project', pickAndImportTemplate)"><i class="fa-solid fa-upload w-4 text-emerald-400" />Import template export…</button>
        </div>
        <p v-if="busy" class="mt-4 text-sky-300" role="status"><i class="fa-solid fa-circle-notch fa-spin mr-2" />{{ busy }}</p>
      </section>

      <section class="min-w-0">
        <form v-if="creating" class="mb-8 space-y-3 rounded-lg border border-line bg-panel p-4" @submit.prevent="create">
          <h2 class="font-semibold text-white">New project</h2>
          <label class="block"><span class="mb-1 block text-neutral-400">Name</span><input ref="nameInput" v-model="name" class="field" spellcheck="false" :aria-invalid="!!nameError" /><span v-if="nameError" class="mt-1 block text-red-300">{{ nameError }}</span></label>
          <label class="block"><span class="mb-1 block text-neutral-400">Location</span>
            <span class="flex gap-2"><input v-model="parent" class="field" spellcheck="false" placeholder="Choose a folder" /><button type="button" class="btn shrink-0" @click="browse">Browse…</button></span>
          </label>
          <div class="flex justify-end gap-2"><button type="button" class="btn" @click="creating = false">Cancel</button><button type="submit" class="btn btn-primary" :disabled="!!nameError || !parent">Create project</button></div>
        </form>

        <h2 class="mb-2 font-semibold text-white">Recent projects</h2>
        <p v-if="!recent.length" class="text-neutral-500">Projects you open are listed here.</p>
        <ul class="space-y-1">
          <li v-for="p in recent" :key="p.root" class="group flex items-center rounded border border-transparent hover:border-line hover:bg-panel">
            <button type="button" class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left disabled:opacity-50" :disabled="!p.exists" @click="enterProject(p.root)">
              <i class="fa-solid fa-cube text-sky-400" aria-hidden="true" />
              <span class="min-w-0 flex-1"><span class="block font-medium text-neutral-100">{{ p.name }}</span><span class="block truncate text-[11px] text-neutral-500">{{ p.exists ? p.root : `Folder not found: ${p.root}` }}</span></span>
              <span class="shrink-0 text-[11px] text-neutral-500">{{ when(p.openedAt) }}</span>
            </button>
            <button type="button" class="mr-2 rounded p-1 text-neutral-500 opacity-0 hover:text-white focus-visible:opacity-100 group-hover:opacity-100" :aria-label="`Remove ${p.name} from this list`" title="Remove from this list" @click="forget(p.root)"><i class="fa-solid fa-xmark" /></button>
          </li>
        </ul>
      </section>
    </div>
  </main>
</template>
