"""Triangles and GLB files. Axes are the engine's: +X right, +Y up, +Z forward, metres. A node per tile, so that each can be culled."""
import json, math, struct
import mapbox_earcut as earcut
import numpy as np

def linear(h):
    h = h.lstrip('#'); return tuple(round(255 * (int(h[i:i + 2], 16) / 255) ** 2.2) for i in (0, 2, 4))

class Mesh:
    def __init__(self): self.p, self.n, self.c, self.t, self.count = [], [], [], [], 0
    def add(self, p, n, c, t):
        """Triangles: every three rows are one. They are turned so that they show on the side of their normals."""
        k = len(p); p = np.array(p, np.float64); n = np.array(np.broadcast_to(np.asarray(n, np.float32), (k, 3))); t = np.array(np.broadcast_to(np.asarray(t, np.float32), (k, 2)))
        q = p.reshape(-1, 3, 3); m = n.reshape(-1, 3, 3).sum(1); wrong = np.einsum('ij,ij->i', np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]), m) > 0
        if wrong.any():
            for a in (p, n, t): b = a.reshape(len(q), 3, -1); b[wrong] = b[wrong][:, [0, 2, 1]]
        self.p.append(np.asarray(p, np.float64)); self.n.append(np.broadcast_to(np.asarray(n, np.float32), (k, 3))); self.c.append(np.broadcast_to(np.asarray(c, np.uint8), (k, 3))); self.t.append(np.broadcast_to(np.asarray(t, np.float32), (k, 2))); self.count += k // 3
    def quad(self, a, b, c, d, color, uv=((0, 0), (1, 0), (1, 1), (0, 1)), n=None):
        """As seen from the front: a bottom left, b bottom right, c top right, d top left."""
        a, b, c, d = (np.asarray(q, float) for q in (a, b, c, d))
        if n is None:
            n = np.cross(d - a, b - a); l = np.linalg.norm(n)
            if l < 1e-9: n = np.cross(c - b, b - a); l = np.linalg.norm(n) or 1
            n = n / l
        self.add([a, c, b, a, d, c], n, color, [uv[0], uv[2], uv[1], uv[0], uv[3], uv[2]])
    def flat(self, poly, y, color, uv=(0, 0), up=True, world=False):
        """A level polygon with holes."""
        rings = [np.asarray(r.coords)[:-1, :2] for r in (poly.exterior, *poly.interiors)]
        v = np.vstack(rings); ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
        i = earcut.triangulate_float64(v, ends).reshape(-1, 3)
        if not len(i): return
        a, b, c = v[i[:, 0]], v[i[:, 1]], v[i[:, 2]]
        area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
        i = i[np.abs(area) > 1e-7]
        q = v[i.reshape(-1)]
        self.add(np.column_stack([q[:, 0], np.full(len(q), y), q[:, 1]]), (0, 1 if up else -1, 0), color, q if world else uv)
    def wall(self, a, b, y0, y1, color, uv0=(0, 0), uv1=(0, 0)):
        """Upright, seen from the right-hand side of the way from a to b (x, z)."""
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        if d < 1e-6: return
        n = ((b[1] - a[1]) / d, 0, -(b[0] - a[0]) / d)
        # Looking against n, a is on the left.
        self.quad((a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1]), color, (uv0, (uv1[0], uv0[1]), uv1, (uv0[0], uv1[1])), n)
    def box(self, at, size, color, yaw=0.0, uv=(0, 0), bottom=False, top=True, pitch=0.0, back=True):
        """Middle of the bottom, width depth height as (w, h, d), turned by yaw in radians (0 = +Z ahead)."""
        x, y, z = at; w, h, d = size[0] / 2, size[1], size[2] / 2
        s, c = math.sin(yaw), math.cos(yaw)
        def q(i, j, k): u, v = i * w, k * d; return (x + u * c + v * s, y + j * h, z - u * s + v * c)
        faces = [((-1, 0, -1), (1, 0, -1), (1, 1, -1), (-1, 1, -1)), ((1, 0, -1), (1, 0, 1), (1, 1, 1), (1, 1, -1)), ((1, 0, 1), (-1, 0, 1), (-1, 1, 1), (1, 1, 1)), ((-1, 0, 1), (-1, 0, -1), (-1, 1, -1), (-1, 1, 1))]
        if not back: del faces[2]
        if top: faces.append(((-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)))
        if bottom: faces.append(((-1, 0, 1), (1, 0, 1), (1, 0, -1), (-1, 0, -1)))
        for f in faces: self.quad(*[q(*k) for k in f], color, (uv,) * 4)
    def tube(self, points, r, color, sides=4, uv=(0, 0)):
        """A thin line in space with a few sides."""
        pts = [np.asarray(p, float) for p in points]; rings = []
        for k, p in enumerate(pts):
            d = pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]; d /= np.linalg.norm(d) or 1
            u = np.cross((0, 1, 0) if abs(d[1]) < 0.95 else (1, 0, 0), d); u /= np.linalg.norm(u); v = np.cross(d, u)
            rings.append([p + r * (u * math.cos(a) + v * math.sin(a)) for a in np.arange(sides) / sides * 2 * math.pi])
        for a, b in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides; m = (a[i] + a[j] + b[i] + b[j]) / 4 - (np.mean(a, 0) + np.mean(b, 0)) / 2; m /= np.linalg.norm(m) or 1
                self.quad(a[i], b[i], b[j], a[j], color, (uv,) * 4, m)
    def lathe(self, at, profile, color, sides=10, uv=(0, 0), squash=1.0):
        """Rings of (radius, height) around an upright axis."""
        x, y, z = at; A = [(math.cos(k / sides * 2 * math.pi), math.sin(k / sides * 2 * math.pi) * squash) for k in range(sides + 1)]
        for (r0, y0), (r1, y1) in zip(profile, profile[1:]):
            l = math.hypot(r1 - r0, y1 - y0) or 1; up, out = -(r1 - r0) / l, (y1 - y0) / l
            for (c0, s0), (c1, s1) in zip(A, A[1:]):
                a, b, c, d = (x + r0 * c0, y + y0, z + r0 * s0), (x + r0 * c1, y + y0, z + r0 * s1), (x + r1 * c1, y + y1, z + r1 * s1), (x + r1 * c0, y + y1, z + r1 * s0)
                n0, n1 = (c0 * out, up, s0 * out), (c1 * out, up, s1 * out)
                self.add([a, b, c, a, c, d], [n0, n1, n1, n0, n1, n0], color, uv)
    def take(self, m): self.p += m.p; self.n += m.n; self.c += m.c; self.t += m.t; self.count += m.count
    def arrays(self): return np.vstack(self.p), np.vstack(self.n), np.vstack(self.c), np.vstack(self.t)

def write(path, nodes, materials=None):
    """nodes: {name: (origin, {material: Mesh})} or {name: (origin, Mesh)}. Vertices that agree in everything are shared."""
    j = {'asset': {'version': '2.0', 'generator': 'tools/bangkok'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [], 'materials': []}
    blob, size = [], 0; names = []; total = 0
    def view(a, stride=None, target=34962):
        nonlocal size
        b = a.tobytes(); b += b'\0' * (-len(b) % 4)
        j['bufferViews'].append({'buffer': 0, 'byteOffset': size, 'byteLength': len(b), 'target': target, **({'byteStride': stride} if stride else {})}); blob.append(b); size += len(b); return len(j['bufferViews']) - 1
    def accessor(a, kind, component, normalized=False, stride=None, bounds=False, target=34962):
        j['accessors'].append({'bufferView': view(a, stride, target), 'componentType': component, 'count': len(a), 'type': kind, **({'normalized': True} if normalized else {}), **({'min': [float(v) for v in a.min(0)], 'max': [float(v) for v in a.max(0)]} if bounds else {})}); return len(j['accessors']) - 1
    for name, (origin, meshes) in nodes.items():
        kids = []
        for mat, m in (meshes.items() if isinstance(meshes, dict) else [('Surface', meshes)]):
            if not m.count: continue
            if mat not in names:
                names.append(mat); o = (materials or {}).get(mat, {})
                j['materials'].append({'name': mat, 'pbrMetallicRoughness': {'baseColorFactor': [*o.get('color', (1, 1, 1)), 1], 'metallicFactor': o.get('metallic', 0), 'roughnessFactor': o.get('roughness', 0.85)}, **({'emissiveFactor': o['emissive']} if 'emissive' in o else {}), **({'doubleSided': True} if o.get('double') else {})})
            p, n, c, t = m.arrays(); p = p - np.asarray(origin, float)
            row = np.zeros(len(p), dtype=[('p', '<f4', 3), ('n', 'i1', 4), ('c', 'u1', 4), ('t', '<f4', 2)])
            row['p'] = np.round(p * (-1, 1, 1), 3) + 0.0; row['n'][:, :3] = np.round(n * (-127, 127, 127)); row['c'][:, :3] = c; row['c'][:, 3] = 255; row['t'] = t
            raw = row.view(np.dtype((np.void, row.dtype.itemsize))); _, first, back = np.unique(raw, return_index=True, return_inverse=True)
            # In the order of first use, which suits the cache of the graphics card.
            order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order)); u = row[first[order]]; idx = rank[back.reshape(-1)].astype(np.uint32)
            total += len(idx) // 3
            uv = np.array(u['t'])
            prim = {'attributes': {'POSITION': accessor(u['p'].copy(), 'VEC3', 5126, bounds=True), 'NORMAL': accessor(u['n'].copy(), 'VEC3', 5120, True, 4), 'COLOR_0': accessor(u['c'].copy(), 'VEC3', 5121, True, 4), 'TEXCOORD_0': accessor(uv, 'VEC2', 5126)}, 'indices': accessor(idx if len(u) > 65535 else idx.astype(np.uint16), 'SCALAR', 5125 if len(u) > 65535 else 5123, target=34963), 'material': names.index(mat)}
            j['meshes'].append({'name': f'{name}:{mat}', 'primitives': [prim]}); j['nodes'].append({'name': f'{name}:{mat}', 'mesh': len(j['meshes']) - 1}); kids.append(len(j['nodes']) - 1)
        if not kids: continue
        if len(kids) == 1 and kids[0] == len(j['nodes']) - 1: j['nodes'][-1].update(name=name, translation=[-origin[0], origin[1], origin[2]]); j['scenes'][0]['nodes'].append(kids[0]); continue
        j['nodes'].append({'name': name, 'translation': [-origin[0], origin[1], origin[2]], 'children': kids}); j['scenes'][0]['nodes'].append(len(j['nodes']) - 1)
    j['buffers'].append({'byteLength': size}); text = json.dumps(j, separators=(',', ':')).encode(); text += b' ' * (-len(text) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + size)); f.write(struct.pack('<II', len(text), 0x4E4F534A)); f.write(text); f.write(struct.pack('<II', size, 0x004E4942))
        for b in blob: f.write(b)
    print(f'{path}: {len(j["meshes"])} meshes, {total} triangles, {(28 + len(text) + size) / 1e6:.1f} MB')
