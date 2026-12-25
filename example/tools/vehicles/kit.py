"""Modelling helpers for Blender. All points are given in game axes: x right, y up, z forward, metres."""
import bpy, bmesh, math
from mathutils import Vector
from mathutils.bvhtree import BVHTree

def B(p): return Vector((-p[0], -p[2], p[1]))
def G(v): return (-v.x, v.z, -v.y)

# name: colour, metallic, roughness, emission strength
PALETTE = {
    'black': ('#0b0c0d', 0, .75, 0), 'rubber': ('#121213', 0, .92, 0), 'plastic': ('#1a1b1d', 0, .55, 0), 'chrome': ('#d9dbde', 1, .10, 0), 'alloy': ('#a9adb3', 1, .32, 0), 'steel': ('#74787e', 1, .45, 0),
    'head': ('#fdf6e3', 0, .08, .55), 'tail': ('#8f0a10', 0, .12, .25), 'amber': ('#c25a08', 0, .15, .12), 'reverse': ('#dcdcd8', 0, .15, 0), 'white': ('#e6e4dc', 0, .5, 0), 'whitewall': ('#c9c6bb', 0, .85, 0),
    'tan': ('#9a7650', 0, .7, 0), 'maroon': ('#4a1518', 0, .75, 0), 'greyseat': ('#5b5c60', 0, .85, 0), 'dash': ('#201d1b', 0, .7, 0), 'wood': ('#5c3820', 0, .45, 0), 'plate': ('#e9e2c8', 0, .5, 0), 'platetext': ('#c4492a', 0, .5, 0),
    'red': ('#a3121a', 0, .4, 0), 'blue': ('#143a80', 0, .4, 0), 'taxi': ('#ffd877', 0, .4, 1), 'sirenred': ('#ff1a22', 0, .2, 1), 'sirenblue': ('#1c4dff', 0, .2, 1), 'olive': ('#4a4f35', 0, .85, 0), 'olivedark': ('#33372a', 0, .9, 0), 'grime': ('#241f1a', .3, .85, 0),
    'orange': ('#d9621a', 0, .45, 0), 'vinyl': ('#2a2220', 0, .85, 0), 'gold': ('#a67c37', 1, .3, 0), 'screen': ('#2b3a30', 0, .3, .1), 'silver': ('#b9bdc2', .6, .35, 0), 'cream': ('#d8ccae', 0, .7, 0),
}
CELLS = list(PALETTE); CELL = 8; GRID = 8

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    lin = lambda h: [(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5)]
    size = CELL * GRID; maps = {'c': [0, 0, 0, 1] * size * size, 'mr': [0, 0, 0, 1] * size * size, 'e': [0, 0, 0, 1] * size * size}
    for i, n in enumerate(CELLS):
        c, m, r, e = PALETTE[n]; rgb = lin(c)
        for y in range(CELL):
            for x in range(CELL):
                k = ((i // GRID * CELL + y) * size + i % GRID * CELL + x) * 4
                maps['c'][k:k + 3] = rgb; maps['mr'][k:k + 3] = [1, r, m]; maps['e'][k:k + 3] = [v * e for v in rgb]
    img = {}
    for k, px in maps.items():
        im = bpy.data.images.new('parts_' + k, size, size); im.colorspace_settings.name = 'Non-Color' if k == 'mr' else 'sRGB'; im.pixels = px; im.pack(); img[k] = im
    def mat(name):
        m = bpy.data.materials.new(name); m.use_nodes = True; return m, next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    m, b = mat('Parts'); t = m.node_tree
    tex = {}
    for k, im in img.items(): n = t.nodes.new('ShaderNodeTexImage'); n.image = im; tex[k] = n
    t.links.new(tex['c'].outputs[0], b.inputs['Base Color']); t.links.new(tex['e'].outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1
    s = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(tex['mr'].outputs[0], s.inputs[0]); t.links.new(s.outputs[1], b.inputs['Roughness']); t.links.new(s.outputs[2], b.inputs['Metallic'])
    m.use_backface_culling = True
    m, b = mat('Paint'); b.inputs['Base Color'].default_value = (1, 1, 1, 1); b.inputs['Metallic'].default_value = .25; b.inputs['Roughness'].default_value = .38; b.inputs['Coat Weight'].default_value = 1; b.inputs['Coat Roughness'].default_value = .04
    m, b = mat('Army'); b.inputs['Base Color'].default_value = (.060, .068, .030, 1); b.inputs['Metallic'].default_value = 0; b.inputs['Roughness'].default_value = .82
    m, b = mat('Glass'); b.inputs['Base Color'].default_value = (.03, .045, .047, 1); b.inputs['Roughness'].default_value = .03; b.inputs['Alpha'].default_value = .24; b.inputs['Metallic'].default_value = 0

class Part:
    """Collects geometry of one node. `faces(points, faces, kind)`: kind is a palette name, 'Paint' or 'Glass'."""
    def __init__(self, name, at=(0, 0, 0)):
        self.name, self.at, self.objects = name, at, []
    def add(self, verts, faces, kind, smooth=35, fix=True, crease=None, subdiv=0):
        me = bpy.data.meshes.new('m'); bm = bmesh.new(); vs = [bm.verts.new(B(v)) for v in verts]
        for f in faces:
            f = list(dict.fromkeys(f))
            if len(f) > 2:
                try: bm.faces.new([vs[i] for i in f])
                except ValueError: pass
        if crease:
            layer = bm.edges.layers.float.new('crease_edge')
            for (a, b), v in crease.items():
                e = bm.edges.get((vs[a], vs[b]))
                if e: e[layer] = v
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        if fix: bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me); bm.free()
        return self.mesh(me, kind, smooth, subdiv)
    def mesh(self, me, kind, smooth=35, subdiv=0):
        o = bpy.data.objects.new('o', me); bpy.context.scene.collection.objects.link(o)
        if subdiv:
            m = o.modifiers.new('s', 'SUBSURF'); m.levels = m.render_levels = subdiv; apply(o)
        paint(o, kind); o['smooth'] = smooth; self.objects.append(o)
        return o
    # --- shapes
    def loft(self, rings, kind, cap=True, closed=True, **o):
        n = len(rings[0]); v = [p for r in rings for p in r]; f = []
        for r in range(len(rings) - 1):
            for i in range(n if closed else n - 1): j = (i + 1) % n; f.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
        if cap: f += [tuple(range(n)), tuple(range((len(rings) - 1) * n, len(rings) * n))]
        return self.add(v, f, kind, **o)
    def box(self, c, s, kind, bevel=0, top=(1, 1), shift=(0, 0), smooth=35, rot=0, axis='x'):
        h = [x / 2 for x in s]; v = []
        for y in (-1, 1):
            for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                k = top if y > 0 else (1, 1); d = shift if y > 0 else (0, 0)
                v.append([x * h[0] * k[0] + d[0], y * h[1], z * h[2] * k[1] + d[1]])
        if rot:
            a = math.radians(rot); i, j = {'x': (1, 2), 'y': (0, 2), 'z': (0, 1)}[axis]
            for p in v: p[i], p[j] = p[i] * math.cos(a) - p[j] * math.sin(a), p[i] * math.sin(a) + p[j] * math.cos(a)
        v = [(p[0] + c[0], p[1] + c[1], p[2] + c[2]) for p in v]
        o = self.add(v, [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], kind, smooth=smooth)
        if bevel:
            m = o.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = 2 if bevel > .015 else 1; m.limit_method = 'NONE'; apply(o); o['smooth'] = 50
        return o
    def lathe(self, profile, kind, axis='x', at=(0, 0, 0), sides=24, smooth=35, squash=1, cap=True):
        rings = []
        for r, d in profile:
            ring = []
            for i in range(sides):
                a = (i + .5) / sides * math.tau; u, v = math.cos(a) * r, math.sin(a) * r * squash
                p = {'x': (d, v, u), 'y': (u, d, v), 'z': (u, v, d)}[axis]; ring.append((p[0] + at[0], p[1] + at[1], p[2] + at[2]))
            rings.append(ring)
        return self.loft(rings, kind, cap=cap, smooth=smooth)
    def rod(self, a, b, r, kind, sides=6, r2=None):
        a, b = Vector(a), Vector(b); d = (b - a)
        if d.length < 1e-5: return
        d.normalize(); u = d.orthogonal().normalized(); w = d.cross(u); r2 = r if r2 is None else r2
        ring = lambda c, k: [tuple(c + (u * math.cos((i + .5) / sides * math.tau) + w * math.sin((i + .5) / sides * math.tau)) * k) for i in range(sides)]
        return self.loft([ring(a, r), ring(b, r2)], kind, smooth=60)
    def wire(self, pts, r, kind, closed=False, sides=6):
        pts = [Vector(p) for p in pts]; n = len(pts); rings = []
        for i, p in enumerate(pts):
            a = pts[(i - 1) % n] if closed or i else p; b = pts[(i + 1) % n] if closed or i < n - 1 else p
            d = (b - a).normalized(); u = d.cross(Vector((0, 1, 0))); u = (u if u.length > .05 else d.cross(Vector((1, 0, 0)))).normalized(); w = d.cross(u)
            rings.append([tuple(p + (u * math.cos((k + .5) / sides * math.tau) + w * math.sin((k + .5) / sides * math.tau)) * r) for k in range(sides)])
        if closed: rings.append(rings[0])
        return self.loft(rings, kind, cap=not closed, smooth=60)
    def ribbon(self, pts, normals, width, kind, lift=.004, closed=False):
        """A flat strip lying on a surface."""
        n = len(pts); v = []; f = []
        for i in range(n):
            a = Vector(pts[(i - 1) % n] if closed or i else pts[i]); b = Vector(pts[(i + 1) % n] if closed or i < n - 1 else pts[i]); nn = Vector(normals[i]).normalized()
            s = (b - a).cross(nn).normalized() * width / 2; p = Vector(pts[i]) + nn * lift
            v += [tuple(p - s), tuple(p + s)]
        for i in range(n if closed else n - 1): j = (i + 1) % n; f.append((i * 2, i * 2 + 1, j * 2 + 1, j * 2))
        o = self.add(v, f, kind, fix=False); me = o.data; flip = 0
        for p in me.polygons: flip += p.normal.dot(B(normals[min(p.index, n - 1)])) < 0
        if flip * 2 > len(me.polygons): me.flip_normals()
        return o
    def text(self, body, at, right, up, size, kind, lift=.004):
        c = bpy.data.curves.new('t', 'FONT'); c.body = body; c.size = size; c.align_x = 'CENTER'; c.align_y = 'CENTER'; c.resolution_u = 2; o = bpy.data.objects.new('t', c); bpy.context.scene.collection.objects.link(o)
        me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o)
        r, u = B(right).normalized(), B(up).normalized(); n = r.cross(u); b = B(at) + n * lift
        for v in me.vertices: v.co = b + r * v.co.x + u * v.co.y
        me.update(); return self.mesh(me, kind)
    def mirror(self, fn):
        for s in (-1, 1): fn(s)
    def join(self):
        for o in self.objects:
            split(o, o['smooth'])
        bpy.ops.object.select_all(action='DESELECT')
        for o in self.objects: o.select_set(True)
        bpy.context.view_layer.objects.active = self.objects[0]
        if len(self.objects) > 1: bpy.ops.object.join()
        o = self.objects[0]; o.name = o.data.name = self.name
        off = B(self.at)
        for v in o.data.vertices: v.co -= off
        o.location = off; return o

def apply(o):
    bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
    for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
def split(o, angle):
    me = o.data
    for p in me.polygons: p.use_smooth = angle > 0
    if angle:
        bm = bmesh.new(); bm.from_mesh(me); lim = math.radians(angle)
        for e in bm.edges: e.smooth = len(e.link_faces) != 2 or e.calc_face_angle(0) < lim
        bm.to_mesh(me); bm.free()
def paint(o, kind, only=None):
    """Palette names become a spot in the shared texture."""
    me = o.data; slot = 'Parts' if kind in PALETTE else kind; mat = bpy.data.materials[slot]
    names = [m.name for m in me.materials]
    if slot not in names: me.materials.append(mat); names.append(slot)
    k = names.index(slot); uv = me.uv_layers.active or me.uv_layers.new(name='UVMap'); i = CELLS.index(kind) if kind in PALETTE else 0
    u, v = (i % GRID + .5) / GRID, (i // GRID + .5) / GRID
    for p in me.polygons:
        if only is None or p.index in only:
            p.material_index = k
            for l in p.loop_indices: uv.data[l].uv = (u, v)
def boolean(o, cutter, op='DIFFERENCE'):
    m = o.modifiers.new('b', 'BOOLEAN'); m.object = cutter; m.operation = op; m.solver = 'EXACT'; apply(o); bpy.data.objects.remove(cutter)
class Skin:
    """Finds points on finished surfaces."""
    def __init__(self, *objects):
        bm = bmesh.new()
        for o in objects: bm.from_mesh(o.data)
        self.tree = BVHTree.FromBMesh(bm); bm.free()
    def hit(self, origin, direction):
        p, n, _, _ = self.tree.ray_cast(B(origin), B(direction).normalized())
        if p is None: return None
        n = n if n.dot(B(direction)) < 0 else -n
        return G(p), G(n)
    def side(self, s, y, z): return self.hit((s * 3, y, z), (-s, 0, 0))
    def top(self, x, z): return self.hit((x, 4, z), (0, -1, 0))
    def front(self, x, y, s=1): return self.hit((x, y, s * 9), (0, 0, -s))
    def path(self, fn, pts, step=.08):
        out = []
        for a, b in zip(pts, pts[1:]):
            n = max(1, round(math.dist(a, b) / step))
            for i in range(n + (b is pts[-1])): t = i / n; h = fn(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); h and out.append(h)
        return [p for p, _ in out], [n for _, n in out]

def export(parts, path):
    """Part = one node; a list [part, children...] nests."""
    objs = [p.join() for p in parts]
    bpy.ops.object.select_all(action='SELECT')
    tris = 0
    for o in objs: o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_animations=False, export_yup=True, export_image_format='AUTO', export_tangents=False, export_morph=False, export_skins=False)
    print('WROTE', path.split('/')[-1], tris, 'tris', [m.name for o in objs[:1] for m in o.data.materials])
    return objs
def picture(path, target=(0, .6, 0), dist=7, yaw=35, pitch=14, size=(760, 480), lens=50):
    sc = bpy.context.scene
    sc.render.engine = next(e for e in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE') if e in enum('engine')) if enum('engine') else 'BLENDER_EEVEE'
    if not sc.world:
        w = sc.world = bpy.data.worlds.new('w'); w.use_nodes = True; t = w.node_tree; bg = next(n for n in t.nodes if n.type == 'BACKGROUND'); env = t.nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(ENV); t.links.new(env.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = 1
        g = bpy.data.meshes.new('g'); g.from_pydata([B(p) for p in ((-40, 0, -40), (40, 0, -40), (40, 0, 40), (-40, 0, 40))], [], [(0, 1, 2, 3)]); go = bpy.data.objects.new('g', g); sc.collection.objects.link(go); gm = bpy.data.materials.new('gm'); gm.use_nodes = True; next(n for n in gm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (.12, .12, .125, 1); g.materials.append(gm)
        l = bpy.data.lights.new('l', 'SUN'); l.energy = 3; l.angle = .02; lo = bpy.data.objects.new('l', l); lo.rotation_euler = (.8, .2, .6); sc.collection.objects.link(lo)
        c = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(c); sc.camera = c; sc.eevee.taa_render_samples = 16; sc.view_settings.view_transform = 'AgX'
    c = sc.camera; c.data.lens = lens; y, p = math.radians(yaw), math.radians(pitch); tb = B(target)
    c.location = tb + B((math.sin(y) * math.cos(p), math.sin(p), math.cos(y) * math.cos(p))) * dist; c.rotation_euler = (tb - c.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.resolution_x, sc.render.resolution_y = size; sc.render.filepath = path; bpy.ops.render.render(write_still=True)
def enum(p): return [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties[p].enum_items]
ENV = ''
