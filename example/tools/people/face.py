# face.py   Used by char.py: another avatar's head on a body, and the features of a face from one or more other avatars.
# All Rocketbox heads share one texture layout, so the same UV point is the same spot of every face: shapes and textures can be mixed there.
# blender -b --factory-startup --python face.py -- bake <fbx> <out.npz>   writes triangles (uv, position, bone, material) for thai.py
import bpy, sys, os, contextlib, io
import numpy as np
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree

ELL = (.5, .335, .235, .235) # centre and radii of the face in the texture, measured from the top left

def mask(u, t, grow=1):
    d = np.hypot((u - ELL[0]) / ELL[2], (t - ELL[1]) / ELL[3]) / grow; k = np.clip((1 - d) / .42, 0, 1); return k * k * (3 - 2 * k)

def load(fbx):
    before = set(bpy.data.objects)
    with contextlib.redirect_stdout(io.StringIO()): bpy.ops.import_scene.fbx(filepath=fbx, use_anim=False, ignore_leaf_bones=True)
    new = [o for o in bpy.data.objects if o not in before]; meshes = [o for o in new if o.type == 'MESH']; arm = next(o for o in new if o.type == 'ARMATURE')
    if len(meshes) > 1:
        bpy.ops.object.select_all(action='DESELECT'); [m.select_set(True) for m in meshes]; bpy.context.view_layer.objects.active = meshes[0]; bpy.ops.object.join()
    return arm, meshes[0]

stem = lambda s: s.material.name.split('.')[0]

def triangles(o):
    """uv (n,3,2), position (n,3,3), vertex (n,3), material (n)."""
    me = o.data; me.calc_loop_triangles(); W = np.array(o.matrix_world); co = np.array([v.co[:] for v in me.vertices]) @ W[:3, :3].T + W[:3, 3]
    uv = np.array([l.uv[:] for l in me.uv_layers.active.data]); L = np.array([t.loops[:] for t in me.loop_triangles]); V = np.array([t.vertices[:] for t in me.loop_triangles]); M = np.array([t.material_index for t in me.loop_triangles])
    return uv[L], co[V], V, M, co

def island(uv):
    """The triangles joined to the middle of the face."""
    key = {}; ids = np.array([[key.setdefault((round(float(q[0]), 4), round(float(q[1]), 4)), len(key)) for q in t] for t in uv]); on = np.zeros(len(key), bool); on[ids[np.argmin(np.hypot(uv[:, :, 0].mean(1) - .5, 1 - uv[:, :, 1].mean(1) - .335))]] = True
    while True:
        hit = on[ids].any(1); n = on.sum(); on[ids[hit]] = True
        if on.sum() == n: return hit

class Atlas3D:
    """Where a point of the head texture lies in space. Eyes share their texture, so left and right are kept apart."""
    def __init__(self, src, main=False):
        arm, o = load(src) if isinstance(src, str) else (None, src); uv, pos, V, M, co = triangles(o); names = [stem(s) for s in o.material_slots]; ok = np.array([names[m].endswith('_head') for m in M]); self.side = {}
        uv, pos = uv[ok], pos[ok]
        if main: k = island(uv); uv, pos = uv[k], pos[k]
        mid = pos[:, :, 0].mean(1)
        for s in (-1, 1):
            k = mid * s > -.012; t = uv[k]; p = [Vector((*q, 0)) for q in t.reshape(-1, 2)]
            self.side[s] = (BVHTree.FromPolygons(p, [(i, i + 1, i + 2) for i in range(0, len(p), 3)]), t, pos[k])
        if arm: [bpy.data.objects.remove(x) for x in (o, arm)]
    def at(self, u, v, s):
        tree, uv, pos = self.side[s]; hit, _, i, d = tree.find_nearest(Vector((u, v, 0)))
        a, b, c = [Vector((*q, 0)) for q in uv[i]]; self.uv = hit; w = np.array(geometry.barycentric_transform(hit, a, b, c, Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))))
        return w @ pos[i], d

def blend(o, faces, grow=1, tweak=None):
    """Moves the face of `o` towards the weighted mean of the faces in `faces` = [[fbx, weight], ...]."""
    uv, pos, V, M, co = triangles(o); names = [stem(s) for s in o.material_slots]; head = np.array([names[m].endswith('_head') for m in M]); move = {}
    first = {}
    for t, vs in zip(uv[head], V[head]):
        for q, v in zip(t, vs): first.setdefault(int(v), q)
    src = [(Atlas3D(f), w) for f, w in faces]
    for v, (u, t) in first.items():
        top = 1 - t; eye = u < .36 and top > .6; k = 1. if eye else float(mask(u, top, grow))
        if k <= 0: continue
        s = 1 if co[v, 0] >= 0 else -1; d = np.zeros(3)
        for a, w in src:
            p, far = a.at(u, t, s)
            if far < .012 and np.linalg.norm(p - co[v]) < .035: d += w * (p - co[v])
        move[v] = d * k
    if tweak:
        for v in first:
            if v in move or True:
                u, t = first[v]; k = float(mask(u, 1 - t, 1)); d = move.get(v, np.zeros(3)).copy(); u0, top = u - .5, 1 - t
                bump = lambda x, y, r: float(np.exp(-(((u0 - x) / r[0]) ** 2 + ((top - y) / r[1]) ** 2)))
                if u < .36 and top > .6: continue
                d[1] += tweak.get('bridge', 0) * bump(0, .30, (.03, .035))         # + = lower bridge (faces look along -y)
                d[0] += np.sign(co[v, 0]) * tweak.get('nose', 0) * (bump(-.022, .355, (.016, .02)) + bump(.022, .355, (.016, .02)))
                d[0] += np.sign(co[v, 0]) * tweak.get('cheek', 0) * (bump(-.12, .34, (.07, .07)) + bump(.12, .34, (.07, .07)))
                d[0] += np.sign(co[v, 0]) * tweak.get('jaw', 0) * (bump(-.12, .46, (.08, .06)) + bump(.12, .46, (.08, .06)))
                move[v] = d
    # Lashes and loose hair go along with the skin next to them.
    ids = np.array(list(first)); P = co[ids]; D = np.array([move.get(int(i), np.zeros(3)) for i in ids])
    for v in {int(v) for m, vs in zip(M, V) if names[m].endswith('_opacity') for v in vs} - set(first):
        d = np.linalg.norm(P - co[v], axis=1); n = np.argsort(d)[:4]; w = 1 / (d[n] + 1e-4); move[v] = (D[n] * w[:, None]).sum(0) / w.sum() * np.clip(1.6 - d[n[0]] / .015, 0, 1)
    I = np.linalg.inv(np.array(o.matrix_world)[:3, :3])
    for v, d in move.items(): o.data.vertices[v].co += Vector(I @ d)
    mv = np.array([np.linalg.norm(d) for d in move.values()] or [0]); print('FACE moved', len(mv), 'mean %.4f max %.4f' % (mv.mean(), mv.max()))

def drop(o, keep):
    """Deletes the faces whose material fails `keep`."""
    import bmesh
    names = [stem(s) for s in o.material_slots]; bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(names[f.material_index])], context='FACES'); bm.to_mesh(o.data); bm.free()

def neck(o, h):
    """Gives the new head `h` the neck of the body's own head, so it meets the collar as the old one did, and returns the old throat as a lining behind it."""
    import bmesh
    old = Atlas3D(o, True); new = Atlas3D(h, True); uv, pos, V, M, co = triangles(h); names = [stem(s) for s in h.material_slots]; ok = np.array([names[m].endswith('_head') for m in M]); I = np.linalg.inv(np.array(h.matrix_world)[:3, :3]); done = set()
    uv, V = uv[ok], V[ok]; main = island(uv)
    for t, vs in zip(uv[main], V[main]):
        for (u, w), v in zip(t, vs):
            k = min(max((1 - w - .47) / .09, 0), 1); v = int(v)
            if k and v not in done: done.add(v); p, _ = old.at(u, w, 1 if co[v, 0] >= 0 else -1); h.data.vertices[v].co += Vector(I @ ((p - co[v]) * k * k * (3 - 2 * k)))
    names = [stem(s) for s in o.material_slots]; c = o.copy(); c.data = o.data.copy(); bpy.context.collection.objects.link(c); bm = bmesh.new(); bm.from_mesh(c.data); L = bm.loops.layers.uv.active; W = c.matrix_world; cut = []
    own = {(round(float(q[0]), 4), round(float(q[1]), 4)) for s in (-1, 1) for t in old.side[s][1] for q in t}
    for f in bm.faces:
        q = [(l[L].uv.x, l[L].uv.y) for l in f.loops]
        if not names[f.material_index].endswith('_head') or min(1 - y for _, y in q) < .52 or any((round(x, 4), round(y, 4)) not in own for x, y in q): cut.append(f)
    bmesh.ops.delete(bm, geom=cut, context='FACES')
    for f in bm.faces:
        f.material_index = 0
        for l in f.loops: x, y = l[L].uv; new.at(x, y, 1 if (W @ l.vert.co).x >= 0 else -1); l[L].uv = new.uv[:2]
    bm.normal_update()
    for v in bm.verts: v.co -= v.normal * .0015 / W.to_scale()[0]
    bm.to_mesh(c.data); bm.free(); mat = next(s.material for s in h.material_slots if stem(s).endswith('_head')); c.data.materials.clear(); c.data.materials.append(mat); return c

def comb(o):
    """Loose strips of hair take the light like the head below them; with their own flat normals they look like foil."""
    me = o.data; names = [stem(s) for s in o.material_slots]; N = np.array([c.vector[:] for c in me.corner_normals]); P = np.array([v.co[:] for v in me.vertices]); acc = np.zeros_like(P); strips = []
    for p in me.polygons:
        n = names[p.material_index]
        if n.endswith('_head'): [acc.__setitem__(me.loops[i].vertex_index, acc[me.loops[i].vertex_index] + N[i]) for i in p.loop_indices]
        elif n.endswith('_opacity'): strips += list(p.loop_indices)
    from mathutils.kdtree import KDTree
    ids = np.where(np.linalg.norm(acc, axis=1) > .1)[0]; t = KDTree(len(ids)); [t.insert(P[i], int(i)) for i in ids]; t.balance(); soft = {}
    for v in {me.loops[i].vertex_index for i in strips}: q = sum((acc[j] / np.linalg.norm(acc[j]) for _, j, _ in t.find_n(P[v], 5)), np.zeros(3)); soft[v] = q / (np.linalg.norm(q) + 1e-9)
    want = {}
    for p in me.polygons:
        strip = names[p.material_index].endswith('_opacity')
        for i in p.loop_indices: v = me.loops[i].vertex_index; want[p.index, v] = soft[v] if strip else N[i]
        if strip and np.dot(np.array(p.normal), sum(soft[v] for v in p.vertices)) < 0: p.flip() # A strip seen from its back would get its light turned round.
    me.update(); me.normals_split_custom_set([tuple(want[p.index, me.loops[i].vertex_index]) for p in me.polygons for i in p.loop_indices])

def shape(arm, o, spec):
    """spec: {head: fbx or null, faces: [[fbx, w]], grow, tweak, girth}. Returns the finished mesh object."""
    if spec.get('head'):
        a2, h = load(spec['head']); drop(h, lambda n: n.endswith(('_head', '_opacity'))); lining = neck(o, h); drop(o, lambda n: not n.endswith(('_head', '_opacity')))
        if spec.get('faces') or spec.get('tweak'): blend(h, spec.get('faces') or [], spec.get('grow', 1), spec.get('tweak'))
        for m in h.modifiers:
            if m.type == 'ARMATURE': m.object = arm
        h.parent = arm; bpy.data.objects.remove(a2); lining.parent = arm; bpy.ops.object.select_all(action='DESELECT'); h.select_set(True); lining.select_set(True); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.join()
    elif spec.get('faces') or spec.get('tweak'): blend(o, spec.get('faces') or [], spec.get('grow', 1), spec.get('tweak'))
    if spec.get('cut'): # Jewellery and the like: everything in this box of the head texture.
        import bmesh
        bm = bmesh.new(); bm.from_mesh(o.data); L = bm.loops.layers.uv.active; x0, y0, x1, y1 = spec['cut']; heads = {i for i, m in enumerate(o.material_slots) if stem(m).endswith('_head')}
        rims = {e for e in bm.edges if e.is_boundary}; gone = {f for f in bm.faces if f.material_index in heads and all(x0 < l[L].uv.x < x1 and y0 < 1 - l[L].uv.y < y1 for l in f.loops)}; at = {}
        key = lambda v: tuple(round(c, 4) for c in v.co); [at.setdefault(key(v), []).extend(v.link_faces) for v in bm.verts]; part = set(gone); todo = list(gone)
        while todo and len(part) < 400: # The rest of a small loose piece goes too, wherever its texture lies.
            for v in todo.pop().verts: new = set(at[key(v)]) - part; part |= new; todo += new
        if len(part) >= 400: # Sewn on: its narrow sides as well.
            size = o.matrix_world.to_scale()[0] ** 2; spots = {key(v) for f in gone for v in f.verts}; gone |= {f for f in bm.faces if f.material_index in heads and f.calc_area() * size < 1.2e-4 and any(key(v) in spots for v in f.verts)}
        kind = next((f.material_index for f in gone), 0); print('FACE cut', len(gone), len(part)); bmesh.ops.delete(bm, geom=list(part if len(part) < 400 else gone), context='FACES_KEEP_BOUNDARY')
        new = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary and e not in rims], sides=0)['faces'] # where it sat on something
        for f in new:
            f.material_index = kind; f.smooth = True
            for l in f.loops: l[L].uv = next((x[L].uv.copy() for x in l.vert.link_loops if x.face not in new), l[L].uv)
        bmesh.ops.triangulate(bm, faces=new); print('FACE closed', len(new)); bm.to_mesh(o.data); bm.free()
    if spec.get('girth'): # Rounder in the middle: hips, belly, chest; arms move outwards with the body.
        W = o.matrix_world; I = W.inverted(); g = spec['girth']
        for v in o.data.vertices:
            p = W @ v.co; k = float(np.exp(-((p.z - 1.02) / .24) ** 2)); inside = min(max((.34 - abs(p.x)) / .1, 0), 1)
            p.x *= 1 + g * k * inside; p.y = .03 + (p.y - .03) * (1 + g * 1.25 * k * inside); v.co = I @ p
    o.data.update(); comb(o); return o

if __name__ == '__main__' and '--' in sys.argv and sys.argv[sys.argv.index('--') + 1] == 'bake':
    jobs = sys.argv[sys.argv.index('--') + 2:]
    for fbx, out in zip(jobs[::2], jobs[1::2]):
        bpy.ops.wm.read_factory_settings(use_empty=True); arm, o = load(fbx); uv, pos, V, M, co = triangles(o)
        g = {x.index: x.name.replace('Bip01 ', '') for x in o.vertex_groups}; bone = np.array([g[max(v.groups, key=lambda x: x.weight).group] if v.groups else '' for v in o.data.vertices])
        np.savez_compressed(out, uv=uv, pos=pos, vert=V, mat=np.array([stem(s) for s in o.material_slots])[M], bone=bone[V[:, 0]]); print('BAKED', out, len(uv))
