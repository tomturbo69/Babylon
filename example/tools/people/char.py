# blender -b --factory-startup --python char.py -- <fbx> <out.glb> info|clip|<atlas prefix>
import bpy, sys, json, math
from mathutils import Matrix, Quaternion
import os
src, out, mode = sys.argv[sys.argv.index('--') + 1:]
if mode not in ('info', 'clip'): mode = os.path.abspath(mode)
KEEP = {'Bip01 ' + b for b in 'Pelvis|Spine|Spine1|Spine2|Neck|Head|L Clavicle|L UpperArm|L Forearm|L Hand|R Clavicle|R UpperArm|R Forearm|R Hand|L Thigh|L Calf|L Foot|R Thigh|R Calf|R Foot'.split('|')}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src, use_anim=mode == 'clip', ignore_leaf_bones=True)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if mode == 'info':
    print('MATS', ','.join(dict.fromkeys(s.material.name.split('.')[0] for m in meshes for s in m.material_slots if s.material))); sys.exit()
view = bpy.context.view_layer
def only(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); view.objects.active = o
if mode == 'clip':
    for m in meshes: bpy.data.objects.remove(m)
    a = arm.animation_data.action; s = bpy.context.scene; s.frame_start, s.frame_end = map(round, a.frame_range); print('CLIP', src, s.frame_start, s.frame_end, s.render.fps)
else:
    if len(meshes) > 1:
        only(meshes[0]); [m.select_set(True) for m in meshes]; bpy.ops.object.join()
    mesh = view.objects.active if len(meshes) > 1 else meshes[0]; only(mesh)
    if os.path.exists(mode + '.shape.json'): # Another head, other features: see face.py, thai.py
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import face; mesh = face.shape(arm, mesh, json.load(open(mode + '.shape.json'))); only(mesh)
    # A loose grip, baked into the shape because the finger bones go away.
    for b in arm.pose.bones:
        n = b.name.replace('Bip01 ', '')
        if 'Finger' in n and 'Finger0' not in n: b.rotation_mode = 'QUATERNION'; b.rotation_quaternion = Quaternion((0, 0, 1), math.radians(42 if n[2:].startswith('Finger') and len(n) == 9 else 50))
    view.update(); mod = next(m for m in mesh.modifiers if m.type == 'ARMATURE'); bpy.ops.object.modifier_apply(modifier=mod.name)
    for b in arm.pose.bones: b.rotation_quaternion = (1, 0, 0, 0)
    target = {}
    for b in arm.data.bones:
        k = b
        while k and k.name not in KEEP: k = k.parent
        target[b.name] = k.name if k else 'Bip01 Pelvis'
    names = {g.index: target.get(g.name, 'Bip01 Pelvis') for g in mesh.vertex_groups}
    sums = [{} for _ in mesh.data.vertices]
    for v, w in zip(mesh.data.vertices, sums):
        for g in v.groups: w[names[g.group]] = w.get(names[g.group], 0) + g.weight
    mesh.vertex_groups.clear(); groups = {n: mesh.vertex_groups.new(name=n) for n in sorted(KEEP)}
    for v, w in zip(mesh.data.vertices, sums):
        best = sorted(w.items(), key=lambda x: -x[1])[:4]; total = sum(x[1] for x in best) or 1
        for n, x in best: groups[n].add([v.index], x / total, 'REPLACE')
    cells = json.load(open(mode + '.json')); uv = mesh.data.uv_layers.active.data; slots = [s.material.name.split('.')[0] for s in mesh.material_slots]
    for p in mesh.data.polygons:
        x, y, w, h = cells[slots[p.material_index]]
        for i in p.loop_indices: u, v = uv[i].uv; uv[i].uv = (x + min(max(u, .001), .999) * w, y + min(max(v, .001), .999) * h)
        p.material_index = 0; p.use_smooth = True
    mat = bpy.data.materials.new('Person'); mat.use_nodes = True; t = mat.node_tree; bsdf = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    img = lambda tag, space: (lambda n: (setattr(n, 'image', bpy.data.images.load(f'{mode}_{tag}.webp')), setattr(n.image.colorspace_settings, 'name', space), n)[-1])(t.nodes.new('ShaderNodeTexImage'))
    c, nt = img('c', 'sRGB'), img('n', 'Non-Color'); nm = t.nodes.new('ShaderNodeNormalMap'); cut = t.nodes.new('ShaderNodeMath'); cut.operation = 'GREATER_THAN'; cut.inputs[1].default_value = .45
    t.links.new(c.outputs['Color'], bsdf.inputs['Base Color']); t.links.new(c.outputs['Alpha'], cut.inputs[0]); t.links.new(cut.outputs[0], bsdf.inputs['Alpha']); t.links.new(nt.outputs['Color'], nm.inputs['Color']); t.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = .72; bsdf.inputs['Metallic'].default_value = 0; mat.use_backface_culling = False
    mesh.data.materials.clear(); mesh.data.materials.append(mat); mesh.name = mesh.data.name = 'Skin'
    m = mesh.modifiers.new('Armature', 'ARMATURE'); m.object = arm
only(arm); bpy.ops.object.mode_set(mode='EDIT')
for b in list(arm.data.edit_bones):
    if b.name not in KEEP: arm.data.edit_bones.remove(b)
bpy.ops.object.mode_set(mode='OBJECT'); bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_animations=mode == 'clip', export_animation_mode='ACTIVE_ACTIONS', export_force_sampling=True, export_optimize_animation_size=False, export_skins=True, export_image_format='AUTO', export_tangents=False, export_morph=False, export_def_bones=False)
print('WROTE', out)
