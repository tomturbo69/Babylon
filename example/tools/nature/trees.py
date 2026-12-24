"""Builds the palms and the leafy trees.  blender -b --factory-startup --python trees.py -- <out dir> <leaf dir> <texture dir> [picture]
Foliage cards carry normals that point out of the crown, and exist once per side, so that a crown is lit like one soft volume."""
import math, random, sys
from pathlib import Path
import bpy
from mathutils import Matrix, Vector

out, leaves, textures = map(Path, sys.argv[sys.argv.index('--') + 1:][:3])
picture = (sys.argv[sys.argv.index('--') + 4:] or [None])[0]
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, image, rough, cut=False, normal=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = next(x for x in n if x.type == 'BSDF_PRINCIPLED')
    b.inputs['Roughness'].default_value = rough
    t = n.new('ShaderNodeTexImage')
    t.image = bpy.data.images.load(str(image))
    l.new(t.outputs['Color'], b.inputs['Base Color'])
    if cut:
        c = n.new('ShaderNodeMath')
        c.operation = 'GREATER_THAN'
        c.inputs[1].default_value = 0.38
        l.new(t.outputs['Alpha'], c.inputs[0])
        l.new(c.outputs[0], b.inputs['Alpha'])
    m.use_backface_culling = True
    return m


BARK = material('Bark', textures / 'PalmBark_c.jpg', 0.95)
FROND = material('Frond', leaves / 'frond.png', 0.55, True)
TWIG = material('Twig', leaves / 'twig.png', 0.6, True)


class Build:
    def __init__(self): self.v, self.n, self.uv, self.f, self.m = [], [], [], [], []
    def vert(self, p, n, uv): self.v.append(tuple(p)); self.n.append(tuple(Vector(n).normalized())); self.uv.append(uv); return len(self.v) - 1

    def tube(self, path, sides=9, wrap=2, metre=1.2, mat=0):
        rings, along = [], 0
        for i, (p, r) in enumerate(path):
            p = Vector(p)
            d = (Vector(path[min(i + 1, len(path) - 1)][0]) - Vector(path[max(i - 1, 0)][0])).normalized()
            x = d.orthogonal().normalized() if abs(d.z) < 0.95 else (Vector((1, 0, 0)) - d * d.x).normalized()
            y = d.cross(x)
            if i: along += (p - Vector(path[i - 1][0])).length
            ring = []
            for k in range(sides + 1):
                a = k / sides * math.tau
                o = x * math.cos(a) + y * math.sin(a)
                ring.append(self.vert(p + o * r, o, (k / sides * wrap, along / metre)))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for k in range(sides): self.f.append((a[k], a[k + 1], b[k + 1], b[k])); self.m.append(mat)

    def sheet(self, grid, mat):
        """grid[row][col] = (point, normal, uv); both sides are lit alike."""
        for flip in (False, True):
            ids = [[self.vert(*c) for c in row] for row in grid]
            for a, b in zip(ids, ids[1:]):
                for k in range(len(a) - 1):
                    q = (a[k], a[k + 1], b[k + 1], b[k])
                    self.f.append(q[::-1] if flip else q); self.m.append(mat)

    def save(self, name, mats):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        for m in mats: me.materials.append(m)
        me.polygons.foreach_set('material_index', self.m)
        me.polygons.foreach_set('use_smooth', [True] * len(self.f))
        layer = me.uv_layers.new()
        for loop in me.loops: layer.data[loop.index].uv = self.uv[loop.vertex_index]
        me.normals_split_custom_set_from_vertices(self.n)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        for x in bpy.data.objects: x.select_set(x is o)
        bpy.context.view_layer.objects.active = o
        bpy.ops.export_scene.gltf(filepath=str(out / f'{name}.glb'), use_selection=True, export_image_format='WEBP', export_image_quality=88)
        print('BUILT', name, sum(len(p.vertices) - 2 for p in me.polygons), 'tris')
        return o


def palm(name, seed, height, lean, count):
    random.seed(seed)
    b, path, n = Build(), [], 12
    for i in range(n + 1):
        t = i / n
        r = 0.115 + 0.10 * (1 - t) ** 6 + 0.045 * (1 - t) + (0.008 if i % 2 else 0)
        path.append(((lean * t ** 1.8, 0.12 * math.sin(t * 3), height * t), r))
    b.tube(path, 10, 2, 0.9)
    top = Vector(path[-1][0])
    for i in range(count):
        t = i / (count - 1)            # 0: young and upright, 1: old and hanging
        a = i * 2.39996 + random.uniform(-0.15, 0.15)
        pitch = math.radians(72 - 105 * t + random.uniform(-7, 7))
        length = (3.0 + 0.9 * math.sin(math.pi * min(1, t + 0.25))) * random.uniform(0.92, 1.08)
        droop = math.radians(62 + 26 * t + random.uniform(-8, 8))
        out2, side = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
        roll = random.uniform(-0.3, 0.3)
        p, grid, seg = top + out2 * 0.06 + Vector((0, 0, -0.10 * t)), [], 8
        for k in range(seg + 1):
            u = k / seg
            ang = pitch - droop * u ** 1.25
            d = out2 * math.cos(ang) + Vector((0, 0, math.sin(ang)))
            up = d.cross(side) * -1
            if up.z < 0 and ang > -1.5: up = -up
            s = (side * math.cos(roll) + up * math.sin(roll)).normalized()
            up = (up - s * up.dot(s)).normalized()
            w, fall = 0.56, 0.30 + 0.25 * u     # leaflets hang down from the stem
            nrm = (up + Vector((0, 0, 0.7)) + out2 * 0.25)
            grid.append([(p - s * w - up * fall * w * 1.2, nrm - s * 0.7, (0.0, u)), (p, nrm, (0.5, u)), (p + s * w - up * fall * w * 1.2, nrm + s * 0.7, (1.0, u))])
            p = p + d * length / seg
        b.sheet(grid, 1)
    # Coconuts and the fibrous heart.
    b.tube([(top - Vector((0, 0, 0.5)), 0.12), (top - Vector((0, 0, 0.2)), 0.19), (top + Vector((0, 0, 0.15)), 0.12), (top + Vector((0, 0, 0.4)), 0.02)], 8, 1, 0.8)
    for k in range(5):
        a = k * 1.3 + 0.4
        c = top + Vector((math.cos(a) * 0.23, math.sin(a) * 0.23, -0.28 - 0.06 * (k % 2)))
        b.tube([(c + Vector((0, 0, z * 0.13)), max(0.012, 0.115 * math.sqrt(max(0, 1 - z * z)))) for z in (-1, -0.6, 0, 0.6, 1)], 7, 0.3, 3)
    return b.save(name, [BARK, FROND])


def tree(name, seed, height, spread, cards):
    random.seed(seed)
    b = Build()
    fork = height * 0.36
    b.tube([((0, 0, -0.1), 0.24), ((0, 0, 0.25), 0.17), ((0.04, 0.02, fork * 0.6), 0.14), ((0.02, 0.05, fork), 0.13)], 9, 2)
    blobs = []
    for k in range(6):
        a = k * 1.047 + random.uniform(-0.3, 0.3)
        r = spread * random.uniform(0.45, 0.62)
        z = height * random.uniform(0.60, 0.74)
        end = Vector((math.cos(a) * r, math.sin(a) * r, z))
        b.tube([((0.02, 0.05, fork - 0.1), 0.085), (Vector((0.02, 0.05, fork)).lerp(end, 0.5) + Vector((0, 0, 0.25)), 0.06), (end, 0.03)], 6, 1)
        blobs.append((end, spread * random.uniform(0.44, 0.56)))
    blobs.append((Vector((0, 0, height * 0.80)), spread * 0.62))
    blobs.append((Vector((spread * 0.15, -spread * 0.1, height * 0.62)), spread * 0.6))
    heart = Vector((0, 0, height * 0.58))
    for i in range(cards):
        c, r = blobs[i % len(blobs)]
        z = random.uniform(-0.55, 1)
        a = random.uniform(0, math.tau)
        q = math.sqrt(1 - z * z)
        d = Vector((q * math.cos(a), q * math.sin(a), z))
        p = c + Vector((d.x, d.y, d.z * 0.72)) * r * random.uniform(0.72, 1.0)
        face = (d + Vector([random.uniform(-0.65, 0.65) for _ in range(3)])).normalized()
        u = face.orthogonal().normalized()
        u = Matrix.Rotation(random.uniform(0, math.tau), 3, face) @ u
        v, s = face.cross(u), random.uniform(0.42, 0.62)
        n = ((p - heart).normalized() + d * 0.8)
        grid = [[(p + u * s * x + v * s * y - face * 0.16 * (x * x + y * y), n + (u * x + v * y) * 0.25, ((x + 1) / 2, (y + 1) / 2)) for x in (-1, 0, 1)] for y in (-1, 1)]
        b.sheet(grid, 1)
    return b.save(name, [BARK, TWIG])


made = [palm('Palm', 3, 7.6, 0.9, 25), palm('PalmTall', 11, 10.5, 1.7, 27), tree('Tree', 5, 5.2, 2.1, 210)]

if picture:
    sc = bpy.context.scene
    for k, o in enumerate(made): o.location = (k * 7 - 7, 0, 0)
    w = sc.world = bpy.data.worlds.new('W')
    w.use_nodes = True
    next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (0.45, 0.6, 0.8, 1)
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy, sun.rotation_euler = 4, (0.8, 0.3, 0.5)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    cam.location, cam.rotation_euler, cam.data.lens = (1, -27, 5.5), (math.radians(90), 0, 0), 42
    for o in (sun, cam): sc.collection.objects.link(o)
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y, sc.render.filepath = 1500, 900, picture
    try: sc.render.engine = 'BLENDER_EEVEE'
    except TypeError: sc.render.engine = 'BLENDER_EEVEE_NEXT'
    bpy.ops.render.render(write_still=True)
