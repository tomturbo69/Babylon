<script setup lang="ts">
import type { AudioComponent, CameraComponent, EntityDef, LightComponent, LightKind, MeshComponent, NetworkComponent, PhysicsComponent, PostFx, PrimitiveShape } from '@studio/runtime/types'
import { bakeWeathering } from '@/streets/weathering'
import { sceneState } from '@/stores/scene'
import { toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import TextField from '@/components/inputs/TextField.vue'
import NumberField from '@/components/inputs/NumberField.vue'
import FieldRow from '@/components/inputs/FieldRow.vue'
import Section from '@/components/inputs/Section.vue'
import { runCommand } from '@/stores/commands'
import GrassSection from './GrassSection.vue'
import GeneratedMesh from './GeneratedMesh.vue'
import MaterialSection from './MaterialSection.vue'
import { editComponent, editEntities, setComponent } from './edits'

const props = defineProps<{ entity: EntityDef }>()
const opts = <T extends string>(...v: T[]) => v.map(value => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))
const shapes = opts<PrimitiveShape>('box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'plane', 'ground')
const kinds = opts<LightKind>('directional', 'point', 'spot', 'hemispheric')
const bodies = opts<PhysicsComponent['body']>('static', 'dynamic', 'kinematic')
const colliders = opts<PhysicsComponent['shape']>('auto', 'box', 'sphere', 'capsule', 'cylinder', 'convex', 'mesh')
const tones: { value: PostFx['toneMapping']; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'standard', label: 'Standard' }, { value: 'aces', label: 'ACES' }, { value: 'neutral', label: 'Neutral' }]
const samples = ([1, 2, 4, 8] as const).map(value => ({ value, label: value === 1 ? 'Off' : `${value}x` }))
const authorities: { value: NetworkComponent['authority']; label: string }[] = [{ value: 'owner', label: 'Its owner' }, { value: 'server', label: 'The server' }]
const places: { value: NetworkComponent['transform']; label: string }[] = [{ value: 'full', label: 'Position and rotation' }, { value: 'position', label: 'Position only' }, { value: 'none', label: 'Nothing' }]
const transfers: { value: NetworkComponent['transfer']; label: string }[] = [{ value: 'request', label: 'If its scripts agree' }, { value: 'free', label: 'Always' }, { value: 'fixed', label: 'Never' }]
const farewells: { value: NetworkComponent['ownerLeft']; label: string }[] = [{ value: 'destroy', label: 'Goes too' }, { value: 'keep', label: 'Stays, with the host' }]
const reject = (m: string) => toast(m, 'warn')

const mesh = (key: string, fn: (m: MeshComponent) => void) => editComponent(props.entity.id, 'mesh', key, fn)
function setMeshKind(kind: string) {
  const { castShadows, receiveShadows, drawDistance } = props.entity.components.mesh!
  const made: MeshComponent = kind === 'model' ? { kind, src: '' } : kind === 'building' ? { kind, style: 'deco', width: 16, depth: 14, floors: 4, seed: 1 } : kind === 'car' ? { kind, body: 'sedan', seed: 1 } : kind === 'prop' ? { kind, prop: 'lamp', seed: 1 } : { kind: 'primitive', shape: 'box' }
  if (made.kind === 'building') bakeWeathering(made, 52)
  setComponent(props.entity.id, 'mesh', { ...made, castShadows, receiveShadows, ...(drawDistance ? { drawDistance } : {}) }, 'Change mesh source')
}
const light = <K extends keyof LightComponent>(key: K, value: LightComponent[K]) => editComponent(props.entity.id, 'light', key, l => { l[key] = value })
const camera = <K extends keyof CameraComponent>(key: K, value: CameraComponent[K]) => editComponent(props.entity.id, 'camera', key, c => { c[key] = value })
const fx = <K extends keyof PostFx>(key: K, value: PostFx[K]) => editComponent(props.entity.id, 'camera', `fx.${key}`, c => { c.postFx[key] = value })
/** Exactly one camera is the main one. */
function setMain(main: boolean) {
  const id = props.entity.id
  const others = main ? (sceneState.doc?.entities ?? []).filter(e => e.id !== id && e.components.camera?.main).map(e => e.id) : []
  editEntities('Set main camera', [id, ...others], 'camera.main', e => { if (e.components.camera) e.components.camera.main = e.id === id && main })
}
const physics = <K extends keyof PhysicsComponent>(key: K, value: PhysicsComponent[K]) => editComponent(props.entity.id, 'physics', key, p => { p[key] = value })
const network = <K extends keyof NetworkComponent>(key: K, value: NetworkComponent[K]) => editComponent(props.entity.id, 'network', key, n => { n[key] = value })
const audio = <K extends keyof AudioComponent>(key: K, value: AudioComponent[K]) => editComponent(props.entity.id, 'audio', key, a => { a[key] = value })
const remove = (name: 'mesh' | 'streets' | 'light' | 'camera' | 'physics' | 'network' | 'audio') => setComponent(props.entity.id, name, undefined, `Remove ${name}`)
</script>

<template>
  <Section v-if="entity.components.mesh" title="Mesh" icon="fa-solid fa-cube text-sky-400" removable @remove="remove('mesh')">
    <SelectField label="Source" :options="[{ value: 'primitive', label: 'Primitive' }, { value: 'model', label: 'Model file' }, { value: 'building', label: 'Building' }, { value: 'car', label: 'Car' }, { value: 'prop', label: 'Street furniture' }]" :model-value="entity.components.mesh.kind" @update:model-value="setMeshKind" />
    <SelectField v-if="entity.components.mesh.kind === 'primitive'" label="Shape" :options="shapes" :model-value="entity.components.mesh.shape" @update:model-value="v => mesh('shape', m => { if (m.kind === 'primitive') m.shape = v })" />
    <template v-else-if="entity.components.mesh.kind === 'model'">
      <AssetField label="Model" :types="['model']" :model-value="entity.components.mesh.src" @update:model-value="v => mesh('src', m => { if (m.kind === 'model') m.src = v })" @reject="reject" />
      <TextField label="Animation" placeholder="Name of a clip to play" :model-value="entity.components.mesh.animation ?? ''" @update:model-value="v => mesh('animation', m => { if (m.kind === 'model') { if (v) m.animation = v; else delete m.animation } })" />
      <CheckField label="Loop Animation" :model-value="entity.components.mesh.animationLoop ?? true" @update:model-value="v => mesh('animationLoop', m => { if (m.kind === 'model') m.animationLoop = v })" />
    </template>
    <GeneratedMesh v-else :entity="entity" :mesh="entity.components.mesh" />
    <CheckField label="Cast Shadows" :model-value="entity.components.mesh.castShadows ?? true" @update:model-value="v => mesh('castShadows', m => { m.castShadows = v })" />
    <CheckField label="Receive Shadows" :model-value="entity.components.mesh.receiveShadows ?? true" @update:model-value="v => mesh('receiveShadows', m => { m.receiveShadows = v })" />
    <FieldRow label="Draw Distance"><NumberField class="w-24" title="Metres beyond which it is not drawn while playing; 0 = always drawn" :min="0" :step="10" :model-value="entity.components.mesh.drawDistance ?? 0" @update:model-value="v => mesh('drawDistance', m => { if (v) m.drawDistance = v; else delete m.drawDistance })" /></FieldRow>
  </Section>

  <GrassSection v-if="entity.components.grass" :id="entity.id" :grass="entity.components.grass" />
  <Section v-if="entity.components.streets" title="Streets" icon="fa-solid fa-road text-slate-300" removable @remove="remove('streets')">
    <p class="text-[11px] text-neutral-400">{{ entity.components.streets.segments.length }} streets, {{ entity.components.streets.nodes.length }} points</p>
    <div class="flex gap-1.5">
      <button type="button" class="flex-1 rounded border border-line bg-input px-2 py-1 text-[11px] hover:bg-hover" @click="runCommand('tool.streets')">Edit in view</button>
      <button type="button" class="flex-1 rounded border border-line bg-input px-2 py-1 text-[11px] hover:bg-hover" @click="runCommand('panel.streets')">Street panel</button>
    </div>
  </Section>

  <MaterialSection v-if="entity.components.material !== undefined" :entity="entity" />

  <Section v-if="entity.components.light" title="Light" icon="fa-solid fa-lightbulb text-amber-400" removable @remove="remove('light')">
    <SelectField label="Type" :options="kinds" :model-value="entity.components.light.kind" @update:model-value="light('kind', $event)" />
    <ColorField label="Color" :model-value="entity.components.light.color" @update:model-value="light('color', $event)" />
    <SliderField label="Intensity" :max="10" :step="0.05" soft-max :model-value="entity.components.light.intensity" @update:model-value="light('intensity', $event)" />
    <SliderField v-if="entity.components.light.kind === 'point' || entity.components.light.kind === 'spot'" label="Range" :min="0.1" :max="100" :step="0.5" soft-max :model-value="entity.components.light.range ?? 20" @update:model-value="light('range', $event)" />
    <SliderField v-if="entity.components.light.kind === 'spot'" label="Cone Angle (°)" :min="1" :max="170" :step="1" :model-value="entity.components.light.angleDeg ?? 45" @update:model-value="light('angleDeg', $event)" />
    <ColorField v-if="entity.components.light.kind === 'hemispheric'" label="Ground Color" :model-value="entity.components.light.groundColor ?? '#1a1f2e'" @update:model-value="light('groundColor', $event)" />
    <CheckField v-else label="Cast Shadows" :model-value="entity.components.light.castShadows ?? false" @update:model-value="light('castShadows', $event)" />
  </Section>

  <Section v-if="entity.components.camera" title="Camera" icon="fa-solid fa-video text-emerald-400" removable @remove="remove('camera')">
    <CheckField label="Main Camera" tooltip="The camera the game starts with" :model-value="entity.components.camera.main" @update:model-value="setMain" />
    <SliderField label="Field of View (°)" :min="10" :max="140" :step="1" :model-value="entity.components.camera.fovDeg" @update:model-value="camera('fovDeg', $event)" />
    <FieldRow label="Clip Planes">
      <NumberField class="w-20" label="Near" :min="0.001" :max="entity.components.camera.far - 0.001" :step="0.01" :model-value="entity.components.camera.near" @update:model-value="camera('near', $event)" />
      <NumberField class="w-24" label="Far" :min="entity.components.camera.near + 0.001" :step="10" :model-value="entity.components.camera.far" @update:model-value="camera('far', $event)" />
    </FieldRow>
  </Section>
  <Section v-if="entity.components.camera" title="Post-Processing" icon="fa-solid fa-wand-magic-sparkles text-purple-400">
    <SelectField label="Tone Mapping" :options="tones" :model-value="entity.components.camera.postFx.toneMapping" @update:model-value="fx('toneMapping', $event)" />
    <SliderField label="Exposure" :max="4" :step="0.05" :model-value="entity.components.camera.postFx.exposure" @update:model-value="fx('exposure', $event)" />
    <SliderField label="Contrast" :max="3" :step="0.05" :model-value="entity.components.camera.postFx.contrast" @update:model-value="fx('contrast', $event)" />
    <CheckField label="Bloom" :model-value="entity.components.camera.postFx.bloom" @update:model-value="fx('bloom', $event)" />
    <template v-if="entity.components.camera.postFx.bloom">
      <SliderField label="Bloom Weight" :max="1.5" :model-value="entity.components.camera.postFx.bloomWeight" @update:model-value="fx('bloomWeight', $event)" />
      <SliderField label="Bloom Threshold" :max="2" :model-value="entity.components.camera.postFx.bloomThreshold" @update:model-value="fx('bloomThreshold', $event)" />
    </template>
    <CheckField label="Vignette" :model-value="entity.components.camera.postFx.vignette" @update:model-value="fx('vignette', $event)" />
    <SliderField v-if="entity.components.camera.postFx.vignette" label="Vignette Weight" :max="5" :step="0.05" :model-value="entity.components.camera.postFx.vignetteWeight" @update:model-value="fx('vignetteWeight', $event)" />
    <SliderField label="Chromatic Aberration" :max="100" :step="1" :model-value="entity.components.camera.postFx.chromaticAberration" @update:model-value="fx('chromaticAberration', $event)" />
    <SliderField label="Film Grain" :max="50" :step="1" :model-value="entity.components.camera.postFx.grain" @update:model-value="fx('grain', $event)" />
    <CheckField label="Ambient Occlusion (SSAO)" :model-value="entity.components.camera.postFx.ssao" @update:model-value="fx('ssao', $event)" />
    <SliderField label="Sun Shafts" :max="1" :step="0.05" :model-value="entity.components.camera.postFx.sunShafts ?? 0" @update:model-value="fx('sunShafts', $event)" />
    <SliderField label="Sharpen" :max="1" :step="0.05" :model-value="entity.components.camera.postFx.sharpen ?? 0" @update:model-value="fx('sharpen', $event)" />
    <SliderField label="Volumetric Fog" tooltip="Fog in which beams of light and shadows can be seen" :max="1" :step="0.05" :model-value="entity.components.camera.postFx.volumetricFog ?? 0" @update:model-value="fx('volumetricFog', $event)" />
    <SliderField label="Clouds" tooltip="How much of the sky volumetric clouds cover" :max="1" :step="0.05" :model-value="entity.components.camera.postFx.clouds ?? 0" @update:model-value="fx('clouds', $event)" />
    <AssetField label="Colour Table (LUT)" tooltip="A .cube file" :types="['other']" :model-value="entity.components.camera.postFx.lut ?? ''" @update:model-value="fx('lut', $event ?? '')" />
    <SliderField v-if="entity.components.camera.postFx.lut" label="LUT Weight" :max="1" :step="0.05" :model-value="entity.components.camera.postFx.lutWeight ?? 1" @update:model-value="fx('lutWeight', $event)" />
    <CheckField label="Depth of Field" :model-value="entity.components.camera.postFx.depthOfField" @update:model-value="fx('depthOfField', $event)" />
    <SliderField v-if="entity.components.camera.postFx.depthOfField" label="Focus Distance" :min="0.1" :max="100" :step="0.1" soft-max :model-value="entity.components.camera.postFx.focusDistance" @update:model-value="fx('focusDistance', $event)" />
    <CheckField label="FXAA" :model-value="entity.components.camera.postFx.fxaa" @update:model-value="fx('fxaa', $event)" />
    <SelectField label="MSAA" :options="samples" :model-value="entity.components.camera.postFx.msaaSamples" @update:model-value="fx('msaaSamples', $event)" />
  </Section>

  <Section v-if="entity.components.physics" title="Physics" icon="fa-solid fa-atom text-orange-400" removable @remove="remove('physics')">
    <SelectField label="Body" :options="bodies" :model-value="entity.components.physics.body" @update:model-value="physics('body', $event)" />
    <SelectField label="Collider" :options="colliders" :model-value="entity.components.physics.shape" @update:model-value="physics('shape', $event)" />
    <div v-if="entity.components.physics.body === 'dynamic' && entity.components.physics.shape === 'mesh'" class="text-[11px] text-amber-300">Mesh colliders are slow and unreliable on moving bodies. Convex is the better choice.</div>
    <FieldRow v-if="entity.components.physics.body === 'dynamic'" label="Mass (kg)"><NumberField class="w-24" title="Mass" :min="0.001" :model-value="entity.components.physics.mass" @update:model-value="physics('mass', $event)" /></FieldRow>
    <SliderField label="Friction" :max="2" :model-value="entity.components.physics.friction" @update:model-value="physics('friction', $event)" />
    <SliderField label="Bounciness" :model-value="entity.components.physics.restitution" @update:model-value="physics('restitution', $event)" />
    <template v-if="entity.components.physics.body === 'dynamic'">
      <SliderField label="Linear Damping" :max="5" soft-max :model-value="entity.components.physics.linearDamping ?? 0" @update:model-value="physics('linearDamping', $event)" />
      <SliderField label="Angular Damping" :max="5" soft-max :model-value="entity.components.physics.angularDamping ?? 0" @update:model-value="physics('angularDamping', $event)" />
    </template>
    <CheckField label="Trigger" tooltip="Reports overlaps to scripts instead of colliding" :model-value="entity.components.physics.trigger ?? false" @update:model-value="physics('trigger', $event)" />
  </Section>

  <Section v-if="entity.components.network" title="Network" icon="fa-solid fa-tower-broadcast text-indigo-400" removable @remove="remove('network')">
    <p class="text-[11px] text-neutral-400">Exists for every player of a network game. Its scripts list the fields to send in <code>static synced</code>.</p>
    <SelectField label="Decided by" tooltip="Whose word counts. Its owner: the player it belongs to moves it, and everyone else follows. The server: the host moves it, whoever controls it, which makes cheating harder." :options="authorities" :model-value="entity.components.network.authority" @update:model-value="network('authority', $event)" />
    <CheckField v-if="entity.components.network.authority === 'server'" label="Predict" tooltip="The player who controls it sees it react at once instead of after the server's answer. A script has to provide onNetInput and onNetStep." :model-value="entity.components.network.predict" @update:model-value="network('predict', $event)" />
    <FieldRow v-else label="Speed Limit (m/s)" tooltip="The server puts back what a player moves faster than this; 0 = not checked. Only in games with a server."><NumberField class="w-24" title="Speed limit in metres per second" :min="0" :step="1" :model-value="entity.components.network.maxSpeed" @update:model-value="network('maxSpeed', $event)" /></FieldRow>
    <SelectField label="Send" tooltip="What the others get to know of its place" :options="places" :model-value="entity.components.network.transform" @update:model-value="network('transform', $event)" />
    <div v-if="entity.static && entity.components.network.transform !== 'none'" class="text-[11px] text-amber-300">This entity is marked as static and must not move while playing. Send nothing of its place, or turn Static off.</div>
    <FieldRow label="Updates per Second" tooltip="At most; 0 = as often as the project settings say"><NumberField class="w-24" title="Updates per second" :min="0" :max="60" :step="1" :model-value="entity.components.network.rate" @update:model-value="network('rate', $event)" /></FieldRow>
    <FieldRow label="Range (m)" tooltip="Farther away from a player it does not exist for them, which saves data; 0 = it always exists"><NumberField class="w-24" title="Range in metres" :min="0" :step="10" :model-value="entity.components.network.range" @update:model-value="network('range', $event)" /></FieldRow>
    <SelectField label="Others may take it" tooltip="Whether another player can become its owner. The scripts decide in onOwnershipRequest." :options="transfers" :model-value="entity.components.network.transfer" @update:model-value="network('transfer', $event)" />
    <SelectField label="When its owner leaves" tooltip="What belongs to the scene from the start always stays" :options="farewells" :model-value="entity.components.network.ownerLeft" @update:model-value="network('ownerLeft', $event)" />
  </Section>

  <Section v-if="entity.components.audio" title="Audio" icon="fa-solid fa-volume-high text-teal-400" removable @remove="remove('audio')">
    <AssetField label="Clip" :types="['audio']" :model-value="entity.components.audio.src" @update:model-value="audio('src', $event)" @reject="reject" />
    <SliderField label="Volume" :model-value="entity.components.audio.volume" @update:model-value="audio('volume', $event)" />
    <CheckField label="Play on Start" :model-value="entity.components.audio.autoplay" @update:model-value="audio('autoplay', $event)" />
    <CheckField label="Loop" :model-value="entity.components.audio.loop" @update:model-value="audio('loop', $event)" />
    <CheckField label="3D Sound" :model-value="entity.components.audio.spatial" @update:model-value="audio('spatial', $event)" />
    <SliderField v-if="entity.components.audio.spatial" label="Max Distance" :min="1" :max="200" :step="1" soft-max :model-value="entity.components.audio.maxDistance ?? 50" @update:model-value="audio('maxDistance', $event)" />
  </Section>
</template>
