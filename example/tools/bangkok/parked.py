"""Light copies of vehicles that only stand around: rows of motorbikes, and cars in the yards. Needs fast-simplification."""
import io, json, math, struct, sys
from pathlib import Path
import numpy as np, fast_simplification
from PIL import Image
from scipy.spatial import cKDTree
from mesh import Mesh, linear, write
from buildings import PLAIN
SOURCE = Path(__file__).parents[2] / 'Assets/Models/Vehicles'
def load(name):
    """Position, normal, colour, kind of every material, with all nodes in place."""
    raw = (SOURCE / f'{name}.glb').read_bytes(); n = struct.unpack('<I', raw[12:16])[0]; j = json.loads(raw[20:20 + n]); data = raw[28 + n:]
    def read(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = {5126: 'f4', 5123: 'u2', 5125: 'u4', 5121: 'u1'}[a['componentType']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        return np.frombuffer(data, t, a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, k)
    def image(i): v = j['bufferViews'][j['images'][j['textures'][i]['source']]['bufferView']]; o = v.get('byteOffset', 0); return np.asarray(Image.open(io.BytesIO(data[o:o + v['byteLength']])).convert('RGB'))
    out = {}
    for node in j['nodes']:
        if 'mesh' not in node: continue
        move, flip = np.array(node.get('translation', (0, 0, 0))), abs(node.get('rotation', (0, 0, 0, 1))[1]) > 0.5
        for p in j['meshes'][node['mesh']]['primitives']:
            m = j['materials'][p['material']]; name_ = m['name']
            if name_ == 'Label': continue
            P, N, I = read(p['attributes']['POSITION']).astype('f8'), read(p['attributes']['NORMAL']).astype('f8'), read(p['indices']).reshape(-1, 3).astype('i8')
            if flip: P, N = P * (-1, 1, -1), N * (-1, 1, -1)
            t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture'); C = None
            if t: im = image(t['index']); uv = read(p['attributes']['TEXCOORD_0']) % 1.0; C = im[np.minimum((uv[:, 1] * im.shape[0]).astype(int), im.shape[0] - 1), np.minimum((uv[:, 0] * im.shape[1]).astype(int), im.shape[1] - 1)]
            out.setdefault(name_, []).append((P + move, N, I, C))
    return out
def light(name, share):
    """The same with fewer triangles: a list of corner positions, normals and colours per material."""
    done = []
    for kind, parts in load(name).items():
        at = np.cumsum([0] + [len(p[0]) for p in parts]); P = np.vstack([p[0] for p in parts]); N = np.vstack([p[1] for p in parts]); I = np.vstack([p[2] + o for p, o in zip(parts, at)]); C = np.vstack([p[3] for p in parts]) if parts[0][3] is not None else None
        # Seams have doubled corners, which must be one for the surface to stay closed.
        _, first, back = np.unique(np.round(P, 4), axis=0, return_index=True, return_inverse=True); W, F = P[first], back.reshape(-1)[I]; F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
        V, F = fast_simplification.simplify(W.astype('f4'), F.astype('i4'), target_reduction=1 - share, agg=5); T = V[F]; n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); l = np.linalg.norm(n, axis=1); T, n = T[l > 1e-9], n[l > 1e-9] / l[l > 1e-9, None]
        near = cKDTree(P).query(T.reshape(-1, 3), k=6)[1].reshape(-1, 3, 6); fit = np.einsum('abcd,ad->abc', N[near], n); best = np.take_along_axis(near, fit.argmax(2)[..., None], 2)[..., 0]; soft = np.where(fit.max(2)[..., None] > 0.6, N[best], n[:, None])
        done.append((kind, T, soft, C[best] if C is not None else None))
    return done
def lay(m, shape, paint, x=0.0, z=0.0, yaw=0.0, lean=0.0):
    s, c = math.sin(yaw), math.cos(yaw); a, b = math.sin(lean), math.cos(lean); R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]) @ np.array([[b, a, 0], [-a, b, 0], [0, 0, 1]])
    for kind, T, N, C in shape:
        p, n = T.reshape(-1, 3) @ R.T + (x, 0, z), N.reshape(-1, 3) @ R.T; k = len(p); col = np.array([linear('#%02x%02x%02x' % tuple(q)) for q in C.reshape(-1, 3)]) if C is not None else np.tile(linear('#0c1114') if kind == 'Glass' else linear(paint), (k, 1))
        m.add(p, n, col, np.tile(np.array([256 * (PLAIN if kind == 'Parts' else 25), 0], 'f4'), (k, 1)))
if __name__ == '__main__':
    import random
    rng = random.Random(4); bikes = [light('WinBike', 0.11), light('DeliveryBike', 0.16)]; out = sys.argv[1]
    for i in range(3):
        m = Mesh()
        for k in range(6): lay(m, bikes[rng.random() < 0.3], rng.choice(['#a5121c', '#15356e', '#17191c', '#d8d8d4', '#1d6b3f', '#c2571a', '#6a6f75']), (k - 2.5) * 0.72 + rng.uniform(-.06, .06), rng.uniform(-.12, .12), rng.uniform(-.09, .09), 0.13)
        write(f'{out}/BikeRow{i + 1}.glb', {'BikeRow': ((0, 0, 0), m)})
    for name, file, paint in (('Altis', 'ParkedAltis', '#c9ccce'), ('Altis', 'ParkedAltisBlack', '#15171a'), ('ThaiSuv', 'ParkedSuv', '#e6e6e2'), ('ThaiPickup', 'ParkedPickup', '#7d2020'), ('ThaiPickup', 'ParkedPickupGrey', '#767c82')):
        m = Mesh(); lay(m, light(name, 0.17), paint); write(f'{out}/{file}.glb', {'Parked': ((0, 0, 0), m)})
