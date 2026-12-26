"""Country roads and suburb streets: where they run, how they climb, and how the ground gives way to them. Kept in roads.pickle for everything that follows."""
import json, math, pickle, subprocess, sys
from collections import defaultdict
from design import *
from scipy.spatial import cKDTree
sys.path.insert(0, str(Path(__file__).parents[1] / 'bangkok'))

R = 20
"""kind as in Assets/Scripts/lib/net.ts, lanes each way, width of the asphalt, steepest climb, sharpest radius."""
CLASS = {'highway': (4, 2, 15.6, 0.055, 160), 'coast': (3, 1, 9.0, 0.07, 70), 'mountain': (2, 1, 7.6, 0.105, 15), 'lane': (1, 1, 6.0, 0.10, 14), 'track': (1, 1, 4.6, 0.15, 11)}
class Way: pass
"""Corners of the outer ring, and the places where country roads leave it."""
W0, E0, S0, N0 = -2700, 2640, -1580, 1740
J = {'east': (E0, 83), 'port': (E0, -632), 'north': (1084, N0), 'rice': (-1060, N0), 'west': (W0, 640), 'south': (502, S0), 'pier': (-1562, S0), 'farm': (E0, 848), 'airport': (3560, -430), 'shore': (5300, -330), 'bay': (5320, 2890), 'headland': (5390, 6390), 'village': (1560, 2420), 'saddle': (2560, 4330), 'bayroad': (5010, 3780),
     'rock': (5520, 5300), 'capes': (3700, 6760), 'northbay': (-200, 6620), 'nw': (-3300, 6780), 'westsea': (-4180, 3300), 'westvillage': (-4080, 860), 'sw': (-3650, -1700), 'mouth': (-1450, -2470), 'sands': (520, -2520), 'aside': (2420, -2560), 'tip': (5560, -2380), 'fields': (-800, 2800), 'lake': (-330, 4160), 'lakeeast': (560, 4560), 'orchard': (3350, 1250), 'southbay': (5290, 1020), 'gatehouse': (3480, -700), 'mid': (1500, 3640), 'summit': (2700, 4640)}
def wish(name, cls, *via, **more): return dict(name=name, cls=cls, via=[J[v] if isinstance(v, str) else v for v in via], ends=(via[0], via[-1]), grade=CLASS[cls][3] * 0.9, bridge=cls in ('highway', 'coast'), **more)
WISHES = [
    wish('Bangna Highway', 'highway', 'east', 'airport', **{'from': [1, 0]}), wish('Bangna Highway', 'highway', 'airport', 'shore'), wish('Sunrise Highway', 'highway', 'shore', 'southbay'), wish('Sunrise Highway', 'highway', 'southbay', 'bay'), wish('Beach Road', 'coast', 'bay', 'bayroad'),
    wish('Cape Road', 'coast', 'bayroad', 'headland'), wish('Cape Road', 'coast', 'headland', 'capes'), wish('North Shore Road', 'coast', 'capes', 'northbay'), wish('North Shore Road', 'coast', 'northbay', 'nw'), wish('Sunset Road', 'coast', 'nw', 'westsea'), wish('Sunset Road', 'coast', 'westsea', 'westvillage'),
    wish('Sunset Road', 'coast', 'westvillage', 'sw'), wish('River Mouth Road', 'coast', 'sw', 'mouth'), wish('Gulf Road', 'coast', 'mouth', 'sands'), wish('Gulf Road', 'coast', 'sands', 'aside'), wish('Gulf Road', 'coast', 'aside', 'tip'), wish('Gulf Road', 'coast', 'tip', 'shore'),
    wish('Phaya Hill Road', 'mountain', 'saddle', (3700, 4120), 'headland', side=0.25, **{'from': [1, -0.3]}), wish('Phaya Hill Road', 'mountain', 'village', 'mid', to=[0, 1]), wish('Phaya Hill Road', 'mountain', 'mid', 'saddle', to=[1, 0.3], **{'from': [1, 0]}), wish('Summit Road', 'lane', 'saddle', 'summit', **{'from': [0, 1]}), wish('Hill Village Road', 'coast', 'north', 'village', **{'from': [0, 1]}),
    wish('Rice Road', 'coast', 'rice', 'fields', **{'from': [0, 1]}), wish('Lake Road', 'coast', 'fields', 'lake'), wish('Lake Road', 'mountain', 'lake', 'lakeeast'), wish('Lake Road', 'mountain', 'lakeeast', 'northbay'), wish('Forest Road', 'mountain', 'lakeeast', 'mid', to=[0, -1]),
    wish('West Road', 'coast', 'west', 'westvillage', **{'from': [-1, 0]}), wish('Gulf Highway', 'highway', 'south', 'sands', **{'from': [0, -1]}), wish('Pier Road', 'coast', 'pier', 'mouth', **{'from': [0, -1]}), wish('Orchard Road', 'coast', 'farm', 'orchard', **{'from': [1, 0]}), wish('Orchard Road', 'mountain', 'orchard', 'southbay'),
    wish('Fields Lane', 'lane', 'village', 'fields'), wish('Village Road', 'coast', 'village', 'orchard'), wish('Elephant Pass', 'mountain', 'westsea', (-2700, 5330), 'northbay'), wish('Long Bridge Road', 'coast', 'fields', 'westsea'), wish('Airport Road', 'highway', 'port', 'gatehouse', **{'from': [1, 0]}), wish('Airport Road', 'highway', 'gatehouse', 'airport')]
def search():
    s, h = ground(); step = R // CELL; k = nd.gaussian_filter(h, 1.2)[::step, ::step]; n = k.shape[0]; block = np.zeros((n, n), np.uint8); sub = lambda m: m[::step, ::step]
    block[sub(s['shore'] < 46)] = 2; block[sub(s['river'] < 14)] = 3; block[sub(s['lake'] < 1.16)] = 2; block[sub(inside(SUBURB.buffer(30, join_style='mitre')))] = 2; block[sub(inside(AIRPORT))] = 2; block[sub(inside(FIELD.buffer(40)))] = 2
    if True:
        # The very top, a little below the highest rock.
        t = np.unravel_index(np.argmax(np.where(np.hypot(XX - 2800, ZZ - 4700) < 900, nd.gaussian_filter(h, 4), 0)), h.shape); J['summit'] = (float(X[t[1]]), float(Z[t[0]]))
        # Room for the temple up there.
        lv = float(h[t]) - 22; h = h + (lv - h) * smooth(150, 62, np.hypot(XX - J['summit'][0], ZZ - J['summit'][1]))
        for w in WISHES: w['via'] = [J[w['ends'][0]], *w['via'][1:-1], J[w['ends'][1]]]
    # A gap in front of every place where a road leaves the ring.
    XS, ZS = XX[::step, ::step], ZZ[::step, ::step]
    for p in ('east', 'port', 'north', 'rice', 'west', 'south', 'pier', 'farm', 'airport', 'gatehouse'): block[np.hypot(XS - J[p][0], ZS - J[p][1]) < 75] = 0
    (0.55 * np.clip(noise(1300, 77, 3) + 0.35, 0, 1.4) * smooth(60, 5, h)).astype('<f4')[::step, ::step].tofile(WORK / 'wander.raw')
    k.astype('<f4').tofile(WORK / 'height.raw'); block.tofile(WORK / 'block.raw'); (WORK / 'wishes.json').write_text(json.dumps(dict(ox=OX, oz=OZ, cell=R, n=n, wishes=WISHES)))
    subprocess.run(['node', str(Path(__file__).with_name('route.mjs')), str(WORK)], check=True); return s, h

# --- Lines ------------------------------------------------------------------------------------------------------------------
STEP = 4.0
def resample(p, step=STEP):
    p = np.asarray(p, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[:, :2], axis=0), axis=1))]; n = max(2, int(round(d[-1] / step)) + 1); t = np.linspace(0, d[-1], n); return np.column_stack([np.interp(t, d, p[:, k]) for k in range(p.shape[1])])
def soften(p, wide):
    """Rounds the corners of a line; both ends stay where they are."""
    q = resample(p); s = wide / STEP; m = int(4 * s) + 1; pad = lambda a: np.concatenate([2 * a[0] - a[min(m, len(a) - 1):0:-1], a, 2 * a[-1] - a[-2:-min(m, len(a) - 1) - 2:-1]]); out = []
    for k in range(2): v = pad(q[:, k]); w = nd.gaussian_filter1d(v, s); j = min(m, len(q) - 1); out.append(w[j:j + len(q)])
    q = np.column_stack(out); return resample(q)
def frame(p):
    """Direction and right-hand side at every point."""
    d = np.gradient(p[:, :2], axis=0); d /= np.linalg.norm(d, axis=1)[:, None] + 1e-9; return d, np.column_stack([d[:, 1], -d[:, 0]])
class Edge: pass
def edge(a, b, pts, name, kind, lanes, width, grade, one=False, urban=False, raw=False, cls=''):
    e = Edge(); e.a, e.b, e.name, e.kind, e.lanes, e.width, e.grade, e.one, e.urban, e.cls = a, b, name, kind, lanes, width, grade, one, urban, cls; e.p = np.asarray(pts, float) if raw else resample(pts); e.fixed = None; return e

def leftovers():
    """Houses of the town that reach over its edge."""
    import struct; out = []
    for name in ('Houses', 'Towers'):
        b = (Path(__file__).parent / f'../../Assets/Models/Bangkok/{name}.glb').read_bytes(); n = struct.unpack('<I', b[12:16])[0]; g = json.loads(b[20:20 + n]); data = b[28 + n:]
        for node in g['nodes']:
            if 'mesh' not in node: continue
            for q in g['meshes'][node['mesh']]['primitives']:
                read = lambda a, kind, w: np.frombuffer(data, kind, a['count'] * w, g['bufferViews'][a['bufferView']].get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, w)
                a = g['accessors'][q['attributes']['POSITION']]
                if g['bufferViews'][a['bufferView']].get('byteStride', 12) != 12 or a['componentType'] != 5126: raise ValueError('another layout than expected')
                v = read(a, '<f4', 3) + np.array(node.get('translation', (0, 0, 0))); v = v * (-1, 1, 1)
                if 'indices' in q: i = g['accessors'][q['indices']]; v = v[read(i, {5123: '<u2', 5125: '<u4'}[i['componentType']], 1).ravel()]
                t = v.reshape(-1, 3, 3); x, z = t[..., 0], t[..., 2]; X0, Z0, X1, Z1 = CITY.bounds; far = ((x < X0 - 1) | (x > X1 + 1) | (z < Z0 - 1) | (z > Z1 + 1)).any(1); t = t[far & (t[..., 1].min(1) < 25)]
                out += [LineString(p[[0, 1, 2], ][:, [0, 2]]).buffer(1.5) for p in t]
    return unary_union(out).buffer(2).buffer(-1)
OUTSIDE = None
def suburbs(gates, edges, nodes):
    """Streets around the town that go on where the map of the town ends: a street along the edge, a loose grid, and a ring."""
    rng = np.random.default_rng(12); K = {}; E = []; X0, Z0, X1, Z1 = CITY.bounds
    def node(x, z, y=0.0): k = (round(x, 1), round(z, 1)); K.setdefault(k, y); return k
    wet = ribbon(curve(NORTH)).union(ribbon(curve(SOUTH))); shut = unary_union([wet.buffer(12), FIELD.buffer(45), box(-2300, -900, -2150, 900)])
    global OUTSIDE; OUTSIDE = leftovers(); shapely.prepare(OUTSIDE)
    from plan import HIGH
    def street(a, b, kind, lanes, width, name='', one=False, soft=False, bend=0.0):
        if a == b: return
        if not soft and (LineString([a, b]).intersects(shut) or LineString([a, b]).buffer(width / 2 + 1).intersects(OUTSIDE)): return
        E.append(edge(a, b, [a, b], name, kind, lanes, width, 0.055, one, True))
    # Which gates belong to which side: x or z along the edge, whether cars leave or enter there.
    sides = {'n': [], 's': [], 'e': [], 'w': []}; high = []
    for g in gates:
        q = next(e for e in edges if g in (e['a'], e['b'])); x, y, z = nodes[g]; side = 'w' if x < X0 + 9 else 'e' if x > X1 - 9 else 's' if z < Z0 + 9 else 'n'; way = 0 if not q['one'] else 1 if q['b'] == g else -1
        (high if y > 3 else sides[side]).append((x if side in 'ns' else z, g, q, way))
    out = {'n': lambda t, d: (t, Z1 + d), 's': lambda t, d: (t, Z0 - d), 'e': lambda t, d: (X1 + d, t), 'w': lambda t, d: (X0 - d, t)}
    join = {}
    def link(g, q, way, k):
        x, y, z = nodes[g]; a, b = ('gate', g), k
        if way < 0: a, b = b, a
        pa = (x, z) if a == ('gate', g) else a; pb = (x, z) if b == ('gate', g) else b
        # Closed off instead, see closed() in build.py.
        if LineString([pa, pb]).buffer(q['width'] * .3).intersects(OUTSIDE): return
        e = edge(a, b, [pa, pb], q['name'], q['kind'], q['lanes'], q['width'], 0.055, q['one'], True); E.append(e)
    ends = {'n': (-1790, X1 + NEAR), 's': (-1700, X1 + NEAR), 'e': (Z0 - NEAR, Z1 + NEAR), 'w': (Z0 - NEAR, Z1 + NEAR)}
    lines = {'n': [-1552, -1345, -1060, -740, -375, -120, 53, 300, 610, 850, 1084, 1397, 1660, 1884], 's': [-1562, -1296, -923, -600, -348, -61, 220, 502, 814, 1138, 1420, 1700], 'e': [-861, -632, -361, -110, 83, 280, 467, 660, 848], 'w': [-861, -690, -420, 476, 640, 780, 960]}
    big = {'n': (-1060, 1084), 's': (-1562, 502), 'e': (83, -632, 848), 'w': (640,)}; wide = {'n': (-375, 53, 610, 1884), 's': (-923, 1138), 'e': (-361,), 'w': ()}
    rows = [NEAR, 235, 435, FAR]
    for s in 'nsew':
        f = out[s]; lo, hi = ends[s]; ts = sorted(lines[s]); keep = {}
        # The street along the edge has a corner wherever something meets it. Gates close to a street of the grid end in the same place.
        at = {t: node(*f(t, NEAR)) for t in ts}
        for t, g, q, way in sides[s]:
            if s == 'w' and -385 < t < 385: continue
            near = min(ts, key=lambda u: abs(u - t)); k = at[near] if abs(near - t) < 27 else next((v for u, v in at.items() if abs(u - t) < 12), None) or at.setdefault(t, node(*f(t, NEAR))); link(g, q, way, k)
        chain = sorted(at.items()); corner = [node(*f(v, NEAR)) for v in (lo, hi)] if s in 'e' else []
        if s == 'e': chain = [(lo, corner[0]), *chain, (hi, corner[1])]
        if s == 'n': chain.append((hi, node(X1 + NEAR, Z1 + NEAR)))
        if s == 's': chain.append((hi, node(X1 + NEAR, Z0 - NEAR)))
        for (_, a), (_, b) in zip(chain, chain[1:]): street(a, b, 2, 1, 8.4, 'Rop Krung Road')
        shift = {(t, r): (rng.uniform(-14, 14), rng.uniform(-22, 22)) if r in rows[1:3] and t not in big[s] else (0, 0) for t in ts for r in rows}
        P = lambda t, r: node(*f(t + shift[t, r][0], r + shift[t, r][1])); lone = [t for t in ts]
        for t in lone:
            kind = (4, 2, 14.4) if t in big[s] else (3, 1, 9.6) if t in wide[s] else (1, 1, 6.4)
            for r, q in zip(rows, rows[1:]): street(P(t, r), P(t, q), *kind, {83: 'Rama IV Road', -632: 'Airport Road', 848: 'Orchard Road', 1084: 'Ratchadamri Road', 502: 'Naradhiwas Road', 53: 'Phaya Thai Road', -1562: 'Charoen Krung Road'}.get(t, ''))
        for r in rows[1:3]:
            for a, b in zip(lone, lone[1:]):
                if rng.random() < 0.88: street(P(a, r), P(b, r), 1, 1, 6.4)
        keep[s] = [(t, P(t, FAR)) for t in lone]
        # The ring.
        ring = [(t, k) for t, k in keep[s]]; join[s] = ring
    c = [node(W0, S0), node(W0, N0), node(E0, N0), node(E0, S0)]
    def ring(a, b, mid): 
        ks = [a, *mid, b]
        for p, q in zip(ks, ks[1:]): street(p, q, 4, 2, 15.6, 'Outer Ring Road', soft=True)
    ring(c[0], c[1], [k for _, k in join['w']]); ring(c[1], c[2], [k for _, k in join['n']]); ring(c[0], c[3], [k for _, k in join['s']]); ring(c[3], c[2], [k for _, k in join['e']])
    # The corners of the grid.
    for a, b in ((node(X1 + NEAR, Z1 + NEAR), (E0, N0)), (node(X1 + NEAR, Z0 - NEAR), (E0, S0))):
        street(a, node(*b), 3, 1, 9.6)
    # The expressway comes down to the ring.
    for t, g, q, way in high:
        x, y, z = nodes[g]; s = 'w' if x < X0 + 9 else 's' if z < 0 else 'n'
        if s == 'w': k = node(W0, -505); far = [(X0 - 260, z)]
        elif s == 's': k = min((k for _, k in join['s']), key=lambda k: abs(k[0] - x)); far = [(x, Z0 - 330)]
        else: k = min((k for _, k in join['n']), key=lambda k: abs(k[0] - x)); far = [(x, Z1 + 330)]
        # First along the piece of the old viaduct that sticks out over the edge.
        line = min((r.line for r in HIGH), key=lambda l: l.distance(Point(x, z))); s0 = line.project(Point(x, z)); own = [line.interpolate(s0 + o * d) for o in ((1,) if not CITY.contains(line.interpolate(s0 + 6)) else (-1,)) for d in range(8, 49, 8) if 0 < s0 + o * d < line.length]
        own = [(p.x, p.y) for p in own if not CITY.buffer(-1).contains(p)]; shift = own[-1] if own else (x, z); far = [(f[0] + (shift[0] - x if s != 'w' else 0), f[1] + (shift[1] - z if s == 'w' else 0)) for f in far]
        a, b = ('gate', g), k; pts = [(x, z), *own, *far, k]
        if way < 0: a, b, pts = b, a, pts[::-1]
        e = edge(a, b, soften(pts, 9), q['name'], q['kind'], q['lanes'], q['width'], 0.055, True, False); e.fixed = y; e.high = True; e.gate = way; E.append(e)
    # No side street crosses where a ramp is on its way down.
    ramps = unary_union([LineString(e.p[(t > 95) & (t < 225)][:, :2]).buffer(e.width / 2 + 1.5) for e in E if getattr(e, 'high', 0) for t in [np.arange(len(e.p)) * STEP if e.gate > 0 else (len(e.p) - 1 - np.arange(len(e.p))) * STEP]])
    E[:] = [e for e in E if getattr(e, 'high', 0) or e.name == 'Outer Ring Road' or not LineString(e.p[:, :2]).buffer(e.width / 2).intersects(ramps)]
    # The ring has a corner there too.
    if any(getattr(e, 'high', 0) and (W0, -505.0) in (e.a, e.b) for e in E):
        for e in list(E):
            if e.name == 'Outer Ring Road' and e.p[0][0] == W0 == e.p[-1][0] and min(e.p[0][1], e.p[-1][1]) < -505 < max(e.p[0][1], e.p[-1][1]): E.remove(e); street(e.a, (W0, -505.0), 4, 2, 15.6, e.name, soft=True); street((W0, -505.0), e.b, 4, 2, 15.6, e.name, soft=True)
    return K, E

def spread(wild, rounds=90):
    """Pushes roads, and the legs of hairpins, apart until there is room for a slope between them."""
    who = np.concatenate([np.full(len(e.p), i) for i, e in enumerate(wild)]); at = np.concatenate([np.arange(len(e.p)) for e in wild]) * STEP; long = np.array([len(e.p) for e in wild])[who] * STEP; half = np.array([e.width / 2 + 5.5 for e in wild])[who]; pts = np.vstack([e.p[:, :2] for e in wild]); begin = np.r_[0, np.cumsum([len(e.p) for e in wild])]
    A, B = [np.array([hash(q) for q in v])[who] for v in ([e.a for e in wild], [e.b for e in wild])]; hold = np.minimum(1, np.minimum(at, long - at - STEP) / 60)[:, None] ** 1.5
    def pairs():
        a, b = cKDTree(pts).query_pairs(2 * half.max(), output_type='ndarray').T; v = pts[b] - pts[a]; d = np.linalg.norm(v, axis=1); need = half[a] + half[b]; ok = d < need
        # Neighbours along the same road, and roads that part at a corner, may touch.
        ok &= (who[a] != who[b]) | (np.abs(at[a] - at[b]) > 52); fork = np.zeros(len(a), bool)
        for P, p in ((A, at), (B, long - at)):
            for Q, q in ((A, at), (B, long - at)): fork |= (P[a] == Q[b]) & (who[a] != who[b]) & (p[a] < 70) & (q[b] < 70)
        ok &= ~fork; return a[ok], b[ok], v[ok] / np.maximum(d[ok], .1)[:, None], (need - d)[ok]
    for _ in range(rounds):
        a, b, v, gap = pairs()
        if not len(a) or gap.max() < .8: break
        push = np.zeros_like(pts); n = np.full(len(pts), 1e-6); w = v * gap[:, None] * .5; np.add.at(push, a, -w); np.add.at(push, b, w); np.add.at(n, a, 1); np.add.at(n, b, 1); push = push / np.maximum(n, 1)[:, None] * 2.4
        for i in range(len(wild)): s = slice(begin[i], begin[i + 1]); push[s] = nd.gaussian_filter1d(push[s], 7.0, axis=0, mode='nearest')
        pts += push * hold
    a, b, v, gap = pairs(); print('roads that still lack room:', len(a), round(float(gap.max()), 1) if len(a) else 0)
    for i, e in enumerate(wild): q = pts[begin[i]:begin[i + 1]]; w = nd.gaussian_filter1d(np.vstack([np.repeat(q[:1], 9, 0), q, np.repeat(q[-1:], 9, 0)]), 1.2, axis=0)[9:-9]; w[0], w[-1] = q[0], q[-1]; e.p = resample(w)
def network(s, h):
    """All edges with their heights, and the corners where they meet."""
    from town import network as town_
    nodes, edges, gates = town_(); K, E = suburbs(gates, edges, nodes); ways = json.loads((WORK / 'ways.json').read_text())
    for w, p in zip(WISHES, ways):
        kind, lanes, width, grade, radius = CLASS[w['cls']]; a, b = (tuple(float(v) for v in J[k]) for k in w['ends']); p = [a, *[tuple(q) for q in p[1:-1]], b]
        q = soften(p, {'highway': 75, 'coast': 48, 'mountain': 13, 'lane': 12, 'track': 11}[w['cls']]); E.append(edge(a, b, q, w['name'], kind, lanes, width, grade, cls=w['cls']))
    spread([e for e in E if not e.urban and not getattr(e, 'high', 0)])
    ends = defaultdict(list)
    for e in E: ends[e.a].append((e, 1)); ends[e.b].append((e, -1))
    look = lambda a, x, z: nd.map_coordinates(a, [(np.asarray(z) - OZ) / CELL, (np.asarray(x) - OX) / CELL], order=1, mode='nearest')
    soft = nd.gaussian_filter(h, 2.5); Y = {}
    for k in ends:
        if k[0] == 'gate': Y[k] = nodes[k[1]][1]; continue
        Y[k] = 0.0 if SUBURB.buffer(5).contains(Point(k)) else max(0.9, float(look(soft, [k[0]], [k[1]])[0]) + 0.2)
    for e in E: e.head, e.tail = (frame(e.p)[0][0], -frame(e.p)[0][-1])
    def room(e, k, sign):
        """How much of an edge belongs to the junction."""
        mine = e.head if sign > 0 else e.tail; best = 0
        for o, t in ends[k]:
            if o is e: continue
            his = o.head if t > 0 else o.tail; c = float(np.dot(mine, his)); turn = math.acos(max(-1, min(1, c)))
            if len(ends[k]) == 2 and turn > 2.5: best = max(best, 0.5); continue
            best = max(best, min(48, (o.width / 2 + e.width / 2 * max(0, c)) / max(0.25, math.sin(min(turn, math.pi - 0.3) if turn > math.pi / 2 else turn)) + 3.5))
        return best
    for e in E:
        l = np.linalg.norm(np.diff(e.p[:, :2], axis=0), axis=1).sum(); a, b = room(e, e.a, 1), room(e, e.b, -1)
        if a + b > l * 0.8: a, b = (v * l * 0.8 / (a + b) for v in (a, b))
        e.cut = (a, b); e.length = l; profile(e, Y[e.a], Y[e.b], look, h, s, [len(ends[k]) == 1 and k[0] != 'gate' for k in (e.a, e.b)])
        for k, i in ((e.a, 0), (e.b, -1)):
            if len(ends[k]) == 1 and k[0] != 'gate': Y[k] = float(e.y[i])
    # Where two roads, or two legs of one, run so close that they touch, they are one surface.
    wild = [e for e in E if not e.urban and not getattr(e, 'high', 0)]; who = np.concatenate([np.full(len(e.p), i) for i, e in enumerate(wild)]); k = np.concatenate([np.arange(len(e.p)) for e in wild]); pts = np.vstack([e.p[:, :2] for e in wild]); half = np.array([e.width / 2 + 1.6 for e in wild]); near = cKDTree(pts).query_pairs(2 * half.max(), output_type='ndarray'); a, b = near.T
    close = np.linalg.norm(pts[a] - pts[b], axis=1) < half[who[a]] + half[who[b]]; arc = (who[a] != who[b]) | (np.abs(k[a] - k[b]) * STEP > 45); a, b = a[close & arc], b[close & arc]
    for _ in range(6):
        y = np.concatenate([e.y for e in wild]); total, n = y.copy(), np.ones(len(y)); np.add.at(total, a, y[b]); np.add.at(total, b, y[a]); np.add.at(n, a, 1); np.add.at(n, b, 1); mean = np.where(n > 1, total / n, np.nan)
        for i in np.unique(who[np.unique(np.r_[a, b])]): e = wild[i]; profile(e, Y[e.a], Y[e.b], look, h, s, [len(ends[q]) == 1 and q[0] != 'gate' for q in (e.a, e.b)], mean[who == i])
    y = np.concatenate([e.y for e in wild]); print('touching roads differ by at most', round(float(np.abs(y[a] - y[b]).max()), 2), 'm,', int((np.abs(y[a] - y[b]) > .4).sum()), 'of', len(a))
    for e in wild:
        for q, i in ((e.a, 0), (e.b, -1)):
            if len(ends[q]) == 1 and q[0] != 'gate': Y[q] = float(e.y[i])
    return nodes, gates, K, E, ends, Y

def profile(e, ya, yb, look, h, s, loose=(False, False), same=None):
    """Heights along an edge: near the ground, no steeper than allowed, level at the junctions, high over water."""
    p = e.p; n = len(p); d = np.linspace(0, e.length, n); step = d[1]; land = np.array(look(nd_soft(h), p[:, 0], p[:, 1])); wet = look(s['river'], p[:, 0], p[:, 1]); water = (wet <= 1) & (np.abs(land) < 30)
    want = land + 0.15 if not e.urban else np.zeros(n); want = np.maximum(want, 0.9 if not e.urban else 0)
    near = nd.binary_dilation(water, iterations=max(1, int(26 / step))); want[near] = 8.2; weight = np.where(near, 40.0, 1.0)
    if getattr(e, 'high', 0):
        g = 0 if e.gate > 0 else n - 1; t = np.abs(np.arange(n) - g) * step; want = e.fixed * (1 - smooth(50, 235, t)); weight[:] = 60
    pin = ((d < e.cut[0] + 5) & (not loose[0])) | ((d > e.length - e.cut[1] - 5) & (not loose[1]))
    if not loose[0]: want[d < e.cut[0] + 5] = ya
    if not loose[1]: want[d > e.length - e.cut[1] - 5] = yb
    if same is not None: on = np.isfinite(same) & ~pin; want[on] = same[on]; weight[on] = 600
    weight[pin] = 1e4
    from scipy.sparse import diags; from scipy.sparse.linalg import spsolve
    lam = {1: 60, 2: 90, 3: 900, 4: 3000, 5: 900}[e.kind] * (4 / step) ** 2 if not e.urban else 400
    D = diags([1.0, -2.0, 1.0], [0, 1, 2], shape=(n - 2, n)) if n > 3 else None; y = want.copy()
    if D is not None:
        y = spsolve((diags(weight) + lam * (D.T @ D)).tocsc(), weight * want)
        # No steeper than allowed, coming from either side.
        g = e.grade * step
        for _ in range(8):
            up, lo = y.copy(), y.copy()
            for i in range(1, n): up[i] = min(up[i], up[i - 1] + g); lo[i] = max(lo[i], lo[i - 1] - g)
            for i in range(n - 2, -1, -1): up[i] = min(up[i], up[i + 1] + g); lo[i] = max(lo[i], lo[i + 1] - g)
            y = (up + lo) / 2; y = spsolve((diags(np.where(pin, 1e4, 1.0)) + 12 * (D.T @ D)).tocsc(), np.where(pin, 1e4, 1.0) * np.where(pin, want, y))
    e.y = y; high = (y - land > 6.5) | (near & (y > 1.6)) | ((y > 1.2) & bool(getattr(e, 'high', 0)))
    e.bridge = nd.binary_opening(nd.binary_closing(high, iterations=int(24 / step) + 1), iterations=2) if n > 12 else high & False
_soft = {}
def nd_soft(h):
    if id(h) not in _soft: _soft[id(h)] = nd.gaussian_filter(h, 1.0)
    return _soft[id(h)]

def verge(e): return 3.0 if e.urban else 1.4
class Carver:
    """Heights of the ground once all roads are built: cuttings, embankments, and level ground at the junctions."""
    def __init__(self, E, ends, Y):
        rows = []
        for e in E:
            for (x, z), y, b in zip(e.p, e.y, e.bridge): rows.append((x, z, y, e.width / 2 + verge(e) + 0.5, b))
        for k, l in ends.items():
            if k[0] == 'gate' or len(l) < 2: continue
            r = max(max(e.cut[0] if s > 0 else e.cut[1] for e, s in l), 5) + 1.5; rows.append((k[0], k[1], Y[k], r, False))
        self.r = np.array(rows); self.tree = cKDTree(self.r[:, :2])
    def __call__(self, x, z, h, reach=95):
        x, z, h = np.asarray(x, float).ravel(), np.asarray(z, float).ravel(), np.asarray(h, float).ravel().copy(); d, i = self.tree.query(np.column_stack([x, z]), k=40, distance_upper_bound=reach); ok = np.isfinite(d); i = np.where(ok, i, 0); r = self.r[i]; gap = np.where(ok, np.maximum(d - r[..., 3], 0), 1e9)
        hill = np.clip((h - 14) / 30, 0, 1)[:, None]; cut, fill = 0.42 + 0.75 * hill, 0.36 + 0.3 * hill; base = r[..., 2] - 0.16; bridge = r[..., 4] > 0.5
        top = np.where(ok, base + gap * cut, 1e9); top = np.where(bridge, np.where(ok, r[..., 2] - 2.2 + gap * cut, 1e9), top).min(1); low = np.where(ok & ~bridge, base - gap * fill, -1e9).max(1)
        out = np.minimum(np.maximum(h, low), np.maximum(top, low)); 
        # Right below a road the nearest one alone decides.
        k = np.argmin(np.where(bridge, 1e9, gap), 1); on = np.take_along_axis(gap, k[:, None], 1)[:, 0] <= 0.01; under = np.take_along_axis(base, k[:, None], 1)[:, 0]
        return np.where(on, under, out)

if __name__ == '__main__':
    s, h = search(); net = network(s, h); up = next(e for e in net[3] if e.name == 'Summit Road'); top = up.b if sum(q.a == up.b or q.b == up.b for q in net[3]) == 1 else up.a
    # Level ground for the temple at the end of its road.
    end = up.p[-6:, :2] if top == up.b else up.p[5::-1, :2]; out = end[-1] - end[0]; centre = end[-1] + out / np.linalg.norm(out) * 27; h = h + (net[5][top] - .1 - h) * smooth(120, 42, np.hypot(XX - centre[0], ZZ - centre[1])); nodes, gates, K, E, ends, Y = net; carve = Carver(E, ends, Y); done = h.copy(); near = distance(inside(unary_union([LineString(e.p).buffer(20) for e in E]))) < 90; done[near] = carve(XX[near], ZZ[near], h[near])
    np.save(WORK / 'natural.npy', h.astype(np.float32)); np.save(WORK / 'carved.npy', done.astype(np.float32)); pickle.dump(net, open(WORK / 'roads.pickle', 'wb'))
    print(len(E), 'edges', round(sum(e.length for e in E) / 1000, 1), 'km, bridges', round(sum(e.bridge.sum() * e.length / len(e.p) for e in E)), 'm, highest road', round(max(e.y.max() for e in E)))
    for e in E:
        g = np.abs(np.diff(e.y)) / (e.length / (len(e.y) - 1)); d = frame(e.p)[0]; a = np.unwrap(np.arctan2(d[:, 0], d[:, 1])); r = (e.length / (len(e.p) - 1)) / np.maximum(1e-6, np.abs(np.gradient(a))).max()
        if g.max() > e.grade * 1.25 or r < 11: print('  check', e.name, e.cls, 'grade', round(g.max(), 3), 'radius', round(r, 1), 'length', round(e.length))
