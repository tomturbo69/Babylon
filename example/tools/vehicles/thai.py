"""Vehicles of Bangkok today.   blender -b --factory-startup --python thai.py -- <out dir> <env.hdr|-> <picture dir|-> <labels dir> [names]

Labels (number plates, Thai lettering, signs) are pictures: run `node tools/vehicles/thai-labels.mjs <labels dir>` first.
A car is one smooth surface over sections across its length. Windows, lamps and grilles are cut into it along outlines drawn from the side, the front or the rear."""
import sys, os, math, json
from bisect import bisect_right
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import *
from bikes import wheel as bikewheel, legs, bars, blinker, mirror, silencer, pipe, stand, chain, gauge, curve, hull, bend, lerp, lamp as roundlamp, fins, shock, silencer

# More spots in the palette, behind those of kit.py so that lib/lamps.ts still finds the old ones.
MORE = {
    'yellow': ('#f2b200', 0, .14, 0), 'green': ('#0b7a35', 0, .14, 0), 'greyplastic': ('#3a3c40', 0, .6, 0), 'fabric': ('#3b3a3d', 0, .9, 0), 'beige': ('#a89b86', 0, .8, 0), 'lens': ('#8b0f14', 0, .06, .12), 'crimson': ('#6e1424', 0, .16, 0),
    'buscream': ('#e8dcb4', 0, .3, 0), 'busred': ('#b31217', 0, .22, 0), 'trainwhite': ('#e4e7ea', 0, .22, 0), 'trainblue': ('#12419c', 0, .2, 0), 'trainred': ('#d3222a', 0, .2, 0), 'gloss': ('#08090b', 0, .06, 0),
    'ceiling': ('#f4f1e6', 0, .6, .75), 'planks': ('#7b4e2c', 0, .6, 0), 'mirrorglass': ('#aab4bb', 1, .03, 0), 'boxgreen': ('#0c9a46', 0, .45, 0), 'tuktuk': ('#1c5fb8', 0, .16, 0), 'drl': ('#f4f8ff', 0, .1, .6), 'sky': ('#2f9bd8', 0, .2, 0),
}
PALETTE.update(MORE); CELLS.extend(k for k in MORE if k not in CELLS); assert len(CELLS) <= GRID * GRID
LABELS = {}

def spline(rows):
    """A curve through (z, value) that does not swing over."""
    rows = sorted(rows); xs = [r[0] for r in rows]; ys = [r[1] for r in rows]; n = len(rows)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]; m = [d[0]] + [0 if d[i - 1] * d[i] <= 0 else 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]) for i in range(1, n - 1)] + [d[-1]]
    def f(x):
        if x <= xs[0]: return ys[0]
        if x >= xs[-1]: return ys[-1]
        i = bisect_right(xs, x) - 1; h = xs[i + 1] - xs[i]; t = (x - xs[i]) / h
        return ys[i] * (1 + 2 * t) * (1 - t) ** 2 + h * m[i] * t * (1 - t) ** 2 + ys[i + 1] * t * t * (3 - 2 * t) + h * m[i + 1] * t * t * (t - 1)
    return f

def form(p, c):
    """The closed body, smooth all over. Returns the object."""
    F = {k: spline(v) for k, v in c['lines'].items()}; S = c['stations']; z0, z1 = S[0], S[-1]; rings = []
    def section(z):
        w, yf, ym, xb, yb, xr, yr, T = (F[k](z) for k in ('W', 'floor', 'wide', 'xb', 'yb', 'xr', 'yr', 'top')); b = c.get('bulge', .012)
        pts = [(0, yf), (.80 * w, yf), (.93 * w, yf + .03), (.962 * w, yf + .09), (.978 * w, yf + (ym - yf) * .5), (w, ym), (w * .993, ym + (yb - ym) * .56), (xb + (w - xb) * .50, yb - (yb - ym) * .19), (xb, yb)]
        for t in (.34, .70): pts.append((xb + (xr - xb) * t + b * 4 * t * (1 - t), yb + (yr - yb) * t))
        pts.append((xr, yr))
        for t in (.18, .52, 1): pts.append((xr * (1 - t), yr + (T - yr) * (1 - (1 - t) ** 2.2)))
        return pts
    def warp(x, y, z):
        for key, s, e in (('nose', 1, z1), ('tail', -1, z0)):
            start, bow, power, prof = c[key]; t = (z - start) / (e - start)
            if t > 0: return (x, y, z - s * t * (bow * abs(x / c['half']) ** power + spline(prof)(y)))
        return (x, y, z)
    n = len(section(0)); m = 2 * (n - 1)
    def ring(pts, z): return [warp(x, y, z) for x, y in pts] + [warp(-x, y, z) for x, y in pts[n - 2:0:-1]]
    for z in S: rings.append(ring(section(z), z))
    def cap(z, first):
        pts = section(z); out = []; cy = c['plates'][1 if first else 0]
        for k in (.90, .66, .34): out.append(ring([(x * k, cy + (y - cy) * k) for x, y in pts], z))
        return out[::-1] if first else out
    a, e = cap(z0, True), cap(z1, False); rings = a + rings + e
    v = [q for r in rings for q in r]; f = []; cr = {}
    for r in range(len(rings) - 1):
        for i in range(m): f.append((r * m + i, r * m + (i + 1) % m, (r + 1) * m + (i + 1) % m, (r + 1) * m + i))
        for i, k in c.get('crease', {6: .85, 8: .3, 11: .2}).items():
            for j in (i, m - i): cr[(r * m + j, (r + 1) * m + j)] = k
    for b in (0, (len(rings) - 1) * m): f += [(b + i, b + i + 1, b + (m - i - 1) % m, b + (m - i) % m) for i in range(n - 1)]
    k = c.get('edge', (.35, .35))
    for r, q in ((3, k[1]), (len(rings) - 4, k[0])):
        for i in range(m): cr[(r * m + i, r * m + (i + 1) % m)] = q
    o = p.add(v, f, 'Paint', crease=cr, subdiv=1, smooth=c.get('smooth', 40))
    # The sheet swells a little round the wheels.
    R = c['r'] * c.get('arch', 1.14)
    for q in o.data.vertices:
        x, y, z = G(q.co)
        if abs(x) < c['half'] * .8 or y > c['r'] + R + .16: continue
        for a in c['axles']:
            d = math.hypot(z - a, y - c['r']) - R
            if -.06 < d < .15: q.co.x += math.copysign(c.get('flare', .014) * (1 - abs(d - .02) / .14) ** 2 if abs(d - .02) < .14 else 0, q.co.x)
    for a in c['axles']:
        for s in (-1, 1): t = Part('t'); boolean(o, t.lathe([(R, -.33), (R, .33)], 'black', at=(s * (c['half'] - .02), c['r'] + .008, a), sides=38))
    paint(o, 'black', {q.index for q in o.data.polygons for a in c['axles'] for g in (G(q.center),) if math.hypot(g[2] - a, g[1] - c['r'] - .008) < R + .004 and abs(g[0]) < c['half'] - .02 and (abs(q.normal.x) < .3 or abs(abs(g[0]) - (c['half'] - .35)) < .01)})
    low = c['lines']['floor'][len(c['lines']['floor']) // 2][1]
    paint(o, 'black', {q.index for q in o.data.polygons if q.normal.z < -.75 and G(q.center)[1] < low + .12})
    return o

# --- Outlines cut into a surface
VIEW = {'corner': ((.7071, 0, -.7071), (0, 1, 0), (.7071, 0, .7071)), 'cornerL': ((-.7071, 0, -.7071), (0, 1, 0), (-.7071, 0, .7071)), 'heel': ((.7071, 0, .7071), (0, 1, 0), (.7071, 0, -.7071)), 'heelL': ((-.7071, 0, .7071), (0, 1, 0), (-.7071, 0, -.7071)),
    'side': ((0, 0, 1), (0, 1, 0), (1, 0, 0)), 'front': ((1, 0, 0), (0, 1, 0), (0, 0, 1)), 'rear': ((1, 0, 0), (0, 1, 0), (0, 0, -1)), 'top': ((1, 0, 0), (0, 0, 1), (0, 1, 0))}
def inside(a, b, poly):
    k = False
    for (x, y), (u, v) in zip(poly, poly[1:] + poly[:1]):
        if (y > b) != (v > b) and a < (u - x) * (b - y) / (v - y) + x: k = not k
    return k
def inset(poly, d):
    """The outline moved inwards."""
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])); s = 1 if area > 0 else -1; out = []; n = len(poly)
    for i in range(n):
        a, b, c = Vector((*poly[i - 1], 0)), Vector((*poly[i], 0)), Vector((*poly[(i + 1) % n], 0)); u, v = (b - a).normalized(), (c - b).normalized(); nu, nv = Vector((-u.y, u.x, 0)) * s, Vector((-v.y, v.x, 0)) * s
        m = nu + nv; m = m / max(.3, m.length_squared / 2); q = b + m * d; out.append((q.x, q.y))
    return out
def smooth2(poly, steps=3, sharp=()):
    """Rounds an outline: Catmull-Rom through its corners, except those named."""
    n = len(poly); out = []
    for i in range(n):
        b, c = poly[i], poly[(i + 1) % n]; a = poly[i - 1] if i not in sharp else (2 * b[0] - c[0], 2 * b[1] - c[1]); d = poly[(i + 2) % n] if (i + 1) % n not in sharp else (2 * c[0] - b[0], 2 * c[1] - b[1])
        for s in range(steps):
            t = s / steps; out.append(tuple(.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - u) * t * t + (3 * q - p - 3 * r + u) * t ** 3) for p, q, r, u in zip(a, b, c, d)))
    return out
class Sheet:
    """Works on the faces of one object: cuts outlines, paints, takes pieces out."""
    def __init__(self, part, o): self.part, self.o, self.bm = part, o, bmesh.new(); self.bm.from_mesh(o.data)
    def cut(self, view, poly, both=True, where=None):
        u, v, d = (B(q) for q in VIEW[view]); bm = self.bm; polys = [poly] if view == 'side' or not both else [poly, [(-x, y) for x, y in poly]]; found = []
        ok = lambda f: (abs(f.normal.dot(d)) > .02 if view == 'side' else f.normal.dot(d) > .02) and (not where or where(G(f.calc_center_median())))
        for q in polys:
            box = [min(x for x, _ in q), max(x for x, _ in q), min(y for _, y in q), max(y for _, y in q)]; near = []
            for f in bm.faces:
                if ok(f):
                    us, vs = [w.co.dot(u) for w in f.verts], [w.co.dot(v) for w in f.verts]
                    if max(us) >= box[0] and min(us) <= box[1] and max(vs) >= box[2] and min(vs) <= box[3]: near.append(f)
            for a, b in zip(q, q[1:] + q[:1]):
                e = (b[0] - a[0], b[1] - a[1]); L = math.hypot(*e)
                if L < 1e-5: continue
                e = (e[0] / L, e[1] / L); no = u * -e[1] + v * e[0]; co = u * a[0] + v * a[1]; hit = []
                for f in near:
                    s = [((w.co.dot(u) - a[0]) * e[0] + (w.co.dot(v) - a[1]) * e[1], (w.co.dot(v) - a[1]) * e[0] - (w.co.dot(u) - a[0]) * e[1]) for w in f.verts]
                    if min(t for _, t in s) > -1e-6 or max(t for _, t in s) < 1e-6 or min(t for t, _ in s) > L or max(t for t, _ in s) < 0: continue
                    # Where the line crosses the face, it must be on the segment.
                    xs = [p[0] + (r[0] - p[0]) * p[1] / (p[1] - r[1]) for p, r in zip(s, s[1:] + s[:1]) if (p[1] > 0) != (r[1] > 0)]
                    if xs and (max(xs) < 1e-6 or min(xs) > L - 1e-6): continue
                    hit.append(f)
                if hit:
                    geom = list({x for f in hit for x in (*f.verts, *f.edges)}) + hit
                    res = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=no); near = list({f for f in near if f.is_valid} | {g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)})
        bm.normal_update(); out = []
        for f in bm.faces:
            if ok(f):
                m = f.calc_center_median()
                if any(inside(m.dot(u), m.dot(v), q) for q in polys): out.append(f)
        return out
    def slot(self, kind):
        s = 'Parts' if kind in PALETTE else kind; me = self.o.data; names = [m.name for m in me.materials]
        if s not in names: me.materials.append(bpy.data.materials[s]); names.append(s)
        return names.index(s)
    def color(self, faces, kind):
        k = self.slot(kind); uv = self.bm.loops.layers.uv.active; i = CELLS.index(kind) if kind in PALETTE else 0; at = ((i % GRID + .5) / GRID, (i // GRID + .5) / GRID)
        for f in faces:
            f.material_index = k
            for l in f.loops: l[uv].uv = at
    def take(self, faces, kind, lift=0, flip=False, keep=False, smooth=40, wall=None):
        """Moves faces into a piece of their own, `lift` along the normals. `wall` closes the gap to where they were."""
        faces = list(faces)
        if not faces: print('NOTHING to take', kind); return None
        vs = {}; idx = []; own = set(faces)
        for f in faces:
            for v in f.verts:
                if v not in vs: vs[v] = len(vs); idx.append(v)
        nor = [sum((f.normal for f in v.link_faces if f in own), Vector()).normalized() for v in idx]
        me = bpy.data.meshes.new('m'); bm = bmesh.new(); new = [bm.verts.new(v.co + n * lift) for v, n in zip(idx, nor)]
        for f in faces:
            q = [new[vs[v]] for v in f.verts]; bm.faces.new(q[::-1] if flip else q)
        bm.to_mesh(me); bm.free(); o = self.part.mesh(me, kind, smooth)
        if wall:
            w = bpy.data.meshes.new('m'); bm = bmesh.new()
            for f in faces:
                for l in f.loops:
                    if sum(g in own for g in l.edge.link_faces) == 1:
                        a, b = l.vert, l.link_loop_next.vert; q = [bm.verts.new(x) for x in (a.co, b.co, new_co(b, nor[vs[b]], lift), new_co(a, nor[vs[a]], lift))]; bm.faces.new(q if lift < 0 else q[::-1])
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(w); bm.free(); self.part.mesh(w, wall, 40)
        if not keep: bmesh.ops.delete(self.bm, geom=faces, context='FACES')
        return o
    def done(self, flat=2.1):
        """Back into the object. What is black becomes a piece of its own with few faces."""
        uv = self.bm.loops.layers.uv.active; i = CELLS.index('black'); at = Vector(((i % GRID + .5) / GRID, (i // GRID + .5) / GRID)); k = self.slot('black')
        o = self.take([f for f in self.bm.faces if f.material_index == k and (f.loops[0][uv].uv - at).length < .001], 'black'); o and thin(o, angle=9)
        self.bm.to_mesh(self.o.data); self.bm.free(); thin(self.o, angle=flat)
def thin(o, ratio=None, angle=None):
    """Fewer triangles where nobody looks closely."""
    if angle:
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(angle), verts=bm.verts, edges=bm.edges, delimit={'MATERIAL', 'UV'}); bm.to_mesh(o.data); bm.free()
    if ratio: m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; m.use_symmetry = True; apply(o)
    return o
def new_co(v, n, lift): return v.co + n * lift
def corners(sheet, view, poly, shift, where):
    """The same outline on the right and on the left corner. Distances run along the diagonal, from the middle of the car outwards."""
    q = [(a + shift, y) for a, y in poly]; return sheet.cut(view, q, False, where) + sheet.cut(view + 'L', q, False, where)
def ends(skin): return lambda x, y, s: skin.front(x, y, s)

def decal(p, name, at, right, up, w, h, skin=None, way=None, grid=(1, 1), lift=.004, shear=0):
    """A label in the middle of `at`. With a skin it lies on the surface seen along `way`."""
    u0, v0, u1, v1 = LABELS[name]['uv']; r, u = Vector(right).normalized(), Vector(up).normalized(); a, b = grid; v, uv, f = [], [], []
    for j in range(b + 1):
        for i in range(a + 1):
            s, t = i / a, j / b; q = Vector(at) + r * (s - .5) * w + u * (t - .5) * h
            if skin:
                k = skin.hit(tuple(q - Vector(way) * 2.5), way)
                if not k: return None
                q = Vector(k[0]) + Vector(k[1]) * lift
            v.append(tuple(q)); uv.append((u0 + (u1 - u0) * s, v0 + (v1 - v0) * t))
    f = [(j * (a + 1) + i, j * (a + 1) + i + 1, (j + 1) * (a + 1) + i + 1, (j + 1) * (a + 1) + i) for j in range(b) for i in range(a)]
    # Facing whoever reads it.
    o = p.add(v, f, 'Label', fix=False, smooth=60); me = o.data; out = B(tuple(-Vector(way))) if way else B(right).cross(B(up))
    if sum(q.normal.dot(out) for q in me.polygons) < 0: me.flip_normals()
    layer = me.uv_layers.active
    for l in me.loops: layer.data[l.index].uv = uv[l.vertex_index]
    return o
def picture_of(path):
    """The clear pixels round loose letters take the colour of the letters, or they would get a dark rim."""
    import numpy as np
    im = bpy.data.images.load(path); w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(h, w, 4)
    for q in LABELS.values():
        if not q['ink']: continue
        (u0, v0, u1, v1), rgb = q['uv'], [int(q['ink'][i:i + 2], 16) / 255 for i in (1, 3, 5)]; part = a[max(0, round(v0 * h) - 2):round(v1 * h) + 2, max(0, round(u0 * w) - 2):round(u1 * w) + 2]; part[part[..., 3] < .5, :3] = rgb
    new = bpy.data.images.new(os.path.basename(path), w, h, alpha=True); new.alpha_mode = 'CHANNEL_PACKED'; new.pixels.foreach_set(a.ravel()); new.update(); new.pack(); return new
def labels(folder, name):
    """Loads the picture with the labels of a vehicle and makes the material for it."""
    LABELS.clear(); path = f'{folder}/{name}.png'
    if not os.path.exists(path): return
    LABELS.update(json.load(open(f'{folder}/{name}.json', encoding='utf-8'))); m = bpy.data.materials.new('Label'); m.use_nodes = True; t = m.node_tree; b = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED'); b.inputs['Roughness'].default_value = .4; b.inputs['Metallic'].default_value = 0
    n = t.nodes.new('ShaderNodeTexImage'); n.image = picture_of(path); t.links.new(n.outputs[0], b.inputs['Base Color'])
    g = t.nodes.new('ShaderNodeMath'); g.operation = 'GREATER_THAN'; g.inputs[1].default_value = .45; t.links.new(n.outputs[1], g.inputs[0]); t.links.new(g.outputs[0], b.inputs['Alpha']); m.use_backface_culling = True
    if os.path.exists(f'{folder}/{name}_glow.png'):
        e = t.nodes.new('ShaderNodeTexImage'); e.image = bpy.data.images.load(f'{folder}/{name}_glow.png'); e.image.pack(); t.links.new(e.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1

# --- Wheels
def carwheel(name, x, r, z, w=.205, rim=.64, spokes=5, twin=True, metal='alloy', nuts=5, hub=.17):
    """A tyre with shoulders and a cast wheel with a brake disc behind it. Outside is where x points."""
    p = Part(name, (x, r, z)); at = (x, r, z); s = 1 if x > 0 else -1; X = lambda d: s * d; rr = r * rim
    p.lathe([(rr * .97, X(-w * .42)), (rr * 1.05, X(-w * .50)), (r * .92, X(-w * .52)), (r * .99, X(-w * .38)), (r, X(0)), (r * .99, X(w * .38)), (r * .93, X(w * .52)), (rr * 1.12, X(w * .525)), (rr * 1.01, X(w * .43))], 'rubber', at=at, sides=26, cap=False, smooth=50)
    p.lathe([(rr * 1.02, X(w * .44)), (rr * .985, X(w * .475)), (rr * .93, X(w * .40)), (rr * .90, X(-w * .10))], metal, at=at, sides=26, cap=False, smooth=50)
    p.lathe([(rr * .90, X(-w * .02)), (.001, X(-w * .02))], 'black', at=at, sides=20, cap=False); p.lathe([(rr * .70, X(w * .02)), (rr * .70, X(w * .05)), (rr * .30, X(w * .05))], 'steel', at=at, sides=18, cap=False, smooth=30)
    p.lathe([(rr * hub * 1.5, X(w * .06)), (rr * hub * 1.45, X(w * .30)), (rr * hub * 1.2, X(w * .36)), (rr * hub * .7, X(w * .36))], metal, at=at, sides=14, cap=False); p.lathe([(rr * hub * .72, X(w * .37)), (rr * hub * .60, X(w * .395)), (.001, X(w * .40))], metal, at=at, sides=12, cap=False)
    for i in range(nuts): a = (i + .5) / nuts * math.tau; p.lathe([(.011, X(w * .365)), (.001, X(w * .372))], 'black', at=(x, r + math.sin(a) * rr * hub * 1.0, z + math.cos(a) * rr * hub * 1.0), sides=6, cap=False)
    def spoke(a0, a1, t0, t1):
        rows = []
        for q, a, t, out, deep in ((hub * 1.15, a0, t0, .345, .20), (.55, a0 + (a1 - a0) * .5, (t0 + t1) * .5, .37, .20), (.80, a0 + (a1 - a0) * .85, t1 * .95, .40, .22), (.955, a1, t1 * 1.25, .43, .24)):
            pt = lambda e: (r + math.sin(a) * rr * q + math.cos(a) * e, z + math.cos(a) * rr * q - math.sin(a) * e)
            rows.append([(x + X(w * deep), *pt(-t)), (x + X(w * (out - .035)), *pt(-t)), (x + X(w * out), *pt(-t * .55)), (x + X(w * out), *pt(t * .55)), (x + X(w * (out - .035)), *pt(t)), (x + X(w * deep), *pt(t))])
        p.loft(rows, metal, closed=False, cap=False, smooth=35)
    for i in range(spokes):
        a = i / spokes * math.tau + math.pi / 2
        if twin: d = math.tau / spokes * .19; spoke(a - d * .45, a - d, .012, .0145); spoke(a + d * .45, a + d, .012, .0145)
        else: spoke(a, a, .026, .019)
    return p
class Twin:
    """The same node once more elsewhere, turned round, with the geometry of `source`."""
    def __init__(self, source, name, at, turn=True): self.source, self.name, self.at, self.turn = source, name, at, turn
def fourwheels(c, make=carwheel, **o):
    (r, t), (rear, front) = (c['r'], c['track']), c['axles']; a = make('Wheel_FL', -t, r, front, **o)
    return [a, Twin(a, 'Wheel_FR', (t, r, front)), Twin(a, 'Wheel_RL', (-t, r, rear), False), Twin(a, 'Wheel_RR', (t, r, rear))]
def ship(parts, path):
    """Writes the model. The first part is the body."""
    done, objs = {}, []
    if os.environ.get('COUNT'):
        rows = []
        for o in parts[0].objects: o.data.calc_loop_triangles(); m = [q.name for q in o.data.materials]; uv = o.data.uv_layers.active.data[0].uv; rows.append((len(o.data.loop_triangles), m, CELLS[int(uv[1] * GRID) * GRID + int(uv[0] * GRID)] if m == ['Parts'] else ''))
        by = {}
        for n, m, k in rows: by.setdefault((m[0], k), []).append(n)
        for k, v in sorted(by.items(), key=lambda q: -sum(q[1]))[:16]: print('LINE', k, sum(v), len(v), sorted(v)[-6:])
    for p in parts:
        if isinstance(p, Twin):
            o = bpy.data.objects.new(p.name, done[p.source].data); bpy.context.scene.collection.objects.link(o); o.location = B(p.at); o.rotation_euler = (0, 0, math.pi if p.turn else 0)
        else: o = done[p] = p.join()
        objs.append(o)
    tris = 0
    for o in objs: o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
    bpy.ops.object.select_all(action='SELECT'); bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_animations=False, export_yup=True, export_image_format='AUTO', export_tangents=False, export_morph=False, export_skins=False)
    if os.environ.get('COUNT'):
        for p in parts:
            if isinstance(p, Part): t = done[p].data; n = {}; [n.__setitem__(k, n.get(k, 0) + 1) for q in t.loop_triangles for k in (t.materials[q.material_index].name,)]; print('LINE', p.name, n)
    print('WROTE', os.path.basename(path), tris, 'tris', os.path.getsize(path) // 1024, 'KB', sorted({m.name for o in objs for m in o.data.materials}))

# --- Pieces cars have in common
def strip(p, fn, pts, w=.006, kind='black', lift=.004, step=.07, closed=False):
    q = fn and skin_path(fn, pts, step)
    if q and len(q[0]) > 1: p.ribbon(q[0], q[1], w, kind, lift, closed)
def skin_path(fn, pts, step): return Skin.path(None, fn, pts, step)
def steering(p, at, r=.185, tilt=26):
    c, a = Vector(at), math.radians(tilt); u, v = Vector((1, 0, 0)), Vector((0, math.cos(a), math.sin(a))); n = Vector((0, math.sin(a), -math.cos(a)))
    p.wire([tuple(c + u * math.cos(t) * r + v * math.sin(t) * r) for t in [i / 20 * math.tau for i in range(20)]], .014, 'black', closed=True, sides=6); p.rod(tuple(c - n * .03), tuple(c + n * .012), .055, 'plastic', sides=14)
    for d in (-1, 0, 1): e = c + (u * d + v * (-1 if d == 0 else .1)) * r; p.rod(tuple(c), tuple(e), .014, 'plastic', sides=5)
    p.rod(tuple(c - n * .03), tuple(c - n * .30), .03, 'black', sides=8)
def soft(p, c, s, kind, bevel, **o):
    q = p.box(c, s, kind, **o); m = q.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = 1; m.limit_method = 'NONE'; apply(q); q['smooth'] = 60; return q
def seat(p, x, y, z, w=.50, kind='fabric', back=.60, head=True):
    """`y` is where the hips are."""
    soft(p, (x, y - .11, z + .06), (w, .15, .52), kind, .045, rot=-5); n = 7; rows = []
    for yy, zz, k, t in ((-.05, -.20, .92, .06), (.10, -.22, 1, .075), (.32, -.255, .98, .07), (.50, -.30, .86, .055), (.57, -.32, .70, .03)):
        rows.append([(x + a * w / 2 * k, y + yy, z + zz * back / .60 + b * t) for a, b in ((-1, -.6), (-.7, -1), (.7, -1), (1, -.6), (1, 1.05), (.72, .55), (-.72, .55), (-1, 1.05))])
    p.loft(rows, kind, smooth=50)
    if head: soft(p, (x, y + .665, z - .335), (.25, .15, .085), kind, .032); [p.rod((x + q, y + .52, z - .32), (x + q, y + .62, z - .335), .006, 'chrome', sides=5) for q in (-.06, .06)]
def bench(p, w, y, z, kind='fabric', heads=2):
    soft(p, (0, y - .11, z + .06), (w, .15, .50), kind, .045); soft(p, (0, y + .20, z - .25), (w, .56, .13), kind, .045, shift=(0, -.10))
    for i in range(heads): soft(p, ((i - (heads - 1) / 2) * w * .55, y + .55, z - .345), (.24, .12, .08), kind, .03)
def cardoor(p, xs, y0, y1, a, b, kind='greyplastic'):
    for s in (-1, 1): soft(p, (s * xs, (y0 + y1) / 2, (a + b) / 2), (.05, y1 - y0, b - a), kind, .012); p.box((s * (xs - .05), y0 + (y1 - y0) * .62, (a + b) / 2), (.07, .035, (b - a) * .45), 'plastic', bevel=.012)
def mirrors(p, x, y, z, size=(.20, .125, .10), kind='Paint', arm='black'):
    for s in (-1, 1):
        w, h, d = size; cx = s * (x + .05 + w / 2); rows = []
        for q, k, e in ((-.5, .60, .0), (-.38, .86, .15), (0, 1, .22), (.36, .84, .12), (.5, .45, -.05)): rows.append([(cx + s * q * w, y + math.sin(t) * h / 2 * k, z + max(math.cos(t), -.35) * d * .62 * k) for t in [i / 12 * math.tau for i in range(12)]])
        p.loft(rows, kind, smooth=60); p.box((cx, y, z - d * .235), (w * .80, h * .72, .004), 'mirrorglass', bevel=.0015); p.box((s * (x + .035), y - h * .32, z), (.12, .035, .05), arm, bevel=.01); p.box((cx + s * w * .1, y - h * .02, z + d * .60), (w * .5, .010, .012), 'amber')
def handle(p, skin, s, z, y, kind='Paint'):
    h = skin.side(s, y, z)
    if h: x = h[0][0]; p.box((x - s * .004, y - .002, z), (.012, .046, .12), 'black', bevel=.005); p.loft([[(x + s * (d + e), y + f, z + q) for e, f in ((0, -.013), (.008, -.009), (.008, .009), (0, .013))] for q, d in ((-.095, -.004), (-.08, .012), (0, .020), (.07, .012), (.085, -.004))], kind, smooth=50)
def wipers(p, skin, z, xs, L=.52, rear=False):
    for x in xs:
        a = skin.top(x, z); b = skin.top(x - .34, z - .20)
        if a and b: q, r = Vector(a[0]) + Vector((0, .018, 0)), Vector(b[0]) + Vector((0, .014, 0)); p.rod(tuple(q), tuple(r), .007, 'black', sides=5); e = (Vector((1, 0, -.18))).normalized() * L / 2; pts = [skin.top(r.x + e.x * t, r.z + e.z * t) for t in (-1, -.5, 0, .5, 1)]; pts = [g for g in pts if g]; p.ribbon([g[0] for g in pts], [g[1] for g in pts], .014, 'black', .008)


# --- The saloon: 4.62 m long, 1.775 m wide
SALOON = dict(plates=(.475, .775), half=.8875, r=.316, track=.765, axles=(-1.325, 1.375), arch=1.135, flare=.012,
    stations=[-2.30, -2.22, -2.10, -1.94, -1.80, -1.66, -1.50, -1.32, -1.12, -.90, -.66, -.34, 0, .20, .36, .54, .72, .90, 1.04, 1.18, 1.40, 1.64, 1.86, 2.04, 2.18, 2.30],
    nose=(1.70, .47, 2.5, [(.17, .075), (.30, .012), (.42, .0), (.52, .010), (.62, .055), (.70, .10), (.80, .16)]), tail=(-1.72, .30, 2.6, [(.20, .10), (.34, .02), (.52, .0), (.70, .025), (.88, .055), (1.02, .085), (1.10, .10)]),
    lines=dict(
        floor=[(-2.30, .27), (-2.0, .22), (-1.7, .18), (0, .175), (1.8, .175), (2.30, .20)],
        W=[(-2.30, .845), (-2.0, .868), (-1.4, .884), (-.6, .8875), (.8, .8875), (1.4, .884), (2.0, .872), (2.30, .845)],
        wide=[(-2.30, .66), (-1.3, .66), (0, .60), (1.3, .60), (2.30, .50)],
        yb=[(-2.30, .985), (-1.9, 1.005), (-1.5, .995), (-1.0, .975), (0, .945), (.8, .915), (1.2, .885), (1.6, .835), (2.0, .755), (2.30, .66)],
        xb=[(-2.30, .735), (-1.9, .775), (-1.4, .805), (-.6, .812), (.6, .812), (1.2, .806), (1.7, .785), (2.30, .74)],
        yr=[(-2.30, 1.035), (-1.95, 1.062), (-1.74, 1.075), (-1.56, 1.13), (-1.36, 1.215), (-1.14, 1.293), (-.90, 1.352), (-.60, 1.392), (-.30, 1.405), (0, 1.392), (.18, 1.352), (.34, 1.286), (.50, 1.205), (.66, 1.115), (.82, 1.022), (.94, .960), (1.04, .928), (1.3, .905), (1.7, .845), (2.0, .775), (2.30, .690)],
        xr=[(-2.30, .635), (-1.9, .665), (-1.7, .672), (-1.4, .648), (-1.1, .608), (-.7, .578), (-.2, .572), (.1, .582), (.35, .612), (.6, .655), (.82, .70), (.96, .725), (1.1, .715), (1.5, .665), (2.0, .60), (2.30, .56)],
        top=[(-2.30, 1.050), (-2.12, 1.082), (-1.92, 1.092), (-1.74, 1.112), (-1.56, 1.180), (-1.36, 1.272), (-1.14, 1.362), (-.90, 1.428), (-.60, 1.466), (-.30, 1.475), (0, 1.462), (.18, 1.437), (.34, 1.392), (.50, 1.325), (.66, 1.248), (.82, 1.166), (.96, 1.090), (1.06, 1.035), (1.16, 1.010), (1.4, .977), (1.7, .922), (2.0, .845), (2.18, .788), (2.30, .725)]),
    belt=.93)
# The side windows as seen from the side (z, y).
GLASSHOUSE = [(.72, .952), (.655, 1.005), (.49, 1.115), (.33, 1.208), (.16, 1.283), (-.02, 1.327), (-.24, 1.346), (-.50, 1.340), (-.74, 1.312), (-.96, 1.262), (-1.15, 1.190), (-1.30, 1.105), (-1.37, 1.045), (-1.33, 1.018), (-1.15, 1.005), (-.6, .985), (0, .965), (.5, .952)]
def split_glass(outline, bars, gap=.014):
    """The panes of a row of windows: the outline without its frame, divided at posts (z at the bottom, z at the top, width)."""
    ring = inset(outline, gap); ys = [y for _, y in ring]; lo, hi = min(ys), max(ys); out = []; edges = [None] + bars + [None]
    def clip(poly, bar, keep):
        """Keeps what lies in front of (1) or behind (-1) the post."""
        z0, z1, w = bar; f = lambda q: ((q[0] - (z0 + (z1 - z0) * (q[1] - lo) / (hi - lo))) * keep) - w / 2; res = []
        for a, b in zip(poly, poly[1:] + poly[:1]):
            fa, fb = f(a), f(b)
            if fa >= 0: res.append(a)
            if (fa >= 0) != (fb >= 0): t = fa / (fa - fb); res.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
        return res
    for a, b in zip(edges, edges[1:]):
        q = ring
        if a: q = clip(q, a, -1)
        if b: q = clip(q, b, 1)
        out.append(q)
    return out

def windows(sh, side, posts, front, back, low, zf, zr, lined, tint='Glass'):
    """Side windows (z, y), windscreen and rear window (x, y): dark frames with panes in them, and a lining behind the sheet metal."""
    w = lambda q: q[1] > low and abs(q[0]) > .4; sh.color(sh.cut('side', side, where=w), 'gloss'); panes = []
    for q in split_glass(side, posts): panes += sh.cut('side', q, where=w)
    for view, line, near, gap in (('front', front, lambda q: q[2] > zf, .022), ('rear', back, lambda q: q[2] < zr, .018)):
        whole = line + [(-x, y) for x, y in line[-2:0:-1]]; w = lambda q, near=near: q[1] > low + .06 and near(q)
        sh.color(sh.cut(view, whole, both=False, where=w), 'gloss'); panes += sh.cut(view, inset(whole, gap), both=False, where=w)
    sh.bm.normal_update(); panes = [f for f in panes if f.is_valid]; ps = set(panes); inner = [f for f in sh.bm.faces if f not in ps and lined(G(f.calc_center_median()))]
    thin(sh.take(inner, 'beige', lift=-.010, flip=True, keep=True), angle=4); thin(sh.take(panes, tint), angle=.8)
def mouth(p, sh, skin, line, depth, bars, kind='plastic', w=.012, near=1.7):
    """An opening in the nose with slats. The outline is given for the right half when it starts at the middle."""
    middle = line[0][0] == 0; f = sh.cut('front', line + [(-x, y) for x, y in line[::-1] if x > 0] if middle else line, both=not middle, where=lambda q: q[2] > near); sh.take(f, 'black', lift=-depth, wall='plastic')
    for y, half0, half1 in bars:
        for s in ((-1, 1) if half0 else (0,)):
            pts = [(s * (half0 + (half1 - half0) * i / 4), y) for i in range(5)] if s else [(-half1 + 2 * half1 * i / 10, y) for i in range(11)]; h = [g for g in (skin.front(a, b) for a, b in pts) if g]
            if len(h) > 1: p.loft([[(g[0][0], g[0][1] + dy, g[0][2] + dz) for dy, dz in ((-w / 2, -depth * .8), (-w / 2, -.004), (w / 2, -.004), (w / 2, -depth * .8))] for g in h], kind, smooth=30)
def headlamps(p, sh, line, zn, bulbs, bowl, day, depth=.028):
    """A dark box with reflectors under a clear cover, on both corners. `line` and `bowl` run along the diagonal, the others are (x, y) from the front."""
    f = corners(sh, 'corner', line, -.7071 * zn, lambda q: q[2] > zn - .9 and abs(q[0]) > .36); box = sh.take(f, 'gloss', lift=-depth, keep=True, wall='chrome'); sh.take(f, 'Glass'); fs = Skin(box); at = lambda x, y: fs.front(x, y)
    for s in (-1, 1):
        for x, y, r in bulbs:
            h = at(s * x, y)
            if h: z = h[0][2]; p.lathe([(r * 1.25, -.015), (r * 1.2, .010), (r, .004)], 'chrome', axis='z', at=(s * x, y, z), sides=16, cap=False); p.lathe([(r, .004), (r * .7, .018), (.001, .023)], 'head', axis='z', at=(s * x, y, z), sides=16, cap=False)
        dg = lambda a, y, s=s: fs.hit((s * (.7071 * a - zn / 2 + 3), y, -.7071 * a + zn / 2 + 3), (-s, 0, -1))
        q = skin_path(dg, bowl, .04)
        if len(q[0]) > 1: p.ribbon(q[0], q[1], .040, 'chrome', .004); p.ribbon(q[0][:-1], q[1][:-1], .020, 'amber', .008)
        q = skin_path(at, [(s * x, y) for x, y in day], .04); len(q[0]) > 1 and p.ribbon(q[0], q[1], .010, 'drl', .010)

def saloon(kind):
    c = SALOON; p = Part('Body'); o = form(p, c); skin = Skin(o); sh = Sheet(p, o); taxi = kind in ('ThaiTaxi', 'ThaiTaxiDuo'); L = c['lines']
    # Two colours: everything above the shoulder is yellow.
    if kind == 'ThaiTaxiDuo':
        yb = spline(L['yb']); edge = [(z / 10, yb(z / 10) - .055) for z in range(-24, 25)]
        sh.cut('side', edge + [(2.6, 2), (-2.6, 2)]); sh.color([f for f in sh.bm.faces for g in (G(f.calc_center_median()),) if g[1] > yb(g[2]) - .055 + (.02 if g[2] < -2 and abs(g[0]) < .7 else 0) and f.material_index == 0], 'yellow')
    if kind == 'ThaiPolice':
        # A band along the sides, pointed at the front.
        top_ = [(-2.02, .872), (-.9, .852), (.2, .826), (1.0, .800), (1.64, .772)]; low_ = [(1.50, .690), (1.0, .690), (.2, .706), (-.9, .730), (-2.02, .750)]
        sh.color(sh.cut('side', top_ + low_, where=lambda q: abs(q[0]) > .6), 'crimson'); lines_ = (top_, low_)
    front = [(0, 1.052), (.30, 1.043), (.52, 1.020), (.672, .988), (.700, .996), (.660, 1.09), (.605, 1.21), (.556, 1.315), (.530, 1.352), (.46, 1.372), (.25, 1.391), (0, 1.397)]
    back = [(0, 1.150), (.35, 1.140), (.55, 1.125), (.610, 1.140), (.595, 1.20), (.555, 1.29), (.530, 1.335), (.47, 1.360), (.25, 1.384), (0, 1.392)]
    windows(sh, GLASSHOUSE, [(-.21, -.265, .085), (-1.03, -1.08, .022)], front, back, .9, .05, -.85, lambda g: g[1] > .955 and -1.66 < g[2] < 1.0 and not (g[2] > .55 and g[1] < 1.0 and abs(g[0]) < .6))
    headlamps(p, sh, [(.372, .650), (.378, .718), (.50, .736), (.66, .764), (.82, .800), (.96, .836), (1.09, .872), (1.07, .848), (.98, .796), (.90, .742), (.80, .688), (.70, .656), (.52, .638)], 2.3,
        ((.55, .690, .032), (.675, .708, .036)), [(.84, .742), (.93, .775), (1.03, .828)], [(.44, .660), (.60, .656), (.74, .676)])
    # The grille between them, the mouth below, the pockets beside it.
    mouth(p, sh, skin, [(0, .592), (.20, .596), (.378, .630), (.386, .712), (.20, .704), (0, .698)], .04, [(.618, 0, .30), (.644, 0, .365), (.670, 0, .372)], 'chrome', .012)
    strip(p, lambda x, y: skin.front(x, y), [(-.40, .716), (-.20, .706), (0, .700), (.20, .706), (.40, .716)], .020, 'chrome', .006, .04)
    mouth(p, sh, skin, [(0, .262), (.40, .262), (.505, .285), (.475, .372), (.40, .385), (0, .385)], .05, [(.293, 0, .47), (.325, 0, .465), (.355, 0, .455)], 'greyplastic', .009)
    mouth(p, sh, skin, [(.585, .285), (.735, .300), (.765, .345), (.760, .415), (.640, .395)], .035, [(.320, .60, .74), (.350, .625, .755), (.380, .64, .755)], 'greyplastic', .009)
    # Tail lamps wrap round the corner; a bright strip joins them.
    tail = [(.285, .872), (.290, .938), (.42, .950), (.58, .966), (.74, .990), (.90, 1.004), (1.05, 1.002), (1.02, .970), (.90, .905), (.78, .858), (.66, .842), (.46, .852)]; back_ = lambda q: q[2] < -1.4 and abs(q[0]) > .3
    sh.color(corners(sh, 'heel', tail, -.7071 * 2.3, back_), 'gloss'); sh.color(corners(sh, 'heel', inset(tail, .010), -.7071 * 2.3, back_), 'tail')
    sh.color(corners(sh, 'heel', [(.34, .872), (.35, .902), (.56, .918), (.60, .884), (.50, .866)], -.7071 * 2.3, back_), 'reverse')
    strip(p, lambda x, y: skin.front(x, y, -1), [(-.36, .912), (0, .905), (.36, .912)], .030, 'chrome', .007, .05)
    f = sh.cut('rear', [(.53, .372), (.54, .405), (.70, .415), (.715, .385)], where=lambda q: q[2] < -1.5); sh.color(f, 'lens')
    f = sh.cut('rear', [(0, .24), (.50, .24), (.56, .335), (0, .335), (-.56, .335), (-.50, .24)], both=False, where=lambda q: q[2] < -1.5); sh.color(f, 'plastic')
    sh.done(); skin = Skin(*[q for q in p.objects])
    # Gaps between the panels.
    yb = lambda z, F=spline(L['yb']): F(z)
    for s in (-1, 1):
        fn = lambda z, y, s=s: skin.side(s, y, z)
        for pts in ([(.72, .935), (.815, .78), (.845, .55), (.83, .30), (.80, .235)], [(-.215, .955), (-.215, .235)], [(.80, .235), (-.955, .235)], [(-1.33, 1.00), (-1.27, .88), (-1.12, .74), (-.985, .55), (-.955, .40), (-.955, .235)]): strip(p, fn, pts, .0065)
        strip(p, fn, [(1.80, .715), (1.79, .60), (1.755, .50)], .005); strip(p, fn, [(-1.90, .80), (-1.84, .66), (-1.70, .55)], .005); strip(p, fn, [(-1.42, .80), (-1.42, .92), (-1.56, .92), (-1.56, .80), (-1.42, .80)], .004) if s > 0 else None
        strip(p, fn, [(z, y - .006) for z, y in GLASSHOUSE[-5:]] + [(.70, .945)], .013, 'chrome', .003)
        handle(p, skin, s, .02, .845); handle(p, skin, s, -.93, .872)
    t = lambda x, z: skin.top(x, z)
    for s in (-1, 1): strip(p, t, [(s * .735, 1.05), (s * .755, 1.30), (s * .775, 1.54), (s * .770, 1.66)], .006)
    for s in (-1, 1): strip(p, t, [(s * .60, -1.735), (s * .685, -1.80), (s * .69, -2.02), (s * .66, -2.13)], .006)
    strip(p, t, [(-.60, -1.735), (0, -1.76), (.60, -1.735)], .006)
    rear = lambda x, y: skin.front(x, y, -1)
    for s in (-1, 1): strip(p, rear, [(s * .350, .845), (s * .345, .70), (s * .32, .625), (0, .618)], .006)
    # Cowl, wipers, mirrors, aerial, exhaust.
    q = skin_path(t, [(-.66, 1.045), (-.4, 1.10), (0, 1.12), (.4, 1.10), (.66, 1.045)], .08); p.ribbon(q[0], q[1], .055, 'black', .002)
    wipers(p, skin, 1.065, (.52, -.06), .56); mirrors(p, .80, 1.015, .60, kind='yellow' if kind == 'ThaiTaxiDuo' else 'Paint')
    p.lathe([(.026, -.05), (.026, .07), (.021, .07), (.021, .0)], 'steel', axis='z', at=(-.52, .275, -2.17), sides=14, cap=False)
    # Inside.
    p.box((0, .245, -.27), (1.52, .04, 2.05), 'fabric'); p.box((0, .30, -.32), (.26, .16, 1.7), 'greyplastic', bevel=.03); cardoor(p, .775, .26, .965, -1.0, .78)
    p.box((0, .865, .74), (1.46, .20, .50), 'greyplastic', bevel=.05, top=(1, .55), shift=(0, .09)); p.box((0, .80, .52), (.27, .20, .12), 'gloss', bevel=.02); p.box((.375, .935, .575), (.34, .10, .12), 'plastic', bevel=.03)
    steering(p, (.375, .87, .34)); [seat(p, s * .375, .50, -.10, .50, 'fabric') for s in (-1, 1)]; bench(p, 1.36, .52, -.95, 'fabric'); p.box((0, .985, -1.42), (1.28, .03, .52), 'fabric')
    p.box((0, 1.315, .30), (.23, .065, .03), 'black', bevel=.012)
    parts = [p]
    dress(p, kind, skin, parts)
    return parts + fourwheels(c)

def plates(p, skin, name, yf, yr, w=.34, h=.15, zf=None):
    for y, s in ((yf, 1), (yr, -1)):
        k = skin.front(0, y, s); z = k[0][2] + s * .012; p.box((0, y, z), (w + .012, h + .012, .012), 'black', bevel=.003); decal(p, name, (0, y, z + s * .0065), (-s, 0, 0), (0, 1, 0), w, h, lift=0, way=(0, 0, -s))
def dress(p, kind, skin, parts):
    if LABELS: plates(p, skin, 'plate', .475, .775)
    if kind in ('ThaiTaxi', 'ThaiTaxiDuo'):
        duo = kind == 'ThaiTaxiDuo'; y = 1.478
        # The sign on the roof: a lit box between two feet, on a plinth in the colour of the roof.
        paint_ = 'yellow' if duo else 'Paint'; p.box((0, y + .006, -.33), (.98, .035, .20), paint_, bevel=.012, top=(.96, .8))
        for s in (-1, 1): p.loft([[(s * x, y + h, -.33 + z) for h, z in ((0, -.095), (0, .095), (t, .045), (t, -.045))] for x, t in ((.49, .03), (.475, .10), (.43, .135), (.415, .135))], paint_, smooth=30)
        p.box((0, y + .085, -.33), (.84, .125, .085), 'white', bevel=.008, top=(.99, .7))
        for s in (1, -1): a = math.atan2(.013, .125) * s; decal(p, 'roof', (0, y + .085, -.33 + s * .0395), (-s, 0, 0), (0, 1, -s * .105), .80, .112, lift=0, way=(0, 0, -s))
        for s in (-1, 1):
            way = (-s, 0, 0); decal(p, 'door', (s * .9, .575 if not duo else .60, .30), (0, 0, s), (0, 1, 0), .74, .35, skin, way, (5, 4), .004)
            if not duo: decal(p, 'seal', (s * .9, .62, -.56), (0, 0, s), (0, 1, 0), .24, .24, skin, way, (3, 3), .004)
        # Vacant, in red lamps behind the windscreen on the passenger's side, and the meter on the dashboard.
        p.box((-.40, 1.085, .665), (.215, .115, .03), 'black', bevel=.006); decal(p, 'vacant', (-.40, 1.085, .682), (-1, 0, 0), (0, 1, 0), .20, .10, lift=0, way=(0, 0, -1)); p.box((.02, 1.0, .60), (.15, .06, .06), 'black', bevel=.01)
    if kind == 'ThaiPolice':
        for s in (-1, 1):
            f = lambda z, y, s=s: skin.side(s, y, z); way = (-s, 0, 0)
            for pts in (((-2.0, .884), (-.9, .864), (.2, .838), (1.0, .812), (1.60, .786)), ((1.44, .678), (1.0, .678), (.2, .694), (-.9, .718), (-2.0, .738))): strip(p, f, pts, .008, 'crimson', .002)
            decal(p, 'shield', (s * .9, .762, .40), (0, 0, s), (0, 1, 0), .15, .175, skin, way, (3, 3), .006); decal(p, 'station', (s * .9, .782, -.52), (0, 0, s), (0, 1, 0), .74, .08, skin, way, (4, 2), .006)
            decal(p, 'police', (s * .9, .50, .30), (0, 0, s), (0, 1, 0), .66, .173, skin, way, (4, 3), .004); decal(p, 'thai', (s * .9, .52, -.52), (0, 0, s), (0, 1, 0), .56, .175, skin, way, (4, 3), .004)
        y = 1.478; p.box((0, y + .035, -.33), (1.16, .03, .20), 'plastic', bevel=.008); [p.box((s * .46, y + .012, -.33), (.06, .05, .12), 'black') for s in (-1, 1)]; p.box((0, y + .095, -.33), (.22, .085, .19), 'plastic', bevel=.015)
        for n, s, q in (('SirenL', -1, 'sirenred'), ('SirenR', 1, 'sirenblue')): a = Part(n); a.box((s * .35, y + .10, -.33), (.47, .105, .22), q, bevel=.025, top=(.97, .75)); parts.append(a)

# --- The pickup, 5.33 m, and the estate on the same frame, 4.80 m
def truck(kind):
    suv = kind == 'ThaiSuv'; d = -.265 if suv else 0; nose = 2.665 + d; m = lambda rows: [(z + d, v) for z, v in rows]
    rear = [-2.135, -2.09, -2.0, -1.86, -1.66, -1.42, -1.15, -.88] if suv else [-2.665, -2.60, -2.45, -2.10, -1.75, -1.41, -1.12, -.985, -.945, -.90, -.80, -.6]
    tables = dict(
        floor=([(-2.135, .52), (-1.8, .44)] if suv else [(-2.665, .60), (-2.2, .50), (-1.7, .44)]) + m([(0, .40), (1.6, .40), (2.3, .42), (2.665, .46)]),
        W=([(-2.135, .885), (-1.7, .918)] if suv else [(-2.665, .905), (-2.3, .915)]) + m([(-.8, .9275), (1.7, .9275), (2.2, .915), (2.665, .87)]),
        wide=[(-2.7, .83), (nose, .76)],
        yb=([(-2.135, 1.13), (-1.4, 1.145)] if suv else [(-2.665, 1.085), (-1.0, 1.10)]) + m([(-.8, 1.125), (.3, 1.11), (1.0, 1.10), (1.4, 1.085), (2.0, 1.025), (2.4, .955), (2.665, .89)]),
        xb=([(-2.135, .80), (-1.6, .855)] if suv else [(-2.665, .872), (-1.0, .885)]) + m([(-.8, .872), (1.2, .872), (2.0, .858), (2.665, .79)]),
        yr=([(-2.135, 1.63), (-1.7, 1.668), (-1.1, 1.700)] if suv else [(-2.665, 1.105), (-1.0, 1.122), (-.955, 1.15), (-.90, 1.56), (-.80, 1.665)]) + m([(-.4, 1.712), (0, 1.712), (.3, 1.682), (.5, 1.620), (.68, 1.532), (.86, 1.425), (1.02, 1.318), (1.16, 1.228), (1.3, 1.192), (1.6, 1.170), (2.0, 1.125), (2.4, 1.06), (2.665, 1.0)]),
        xr=([(-2.135, .60), (-1.7, .625), (-1.0, .635)] if suv else [(-2.665, .80), (-1.0, .80), (-.955, .80), (-.90, .69), (-.80, .645)]) + m([(-.4, .635), (0, .638), (.5, .668), (.86, .735), (1.1, .782), (1.3, .772), (2.0, .705), (2.665, .63)]),
        top=([(-2.135, 1.745), (-1.8, 1.782), (-1.2, 1.806)] if suv else [(-2.665, 1.112), (-1.0, 1.128), (-.955, 1.17), (-.90, 1.66), (-.80, 1.758)]) + m([(-.4, 1.806), (0, 1.808), (.3, 1.780), (.5, 1.732), (.68, 1.650), (.86, 1.545), (1.02, 1.436), (1.16, 1.335), (1.28, 1.255), (1.5, 1.232), (2.0, 1.188), (2.4, 1.125), (2.665, 1.055)]))
    c = dict(plates=(.63, .80), half=.9275, r=.385, track=.785, axles=((-1.07 if suv else -1.41), 1.675 + d), arch=1.15, flare=.022, stations=rear + [z + d for z in (-.35, 0, .25, .42, .58, .76, .94, 1.08, 1.20, 1.34, 1.6, 1.85, 2.10, 2.32, 2.50, 2.61, 2.665)],
        nose=(2.08 + d, .36, 2.7, [(.44, .13), (.52, .04), (.64, 0), (.76, .015), (.92, .025), (1.02, .05), (1.12, .10)]),
        tail=(-1.25, .20, 2.8, [(.50, .06), (.62, 0), (.85, .02), (1.12, .05), (1.40, .17), (1.76, .36)]) if suv else (-2.2, .055, 3, [(.6, .02), (1.2, 0)]), lines=tables, crease={6: .85, 8: .35, 11: .3}, edge=(.35, .35 if suv else .8))
    p = Part('Body'); o = form(p, c); skin = Skin(o)
    if not suv:
        # The bed, 1.5 m long, with ribs on its floor.
        t = Part('t'); boolean(o, t.box((0, 1.0, -1.80), (1.50, .86, 1.52), 'black', bevel=.03)); paint(o, 'plastic', {q.index for q in o.data.polygons for g in (G(q.center),) if abs(g[0]) < .755 and -2.57 < g[2] < -1.03 and .56 < g[1] < 1.112})
        for i in range(7): p.box((-.60 + i * .20, .580, -1.80), (.09, .018, 1.48), 'plastic')
        for s in (-1, 1): p.box((s * .66, .68, -1.41), (.19, .22, .86), 'plastic', bevel=.03)
    sh = Sheet(p, o)
    if suv: side = [(z + d, y) for z, y in [(.84, 1.150), (.80, 1.205), (.62, 1.345), (.45, 1.470), (.28, 1.572), (.08, 1.632), (-.2, 1.652)]] + [(-1.0, 1.640), (-1.55, 1.605), (-1.73, 1.560), (-1.80, 1.43), (-1.83, 1.25), (-1.79, 1.19), (-1.4, 1.178), (-.6, 1.165)]; posts = [(-.30, -.32, .09), (-1.22, -1.17, .09)]
    else: side = [(.84, 1.150), (.80, 1.205), (.62, 1.345), (.45, 1.470), (.28, 1.572), (.08, 1.632), (-.2, 1.652), (-.55, 1.642), (-.73, 1.605), (-.795, 1.53), (-.82, 1.24), (-.79, 1.175), (-.5, 1.162), (.2, 1.152)]; posts = [(-.02, -.04, .09)]
    front = [(0, 1.290), (.35, 1.278), (.60, 1.248), (.735, 1.225), (.752, 1.240), (.705, 1.36), (.645, 1.52), (.605, 1.625), (.565, 1.668), (.45, 1.700), (.25, 1.722), (0, 1.730)]
    back = [(0, 1.23), (.55, 1.225), (.665, 1.24), (.655, 1.36), (.605, 1.55), (.56, 1.605), (.40, 1.632), (0, 1.645)] if suv else [(0, 1.215), (.52, 1.215), (.585, 1.235), (.575, 1.36), (.545, 1.56), (.50, 1.605), (.35, 1.625), (0, 1.635)]
    windows(sh, side, posts, front, back, 1.1, .2 + d, -1.7 if suv else -.72, lambda g: g[1] > 1.16 and (-2.06 if suv else -.93) < g[2] < 1.2 + d and not (g[2] > .85 + d and g[1] < 1.23 and abs(g[0]) < .66))
    headlamps(p, sh, [(.375, .885), (.385, .985), (.52, .992), (.68, 1.008), (.84, 1.028), (1.00, 1.048), (1.10, 1.052), (1.07, 1.005), (.98, .950), (.86, .905), (.70, .885), (.52, .878)], nose,
        ((.565, .940, .040), (.70, .955, .040)), [(.86, .955), (.95, .985), (1.04, 1.022)], [(.43, .900), (.60, .897), (.76, .915)], .03)
    # A tall grille in a bright frame, a dark mouth and lamps for fog below.
    grille = [(0, .735), (.36, .735), (.415, .775), (.405, .985), (.36, 1.020), (0, 1.030)]
    mouth(p, sh, skin, grille, .05, [(.785, 0, .40), (.845, 0, .40), (.905, 0, .395), (.965, 0, .39)], 'chrome' if suv else 'alloy', .022, near=2.0 + d); fr = lambda x, y: skin.front(x, y)
    ring = grille + [(-x, y) for x, y in grille[::-1] if x > 0]; strip(p, fr, ring + ring[:1], .030, 'chrome', .008, .06)
    mouth(p, sh, skin, [(0, .505), (.50, .515), (.545, .55), (.50, .575), (0, .575)], .05, [(.54, 0, .51)], 'greyplastic', .010, near=2.0 + d); mouth(p, sh, skin, [(.565, .565), (.75, .585), (.775, .640), (.765, .720), (.60, .700)], .035, [], near=1.9 + d)
    for s in (-1, 1):
        h = skin.front(s * .67, .645); h and roundlamp(p, (s * .67, .645, h[0][2] - .035), .045, 'chrome', .02)
    sh.color(sh.cut('front', [(-.36, .43), (.36, .43), (.42, .50), (-.42, .50)], False, lambda q: q[2] > 2 + d), 'alloy')
    # Tail lamps.
    if suv:
        w = lambda q: q[2] < -1.3; line = [(.30, 1.010), (.31, 1.065), (.52, 1.080), (.74, 1.105), (.94, 1.128), (1.10, 1.135), (1.07, 1.085), (.94, 1.015), (.80, .975), (.60, .985)]; clear = [(.38, 1.018), (.385, 1.040), (.62, 1.045), (.62, 1.008)]
    else: w = lambda q: q[2] < -2.3; line = [(.60, .735), (.595, 1.050), (.72, 1.065), (.83, 1.065), (.82, .78), (.75, .740)]; clear = [(.625, .865), (.625, .925), (.78, .925), (.78, .865)]
    end_ = -.7071 * (2.135 if suv else 2.665); sh.color(corners(sh, 'heel', line, end_, w), 'gloss'); sh.color(corners(sh, 'heel', inset(line, .010), end_, w), 'tail'); sh.color(corners(sh, 'heel', clear, end_, w), 'reverse')
    if suv: strip(p, lambda x, y: skin.front(x, y, -1), [(-.40, 1.050), (0, 1.055), (.40, 1.050)], .040, 'chrome', .010); sh.color(sh.cut('rear', [(.60, .60), (.60, .635), (.78, .645), (.78, .61)], where=w), 'lens'); sh.color(sh.cut('rear', [(-.6, .44), (.6, .44), (.55, .56), (-.55, .56)], False, w), 'plastic')
    sh.done(); skin = Skin(*p.objects); R = c['r'] * c['arch']; za, zf = c['axles']; end = -.80 if not suv else -1.27
    for s in (-1, 1):
        fn = lambda z, y, s=s: skin.side(s, y, z); B0 = -.02 + d if not suv else -.30
        strip(p, fn, [(.88 + d, 1.125), (.985 + d, .98), (1.02 + d, .75), (1.0 + d, .56), (.97 + d, .50)], .007); strip(p, fn, [(B0, 1.150), (B0 + .005, .50)], .007); strip(p, fn, [(.97 + d, .50), (end + (.60 if suv else .02), .50)], .007)
        if suv: strip(p, fn, [(-1.21, 1.17), (-1.21, 1.0), (-1.05, .93), (-.86, .82), (-.70, .65), (-.66, .50)], .007)
        else: strip(p, fn, [(-.835, 1.16), (-.80, .95), (-.78, .50)], .007); strip(p, fn, [(-.955, 1.115), (-.955, .47)], .026, 'black', .003)
        strip(p, fn, [(z, y - .008) for z, y in side[-3:]] + [(.82 + d, 1.140)], .016, 'chrome', .003)
        handle(p, skin, s, B0 + .22, 1.02, 'chrome'); handle(p, skin, s, (-1.05 if suv else -.62), 1.035, 'chrome')
        strip(p, fn, [(zf - R - .02, .47), (za + R + .02, .47)], .055, 'plastic', .004, .1)
        # Arches in dark plastic, a tube to step on.
        for a in (za, zf): strip(p, fn, [(a + math.cos(t) * (R + .022), c['r'] + .008 + math.sin(t) * (R + .022)) for t in [math.radians(q) for q in range(-4, 186, 10)]], .050, 'plastic', .006, .2)
        p.loft([[(s * (.90 + x), .385 + y, z) for x, y in ((-.06, -.02), (.055, -.02), (.065, 0), (.055, .022), (-.06, .022))] for z in (zf - R - .06, za + R + .06)], 'plastic', smooth=30); [p.rod((s * .70, .43, z), (s * .87, .385, z), .02, 'black') for z in (zf - R - .3, za + R + .3)]
        strip(p, fn, [(nose - .52, .90), (nose - .53, .80)], .006); strip(p, lambda x, z: skin.top(x, z), [(s * .80, 1.27 + d), (s * .81, 1.6 + d), (s * .80, 1.92 + d)], .007)
        # Rails on the roof.
        if suv: p.wire([(s * .585, 1.715, .0 + d), (s * .585, 1.768, -.10 + d), (s * .585, 1.782, -.6), (s * .575, 1.768, -1.38), (s * .565, 1.70, -1.52)], .014, 'alloy', sides=6)
    q = skin_path(lambda x, z: skin.top(x, z), [(-.70, 1.255 + d), (-.4, 1.315 + d), (0, 1.335 + d), (.4, 1.315 + d), (.70, 1.255 + d)], .08); p.ribbon(q[0], q[1], .055, 'black', .003)
    wipers(p, skin, 1.24 + d, (.54, -.06), .58); mirrors(p, .855, 1.245, .72 + d, (.21, .175, .11), 'chrome' if suv else 'Paint')
    rr = lambda x, y: skin.front(x, y, -1)
    if suv:
        strip(p, rr, [(-.70, .70), (0, .70), (.70, .70)], .007); strip(p, rr, [(-.72, .70), (-.74, .95)], .006); strip(p, rr, [(.72, .70), (.74, .95)], .006); p.box((0, 1.738, -1.80), (1.04, .035, .20), 'Paint', bevel=.012, rot=-10)
    else:
        for x in (-.70, .70): strip(p, rr, [(x, 1.10), (x, .66)], .008)
        strip(p, rr, [(-.70, .66), (.70, .66)], .008); p.box((0, .985, -2.67), (.26, .075, .02), 'plastic', bevel=.012); strip(p, rr, [(-.62, .90), (.62, .90)], .012, 'plastic', .001)
        p.loft([[(x, .515 + y, -2.675 + e + (abs(x) / .93) ** 4 * .10) for y, e in ((-.075, .06), (-.065, -.095), (.055, -.105), (.075, -.09), (.075, .06))] for x in (-.93, -.86, -.6, -.3, 0, .3, .6, .86, .93)], 'chrome', smooth=35); p.box((0, .593, -2.735), (1.2, .006, .09), 'plastic')
    p.lathe([(.032, -.1), (.032, .07), (.026, .07), (.026, .0)], 'steel', axis='z', at=(.55, .39 if not suv else .43, (-1.98 if suv else -2.70)), sides=14, cap=False)
    # Frame and axles below.
    for s in (-1, 1): p.box((s * .42, .37, (za + zf) / 2), (.08, .12, zf - za + .6), 'black')
    p.rod((-.72, .385, za), (.72, .385, za), .055, 'black', sides=8); p.lathe([(.001, -.12), (.12, -.06), (.12, .06), (.001, .12)], 'black', at=(0, .385, za), sides=10)
    # Inside.
    back_ = -2.0 if suv else -.88; p.box((0, .52, (1.0 + d + back_) / 2), (1.56, .04, 1.0 + d - back_), 'fabric'); p.box((0, .60, .1 + d), (.28, .20, 1.3), 'greyplastic', bevel=.03); cardoor(p, .815, .54, 1.165, max(back_, -.95), .92 + d)
    p.box((0, 1.075, .93 + d), (1.54, .24, .50), 'greyplastic', bevel=.05, top=(1, .55), shift=(0, .09)); p.box((0, 1.03, .70 + d), (.30, .24, .10), 'gloss', bevel=.02); steering(p, (.39, 1.085, .53 + d), .19)
    hips = .80; [seat(p, s * .39, hips, .10 + d, .52) for s in (-1, 1)]; bench(p, 1.42, hips + .03, -.52 + d - (.10 if suv else 0)); p.box((0, 1.60, .52 + d), (.24, .07, .03), 'black', bevel=.012)
    if suv: bench(p, 1.20, hips + .02, -1.42, heads=2); [p.box((s * .79, .90, -1.42), (.05, .52, .72), 'greyplastic') for s in (-1, 1)]; p.box((0, .98, -1.72), (1.40, .03, .24), 'greyplastic')
    if LABELS:
        z = skin.front(0, .63, 1)[0][2] + .012; p.box((0, .645, z), (.352, .162, .012), 'black', bevel=.003); decal(p, 'plate', (0, .645, z + .0065), (-1, 0, 0), (0, 1, 0), .34, .15, lift=0, way=(0, 0, -1))
        y = .80 if suv else .515; z = skin.front(0, y, -1)[0][2] - .010; p.box((0, y, z), (.352, .162, .012), 'black', bevel=.003); decal(p, 'plate', (0, y, z - .0065), (1, 0, 0), (0, 1, 0), .34, .15, lift=0, way=(0, 0, 1))
    return [p] + fourwheels(c, w=.255, rim=.635, spokes=6, twin=suv, hub=.19, nuts=6)

# --- Small vehicles
def shell(p, rows, kind, t=.010, lining=None, smooth=50, away=(0, 0, 0), hole=None):
    """Sheet metal with two sides: rows of points, all of one length. `away`: the point its outside looks away from."""
    n = len(rows[0]); v = [q for r in rows for q in r]; f = [(a * n + i, a * n + i + 1, (a + 1) * n + i + 1, (a + 1) * n + i) for a in range(len(rows) - 1) for i in range(n - 1)]
    o = p.add(v, f, kind, fix=True, smooth=smooth); me = o.data; me.update(); c = B(away)
    if sum((q.normal.dot(q.center - c)) * q.area for q in me.polygons) < 0: me.flip_normals()
    if hole: sh = Sheet(p, o); bmesh.ops.delete(sh.bm, geom=sh.cut(*hole), context='FACES'); sh.bm.to_mesh(me); sh.bm.free(); me.update()
    nor = [Vector(q.normal) for q in me.vertices]; bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); inner = bpy.data.meshes.new('m')
    rim = bmesh.new(); new = {}
    for e in bm.edges:
        if len(e.link_faces) == 1:
            l = e.link_loops[0]; a, b = l.vert.index, l.link_loop_next.vert.index; P = [me.vertices[a].co, me.vertices[b].co, me.vertices[b].co - nor[b] * t, me.vertices[a].co - nor[a] * t]; rim.faces.new([rim.verts.new(q) for q in P][::-1])
    bmesh.ops.remove_doubles(rim, verts=rim.verts, dist=1e-6); m2 = bpy.data.meshes.new('m'); rim.to_mesh(m2); rim.free(); p.mesh(m2, lining or kind, smooth)
    for q in bm.verts: q.co -= nor[q.index] * t
    bmesh.ops.reverse_faces(bm, faces=bm.faces); bm.to_mesh(inner); bm.free(); p.mesh(inner, lining or kind, smooth); return o
def half(rows): return [r + [(-x, y, z) for x, y, z in r[-2::-1]] for r in rows]

def tuktuk():
    """Three wheels, a bench under a canopy. The front wheel turns with the handlebar."""
    b = Part('Body'); rw = .262; zf, zr = 1.115, -.86; H = (0, .98, .66); f = Part('Fork', H); ax = (0, rw, zf)
    # Floor, frame and side sills.
    b.box((0, .335, -.40), (1.14, .03, 1.94), 'steel'); b.box((0, .335, .70), (.98, .03, .34), 'steel', top=(1, 1)); [b.box((s * .55, .40, zr), (.10, .10, .62), 'black') for s in (-1, 1)]; b.box((0, .354, .33), (.96, .006, .60), 'greyplastic'); b.box((0, .354, -.42), (1.2, .006, .46), 'planks')
    for s in (-1, 1):
        b.box((s * .35, .29, -.15), (.06, .07, 2.2), 'black'); b.box((s * .575, .325, .16), (.035, .085, .86), 'Paint', bevel=.01); b.box((s * .595, .325, .16), (.008, .02, .84), 'chrome')
    # The nose: one sheet round the driver's feet, with a windscreen in a frame.
    out = [(.525, .50), (.545, .68), (.525, .82), (.44, .915), (.28, .965), (.12, .985), (0, .990)]; rows = []
    for y, k, back in ((.33, .93, .055), (.44, .97, .02), (.56, 1.0, .0), (.72, 1.0, .015), (.88, .985, .045), (1.0, .97, .085), (1.05, .955, .115)):
        rows.append([(x * k, y, z - back) for x, z in out])
    nose = shell(b, half(rows), 'Paint', .012, 'green', away=(0, .7, .3), hole=('front', [(-.115, .2), (-.115, .54), (-.07, .60), (.07, .60), (.115, .54), (.115, .2)], False)); skin = Skin(nose)
    for s in (-1, 1): b.rod((s * .50, 1.045, .40), (s * .52, 1.045, .60), .012, 'chrome', sides=8)
    b.wire([(s_ * x, y, z) for s_, x, y, z in [(1, .50, .34, .445), (1, .513, 1.02, .425)]], .012, 'chrome'); b.wire([(-.50, .34, .445), (-.513, 1.02, .425)], .012, 'chrome')
    q = skin_path(lambda x, y: skin.front(x, y), [(-.50, .70), (0, .70), (.50, .70)], .06); b.ribbon(q[0], q[1], .018, 'chrome', .008); q = skin_path(lambda x, y: skin.front(x, y), [(-.51, .945), (0, .945), (.51, .945)], .06); b.ribbon(q[0], q[1], .055, 'yellow', .009); b.ribbon(q[0], q[1], .010, 'chrome', .013)
    lo, hi = [(-.505, 1.045, .725), (-.26, 1.05, .835), (0, 1.052, .865), (.26, 1.05, .835), (.505, 1.045, .725)], [(-.50, 1.585, .615), (-.26, 1.60, .705), (0, 1.605, .730), (.26, 1.60, .705), (.50, 1.585, .615)]
    b.add(lo + hi, [(i, i + 1, i + 6, i + 5) for i in range(4)], 'Glass', fix=False, smooth=60); b.wire(lo + hi[::-1], .022, 'Paint', closed=True, sides=6); b.wire([tuple(Vector(q) + Vector((0, .0, .018))) for q in lo], .008, 'chrome', sides=5)
    for x, y, z, X, Y, Z in ((.10, 1.07, .87, -.14, 1.38, .80),): b.rod((x, y, z), (X, Y, Z), .006, 'black', sides=5); b.rod((X + .03, Y - .20, Z + .05), (X - .03, Y + .12, Z - .02), .007, 'black', sides=5)
    for s in (-1, 1):
        roundlamp(b, (s * .300, .815, .955), .082, 'chrome', .10); h = skin.front(s * .44, .815); z = h[0][2] if h else .87; b.lathe([(.034, -.02), (.034, .016)], 'chrome', axis='z', at=(s * .445, .815, z), sides=16, cap=False); b.lathe([(.031, .012), (.02, .026), (.001, .030)], 'amber', axis='z', at=(s * .445, .815, z), sides=16, cap=False)
        bend(b, [(s * .50, 1.10, .72), (s * .60, 1.18, .74), (s * .64, 1.27, .74)], .007, 'chrome', sides=6, steps=3); b.box((s * .65, 1.34, .735), (.11, .16, .02), 'chrome', bevel=.008); b.box((s * .65, 1.34, .723), (.095, .145, .003), 'mirrorglass')
    b.box((0, .77, .80), (.80, .20, .14), 'green', bevel=.03); b.box((0, .52, .80), (.72, .03, .26), 'steel', rot=-24); b.lathe([(.05, 0), (.05, .02), (.001, .021)], 'black', axis='y', at=(-.16, .872, .79), sides=16); b.lathe([(.04, 0), (.04, .02), (.001, .021)], 'cream', axis='y', at=(-.02, .872, .79), sides=16)
    # The driver's seat over the engine.
    b.box((0, .47, .02), (.62, .24, .40), 'green', bevel=.02); b.box((0, .355 + .06, .23), (.50, .10, .05), 'black'); b.box((0, .635, .06), (.60, .10, .42), 'crimson', bevel=.035); b.box((0, .655, .06), (.18, .09, .43), 'cream', bevel=.03)
    b.box((0, .86, -.20), (.56, .32, .075), 'crimson', bevel=.03, rot=6); b.box((0, .865, -.198), (.16, .325, .085), 'cream', bevel=.03, rot=6)
    for s in (-1, 1): b.rod((s * .24, .58, -.16), (s * .24, .98, -.23), .012, 'chrome', sides=8)
    # The tub for the passengers.
    plan = [(.635, -.215), (.655, -.45), (.660, -.80), (.655, -1.12), (.615, -1.30), (.48, -1.385), (.25, -1.41), (0, -1.415)]; rows = []
    for y, k in ((.33, .955), (.42, .985), (.58, 1.0), (.72, 1.01), (.795, 1.03)): rows.append([(x * k, y, -.75 + (z + .75) * (1 + (k - 1) * .8)) for x, z in plan])
    tub = shell(b, half(rows), 'Paint', .014, 'yellow', away=(0, .55, -.6), hole=('side', [(zr + math.cos(a) * .315, .285 + math.sin(a) * .315) for a in [i / 26 * math.tau for i in range(26)]], True, lambda q: abs(q[0]) > .5)); ts = Skin(tub)
    for s in (-1, 1):
        fn = lambda z, y, s=s: ts.side(s, y, z); q = skin_path(fn, [(-.24, .765), (-1.20, .765)], .1); b.ribbon(q[0], q[1], .020, 'yellow', .006); q = skin_path(fn, [(-.24, .54), (-.50, .54)], .1); b.ribbon(q[0], q[1], .010, 'yellow', .005)
        b.wire([(x * s * 1.03, .800, z) for x, z in plan], .014, 'chrome', sides=6); fender_(b, (s * .665, .285, zr), .322, .082, 8, 176, 'chrome')
        # Bright scrolls beside the bench.
        X = s * .675; b.wire([(X, .80, -.60), (X, .97, -.66), (X, 1.0, -.76), (X, 1.0, -1.18), (X * .97, .97, -1.27), (X * .95, .80, -1.31)], .011, 'chrome', sides=6)
        for z in (-.80, -.96, -1.12): b.wire([(X, .895 + math.sin(a) * .072, z + math.cos(a) * .072) for a in [i / 12 * math.tau for i in range(12)]], .006, 'chrome', closed=True, sides=5)
        if LABELS: decal(b, 'oval', (s * .9, .655, -.375), (0, 0, s), (0, 1, 0), .26, .098, ts, (-s, 0, 0), (2, 2), .005); decal(b, 'scroll', (s * .9, .692, -.80), (0, 0, s), (0, 1, 0), .56, .070, ts, (-s, 0, 0), (6, 1), .006)
        b.box((s * .60, .365, -.42), (.10, .02, .44), 'steel', bevel=.004)
    b.box((0, .655, -.93), (1.18, .11, .50), 'green', bevel=.045); b.box((0, .50, -.94), (1.2, .22, .48), 'yellow', bevel=.01)
    for i in range(4): x = (i - 1.5) * .295; soft(b, (x, .975, -1.245), (.285, .53, .10), 'green' if i % 3 else 'yellow', .035, shift=(0, -.05))
    b.wire([(-.62, .80, -1.33), (-.63, 1.20, -1.36), (-.55, 1.255, -1.365), (.55, 1.255, -1.365), (.63, 1.20, -1.36), (.62, .80, -1.33)], .013, 'chrome', sides=7)
    # Tail: lamps, plate, bumper, luggage rail.
    for s in (-1, 1):
        for y, k, rr in ((.70, 'tail', .042), (.60, 'amber', .034)):
            h = ts.front(s * .47, y, -1); z = h[0][2] if h else -1.38; b.lathe([(rr * 1.15, .02), (rr * 1.15, -.018)], 'chrome', axis='z', at=(s * .47, y, z), sides=16, cap=False); b.lathe([(rr, -.014), (rr * .7, -.028), (.001, -.033)], k, axis='z', at=(s * .47, y, z), sides=16, cap=False)
    bend(b, [(-.56, .40, -1.36), (-.42, .40, -1.47), (0, .40, -1.50), (.42, .40, -1.47), (.56, .40, -1.36)], .022, 'chrome', sides=8, steps=3); b.box((0, .63, -1.432), (.35, .16, .012), 'black', bevel=.003)
    if LABELS: decal(b, 'plate', (0, .63, -1.4395), (1, 0, 0), (0, 1, 0), .33, .145, lift=0, way=(0, 0, 1))
    # The canopy on its tubes.
    rows = []; arch = lambda z, w, e, c_, drop: [(math.sin(a) * w, e + (c_ - e) * math.cos(a) ** .8, z) for a in [math.radians(q) for q in (90, 80, 66, 50, 33, 16, 0)]]
    for z, w, e, c_ in ((.99, .52, 1.575, 1.690), (.90, .575, 1.600, 1.745), (.62, .650, 1.625, 1.800), (.10, .690, 1.640, 1.835), (-.50, .700, 1.645, 1.845), (-1.05, .690, 1.640, 1.830), (-1.36, .665, 1.620, 1.790), (-1.47, .640, 1.595, 1.745)):
        a = arch(z, w, e, c_, 0); rows.append([(a[0][0] + .004, a[0][1] - .085, z), (a[0][0] + .008, a[0][1] - .03, z)] + a)
    roof = shell(b, half(rows), 'tuktuk', .012, 'cream', away=(0, .5, -.25)); rs = Skin(roof)
    for r_, k in ((rows, 0),):
        for s in (-1, 1): b.wire([(s * (q[0][0] + .006), q[0][1] - .002, q[0][2]) for q in r_], .009, 'yellow', sides=5); b.wire([(s * (q[2][0] - .03), q[2][1] - .01, q[2][2]) for q in r_[1:-1]], .014, 'chrome', sides=6)
        for e in (0, -1): full = half([r_[e]])[0]; b.wire(full, .009, 'yellow', sides=5)
    for i in (2, 3, 4, 5): full = half([rows[i][2:]])[0]; b.wire([(x * .97, y - .022, z) for x, y, z in full], .010, 'chrome', sides=5)
    for s in (-1, 1):
        bend(b, [(s * .505, 1.05, .70), (s * .515, 1.35, .635), (s * .59, 1.62, .55)], .016, 'chrome', sides=8, steps=3); b.rod((s * .625, .34, -.205), (s * .655, 1.63, -.205), .016, 'chrome', sides=8); b.rod((s * .625, .80, -1.33), (s * .635, 1.61, -1.33), .015, 'chrome', sides=8)
        b.rod((s * .640, 1.0, -.205), (s * .56, 1.0, -.205), .010, 'chrome', sides=6)
        if LABELS: decal(b, 'roof', (s * .58, 1.690, -.45), (0, 0, s), (-s * .75, .66, 0), 1.05, .20, rs, tuple(Vector((-s * .66, -.75, 0)).normalized()), (4, 8), .008)
    # A lit sign in front, coloured lamps under the roof.
    b.box((0, 1.835, .78), (.44, .135, .07), 'chrome', bevel=.012); [b.box((s * .15, 1.76, .78), (.03, .05, .05), 'chrome') for s in (-1, 1)]
    if LABELS: decal(b, 'taxi', (0, 1.835, .8165), (-1, 0, 0), (0, 1, 0), .40, .115, lift=0, way=(0, 0, -1)); decal(b, 'taxi', (0, 1.835, .7435), (1, 0, 0), (0, 1, 0), .40, .115, lift=0, way=(0, 0, 1))
    for i, k in enumerate(('sirenred', 'amber', 'sirenblue', 'amber', 'sirenred')): x = (i - 2) * .20; b.lathe([(.001, .035), (.03, .03), (.045, 0), (.045, -.012)], 'chrome', axis='z', at=(x, 1.60 - abs(i - 2) * .012, .52), sides=14, cap=False); b.lathe([(.042, -.010), (.03, -.022), (.001, -.027)], k, axis='z', at=(x, 1.60 - abs(i - 2) * .012, .52), sides=14, cap=False)
    # Under the floor.
    b.box((0, .27, .0), (.40, .20, .50), 'black', bevel=.03); b.rod((-.60, rw, zr), (.60, rw, zr), .032, 'black', sides=8); b.lathe([(.001, -.10), (.09, -.05), (.09, .05), (.001, .10)], 'black', at=(0, rw, zr), sides=12); b.lathe([(.04, -.30), (.055, -.27), (.055, .2), (.03, .24)], 'steel', axis='z', at=(-.30, .23, -.95), sides=12); b.rod((-.30, .23, -1.2), (-.30, .23, -1.46), .018, 'steel', sides=10)
    for s in (-1, 1): b.box((s * .42, .29, zr), (.05, .035, .86), 'steel')
    # Fork, mudguard, handlebar.
    for s in (-1, 1): bend(f, [(s * .095, rw, zf), (s * .10, .42, zf - .045), (s * .085, .60, .955), (s * .03, .68, .86)], .021, 'black', sides=8, steps=3); shock(f, (s * .125, .55, .985), (s * .125, .30, zf - .03), .026, 'chrome')
    f.rod((0, .66, .88), (0, 1.03, .635), .022, 'chrome', sides=10); fender_(f, ax, rw + .045, .085, 14, 176, 'Paint'); f.rod((-.12, rw, zf), (.12, rw, zf), .014, 'steel', sides=8)
    bend(f, [(-.33, 1.075, .515), (-.20, 1.085, .575), (-.07, 1.045, .625), (.07, 1.045, .625), (.20, 1.085, .575), (.33, 1.075, .515)], .0125, 'chrome', sides=8, steps=4)
    for s in (-1, 1): f.rod((s * .235, 1.083, .560), (s * .345, 1.074, .508), .019, 'rubber', sides=10); f.rod((s * .20, 1.073, .60), (s * .32, 1.066, .565), .006, 'alloy', sides=6)
    f.box((0, 1.055, .62), (.13, .05, .07), 'black', bevel=.012)
    w = lambda name, x, z: tukwheel(name, x, rw, z); a = w('Wheel_F', 0, zf)
    return [b, f, a, Twin(a, 'Wheel_RL', (-.60, rw, zr), False), Twin(a, 'Wheel_RR', (.60, rw, zr))]
def bikeplate(p, y, z, tilt=20):
    """Leans back with the mudguard: its top is further forward."""
    a = math.radians(tilt); s, c = math.sin(a), math.cos(a); p.box((0, y, z), (.232, .112, .006), 'black', rot=tilt, bevel=.002); p.box((0, y + .075 * c, z + .075 * s + .008), (.10, .15, .012), 'black', rot=tilt, bevel=.004)
    if LABELS: decal(p, 'plate', (0, y + s * .0045, z - c * .0045), (1, 0, 0), (0, c, s), .224, .104, lift=0, way=(0, -s, c))
def tubes(p, ax, d, up, gap, lower):
    """The fork below its yoke."""
    for s in (-1, 1):
        o = Vector((s * gap, 0, 0)); a = Vector(ax) + o; b = a - d * up; m = a - d * up * .60; p.rod(tuple(b), tuple(a), .0145, 'chrome', sides=12); p.rod(tuple(m), tuple(a + d * .015), .0205, lower, sides=12); p.rod(tuple(m), tuple(m - d * .018), .023, 'black', sides=12)
    q = Vector(ax) - d * (up - .01); p.box(tuple(q), (gap * 2 + .05, .028, .05), 'black', bevel=.008, rot=-math.degrees(math.atan2(d[2], -d[1]))); p.rod((-gap, ax[1], ax[2]), (gap, ax[1], ax[2]), .009, 'steel', sides=8)
def spring(p, a, b, r=.024, kind='alloy', n=6):
    p.rod(a, b, .010, 'chrome', sides=8); p.rod(a, lerp(a, b, .45), .017, 'black', sides=10); a_, b_ = Vector(lerp(a, b, .08)), Vector(lerp(a, b, .88)); d = b_ - a_; u = d.normalized(); v = u.orthogonal().normalized(); w = u.cross(v)
    p.wire([tuple(a_ + d * (i / (n * 9)) + (v * math.cos(i / 9 * math.tau) + w * math.sin(i / 9 * math.tau)) * r) for i in range(n * 9 + 1)], .0046, kind, sides=4)
def castwheel(name, z, r, w, spokes=5, disc=1, drum=0):
    """Black cast wheel of a small motorcycle."""
    p = Part(name, (0, r, z)); at = (0, r, z); h = w / 2; rr = r - w * .72
    p.lathe([(rr, -h * .62)] + [(r - h * .95 + math.cos(a) * h * .95, math.sin(a) * h) for a in [math.radians(d) for d in range(-96, 97, 24)]] + [(rr, h * .62)], 'rubber', at=at, sides=36, cap=False, smooth=60)
    p.lathe([(rr + .008, -h * .66), (rr - .006, -h * .62), (rr - .018, -h * .30), (rr - .018, h * .30), (rr - .006, h * .62), (rr + .008, h * .66)], 'plastic', at=at, sides=36, cap=False, smooth=40); p.lathe([(.001, -.055), (.028, -.055), (.032, -.035), (.030, .035), (.028, .055), (.001, .055)], 'plastic', at=at, sides=14)
    for i in range(spokes):
        for e in (-1, 1):
            a = i / spokes * math.tau + .3; f = lambda q, o: (r + math.sin(a) * q + math.cos(a) * o, z + math.cos(a) * q - math.sin(a) * o); t = .0065
            ring = lambda q, o, x: [(-x, *f(q, o - t)), (x, *f(q, o - t)), (x, *f(q, o + t)), (-x, *f(q, o + t))]; p.loft([ring(.024, e * .012, .016), ring(rr * .6, e * .026, .011), ring(rr - .012, e * .050, .011)], 'plastic', smooth=30)
    if disc:
        x = disc * .062; p.lathe([(.06, x - .002), (.110, x - .002), (.110, x + .002), (.06, x + .002), (.06, x - .002)], 'alloy', at=at, sides=28, cap=False, smooth=20)
        for i in range(4): a = i / 4 * math.tau; p.rod((x * .8, r + math.sin(a) * .025, z + math.cos(a) * .025), (x, r + math.sin(a) * .068, z + math.cos(a) * .068), .007, 'black', sides=5)
    if drum: p.lathe([(.001, drum * .02), (.075, .02 * drum), (.075, .05 * drum), (.06, .06 * drum), (.001, .06 * drum)], 'alloy', at=at, sides=22)
    return p
def slab(p, side, x, kind, t=.02, taper=.75, smooth=40):
    """A panel cut out along an outline (z, y), standing at both sides at x (z -> x), bulging outwards."""
    for s in (-1, 1):
        k = inset(side, t * .7); a = [(s * (x(z, y) - t), y, z) for z, y in side]; b = [(s * x(z, y), y, z) for z, y in side]; c = [(s * (x(z, y) + t * .45), y, z) for z, y in k]; p.loft([a, b, c], kind, smooth=smooth)

def winbike():
    """The step-through of 125 cc that waits at the mouth of every soi."""
    b = Part('Body'); rf, rr = .283, .288; zf, zr = .640, -.600; H = (0, .800, .395); f = Part('Fork', H); ax = (0, rf, zf); D = (Vector(ax) - Vector(H)).normalized()
    # A single cylinder lying forward.
    b.box((0, .315, -.045), (.20, .17, .27), 'greyplastic', bevel=.05); [b.lathe([(.001, s * .128), (.070, s * .128), (.082, s * .114), (.086, s * .07)], k, at=(0, .315, z), sides=22, smooth=50) for s, z, k in ((-1, -.01, 'alloy'), (1, -.03, 'greyplastic'), (-1, -.13, 'greyplastic'))]
    fins(b, (0, .335, .075), (0, .352, .195), .068, 7, 'greyplastic', 18); b.box((0, .355, .235), (.125, .105, .075), 'alloy', bevel=.02); b.rod((0, .41, .20), (0, .47, .08), .018, 'black', sides=10); b.box((0, .50, .03), (.09, .08, .12), 'black', bevel=.015)
    pipe(b, [(.0, .305, .24), (.035, .235, .275), (.085, .200, .20), (.115, .205, .0), (.125, .235, -.20)], .0135, 'steel'); silencer(b, (.125, .235, -.20), (.150, .345, -.80), .043, .018); b.loft([[(.150 + x, y0 + y, z) for x, y in ((.018, -.030), (.030, -.012), (.030, .014), (.018, .032), (.012, .0))] for y0, z in ((.262, -.30), (.318, -.62))], 'chrome', smooth=40)
    # Frame, swinging arm, chain case, shocks.
    pipe(b, [(0, .79, .385), (0, .64, .30), (0, .50, .10), (0, .47, -.10), (0, .56, -.30), (0, .68, -.62)], .026, 'black')
    for s in (-1, 1): b.rod((s * .075, .315, -.16), (s * .095, rr, zr), .016, 'black', sides=10); spring(b, (s * .108, .610, -.50), (s * .108, .305, zr + .02)); b.rod((s * .075, rr, zr), (s * .118, rr, zr), .013, 'chrome', sides=8)
    b.loft([[(-.078 + x, y0 + k * y, z) for x, y in ((-.018, -.05), (.012, -.05), (.012, .05), (-.018, .05))] for y0, z, k in ((.315, -.02, .6), (.315, -.14, .85), (.292, -.52, 1.0), (.288, -.64, .8), (.288, -.68, .4))], 'black', smooth=40)
    # The leg shield: a prow that runs back into wings before the knees.
    rows = []
    for y, zc, w, back in ((.875, .465, .058, .05), (.82, .508, .105, .10), (.74, .545, .142, .16), (.655, .555, .160, .20), (.605, .520, .168, .185), (.555, .445, .176, .16), (.46, .378, .180, .165), (.35, .335, .162, .155), (.275, .305, .118, .12)):
        rows.append([(x * w, y, zc - back * q) for x, q in ((1, 1.0), (.985, .72), (.86, .36), (.55, .10), (.25, .015), (0, 0))])
    front = shell(b, half(rows), 'Paint', .008, 'black', away=(0, .6, 0), smooth=60); fs = Skin(front)
    slab(b, [(.33, .72), (.36, .60), (.34, .47), (.26, .36), (.19, .355), (.15, .42), (.20, .52), (.25, .64)], lambda z, y: .115 + (.35 - z) * .22, 'black', .012)
    hull(b, [(.02, .545, .055, .05, .05), (.10, .53, .070, .055, .06), (.20, .575, .072, .055, .07), (.30, .66, .070, .055, .07), (.37, .775, .055, .05, .07), (.40, .84, .035, .03, .04)], 'black', n=18, power=2.6)
    # Side panels rise towards the tail.
    q = [(.24, .475), (.16, .560), (.02, .640), (-.18, .690), (-.40, .728), (-.62, .765), (-.80, .800), (-.845, .795), (-.80, .740), (-.62, .665), (-.44, .590), (-.26, .490), (-.12, .435), (.08, .420)]; w_ = lambda z, y: .100 + .035 * math.exp(-((z + .25) / .25) ** 2) - max(0, -z - .45) * .10
    n0 = len(b.objects); slab(b, q, w_, 'Paint', .022); side = Skin(*b.objects[n0:]); slab(b, [(-.06, .455), (-.20, .52), (-.38, .60), (-.44, .60), (-.36, .52), (-.24, .42), (-.12, .40)], lambda z, y: w_(z, y) - .012, 'black', .014)
    b.box((0, .60, -.17), (.17, .15, .42), 'black', bevel=.03); b.loft([[(x * k, y0 + y, z) for x, y in ((-.095, .02), (.095, .02), (.085, -.055), (-.085, -.055))] for y0, z, k in ((.70, -.30, 1), (.745, -.60, .85), (.785, -.80, .5))], 'black', smooth=30)
    if LABELS:
        for s in (-1, 1): decal(b, 'stripe', (s * .5, .652, -.36), (0, -s * .22, s * .97), (0, .97, .22), .52, .066, side, (-s, 0, 0), (10, 4), .004)
    # One long flat seat for two.
    hull(b, [(-.735, .845, .070, .022, .030), (-.70, .842, .105, .034, .035), (-.52, .820, .122, .036, .04), (-.34, .795, .128, .034, .045), (-.27, .778, .128, .024, .045), (-.12, .755, .118, .026, .045), (.02, .735, .085, .024, .045), (.085, .715, .050, .012, .025)], 'black', n=24, power=3)
    b.wire([(-.095, .775, -.58), (-.125, .815, -.68), (-.115, .850, -.80), (-.06, .862, -.850), (.06, .862, -.850), (.115, .850, -.80), (.125, .815, -.68), (.095, .775, -.58)], .010, 'alloy', sides=8)
    b.box((0, .785, -.835), (.150, .070, .055), 'tail', bevel=.018); [b.box((s * .092, .772, -.810), (.05, .042, .06), 'amber', bevel=.012, rot=s * 18, axis='y') for s in (-1, 1)]
    fender_(b, (0, rr, zr), rr + .030, .064, 38, 172, 'black'); bikeplate(b, .640, -.905, 18)
    # Rests for four feet, pedal, stand.
    b.rod((-.215, .262, .045), (.215, .262, .045), .009, 'black', sides=8); [b.rod((s * .125, .262, .045), (s * .225, .262, .045), .0155, 'rubber', sides=10) for s in (-1, 1)]; [(b.rod((s * .10, .40, -.27), (s * .155, .315, -.315), .010, 'black', sides=8), b.rod((s * .14, .315, -.315), (s * .235, .315, -.315), .013, 'rubber', sides=10)) for s in (-1, 1)]; stand(b, .0, -.09)
    b.wire([(-.12, .27, .06), (-.14, .255, .13), (-.15, .27, .18)], .006, 'steel', sides=6); b.wire([(.12, .25, .0), (.13, .235, .09), (.15, .25, .13)], .006, 'steel', sides=6)
    # Fork, mudguard, cowl round the handlebar with the lamp.
    tubes(f, ax, D, .34, .074, 'alloy'); rows = []
    for i in range(15):
        a = math.radians(18 + (165 - 18) * i / 14); k = .070 * (.70 + .30 * math.sin(math.pi * min(1, i / 14 * 1.3))); u = rf + .034; rows.append([(x * k, rf + math.sin(a) * (u + e), zf + math.cos(a) * (u + e)) for x, e in ((-1, -.060), (-.95, -.022), (-.6, .002), (0, .012), (.6, .002), (.95, -.022), (1, -.060))])
    shell(f, rows, 'Paint', .005, away=ax, smooth=60)
    hull(f, [(.305, .960, .050, .030, .03), (.345, .965, .110, .048, .05), (.41, .955, .125, .055, .07), (.475, .935, .110, .055, .07), (.525, .915, .070, .040, .05), (.540, .910, .030, .02, .025)], 'Paint', n=24, power=2.3); cs = Skin(f.objects[-1]); pts = []
    for y, w in ((.972, .055), (.945, .086), (.912, .080), (.882, .045)): pts.append([(x * w, y) for x in (-1, -.6, 0, .6, 1)])
    v = []; [v.append(tuple(Vector(h[0]) + Vector(h[1]) * .011)) for row in pts for x, y in row for h in (cs.front(x, y) or ((x, y, .48), (0, 0, 1)),)]; f.add(v, [(j * 5 + i, j * 5 + i + 1, (j + 1) * 5 + i + 1, (j + 1) * 5 + i) for j in range(3) for i in range(4)], 'head', smooth=60)
    o = f.objects[-1]; sum(q.normal.dot(B((0, 0, 1))) for q in o.data.polygons) < 0 and o.data.flip_normals()
    f.box((0, 1.012, .375), (.135, .012, .075), 'gloss', bevel=.004, rot=-28); f.rod((0, .80, .39), (0, .95, .375), .022, 'black', sides=10)
    bars(f, [(0, .975, .352), (.10, .978, .345), (.20, 1.000, .305), (.325, .992, .245)], .011)
    for s in (-1, 1):
        bend(f, [(s * .165, 1.0, .325), (s * .185, 1.09, .335), (s * .245, 1.175, .325)], .0055, 'black', sides=6, steps=3); f.lathe([(.001, .020), (.040, .014), (.050, 0), (.050, -.006)], 'black', axis='z', at=(s * .265, 1.195, .322), sides=18, squash=.75, smooth=60); f.lathe([(.045, -.0068), (.001, -.0068)], 'mirrorglass', axis='z', at=(s * .265, 1.195, .322), sides=18, squash=.75, cap=False)
        h = fs.front(s * .098, .745); h and b.box((s * .098, .745, h[0][2] - .006), (.066, .040, .03), 'amber', bevel=.012, rot=s * 45, axis='y')
    f.box((.072, rf + .06, zf - .085), (.045, .07, .045), 'black', bevel=.008, rot=-25)
    q = skin_path(lambda x, y: fs.front(x, y), [(0, .845), (0, .74), (0, .66)], .04); b.ribbon(q[0], q[1], .040, 'plastic', .004)
    a = bikewheel('Wheel_F', zf, rf, .072, 'wire'); a.lathe([(.055, .060), (.105, .060), (.105, .064), (.055, .064), (.055, .060)], 'alloy', at=ax, sides=30, cap=False, smooth=20); [a.rod((.05, rf + math.sin(q) * .025, zf + math.cos(q) * .025), (.061, rf + math.sin(q) * .062, zf + math.cos(q) * .062), .007, 'black', sides=5) for q in [i / 4 * math.tau for i in range(4)]]
    return [b, f, a, bikewheel('Wheel_R', zr, rr, .085, 'wire', (), 1, -1)]

def deliverybike():
    """An automatic scooter with the box of a courier."""
    b = Part('Body'); rf, rr = .262, .262; zf, zr = .665, -.620; H = (0, .800, .435); f = Part('Fork', H); ax = (0, rf, zf); D = (Vector(ax) - Vector(H)).normalized()
    # Apron: sharp in the middle, wings at the sides, two lamps low in it.
    rows = []
    for y, zc, w, back in ((.955, .470, .050, .05), (.90, .520, .115, .12), (.81, .568, .175, .18), (.71, .588, .208, .215), (.635, .580, .218, .225), (.585, .545, .220, .21), (.53, .470, .220, .175), (.43, .410, .205, .165), (.33, .375, .175, .140), (.27, .360, .140, .11)):
        rows.append([(x * w, y, zc - back * q) for x, q in ((1, 1.0), (.97, .70), (.82, .36), (.52, .12), (.22, .02), (0, 0))])
    apron = shell(b, half(rows), 'Paint', .008, 'plastic', away=(0, .6, 0), smooth=60); sh = Sheet(b, apron); line = [(.018, .700), (.026, .765), (.095, .812), (.170, .845), (.176, .790), (.120, .728)]
    sh.color(sh.cut('front', line), 'gloss'); sh.color(sh.cut('front', inset(line, .012)), 'head'); sh.color(sh.cut('front', [(-.045, .20), (-.045, .655), (.045, .655), (.045, .20)], False), 'plastic'); sh.bm.to_mesh(apron.data); sh.bm.free(); fs = Skin(apron); fr = lambda x, y: fs.front(x, y)
    for s in (-1, 1):
        q = skin_path(fr, [(s * .045, .680), (s * .125, .700), (s * .188, .775)], .03); b.ribbon(q[0], q[1], .010, 'drl', .005); q = skin_path(fr, [(s * .135, .640), (s * .195, .690)], .03); b.ribbon(q[0], q[1], .024, 'amber', .005)
    b.loft([[(x * w, y + .0, z) for x in (-1, -.5, .5, 1)] + [(x * w * .9, y - .03, z - .03) for x in (1, -1)] for y, z, w in ((.93, .415, .09), (.84, .375, .16), (.68, .345, .19), (.50, .325, .195), (.36, .30, .19))], 'plastic', smooth=40)
    # Floor with a low tunnel, the body below the seat.
    b.box((0, .285, .13), (.37, .055, .44), 'plastic', bevel=.015); hull(b, [(-.06, .36, .085, .10, .06), (.08, .34, .070, .075, .05), (.22, .345, .066, .085, .05), (.33, .42, .062, .10, .08)], 'plastic', n=16, power=2.8)
    for s in (-1, 1): b.box((s * .195, .292, .13), (.018, .07, .46), 'Paint', bevel=.006)
    q = [(-.04, .33), (-.055, .56), (-.03, .665), (-.20, .700), (-.45, .735), (-.70, .800), (-.86, .845), (-.90, .835), (-.83, .755), (-.66, .640), (-.46, .530), (-.30, .420), (-.18, .33)]; w_ = lambda z, y: .135 + .030 * math.exp(-((z + .28) / .28) ** 2) - max(0, -z - .5) * .16
    slab(b, q, w_, 'Paint', .026); slab(b, [(-.10, .30), (-.10, .40), (-.26, .47), (-.44, .56), (-.52, .56), (-.38, .43), (-.24, .31)], lambda z, y: w_(z, y) - .016, 'plastic', .014); b.box((0, .52, -.25), (.25, .30, .42), 'black', bevel=.03); b.loft([[(x * k, y0 + y, z) for x, y in ((-.115, .03), (.115, .03), (.10, -.06), (-.10, -.06))] for y0, z, k in ((.66, -.30, 1), (.72, -.60, .85), (.80, -.86, .45))], 'black', smooth=30)
    # Engine and gearbox swing with the rear wheel.
    b.loft([[(-.115 + x, y0 + k * y, z) for x, y in ((-.040, -.045), (-.026, -.07), (.026, -.07), (.03, .07), (-.026, .07), (-.040, .045))] for y0, z, k in ((.31, -.10, .7), (.31, -.16, 1.1), (.285, -.42, .9), (.265, -.62, 1.15), (.262, -.70, .7))], 'greyplastic', smooth=40); b.box((0, .33, -.16), (.18, .16, .20), 'steel', bevel=.03); b.box((-.112, .385, -.44), (.055, .075, .24), 'black', bevel=.02, rot=-6)
    b.lathe([(.001, .128), (.065, .128), (.078, .110), (.080, .07)], 'plastic', at=(0, .33, -.16), sides=20, smooth=50); pipe(b, [(.03, .25, -.10), (.09, .21, -.16), (.115, .23, -.32)], .013, 'steel'); silencer(b, (.120, .235, -.34), (.140, .315, -.80), .052, .02, 'black'); b.box((.186, .285, -.60), (.010, .062, .26), 'alloy', bevel=.004, rot=-10)
    spring(b, (-.10, .60, -.52), (-.10, .33, -.66), .026, 'red'); fender_(b, (0, rr, zr), rr + .028, .066, 60, 168, 'black'); bikeplate(b, .625, -.965, 20)
    b.box((0, .800, -.885), (.17, .060, .05), 'tail', bevel=.018); [b.box((s * .085, .775, -.875), (.055, .035, .06), 'amber', bevel=.01, rot=s * 20, axis='y') for s in (-1, 1)]
    # Seat, then the box on its rack.
    hull(b, [(-.60, .845, .090, .02, .03), (-.55, .842, .125, .034, .04), (-.40, .822, .138, .034, .045), (-.30, .792, .140, .026, .045), (-.12, .772, .132, .028, .045), (-.02, .752, .095, .024, .045), (.03, .735, .055, .012, .025)], 'black', n=24, power=3)
    for s in (-1, 1): b.wire([(s * .12, .80, -.52), (s * .15, .865, -.60), (s * .15, .870, -.95)], .010, 'black', sides=8)
    b.box((0, .875, -.735), (.34, .014, .46), 'black', bevel=.004); y0, y1, z0, z1, w = .885, 1.375, -1.00, -.50, .245
    b.box((0, (y0 + y1) / 2, (z0 + z1) / 2), (w * 2, y1 - y0, z1 - z0), 'boxgreen', bevel=.022); b.box((0, y1 - .055, (z0 + z1) / 2), (w * 2 + .014, .012, z1 - z0 + .014), 'black', bevel=.003)
    for s in (-1, 1):
        for z in (z0 + .012, z1 - .012): b.box((s * (w - .010), (y0 + y1) / 2, z), (.034, y1 - y0 - .05, .034), 'black', bevel=.008)
        b.box((s * (w + .002), y0 + .10, (z0 + z1) / 2), (.004, .018, z1 - z0 - .04), 'silver')
    b.box((0, y0 + .10, z0 - .002), (w * 2 - .04, .018, .004), 'silver')
    if LABELS: decal(b, 'logo', (0, 1.17, z0 - .004), (1, 0, 0), (0, 1, 0), .33, .257, lift=0, way=(0, 0, 1)); [decal(b, 'logo', (s * (w + .004), 1.17, (z0 + z1) / 2), (0, 0, s), (0, 1, 0), .33, .257, lift=0, way=(-s, 0, 0)) for s in (-1, 1)]
    stand(b, -.06, -.12)
    # Fork and handlebar cowl.
    tubes(f, ax, D, .34, .076, 'black'); rows = []
    for i in range(14):
        a = math.radians(25 + (165 - 25) * i / 13); k = .074 * (.72 + .28 * math.sin(math.pi * min(1, i / 13 * 1.3))); u = rf + .032; rows.append([(x * k, rf + math.sin(a) * (u + e), zf + math.cos(a) * (u + e)) for x, e in ((-1, -.055), (-.95, -.02), (-.6, .002), (0, .012), (.6, .002), (.95, -.02), (1, -.055))])
    shell(f, rows, 'Paint', .005, away=ax, smooth=60); f.rod((0, .80, .43), (0, .99, .39), .022, 'black', sides=10)
    hull(f, [(.315, 1.005, .05, .025, .025), (.35, 1.010, .110, .035, .04), (.41, 1.005, .125, .040, .05), (.465, .990, .095, .035, .04), (.50, .975, .035, .015, .02)], 'plastic', n=20, power=2.4); f.box((0, 1.048, .385), (.15, .012, .085), 'gloss', bevel=.004, rot=-25); bars(f, [(0, 1.015, .370), (.10, 1.018, .362), (.20, 1.030, .325), (.335, 1.020, .255)], .011)
    for s in (-1, 1): bend(f, [(s * .165, 1.03, .34), (s * .19, 1.12, .35), (s * .255, 1.20, .34)], .0055, 'black', sides=6, steps=3); f.box((s * .285, 1.22, .338), (.125, .075, .025), 'black', bevel=.011); f.box((s * .285, 1.22, .3245), (.108, .060, .003), 'mirrorglass')
    f.box((.072, rf + .06, zf - .085), (.045, .07, .045), 'black', bevel=.008, rot=-25)
    # A phone in its holder.
    f.box((.115, 1.085, .335), (.075, .145, .010), 'black', bevel=.004, rot=-30); f.box((.115, 1.087, .330), (.066, .132, .006), 'screen', rot=-30)
    return [b, f, castwheel('Wheel_F', zf, rf, .088, disc=1), castwheel('Wheel_R', zr, rr, .098, disc=0, drum=1)]
def fender_(p, c, r, w, a0, a1, kind):
    rows = []
    for i in range(17):
        a = math.radians(a0 + (a1 - a0) * i / 16); rows.append([(c[0] + x * w, c[1] + math.sin(a) * (r + d), c[2] + math.cos(a) * (r + d)) for x, d in ((-1, -.045), (-.97, -.012), (-.7, 0), (0, .010), (.7, 0), (.97, -.012), (1, -.045))])
    shell(p, rows, kind, .006, away=c)
def tukwheel(name, x, r, z):
    """A small wheel of pressed steel, the same from both sides."""
    p = Part(name, (x, r, z)); at = (x, r, z); w = .058; rr = r * .56
    p.lathe([(rr, -w * .80), (rr * 1.10, -w), (r * .90, -w * 1.02), (r * .985, -w * .72), (r, 0), (r * .985, w * .72), (r * .90, w * 1.02), (rr * 1.10, w), (rr, w * .80)], 'rubber', at=at, sides=32, cap=False, smooth=50)
    for s in (-1, 1):
        p.lathe([(rr * 1.04, s * w * .82), (rr * .97, s * w * .90), (rr * .90, s * w * .55), (rr * .72, s * w * .30), (rr * .55, s * w * .62), (rr * .36, s * w * .62), (rr * .30, s * w * .62)], 'yellow', at=at, sides=24, cap=False, smooth=45); p.lathe([(rr * .30, s * w * .60), (rr * .27, s * w * .95), (rr * .15, s * w * 1.05), (.001, s * w * 1.06)], 'chrome', at=at, sides=14, cap=False)
        for i in range(4): a = (i + .5) / 4 * math.tau; p.lathe([(.009, s * w * .62), (.009, s * w * .78), (.001, s * w * .80)], 'chrome', at=(x, r + math.sin(a) * rr * .45, z + math.cos(a) * rr * .45), sides=6, cap=False)
        for i in range(8): a = i / 8 * math.tau; p.lathe([(.013, s * w * .36), (.001, s * w * .37)], 'black', at=(x, r + math.sin(a) * rr * .70, z + math.cos(a) * rr * .70), sides=7, cap=False)
    return p

# --- The bus and the train
def prism(p, section, stations, kind, warp=None, nose=None, smooth=35):
    """A long body with one section, given for the right half from the middle of the floor to the middle of the roof. `nose` closes the front with a grid that `warp` can shape."""
    n = len(section); m = 2 * (n - 1); w = warp or (lambda x, y, z: (x, y, z)); ring = lambda k, z, cy=0: [w(x * k, cy + (y - cy) * k, z) for x, y in section] + [w(-x * k, cy + (y - cy) * k, z) for x, y in section[n - 2:0:-1]]
    rings = [ring(1, z) for z in stations]
    if nose: rings += [ring(k, stations[-1], nose) for k in (.985, .86, .66, .44, .22)]
    v = [q for r in rings for q in r]; f = [(a * m + i, a * m + (i + 1) % m, (a + 1) * m + (i + 1) % m, (a + 1) * m + i) for a in range(len(rings) - 1) for i in range(m)]
    for b in ((0, (len(rings) - 1) * m)): f += [(b + i, b + i + 1, b + (m - i - 1) % m, b + (m - i) % m) for i in range(n - 1)]
    return p.add(v, f, kind, smooth=smooth)
def roundbox(z0, z1, y0, y1, r=.05, n=3):
    out = []
    for cz, cy, a0 in ((z1 - r, y0 + r, -90), (z1 - r, y1 - r, 0), (z0 + r, y1 - r, 90), (z0 + r, y0 + r, 180)): out += [(cz + r * math.cos(math.radians(a0 + 90 * i / n)), cy + r * math.sin(math.radians(a0 + 90 * i / n))) for i in range(n + 1)]
    return out

def buswheel(name, x, r, z):
    p = Part(name, (x, r, z)); at = (x, r, z); s = 1 if x > 0 else -1; X = lambda d: s * d; rr = r * .57
    p.lathe([(rr, X(-.12)), (rr * 1.05, X(-.135)), (r * .92, X(-.142)), (r * .99, X(-.11)), (r, X(0)), (r * .99, X(.11)), (r * .92, X(.142)), (rr * 1.10, X(.135)), (rr, X(.125))], 'rubber', at=at, sides=36, cap=False, smooth=50)
    p.lathe([(rr * 1.03, X(.128)), (rr * .98, X(.140)), (rr * .93, X(.10)), (rr * .80, X(.03)), (rr * .56, X(.075)), (rr * .50, X(.085))], 'silver', at=at, sides=30, cap=False, smooth=45); p.lathe([(rr * .50, X(.085)), (rr * .36, X(.09)), (rr * .34, X(.155)), (rr * .24, X(.175)), (.001, X(.178))], 'busred', at=at, sides=20, cap=False, smooth=40)
    for i in range(8): a = i / 8 * math.tau; p.lathe([(.034, X(.052)), (.001, X(.053))], 'black', at=(x, r + math.sin(a) * rr * .70, z + math.cos(a) * rr * .70), sides=10, cap=False); a += .2; p.lathe([(.016, X(.088)), (.014, X(.118)), (.001, X(.120))], 'steel', at=(x, r + math.sin(a) * rr * .43, z + math.cos(a) * rr * .43), sides=6, cap=False)
    return p

def citybus():
    """An ordinary bus without air conditioning: windows down, planks on the floor. The door is on the left, towards the kerb."""
    p = Part('Body'); r = .50; axles = (-2.45, 3.25); zf, zr = 5.72, -5.72
    sec = [(0, .42), (1.18, .42), (1.215, .46), (1.235, .75), (1.245, 1.30), (1.24, 1.62), (1.225, 2.0), (1.195, 2.60), (1.165, 2.76), (1.08, 2.90), (.92, 2.985), (.60, 3.045), (.25, 3.068), (0, 3.072)]
    def warp(x, y, z):
        if z > 5.2: t = (z - 5.2) / (zf - 5.2); z -= t * (.16 * abs(x / 1.24) ** 3 + max(0, y - 1.45) * .085 + max(0, .75 - y) * .10 + max(0, y - 2.75) ** 1.5 * .9)
        if z < -5.2: t = (-5.2 - z) / (5.72 - 5.2); z += t * (.14 * abs(x / 1.24) ** 3 + max(0, y - 1.5) * .06 + max(0, y - 2.75) ** 1.5 * .8)
        return (x, y, z)
    o = prism(p, sec, [zr, -5.62, -5.45, -5.2, 0, 5.2, 5.45, 5.62, zf], 'Paint', warp, 1.6); sh = Sheet(p, o); bmesh.ops.triangulate(sh.bm, faces=[f for f in sh.bm.faces if len(f.verts) > 4])
    # The back needs the grid as well: it stays flat. Cream above the belt, red below it and along the gutter.
    sh.cut('side', [(-7, 1.40), (7, 1.40), (7, 2.80), (-7, 2.80)]); sh.cut('front', [(-2, 1.40), (2, 1.40), (2, 2.80), (-2, 2.80)], False); sh.cut('rear', [(-2, 1.40), (2, 1.40), (2, 2.80), (-2, 2.80)], False)
    y_ = lambda f: G(f.calc_center_median())[1]; sh.color([f for f in sh.bm.faces if y_(f) > 1.40], 'buscream'); sh.cut('side', [(-7, .98), (7, .98), (7, 1.10), (-7, 1.10)]); sh.cut('front', [(-2, .98), (2, .98), (2, 1.10), (-2, 1.10)], False); sh.color([f for f in sh.bm.faces if .98 < y_(f) < 1.10 and abs(f.normal.z) < .8 and G(f.calc_center_median())[2] > -5.4], 'buscream')
    # Wheel arches.
    for a in axles:
        q = [(a + math.cos(t) * .60, r + .02 + math.sin(t) * .60) for t in [i / 26 * math.tau for i in range(26)]]; bmesh.ops.delete(sh.bm, geom=sh.cut('side', q, where=lambda g: abs(g[0]) > .9), context='FACES')
    under = [f for f in sh.bm.faces if f.normal.z < -.8 and y_(f) < .5]; bmesh.ops.delete(sh.bm, geom=under, context='FACES')
    # Windows: a pane above, nothing but two bars below.
    glass = []; doors = (1.02, 2.36); D0, D1 = doors; right = [(4.05, 5.02)] + [(3.92 - i * 1.02 - .93, 3.92 - i * 1.02) for i in range(9)]; left = [(4.05, 5.02), (3.0, 3.92), (2.46, 2.92)] + [(.94 - i * 1.02 - .93, .94 - i * 1.02) for i in range(6)]
    for s, row in ((1, right), (-1, left)):
        w = lambda g, s=s: g[0] * s > .8
        for i, (a, b) in enumerate(row):
            if b < -5.25: continue
            a = max(a, -5.22); sh.color(sh.cut('side', roundbox(a, b, 1.52, 2.56, .06, 2), where=w), 'silver'); top = 1.98 if i == 0 else 2.20
            glass += sh.cut('side', roundbox(a + .035, b - .035, top + .012, 2.525, .04, 1), where=w); bmesh.ops.delete(sh.bm, geom=sh.cut('side', roundbox(a + .035, b - .035, 1.555, top - .012, .04, 1), where=w), context='FACES')
            if i: [p.rod((s * 1.215, y, a + .03), (s * 1.215, y, b - .03), .009, 'silver', sides=5) for y in (1.68, 1.80)]
    bmesh.ops.delete(sh.bm, geom=sh.cut('side', [(D0, .44), (D1, .44), (D1, 2.55), (D0, 2.55)], where=lambda g: g[0] < -.8), context='FACES')
    w = lambda g: g[2] > 5; screen = lambda s: [(s * .035, 1.52), (s * .80, 1.52), (s * 1.10, 1.55), (s * 1.13, 1.62), (s * 1.10, 2.42), (s * 1.02, 2.50), (s * .035, 2.52)]
    for s in (-1, 1): sh.color(sh.cut('front', screen(s), False, w), 'gloss'); glass += sh.cut('front', inset(screen(s), .03), False, w)
    w = lambda g: g[2] < -5; back = [(-.92, 1.62), (.92, 1.62), (.98, 1.70), (.95, 2.42), (.88, 2.48), (-.88, 2.48), (-.95, 2.42), (-.98, 1.70)]; sh.color(sh.cut('rear', back, False, w), 'gloss'); glass += sh.cut('rear', inset(back, .04), False, w)
    glass = [f for f in glass if f.is_valid]; ps = set(glass); inner = [f for f in sh.bm.faces if f not in ps and y_(f) > .95]
    thin(sh.take(inner, 'buscream', lift=-.045, flip=True, keep=True), angle=5); sh.take(glass, 'Glass')
    f = sh.cut('front', [(-.62, 2.60), (.62, 2.60), (.60, 2.86), (-.60, 2.86)], False, lambda g: g[2] > 5); sh.color(f, 'gloss')
    f = sh.cut('front', [(-.55, .80), (.55, .80), (.55, 1.22), (-.55, 1.22)], False, lambda g: g[2] > 5); sh.take(f, 'black', lift=-.04, wall='chrome'); f = sh.cut('rear', [(-.62, .72), (.62, .72), (.62, 1.22), (-.62, 1.22)], False, lambda g: g[2] < -5); sh.take(f, 'black', lift=-.03, wall='plastic')
    sh.bm.to_mesh(o.data); sh.bm.free(); thin(o, angle=1.2); skin = Skin(*p.objects); fr = lambda x, y: skin.front(x, y); bk = lambda x, y: skin.front(x, y, -1)
    for i in range(6): p.box((0, .845 + i * .066, zf - .035), (1.09, .026, .03), 'silver')
    for i in range(8): p.box((0, .755 + i * .060, zr + .022), (1.22, .030, .03), 'crimson', rot=30)
    for s in (-1, 1):
        for x, q in ((.74, .105), (.99, .085)): h = fr(s * x, 1.0); z = h[0][2]; p.lathe([(q * 1.18, -.05), (q * 1.18, .018), (q, .024)], 'chrome', axis='z', at=(s * x, 1.0, z), sides=20, cap=False); p.lathe([(q, .020), (q * .6, .036), (.001, .042)], 'head', axis='z', at=(s * x, 1.0, z), sides=20, cap=False)
        h = fr(s * .98, 1.24); p.box((s * .98, 1.23, h[0][2] + .01), (.20, .075, .05), 'amber', bevel=.012)
        for y, k in ((1.30, 'amber'), (1.12, 'tail'), (.94, 'tail'), (.78, 'reverse')): h = bk(s * .98, y); p.box((s * .98, y, h[0][2] - .008), (.17, .145, .05), k, bevel=.015)
        # Mirrors on long arms.
        bend(p, [(s * 1.18, 2.60, 5.38), (s * 1.36, 2.62, 5.62), (s * 1.43, 2.45, 5.70), (s * 1.43, 2.32, 5.70)], .013, 'black', sides=6, steps=3); p.box((s * 1.43, 2.10, 5.70), (.20, .42, .05), 'black', bevel=.02); p.box((s * 1.43, 2.10, 5.672), (.175, .39, .004), 'mirrorglass')
        fn = lambda z, y, s=s: skin.side(s, y, z)
        strip(p, fn, [(5.2, 1.40), (-5.3, 1.40)] if s > 0 else [(5.2, 1.40), (2.40, 1.40)], .022, 'silver', .006, .8); s < 0 and strip(p, fn, [(.98, 1.40), (-5.3, 1.40)], .022, 'silver', .006, .8); strip(p, fn, [(5.2, 2.80), (-5.3, 2.80)], .035, 'silver', .008, .8)
        for a in axles: strip(p, fn, [(a + math.cos(t) * .615, r + .02 + math.sin(t) * .615) for t in [math.radians(q) for q in range(-2, 184, 12)]], .035, 'black', .007, .4); rows = [[(s * x, r + .02 + math.sin(t) * .60, a + math.cos(t) * .60) for x in (1.235, .82)] for t in [math.radians(q) for q in range(-8, 190, 14)]]; o_ = p.loft(rows, 'black', closed=False, cap=False, fix=False); orient_in(o_, (s * 1.0, r, a)); p.box((s * 1.02, 1.035, a), (.42, .15, 1.18), 'black')
        for y in (.60, .80): strip(p, fn, [(axles[1] - .68, y), (axles[0] + .68, y)] if s > 0 else [(.98, y), (axles[0] + .68, y)], .012, 'crimson', .004, .8)
        for a, b in ((.55, 1.6), (-1.6, -.3), (-4.6, -3.5)): strip(p, fn, [(a, .52), (a, .93), (b, .93), (b, .52)], .008, 'black', .004, .3) if s > 0 or a != .55 else None
    for y, s, h_ in ((.56, 1, .22), (.56, -1, .20)): p.loft([[(x, y + dy, s * (5.72 + dz - (abs(x) / 1.24) ** 4 * .16)) for dy, dz in ((-h_ / 2, .0), (-h_ / 2, .07), (-h_ / 4, .095), (h_ / 4, .095), (h_ / 2, .07), (h_ / 2, .0))] for x in (-1.24, -1.12, -.8, 0, .8, 1.12, 1.24)], 'silver', smooth=30)
    for x in (.12, 1.0): h = fr(x - .06, 1.50); z = h[0][2] + .02; p.rod((x - .06, 1.48, z + .005), (x - .55, 1.95, z - .02), .009, 'black', sides=5); p.box((x - .52, 1.93, z - .03), (.016, .62, .012), 'black', rot=8, axis='z')
    strip(p, bk, [(0, 1.40), (0, 1.24)], .008); strip(p, bk, [(-1.0, .66), (1.0, .66)], .008)
    # Inside: planks, steps, benches, rails to hold on to, the driver's place.
    p.box((.32, .985, .0), (1.76, .04, 11.2), 'planks'); p.box((-.86, .985, 3.98), (.62, .04, 3.2), 'planks'); p.box((-.86, .985, -2.30), (.62, .04, 6.6), 'planks'); p.box((-.93, .60, 1.69), (.50, .03, 1.30), 'steel'); p.box((-.72, .80, 1.69), (.20, .02, 1.30), 'steel')
    for i in range(8): p.box((-1.0 + i * .29, 1.0065, .0 if i > 1 else -2.4), (.012, .003, 11.0 if i > 1 else 6.4), 'wood')
    p.box((-.55, .79, 1.69), (.02, .40, 1.34), 'silver'); [p.box((-.90, .76, z), (.66, .48, .02), 'silver') for z in (D0 - .01, D1 + .01)]
    rows = [(s, 3.42 - i * .85) for i in range(10) for s in (-1, 1) if not (s < 0 and .75 < 3.42 - i * .85 < 2.75)]
    for s, z in rows:
        p.box((s * .73, 1.415, z + .06), (.86, .07, .44), 'tan', rot=-4); p.box((s * .73, 1.70, z - .185), (.86, .52, .05), 'wood', rot=10); p.wire([(s * .32, 1.0, z - .10), (s * .32, 1.42, z - .15), (s * .32, 1.99, z - .25), (s * 1.12, 1.99, z - .25)], .014, 'chrome', sides=5); p.rod((s * .33, 1.0, z + .20), (s * .33, 1.40, z + .20), .013, 'chrome', sides=5)
    p.box((0, 1.415, -5.05), (2.3, .07, .46), 'tan'); p.box((0, 1.72, -5.32), (2.3, .55, .05), 'wood', rot=8)
    for s in (-1, 1):
        p.rod((s * .40, 2.72, 4.6), (s * .40, 2.72, -5.0), .015, 'chrome', sides=6); [p.rod((s * .40, 2.72, z), (s * .40, 2.98, z), .010, 'chrome', sides=5) for z in (4.4, 2.6, .8, -1.0, -2.8, -4.6)]; p.box((s * .72, 2.93, 0), (.14, .02, 9.4), 'ceiling')
    for z in (2.42, .92): p.rod((-.54, 1.0, z), (-.54, 2.95, z), .016, 'chrome', sides=6)
    # Fans on the ceiling.
    for z in (3.0, 0, -3.0): p.lathe([(.05, 0), (.05, -.08), (.001, -.085)], 'silver', axis='y', at=(0, 3.0, z), sides=10); p.wire([(math.cos(a) * .19, 2.89, z + math.sin(a) * .19) for a in [i / 14 * math.tau for i in range(14)]], .006, 'silver', closed=True, sides=4); [p.box((math.cos(a) * .09, 2.90, z + math.sin(a) * .09), (.15, .006, .06), 'greyplastic', rot=math.degrees(a), axis='y') for a in (0, 2.1, 4.2)]
    p.box((0, 1.38, 5.32), (2.3, .30, .42), 'greyplastic', bevel=.05, top=(1, .7)); p.box((0, 1.18, 4.45), (.52, .36, 1.3), 'greyplastic', bevel=.06); p.rod((.62, 1.50, 5.16), (.62, 1.88, 4.80), .03, 'black', sides=8); steering(p, (.62, 1.90, 4.78), .225, 48); seat(p, .62, 1.50, 4.32, .50, 'vinyl'); seat(p, -.62, 1.50, 4.32, .50, 'vinyl', head=False); p.wire([(.28, 1.0, 3.92), (.28, 1.95, 3.92), (1.15, 1.95, 3.92)], .014, 'chrome', sides=6)
    # Folded leaves of the door.
    for z, k in ((D0 + .05, 1), (D0 + .10, 1), (D1 - .05, 1), (D1 - .10, 1)): p.box((-1.10, 1.50, z), (.30, 2.05, .030), 'busred'); p.box((-1.10, 1.95, z), (.20, .80, .034), 'gloss')
    p.rod((-1.20, .85, D0 - .06), (-1.20, 2.3, D0 - .06), .012, 'chrome', sides=6)
    # Below: frame, second rear tyres, exhaust, tank.
    for s in (-1, 1): p.box((s * .42, .50, 0), (.09, .16, 10.9), 'black'); p.lathe([(.29, -.12), (.46, -.14), (.50, -.10), (.50, .10), (.46, .14), (.29, .12)], 'rubber', at=(s * .72, r, axles[0]), sides=26, cap=False); p.box((s * .85, .55, .4), (.5, .30, 1.2), 'black', bevel=.03)
    for a in axles: p.rod((-1.0, r, a), (1.0, r, a), .07, 'black', sides=8)
    p.lathe([(.001, -.2), (.2, -.1), (.2, .1), (.001, .2)], 'black', at=(0, r, axles[0]), sides=12); p.rod((-.62, .34, -4.4), (-.62, .34, -5.75), .045, 'steel', sides=10)
    if LABELS:
        z = fr(0, 2.73)[0][2] + .008; e = .085 * 1; decal(p, 'route', (.40, 2.730, z), (-1, 0, 0), (0, 1, -.35), .32, .225, skin, (0, 0, -1), (2, 2), .008); decal(p, 'front', (-.16, 2.730, z), (-1, 0, 0), (0, 1, 0), .84, .145, skin, (0, 0, -1), (4, 2), .010)
        z = fr(.62, 1.66)[0][2]; decal(p, 'route', (-.78, 1.69, z - .03), (-1, 0, 0), (0, 1, 0), .27, .215, lift=0, way=(0, 0, -1)); decal(p, 'plate', (0, .57, 5.818), (-1, 0, 0), (0, 1, 0), .36, .158, lift=0, way=(0, 0, -1)); decal(p, 'plate', (0, .57, -5.818), (1, 0, 0), (0, 1, 0), .36, .158, lift=0, way=(0, 0, 1))
        for s in (-1, 1): decal(p, 'side', (s * 1.4, 2.68, .2 if s > 0 else -1.0), (0, 0, s), (0, 1, 0), 1.5, .165, skin, (-s, 0, 0), (1, 3), .008); decal(p, 'number', (s * 1.4, 1.46, 3.4 if s > 0 else -4.6), (0, 0, s), (0, 1, 0), .34, .085, skin, (-s, 0, 0), (1, 1), .008); decal(p, 'cream', (s * 1.4, 1.25, -.9 if s > 0 else -1.0), (0, 0, s), (0, 1, 0), .62, .155, skin, (-s, 0, 0), (1, 1), .008)
        decal(p, 'door', (-1.4, 1.25, .62), (0, 0, -1), (0, 1, 0), .40, .15, skin, (1, 0, 0), (1, 1), .008); decal(p, 'route', (.62, 2.64, -5.7), (1, 0, 0), (0, 1, 0), .24, .19, skin, (0, 0, 1), (1, 1), .012); decal(p, 'cream', (-.55, 1.31, -5.7), (1, 0, 0), (0, 1, 0), .50, .125, skin, (0, 0, 1), (1, 1), .012)
    a = buswheel('Wheel_FL', -1.06, r, axles[1]); return [p, a, Twin(a, 'Wheel_FR', (1.06, r, axles[1])), Twin(a, 'Wheel_RL', (-1.06, r, axles[0]), False), Twin(a, 'Wheel_RR', (1.06, r, axles[0]))]
def orient_in(o, centre):
    """Turns the faces towards a point."""
    c = B(centre); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.reverse_faces(bm, faces=[f for f in bm.faces if f.normal.dot(c - f.calc_center_median()) < 0]); bm.to_mesh(o.data); bm.free()

def train(head):
    """A car of the elevated railway. y = 0 is the top of the rails. Doors_LA slides forward by 0.68 m to open the left side, Doors_LB backward; the same on the right."""
    b = Part('Body'); L = 10.9; W = 1.56; sec = [(0, .92), (.45, .92), (.90, .92), (1.30, .92), (1.44, .60), (1.50, .62), (1.545, 1.10), (1.56, 1.60), (1.555, 2.20), (1.52, 2.80), (1.46, 3.02), (1.33, 3.22), (1.10, 3.36), (.75, 3.45), (.35, 3.49), (0, 3.50)]
    def warp(x, y, z):
        if head and z > 9.5: t = ((z - 9.5) / (L - 9.5)); z -= t ** 1.3 * (.42 * abs(x / W) ** 2.4 + max(0, y - .95) ** 1.5 * .15 + max(0, .95 - y) * .30)
        return (x, y, z)
    st = [-L, -9.4, -3.15, 3.15, 9.5] + ([9.9, 10.3, 10.6, 10.8, L] if head else [L]); o = prism(b, sec, st, 'trainwhite', warp, 1.75 if head else None); sh = Sheet(b, o); c_ = lambda f: G(f.calc_center_median())
    band = lambda y0, y1: (sh.cut('side', [(-12, y0), (12, y0), (12, y1), (-12, y1)]), head and sh.cut('front', [(-2, y0), (2, y0), (2, y1), (-2, y1)], False, lambda g: g[2] > 9.8), [f for f in sh.bm.faces if y0 < c_(f)[1] < y1])[2]
    sh.color(band(.3, 1.18), 'trainblue'); sh.color(band(1.18, 1.27), 'trainred'); dark = band(1.72, 2.72); sh.color([f for f in dark if abs(c_(f)[0]) > 1.4 and (not head or c_(f)[2] < 9.5) and abs(f.normal.x) > .5], 'gloss')
    if head: sh.cut('side', [(9.35, 1.72), (12, 1.72), (12, 2.72), (9.35, 2.72)]); sh.color([f for f in sh.bm.faces if c_(f)[2] > 9.35 and 1.72 < c_(f)[1] < 2.72 and f.normal.length], 'trainwhite')
    # Doors: four on each side, two leaves each. Windows between them.
    doors = (-7.35, -2.45, 2.45, 7.35) if not head else (-7.65, -3.0, 1.65, 6.30); hw = .70; parts = [b]; glass = []; leaf = {}
    for s in (-1, 1):
        w = lambda g, s=s: g[0] * s > 1.2
        for k, sg in (('A', 1), ('B', -1)): leaf[s, k] = Part(f"Doors_{'L' if s < 0 else 'R'}{k}")
        for d in doors:
            for k, sg in (('A', 1), ('B', -1)):
                a, e = sorted((d + sg * .006, d + sg * hw)); q = leaf[s, k]; f = sh.cut('side', [(a, 1.09), (e, 1.09), (e, 3.0), (a, 3.0)], where=w); wz = sorted((d + sg * .09, d + sg * (hw - .11))); g = sh.cut('side', roundbox(*wz, 1.62, 2.66, .08, 2), where=w); f = [x for x in sh.cut('side', [(a, 1.09), (e, 1.09), (e, 3.0), (a, 3.0)], where=w)]; gs = set(g)
                sh.part = q; frame = [x for x in f if x not in gs]; sh.color(frame, 'trainwhite'); rim = [x for x in frame if False]
                for faces, kind in ((frame, 'trainwhite'), (g, 'Glass')): sh.take(faces, kind, lift=.030, keep=True, smooth=30)
                sh.take(frame, 'silver', lift=.002, keep=True, flip=True, smooth=30); q.box((s * 1.588, 2.05, d + sg * .012), (.016, 1.88, .022), 'black'); q.box((s * 1.590, 2.05, d + sg * hw), (.022, 1.90, .014), 'silver')
                sh.part = b; bmesh.ops.delete(sh.bm, geom=f, context='FACES')
            b.box((s * 1.50, 1.075, d), (.16, .03, 1.44), 'yellow'); b.box((s * 1.570, 3.045, d), (.055, .07, 2.75), 'silver')
        ends_ = [-9.95] + [z for d in doors for z in (d - hw - .05, d + hw + .05)] + [9.95 if not head else 8.9]
        for a, e in zip(ends_[::2], ends_[1::2]):
            n = 1 if e - a < 1.7 else 2
            for i in range(n): x0 = a + .07 + (e - a - .10) / n * i; x1 = x0 + (e - a - .10) / n - .05; glass += sh.cut('side', roundbox(x0, x1, 1.82, 2.62, .09, 2), where=w)
        if head: # The driver's door and its window.
            glass += sh.cut('side', roundbox(9.0, 9.42, 1.85, 2.62, .06, 2), where=w)
    if head:
        w = lambda g: g[2] > 9.6; mask = [(0, 1.32), (.86, 1.32), (1.22, 1.52), (1.36, 1.74), (1.36, 2.72), (1.26, 2.98), (.95, 3.14), (0, 3.20)]; full = mask + [(-x, y) for x, y in mask[-2:0:-1]]; out_ = inset(full, -.075)
        sh.color(sh.cut('front', inset(full, -.15), False, w), 'trainred'); sh.color(sh.cut('front', out_, False, w), 'trainwhite'); sh.color(sh.cut('front', full, False, w), 'gloss')
        for s in (-1, 1): glass += sh.cut('front', [(s * .47, 1.86), (s * 1.18, 1.92), (s * 1.24, 2.02), (s * 1.24, 2.66), (s * 1.14, 2.80), (s * .47, 2.86)], False, w)
        glass += sh.cut('front', [(-.40, 1.86), (.40, 1.86), (.40, 2.60), (-.40, 2.60)], False, w)
    glass = [f for f in glass if f.is_valid]; ps = set(glass); lim = 8.95 if head else 10.85
    inner = [f for f in sh.bm.faces if f not in ps and c_(f)[1] > 1.12 and abs(c_(f)[0]) > .02 and c_(f)[2] < 9.45]; thin(sh.take(inner, 'white', lift=-.055, flip=True, keep=True), angle=4); thin(sh.take(glass, 'Glass'), angle=.8)
    if head: cab = [f for f in sh.bm.faces if f not in ps and c_(f)[1] > 1.15 and c_(f)[2] >= 9.45]; sh.take([f for f in cab if c_(f)[1] > 1.84], 'plastic', lift=-.05, flip=True, keep=True)
    sh.bm.to_mesh(o.data); sh.bm.free(); thin(o, angle=1.0); skin = Skin(*b.objects); ahead = lambda x, y: skin.hit((x, y, 14), (0, 0, -1))
    # Inside: floor, light, benches along the walls, poles and rails.
    b.box((0, 1.10, (lim - 10.85) / 2), (2.98, .05, lim + 10.85), 'greyplastic'); [b.box((s * .42, 3.30, (lim - 10.6) / 2), (.22, .02, lim + 10.3), 'ceiling') for s in (-1, 1)]; b.box((0, 3.32, (lim - 10.7) / 2), (2.1, .02, lim + 10.6), 'white')
    for s in (-1, 1):
        for a, e in zip(ends_[::2], ends_[1::2]):
            if e - a < .9: continue
            m_, l_ = (a + e) / 2, e - a - .12; rows = [[(s * x, y, z) for x, y in ((1.46, 1.44), (1.02, 1.46), (.98, 1.50), (1.02, 1.535), (1.34, 1.52), (1.42, 1.98), (1.47, 1.98))] for z in (m_ - l_ / 2, m_ + l_ / 2)]; b.loft(rows, 'sky', smooth=40); b.box((s * 1.28, 1.28, m_), (.30, .30, l_ - .2), 'silver')
            for z in (a + .03, e - .03): b.box((s * 1.28, 1.62, z), (.42, .90, .025), 'Glass'); b.rod((s * 1.04, 1.12, z), (s * 1.04, 3.30, z), .017, 'chrome', sides=6)
            b.rod((s * .98, 2.98, a), (s * .98, 2.98, e), .015, 'chrome', sides=5)
            for i in range(int(l_ / .55)): z = m_ + (i - (int(l_ / .55) - 1) / 2) * .55; b.box((s * .98, 2.86, z), (.012, .20, .03), 'black'); b.box((s * .98, 2.72, z), (.02, .10, .12), 'yellow')
        for d in doors:
            if LABELS: decal(b, 'map', (s * 1.36, 3.06, d), (0, 0, -s), (s * .42, .9, 0), 1.35, .148, lift=.0, way=(s, 0, 0)); decal(b, 'sticker', (s * 1.6, 1.45, d + hw + .16), (0, 0, s), (0, 1, 0), .20, .10, skin, (-s, 0, 0), (1, 1), .006)
        if LABELS: decal(b, 'number', (s * 1.6, 1.50, -9.9), (0, 0, s), (0, 1, 0), .45, .14, skin, (-s, 0, 0), (1, 1), .006)
    for d in doors: b.rod((0, 1.12, d), (0, 3.31, d), .018, 'chrome', sides=6)
    b.box((0, 2.0, -10.84), (1.5, 1.9, .06), 'black') if False else None
    # Gangways, couplers.
    for s in ((-1,) if head else (-1, 1)): b.box((0, 2.05, s * (L + .07)), (1.55, 2.15, .16), 'rubber', bevel=.03); b.box((0, 2.05, s * (L + .152)), (1.05, 1.85, .012), 'greyseat'); b.rod((0, .78, s * (L - .3)), (0, .78, s * (L + .16)), .07, 'steel', sides=8)
    if head:
        b.box((0, 2.05, 9.0), (2.9, 1.95, .05), 'greyplastic'); b.box((0, 1.52, 10.05), (2.1, .75, .55), 'greyplastic', bevel=.06, top=(1, .6)); seat(b, .0, 1.62, 9.55, .5, 'vinyl'); b.box((0, .74, 10.55), (.32, .26, .50), 'steel', bevel=.04); b.box((0, .70, 11.0), (.26, .24, .24), 'black', bevel=.03); b.box((0, .70, 10.93), (.62, .30, .06), 'black'); b.loft([[(x, y, z - (abs(x) / 1.3) ** 2 * .22) for y, z in ((.40, 10.40), (.40, 10.46), (.62, 10.50), (.62, 10.40))] for x in (-1.25, -.8, -.3, .3, .8, 1.25)], 'black', smooth=30)
        for s in (-1, 1):
            q = skin_path(lambda x, y: ahead(x, y), [(s * .78, 1.40), (s * 1.06, 1.49), (s * 1.26, 1.66)], .05); b.ribbon(q[0], q[1], .075, 'chrome', .006); b.ribbon(q[0], q[1], .048, 'head', .012); q = skin_path(lambda x, y: ahead(x, y), [(s * 1.19, 1.735), (s * 1.02, 1.585), (s * .76, 1.49)], .05); b.ribbon(q[0], q[1], .040, 'tail', .010)
            h = ahead(s * .62, 1.80); b.rod((s * .62, 1.80, h[0][2] + .02), (s * .86, 2.36, h[0][2] - .10), .012, 'black', sides=5); b.box((s * .86, 2.36, h[0][2] - .115), (.022, .74, .016), 'black', rot=-9.5, axis='x')
        # The apron below the nose.
        rows = [[(x, y, L + .012 - .42 * abs(x / W) ** 2.4 - d) for y, d in ((1.10, .0), (.80, .025), (.60, .09), (.54, .16), (.60, .20), (.95, .20))] for x in [W * .985 * math.sin(q / 6 * math.pi / 2) for q in range(-6, 7)]]; b.loft(rows, 'trainblue', smooth=40)
        if LABELS: decal(b, 'dest', (0, 2.88, 11.0), (-1, 0, 0), (0, 1, 0), 1.10, .165, skin, (0, 0, -1), (6, 2), .010)
    # On the roof: air conditioning.
    for z in (-5.6, 5.2 if head else 5.6): b.box((0, 3.555, z), (1.70, .23, 3.3), 'silver', bevel=.05, top=(.86, .96)); [b.lathe([(.30, .0), (.30, .012), (.001, .012)], 'black', axis='y', at=(0, 3.672, z + q), sides=14) for q in (-.9, 0, .9)]
    # Bogies and boxes under the floor.
    for z in (-7.55, 7.35 if head else 7.55):
        for s in (-1, 1):
            b.loft([[(s * x, y, z + q) for x, y in ((1.08, .30 + u), (1.26, .30 + u), (1.26, .56 + u), (1.08, .56 + u))] for q, u in ((-1.55, .10), (-1.25, .10), (-.65, -.02), (.65, -.02), (1.25, .10), (1.55, .10))], 'greyplastic', smooth=30); b.lathe([(.001, -.17), (.17, -.17), (.20, 0), (.17, .17), (.001, .17)], 'black', axis='y', at=(s * 1.10, .72, z), sides=10)
            for q in (-1.05, 1.05): b.lathe([(.001, -.06), (.40, -.06), (.45, -.052), (.45, -.035), (.42, -.03), (.42, .06), (.36, .065), (.30, .03), (.12, .03), (.10, .07), (.001, .07)] if s > 0 else [(.001, .06), (.40, .06), (.45, .052), (.45, .035), (.42, .03), (.42, -.06), (.36, -.065), (.30, -.03), (.12, -.03), (.10, -.07), (.001, -.07)], 'steel', at=(s * .755, .42, z + q), sides=16, smooth=40); b.box((s * 1.18, .42, z + q), (.16, .22, .26), 'black')
        [b.rod((-.72, .42, z + q), (.72, .42, z + q), .08, 'black', sides=8) for q in (-1.05, 1.05)]; b.box((0, .52, z), (2.1, .22, .50), 'black')
    for x, z, w, l in ((.75, -3.6, 1.2, 2.2), (-.75, -3.2, 1.2, 1.6), (.75, -.6, 1.2, 1.9), (-.75, -.3, 1.2, 2.6), (.75, 2.6, 1.2, 2.2), (-.75, 3.2, 1.2, 1.9)): b.box((x, .62, z), (w, .56, l), 'greyplastic', bevel=.04)
    return parts + list(leaf.values())

MAKE = {'Altis': lambda: saloon('Altis'), 'ThaiTaxi': lambda: saloon('ThaiTaxi'), 'ThaiTaxiDuo': lambda: saloon('ThaiTaxiDuo'), 'ThaiPolice': lambda: saloon('ThaiPolice'), 'ThaiPickup': lambda: truck('ThaiPickup'), 'ThaiSuv': lambda: truck('ThaiSuv'), 'TukTuk': tuktuk, 'WinBike': winbike, 'DeliveryBike': deliverybike, 'CityBus': citybus, 'TrainHead': lambda: train(True), 'TrainMid': lambda: train(False)}
SHOW = {'CityBus': '#a8141a', 'WinBike': '#a5121c', 'DeliveryBike': '#d9dadb', 'TukTuk': '#12449a', 'ThaiPolice': '#c3c7cc', 'Altis': '#c9ccd0', 'ThaiTaxi': '#e0157c', 'ThaiTaxiDuo': '#0b7a35'}
def paintwork(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]; c = [v / 12.92 if v < .04045 else ((v + .055) / 1.055) ** 2.4 for v in c]
    next(n for n in bpy.data.materials['Paint'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (*c, 1)
if __name__ == '__main__':
    out, env, pics, folder, *names = sys.argv[sys.argv.index('--') + 1:]; kit.ENV = env; views = [v for v in names if v.startswith('+')]; names = [n for n in names if not n.startswith('+')]
    for name, make in MAKE.items():
        if names and name not in names: continue
        reset(); bpy.data.materials['Paint'].use_backface_culling = True; labels(folder, name); ship(make(), f'{out}/{name}.glb')
        if pics == '-': continue
        paintwork(SHOW.get(name, '#c9ccd0')); size = max(max(o.dimensions) for o in bpy.context.scene.objects); mid = (0, .55 if size < 2.3 else .92 if size < 3.2 else .7 if size < 7 else 1.3, 0); size = max(size, 2.4 if size < 2.3 else 3.7)
        shots = {'i': (18, 5, .42), 'j': (160, 8, .5), 'k': (75, 6, .32), 'l': (0, 3, .32), 'm': (180, 3, .32), 'a': (35, 12, 1.62), 'b': (215, 14, 1.62), 'c': (90, 3, 1.75), 'd': (0, 6, 1.5), 'e': (180, 6, 1.5), 'f': (125, 45, 1.6), 'g': (62, 8, 1.0), 'h': (20, 4, .9)}
        for k in (views[0][1:] if views else 'abc'): yaw, pitch, far = shots[k]; picture(f'{pics}/{name}_{k}.png', (0, mid[1] + (.7 if size > 15 else 0), (size * .36 if k in 'il' else -size * .36) if size > 15 and k in 'ijlm' else 0), size * far, yaw, pitch, (1100, 640))
