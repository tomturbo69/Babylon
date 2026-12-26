"""Turns the drawn country into models: the ground, roads with their junctions, bridges, rails and pavements. Also writes what scripts and shaders need to know.
Usage: python build.py <Assets>"""
import math, pickle, sys
from collections import defaultdict
from design import *
from scipy.interpolate import RegularGridInterpolator
from scipy.spatial import Delaunay
import roads
from roads import Carver, Edge, STEP, frame, verge
from mesh import Mesh, linear, write
from PIL import Image

sys.modules['__main__'].Edge = Edge
A = Path(sys.argv[1]) if len(sys.argv) > 1 else None; TILE = 800
nodes, gates, K, E, ends, Y = pickle.load(open(WORK / 'roads.pickle', 'rb')); natural = np.load(WORK / 'natural.npy').astype(float); carve = Carver(E, ends, Y)
_n = RegularGridInterpolator((Z, X), natural, method='linear', bounds_error=False, fill_value=-11.0)
def height(x, z): x, z = np.asarray(x, float).ravel(), np.asarray(z, float).ravel(); return carve(x, z, _n(np.column_stack([z, x])))
class Tiles(dict):
    def __init__(self, name, size=TILE): self.name, self.size = name, size
    def at(self, x, z): i, j = math.floor(x / self.size), math.floor(z / self.size); return self.setdefault(f'{self.name} {i} {j}', (((i + .5) * self.size, 0, (j + .5) * self.size), Mesh()))[1]
    def save(self, file, **o): (A / 'Models/Country').mkdir(exist_ok=True); write(A / f'Models/Country/{file}.glb', {k: v for k, v in self.items() if v[1].count}, **o)

# --- Ground -----------------------------------------------------------------------------------------------------------------
def strip(e, off):
    """A line beside the middle of a road; in tight bends the inner one would cross itself."""
    d, r = frame(e.p); return e.p[:, :2] + r * off
def terrain(shore, river, lake):
    def look(a, x, z): return RegularGridInterpolator((Z, X), a, bounds_error=False, fill_value=-900.0)(np.column_stack([z, x]))
    done = np.load(WORK / 'carved.npy').astype(float); pts = []
    # Finer where a coarse square would miss the shape of the ground.
    hill = np.clip((done - 20) / 60, 0, 1); keep = np.zeros((N, N), bool); n = (N - 1); keep[::16, ::16] = True
    for step in (16, 8, 4, 2):
        h = step // 2; ii = np.arange(0, N, step); coarse = RegularGridInterpolator((ii, ii), done[::step, ::step], bounds_error=False, fill_value=None)(np.stack(np.meshgrid(np.arange(0, N, h), np.arange(0, N, h), indexing='ij'), -1)); err = np.abs(coarse - done[::h, ::h]); keep[::h, ::h] |= err > 0.22 + 0.75 * hill[::h, ::h]
    keep &= shore > -330; keep |= (np.add.outer(np.arange(N), np.arange(N)) % 16 == 0) & False
    pts.append(np.column_stack([XX[keep], ZZ[keep]])); base = np.vstack(pts)
    # Rows along the coast and the banks, so that the water's edge is no zigzag.
    # Grid points give way to the edges of the roads.
    centre = np.vstack([np.column_stack([e.p[:, :2], np.full(len(e.p), e.width / 2 + verge(e) + 2.4), e.bridge]) for e in E]); centre = centre[centre[:, 3] < 0.5]; t = cKDTree_(centre[:, :2]); d, i = t.query(base, distance_upper_bound=40); ok = np.isfinite(d); hit = ok.copy(); hit[ok] = d[ok] < centre[i[ok], 2]; base = base[~hit]
    rows = []
    for e in E:
        w = e.width / 2 + verge(e) - 0.2; step = 1 if e.kind < 3 and not e.urban else 2
        for off in (-w, w, -(w + 3.4), w + 3.4):
            q = strip(e, off); a = np.arange(len(q)) % step == 0; a &= ~e.bridge; q = q[a]
            # Not where another road or this one comes closer.
            dd, ii = t.query(q); lim = centre[ii, 2] - 2.4; rows.append(q[dd > abs(off) - 0.35 if abs(off) < w + 1 else dd > lim + 1.8])
    corners = []
    for k, poly in PATCH.items():
        ring = poly.buffer(1.4 if not URBAN[k] else 3.0, quad_segs=3).exterior; corners.append(np.array([ring.interpolate(s).coords[0] for s in np.arange(0, ring.length, 3.5)]))
    edges_ = [b for _, b in paved()]; rows += [np.array(b.buffer(o, join_style='mitre').exterior.segmentize(18).coords)[:-1] for b in edges_ for o in (.4, -2)]
    frame_ = [CITY.exterior.segmentize(20), FIELD.exterior.segmentize(20)]; edges = np.vstack([np.array(f.coords)[:-1] for f in frame_])
    P = np.vstack([base, *rows, *corners, edges]); P = P[shapely.disjoint(CITY.union(FIELD).buffer(-0.5), shapely.points(P))]
    _, u = np.unique(np.round(P / 0.6), axis=0, return_index=True); P = P[np.sort(u)]
    T = Delaunay(P).simplices; c = P[T].mean(1); y = height(P[:, 0], P[:, 1]); edge_ = shapely.dwithin(shapely.points(P), CITY.exterior, 0.6) | shapely.dwithin(shapely.points(P), FIELD.exterior, 0.6); y[edge_] = np.minimum(y[edge_], -0.06)
    pave = unary_union([b for _, b in paved()]).buffer(-1); shapely.prepare(pave); y[shapely.contains_xy(pave, P[:, 0], P[:, 1])] -= 1.3
    # Nothing below the asphalt, inside the town, or far out in the sea.
    out = shapely.contains_xy(CITY, c[:, 0], c[:, 1]) | shapely.contains_xy(FIELD, c[:, 0], c[:, 1]) | (look(shore, c[:, 0], c[:, 1]) < -300)
    dd, ii = t.query(c, distance_upper_bound=40); ok = np.isfinite(dd); on = np.zeros(len(c), bool); on[ok] = dd[ok] < np.where(centre[ii[ok], 2] - 2.4 - 0.5 > 0, centre[ii[ok], 2] - 2.4 - 0.45, 0)
    hole = unary_union([p.buffer(0.9 if not URBAN[k] else 2.4) for k, p in PATCH.items()]); shapely.prepare(hole); on |= shapely.contains_xy(hole, c[:, 0], c[:, 1]); T = T[~(out | on)]; c = c[~(out | on)]
    e = 5.0; gx = (height(P[:, 0] + e, P[:, 1]) - height(P[:, 0] - e, P[:, 1])) / (2 * e); gz = (height(P[:, 0], P[:, 1] + e) - height(P[:, 0], P[:, 1] - e)) / (2 * e); normal = np.column_stack([-gx, np.ones(len(P)), -gz]); normal /= np.linalg.norm(normal, axis=1)[:, None]
    V = np.column_stack([P[:, 0], y, P[:, 1]]); tiles = Tiles('Land'); key = np.floor(c / TILE).astype(int)
    for i, j in np.unique(key, axis=0):
        q = T[(key[:, 0] == i) & (key[:, 1] == j)].ravel(); tiles.at((i + .5) * TILE, (j + .5) * TILE).add(V[q], normal[q], (255, 255, 255), (0, 0))
    print(len(P), 'points,', len(T), 'triangles of ground'); tiles.save('Ground')

# --- Roads ------------------------------------------------------------------------------------------------------------------
"""Second colour channel times 20; Road.pbr.glsl has the same list."""
PLAIN_, LANES_, DUAL, ONEWAY, VERGE, DECK, RAIL, WALK_, KERB_ = range(9)
def style(e): return DUAL if e.lanes > 1 and not e.one else ONEWAY if e.one else LANES_ if e.width > 6.2 else PLAIN_
def patches():
    out, urban = {}, {}
    for k, l in ends.items():
        if k[0] == 'gate' or (len(l) < 2): continue
        parts = []
        for e, sign in l:
            cut = e.cut[0 if sign > 0 else 1] + 0.05; line = LineString(e.p[:, :2] if sign > 0 else e.p[::-1, :2]); parts.append(shapely.ops.substring(line, 0, min(cut, line.length)).buffer(e.width / 2, cap_style='flat', join_style='round'))
        g = unary_union(parts + [Point(k).buffer(min(e.width for e, _ in l) / 2)]); g = g.buffer(5, quad_segs=5).buffer(-5, quad_segs=5).union(g).buffer(0.01)
        out[k] = max(polys(g), key=lambda p: p.area); urban[k] = any(e.urban for e, _ in l)
    return out, urban
def polys(g):
    if g.is_empty: return []
    return [g] if g.geom_type == 'Polygon' else [p for q in getattr(g, 'geoms', []) for p in polys(q)]
import shapely.ops
from scipy.spatial import cKDTree as cKDTree_
PATCH, URBAN = patches()

def pieces(e):
    """The stretch between both junctions with distances along it."""
    n = len(e.p); d = np.linspace(0, e.length, n); a, b = e.cut[0], e.length - e.cut[1]; t = np.r_[a, d[(d > a + 0.6) & (d < b - 0.6)], b]; dirs, right = frame(e.p); f = lambda v: np.interp(t, d, v)
    # Straight and even stretches need fewer cuts.
    q = np.column_stack([f(e.p[:, 0]), f(e.y), f(e.p[:, 1])]); r = np.column_stack([f(right[:, 0]), f(right[:, 1])]); r /= np.linalg.norm(r, axis=1)[:, None]; keep = [0]
    for i in range(1, len(t) - 1):
        k = keep[-1]; m = np.arange(k + 1, i + 1); s = (t[m] - t[k]) / (t[i + 1] - t[k]); err = np.abs(q[k] + s[:, None] * (q[i + 1] - q[k]) - q[m]).max()
        if err > 0.035 or t[i + 1] - t[k] > 60: keep.append(i)
    keep.append(len(t) - 1); g = nd.maximum_filter1d(np.interp(t, d, e.bridge.astype(float)), 3) > 0.5
    return t[keep], q[keep], r[keep], g[keep]
def sheet(tiles, q, r, t, o0, o1, y0, y1, color, up=(0, 1, 0), uv=None):
    """A strip along a road between two distances from its middle."""
    a = q + np.column_stack([r[:, 0] * o0, np.full(len(q), y0), r[:, 1] * o0]); b = q + np.column_stack([r[:, 0] * o1, np.full(len(q), y1), r[:, 1] * o1])
    for i in range(len(q) - 1):
        side = np.array([r[i, 0], 0, r[i, 1]]); n = np.array(up[0] * side + (0, up[1], 0)); d = q[i + 1] - q[i]; d = d / (np.linalg.norm(d) or 1); n = n - d * np.dot(n, d); n /= np.linalg.norm(n) or 1; u0, u1 = (o0, o1) if uv is None else uv
        tiles.at(*((q[i] + q[i + 1]) / 2)[[0, 2]]).add([a[i], b[i], b[i + 1], a[i], b[i + 1], a[i + 1]], n, color, [(u0, t[i]), (u1, t[i]), (u1, t[i + 1]), (u0, t[i]), (u1, t[i + 1]), (u0, t[i + 1])])
def closed():
    """Red and white blocks across the lanes that still end at the edge of the town, before the airfield."""
    from town import network; _, edges, _ = network(); m = Mesh(); used = {k[1] for e in E for k in (e.a, e.b) if k[0] == 'gate'}; from buildings import PLAIN
    for g in set(gates) - used:
        e = next(e for e in edges if g in (e['a'], e['b'])); x, y, z = nodes[g]; k, i = -e['width'] / 2 - 1.6, 0; X0, Z0, X1, Z1 = CITY.bounds; ox, oz = (-1, 0) if x < X0 + 9 else (1, 0) if x > X1 - 9 else (0, -1) if z < Z0 + 9 else (0, 1)
        while k < e['width'] / 2 + 1.6: m.box((x + ox + abs(oz) * (k + .75), y, z + oz + abs(ox) * (k + .75)), (1.46, .95, .45), linear('#c8321f' if i % 2 else '#e6e2d8'), math.atan2(ox, oz), (256 * PLAIN, 0)); k += 1.5; i += 1
    (A / 'Models/Country').mkdir(exist_ok=True); write(A / 'Models/Country/Barriers.glb', {'Barriers': ((0, 0, 0), m)})
def build_roads():
    R, B, G, W = Tiles('Road'), Tiles('Bridge'), Tiles('Rail', 400), Tiles('Walk'); rail_m = 0
    for e in E:
        t, q, r, bridge = pieces(e); w = e.width / 2; code = lambda k: (min(255, round(w * 20)), k * 20 + 10, e.lanes * 40 + (5 if e.name else 0)); v = verge(e)
        sheet(R, q, r, t, -w, w, 0, 0, code(style(e)))
        ground = ~bridge
        for s in (-1, 1):
            if not e.urban and not getattr(e, 'high', 0):
                run = [k for k in range(len(t) - 1) if ground[k] or ground[k + 1]]
                for k in run: sheet(R, q[k:k + 2], r[k:k + 2], t[k:k + 2], s * w, s * (w + v), 0, -0.1, code(VERGE)); sheet(R, q[k:k + 2], r[k:k + 2], t[k:k + 2], s * (w + v), s * (w + v + 0.7), -0.1, -0.9, code(VERGE), (s * 0.7, 0.7, 0))
            on = [k for k in range(len(t) - 1) if bridge[k] and bridge[k + 1] or (getattr(e, 'high', 0) and max(q[k][1], q[k + 1][1]) > 0.6)]
            for k in on:
                a, b, c = q[k:k + 2], r[k:k + 2], t[k:k + 2]; o = s * (w + 0.35)
                sheet(B, a, b, c, s * w, s * w, 0, 0.85, code(DECK), (-s, 0, 0)); sheet(B, a, b, c, s * w, o, 0.85, 0.85, code(DECK)); sheet(B, a, b, c, o, o, 0.85, -1.3, code(DECK), (s, 0, 0)); sheet(B, a, b, c, 0, o, -1.3, -1.3, code(DECK), (0, -1, 0))
            if e.kind > 1 and not e.urban and not getattr(e, 'high', 0) or e.cls == 'lane':
                # Steel rails where the ground falls away on that side.
                far = q[:, [0, 2]] + r * s * (w + 11); fall = q[:, 1] - height(far[:, 0], far[:, 1]) > 2.6; fall = nd.binary_dilation(fall) if len(fall) > 2 else fall
                for k in range(len(t) - 1):
                    if not (fall[k] and fall[k + 1]) or bridge[k] and bridge[k + 1]: continue
                    a, b, c = q[k:k + 2], r[k:k + 2], t[k:k + 2]; o = s * (w + 0.75); rail_m += c[1] - c[0]
                    for y0, y1, dx in ((0.46, 0.56, 0.05), (0.56, 0.66, -0.05), (0.66, 0.76, 0.05)): sheet(G, a, b, c, o - s * (dx + .05), o + s * (dx - .05), y0, y1, code(RAIL), (-s, 0, 0)); sheet(G, a, b, c, o - s * (dx + .05), o + s * (dx - .05), y0, y1, code(RAIL), (s, 0, 0))
                    m = max(1, round((c[1] - c[0]) / 4))
                    for i in range(m): p = a[0] + (a[1] - a[0]) * i / m; G.at(p[0], p[2]).box((p[0] + b[0][0] * (o + s * .12), p[1] - 0.6, p[2] + b[0][1] * (o + s * .12)), (0.12, 1.32, 0.12), code(RAIL), math.atan2(*b[0]))
        # Columns below bridges.
        n = len(e.p); d = np.linspace(0, e.length, n); _, right = frame(e.p); last = -99
        for k in range(n):
            if not e.bridge[k] and not (getattr(e, 'high', 0) and e.y[k] > 2.5) or d[k] - last < 27: continue
            x, z = e.p[k, :2]; low = float(height([x], [z])[0]); 
            if e.y[k] - low < 2.6: continue
            if getattr(e, 'high', 0) and any(o is not e and not getattr(o, 'high', 0) and np.min(np.hypot(o.p[:, 0] - x, o.p[:, 1] - z)) < o.width / 2 + 2 for o in E): continue
            last = d[k]; yaw = math.atan2(right[k][0], right[k][1]) + math.pi / 2; c = (10, DECK * 20 + 10, 0); B.at(x, z).box((x, e.y[k] - 2.5, z), (min(e.width, 13), 1.25, 1.8), c, yaw, bottom=True)
            for o in ((0,) if e.width < 11 else (-e.width * .27, e.width * .27)): B.at(x, z).box((x + right[k][0] * o, low - 1.5, z + right[k][1] * o), (1.5, e.y[k] - 2.4 - low + 1.5, 1.7), c, yaw)
    for k, p in PATCH.items():
        y = Y[k]; m = R.at(*k); m.flat(p, y, (255, PLAIN_ * 20 + 10, 0), world=True)
        if not URBAN[k]:
            c = list(p.exterior.coords); outer = p.exterior
            for a, b in zip(c, c[1:]):
                l = math.dist(a, b)
                if l < 0.02: continue
                # Counter-clockwise or not: outwards is where the area is not.
                nx, nz = (b[1] - a[1]) / l, -(b[0] - a[0]) / l; mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                if p.contains(Point(mx + nx * .05, mz + nz * .05)): nx, nz = -nx, -nz
                if any(e.p[:, 0].min() - 9 < mx < e.p[:, 0].max() + 9 and LineString(e.p[:, :2]).distance(Point(mx + nx * .4, mz + nz * .4)) < e.width / 2 - 0.05 for e, _ in ends[k]): continue
                f = lambda q, o, h: (q[0] + nx * o, y + h, q[1] + nz * o)
                for (o0, h0), (o1, h1) in (((0, 0), (1.4, -.1)), ((1.4, -.1), (2.1, -.9))): m.add([f(a, o0, h0), f(b, o0, h0), f(b, o1, h1), f(a, o0, h0), f(b, o1, h1), f(a, o1, h1)], np.array((nx * (.1 if o0 == 0 else .7), 1 if o0 == 0 else .7, nz * (.1 if o0 == 0 else .7))), (200, VERGE * 20 + 10, 0), (0, 0))
    # Pavements of the suburbs: one flat area with the streets cut out.
    flat = [e for e in E if e.urban]; low = lambda e: LineString(e.p[~e.bridge & (e.y < 0.05)][:, :2]) if (~e.bridge & (e.y < 0.05)).sum() > 1 else None; lines = [(l, e) for e in flat if (l := low(e)) is not None]
    street = unary_union([l.buffer(e.width / 2, cap_style='flat') for l, e in lines] + [p for k, p in PATCH.items() if abs(Y[k]) < 0.05]); allroads = unary_union([street] + [LineString(e.p[:, :2]).buffer(e.width / 2 + 0.4, cap_style='flat') for e in E if not e.urban]); walk = unary_union([l.buffer(e.width / 2 + 3.0, cap_style='flat') for l, e in lines] + [p.buffer(3.0) for k, p in PATCH.items() if URBAN[k] and abs(Y[k]) < .05]).difference(allroads.buffer(0.005)).difference(CITY.union(FIELD).buffer(0.02)).difference(ribbon(curve(NORTH)).union(ribbon(curve(SOUTH))).buffer(3))
    walk = shapely.set_precision(walk, 0.01); shapely.prepare(walk)
    size = 400; x0, z0, x1, z1 = walk.bounds
    for i in range(math.floor(x0 / size), math.ceil(x1 / size)):
        for j in range(math.floor(z0 / size), math.ceil(z1 / size)):
            cell = box(i * size, j * size, (i + 1) * size, (j + 1) * size); m = W.at((i + .5) * size, (j + .5) * size)
            for p in polys(walk.intersection(cell)):
                if p.area < 0.5: continue
                m.flat(p, 0.15, (255, 255, 255), (3, 0))
                for ring in (p.exterior, *p.interiors):
                    c = list(ring.coords); s = 0
                    for a, b in zip(c, c[1:]):
                        d = math.dist(a, b)
                        if d < 0.02 or (abs(a[0] - b[0]) < 1e-6 and abs(a[0] / size - round(a[0] / size)) < 1e-6) or (abs(a[1] - b[1]) < 1e-6 and abs(a[1] / size - round(a[1] / size)) < 1e-6): continue
                        if p.contains(Point((a[0] + b[0]) / 2 + (b[1] - a[1]) / d * .05, (a[1] + b[1]) / 2 - (b[0] - a[0]) / d * .05)): a, b = b, a
                        m.wall(a, b, -0.12, 0.15, (255, 255, 255), (7, s), (7, s + d)); s += d
    pickle.dump(walk, open(WORK / 'walk.pickle', 'wb')); print('rails', round(rail_m), 'm'); closed(); R.save('Roads'); B.save('Bridges'); G.save('Rails'); W.save('Walks')

def pictures(s):
    """What grows and stands where, for shaders and scripts."""
    done = np.load(WORK / 'carved.npy').astype(float); shore = s['shore']; road = distance(inside(unary_union([LineString(e.p[:, :2]).buffer(e.width / 2 + 5) for e in E])))
    gz, gx = np.gradient(done, CELL); steep = np.hypot(gx, gz); urban = np.maximum(smooth(30, 0, distance(inside(SUBURB))), 0); hill = smooth(6, 30, s['lift']); clump = noise(330, 91, 4, .6)
    forest = np.clip(hill * (0.92 + 0.25 * clump) + smooth(0.25, 0.7, clump) * 0.75 * (1 - hill), 0, 1) * smooth(-1.1, 1.2, done) * smooth(25, 90, shore) * (1 - urban) * smooth(2, 14, road) * smooth(1.5, 1.05, steep) * (1 - 0.94 * smooth(-60, 30, -distance(inside(AIRPORT.buffer(60))) + 30)) * (s['lake'] > 1.08) * (s['river'] > 12)
    for x, z, a, b, _ in LEVEL[1:]: forest *= 1 - 0.8 * smooth(90, 0, np.maximum(np.abs(XX - x) - a, np.abs(ZZ - z) - b))
    forest *= 1 - 0.9 * smooth(260, 170, distance(inside(BAY)))
    forest = np.maximum(forest, urban * np.clip(.10 + .5 * clump, .03, .4) * smooth(1, 8, road) * (shapely.contains_xy(CITY.buffer(3), XX, ZZ) == 0) * (s['river'] > 12))
    field = (1 - hill) * (1 - urban) * smooth(150, 260, shore) * (1 - smooth(0.3, 0.6, forest)) * (s['river'] > 40) * (distance(inside(AIRPORT)) > 80) * smooth(0.12, 0.05, steep)
    for x, z, a, b, _ in LEVEL[1:]: field *= smooth(0, 60, np.maximum(np.abs(XX - x) - a, np.abs(ZZ - z) - b))
    B = np.clip(128 + shore / 2, 0, 255); B = np.where(s['river'] < 60, np.minimum(B, np.clip(128 + (s['river'] - distance(s['river'] > 0)) / 2, 0, 255)), B)
    im = np.stack([forest * 255, field * 255, B], -1); Image.fromarray(np.round(im).astype(np.uint8)[::-1]).save(A / 'Textures/Country.png', optimize=True)
    (A / 'Data').mkdir(exist_ok=True)
    # Zero is where nothing may grow, not even a single tree: roads, houses, runways.
    free = (distance(inside(unary_union([*[b for _, b in paved()], pickle.load(open(WORK / 'built.pickle', 'rb')).buffer(2)]))) > 5) & (road > 5) & (distance(inside(AIRPORT)) > 5)
    with open(A / 'Data/Country.bin', 'wb') as f: f.write(np.round(done * 32).astype('<i2').tobytes()); f.write((np.maximum(np.round(forest * 255), 2) * free).astype(np.uint8).tobytes()); f.write(np.round(field * 255).astype(np.uint8).tobytes())
    # The map in the corner of the screen: relief, water, woods, fields.
    n = 1 / np.sqrt(gx * gx + gz * gz + 1); light = np.clip((-gx * -.55 - gz * .5 + .67) * n, 0, 1.2)[..., None]; c = lambda *v: np.array(v, float); img = c(196, 193, 158) * np.ones((N, N, 1)); img += (c(206, 200, 140) - img) * (field[..., None] * .55); img += (c(134, 162, 112) - img) * (forest[..., None] * .85); img += (c(172, 160, 138) - img) * smooth(330, 600, done)[..., None] * .7; img = img * (.52 + .72 * light); sand = smooth(1.3, .3, done) * smooth(90, 50, shore); img += (c(232, 217, 176) - img) * sand[..., None]
    img = np.where(((done < -1.1) | (s['lake'] < 1.0))[..., None], c(43, 143, 168) + (c(92, 186, 190) - c(43, 143, 168)) * smooth(-140, 0, shore)[..., None], img); town_ = inside(SUBURB)[..., None]; img = np.where(town_ & (done > -1)[..., None], c(201, 193, 178), img)
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)[::-1]).resize((2048, 2048), Image.LANCZOS).save(A / 'Textures/CountryMap.jpg', quality=88)
    np.save(WORK / 'forest.npy', forest); np.save(WORK / 'field.npy', field)
def lake(s):
    """The water of the mountain lake: squares where the ground lies lower."""
    level = LAKE[4] - 0.4; done = np.load(WORK / 'carved.npy'); m = Mesh(); on = nd.binary_dilation((s['lake'] < 1.02) & (done < level), iterations=2) & (s['lake'] < 1.3); c = on[:-1, :-1] | on[1:, :-1] | on[:-1, 1:] | on[1:, 1:]
    for j in np.flatnonzero(c.any(1)):
        i = np.flatnonzero(c[j])
        for run in np.split(i, np.flatnonzero(np.diff(i) > 1) + 1):
            for k in range(run[0], run[-1] + 1, 12): a, b, z = X[k], X[min(k + 12, run[-1] + 1)], Z[j]; m.quad((a, level, z), (b, level, z), (b, level, z + CELL), (a, level, z + CELL), (255, 255, 255), ((0, 0),) * 4, (0, 1, 0))
    write(A / 'Models/Country/Lake.glb', {'Lake': ((0, 0, 0), m)})
if __name__ == '__main__':
    # Every part can also be made alone: python build.py <Assets> roads
    s = shape(); parts = {'lake': lambda: lake(s), 'roads': build_roads, 'ground': lambda: terrain(s['shore'], s['river'], s['lake']), 'pictures': lambda: pictures(s)}
    for k in sys.argv[2:] or parts: parts[k]()
