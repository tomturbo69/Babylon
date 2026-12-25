"""What the scripts have to know about the town: streets with lanes, traffic lights, ways for people, lamps, places. Also the picture with the light of all lamps.
Usage: python town.py <Assets>"""
import json, math, random, sys, tempfile
from pathlib import Path
from collections import defaultdict
import numpy as np
import shapely
from shapely import LineString, Point, box
from shapely.ops import substring, unary_union
from shapely.strtree import STRtree
from plan import *

rng = random.Random(1782)
def network():
    """Streets split at their junctions. Nodes [x, y, z]; edges with both ends and the points between them."""
    roads = [r for r in LOW + HIGH if r.kind >= 1]; uses = defaultdict(int)
    for r in roads:
        for n, k in enumerate(r.nodes): uses[k] += 2 if n in (0, len(r.nodes) - 1) else 1
    ids, nodes, edges = {}, [], []
    inner = AREA.buffer(-3)
    def node(key, p):
        if key not in ids: ids[key] = len(nodes); nodes.append([round(v, 1) for v in p])
        return ids[key]
    at = lambda k: (*P[k], HEIGHT.get(k, 0.0))
    for r in roads:
        piece = [r.nodes[0]]
        for k in r.nodes[1:]:
            piece.append(k)
            if uses[k] > 1 or k == r.nodes[-1]:
                pts = [at(q) for q in piece]; runs, run = [], []
                # Only what lies within the map; where a street leaves it, a gate takes its place.
                for a, b in zip(pts, pts[1:]):
                    l = LineString([a[:2], b[:2]]).intersection(inner)
                    if l.is_empty or l.geom_type != 'LineString' or l.length < 0.01:
                        if len(run) > 1: runs.append(run)
                        run = []; continue
                    c = list(l.coords)
                    if math.dist(c[0], a[:2]) > math.dist(c[-1], a[:2]): c.reverse()
                    d = math.dist(a[:2], b[:2]) or 1; h = lambda q: a[2] + (b[2] - a[2]) * math.dist(a[:2], q) / d
                    s, e = (*c[0], h(c[0])), (*c[-1], h(c[-1]))
                    if run and math.dist(run[-1][:2], s[:2]) < 0.05: run.append(e)
                    else:
                        if len(run) > 1: runs.append(run)
                        run = [s, e]
                if len(run) > 1: runs.append(run)
                for q in runs:
                    a = node(piece[0] if math.dist(q[0][:2], P[piece[0]]) < 0.05 else ('g', round(q[0][0]), round(q[0][1])), (q[0][0], q[0][2], q[0][1]))
                    b = node(piece[-1] if math.dist(q[-1][:2], P[piece[-1]]) < 0.05 else ('g', round(q[-1][0]), round(q[-1][1])), (q[-1][0], q[-1][2], q[-1][1]))
                    line = LineString([p[:2] for p in q]); keep = [0]
                    for i in range(1, len(q) - 1):
                        if math.dist(q[i][:2], q[keep[-1]][:2]) > 1.5: keep.append(i)
                    edges.append(dict(a=a, b=b, mid=[[round(q[i][0], 1), round(q[i][2], 1), round(q[i][1], 1)] for i in keep[1:]], lanes=r.each, width=round(r.width, 1), one=r.oneway, kind=r.kind, high=any(p[2] > 0.3 for p in q), name=r.name, length=line.length))
                piece = [k]
    # Nobody may get stuck: everything outside the largest part in which every place reaches every other one is left out. Gates count as connected.
    gates = {i for k, i in ids.items() if isinstance(k, tuple)}
    ahead, behind = defaultdict(set), defaultdict(set)
    for e in edges:
        ahead[e['a']].add(e['b']); behind[e['b']].add(e['a'])
        if not e['one']: ahead[e['b']].add(e['a']); behind[e['a']].add(e['b'])
    for g in gates: ahead[g].add(-1); behind[-1].add(g); ahead[-1].add(g); behind[g].add(-1)
    def reach(start, links):
        seen, todo = {start}, [start]
        while todo:
            for k in links[todo.pop()]:
                if k not in seen: seen.add(k); todo.append(k)
        return seen
    good = reach(-1, ahead) & reach(-1, behind)
    edges = [e for e in edges if e['a'] in good and e['b'] in good and e['a'] != e['b'] and e['length'] > 0.5]
    used = sorted({e[k] for e in edges for k in 'ab'}); new = {k: i for i, k in enumerate(used)}
    for e in edges: e['a'], e['b'] = new[e['a']], new[e['b']]
    return [nodes[k] for k in used], edges, sorted(new[g] for g in gates if g in new)

def beside_piers(e, nodes, room=1.2):
    """Where the lanes of a street run that has columns of a viaduct in it: metres from the middle, or nothing if none are in the way."""
    global _piers
    try: _piers
    except NameError: _piers = json.load(open(Path(tempfile.gettempdir()) / 'neon-bay-piers.json'))
    if e['high'] or e['kind'] > 4: return None
    a, b = nodes[e['a']], nodes[e['b']]; l = LineString([(a[0], a[2]), *[(m[0], m[2]) for m in e['mid']], (b[0], b[2])]); w = e['width']; near = []
    for x, z, h in _piers:
        p = Point(x, z)
        if l.distance(p) > w / 2 + 3: continue
        s = l.project(p)
        if s < 1 or s > l.length - 1: continue
        u, v = l.interpolate(max(0, s - 0.5)), l.interpolate(min(l.length, s + 0.5)); d = math.dist((u.x, u.y), (v.x, v.y)) or 1; near.append((((x - u.x) * (v.y - u.y) - (z - u.y) * (v.x - u.x)) / d, h + room))
    if not near: return None
    n, free = e['lanes'], w - 0.9; old = [(k + 0.5) * free / n - free / 2 if e['one'] else (k + 0.5) * free / 2 / n for k in range(n)]
    # To the right of the direction of travel. Lane 0 lies next to the middle, and everyone keeps left.
    taken = near if e['one'] else near + [(-c, h) for c, h in near]
    if not any(abs(-o - c) < h for o in old for c, h in taken): return None
    parts = [(-(w / 2 - 1.1), w / 2 - 1.1 if e['one'] else -1.2)]
    for c, h in taken: parts = [q for lo, hi in parts for q in ((lo, min(hi, c - h)), (max(lo, c + h), hi)) if q[1] - q[0] >= 0]
    if not parts: return None
    lo, hi = max(parts, key=lambda q: q[1] - q[0]); k = max(1, min(n, int((hi - lo) / 2.6) + 1)); r = [(lo + hi) / 2] if k == 1 else [hi - (hi - lo) * i / (k - 1) for i in range(k)]
    return [round(-q, 2) for q in r]

def lights(nodes, edges):
    """Junctions with traffic lights: groups of nodes, and for every street into a group which of the two phases it follows."""
    spots = [P[k] for k, t in TAGS.items() if t.get('highway') == 'traffic_signals' and AREA.contains(Point(P[k]))]
    kinds = defaultdict(int); deg = defaultdict(set)
    for e in edges:
        for k, o in ((e['a'], e['b']), (e['b'], e['a'])): deg[k].add(o); kinds[k] = max(kinds[k], e['kind'])
    marked = [i for i, n in enumerate(nodes) if len(deg[i]) > 2 and kinds[i] >= 2 and n[1] < 1 and any(math.dist((n[0], n[2]), s) < 34 for s in spots)]
    group = {i: i for i in marked}
    def top(i):
        while group[i] != i: i = group[i]
        return i
    for i in marked:
        for j in marked:
            if i < j and math.dist((nodes[i][0], nodes[i][2]), (nodes[j][0], nodes[j][2])) < 36: group[top(j)] = top(i)
    sets = defaultdict(list)
    for i in marked: sets[top(i)].append(i)
    out = [-1] * len(nodes)
    for n, (_, members) in enumerate(sorted(sets.items())):
        for i in members: out[i] = n
    return out, len(sets)

def footpaths():
    """Lines along the pavements. Small streets have none, there people walk at the edge."""
    near = unary_union([r.line.buffer(r.width / 2 + (1.35 if r.kind > 1 else -0.35), quad_segs=2, cap_style='flat') for r in LOW if r.kind >= 1])
    near = near.buffer(1.5, quad_segs=2).buffer(-1.5, quad_segs=2)
    ways = near.boundary.intersection(AREA.buffer(-6)).difference(unary_union([canals, river]).buffer(0.6)); ways = shapely.line_merge(ways)
    out = []
    for l in getattr(ways, 'geoms', [ways]):
        l = l.simplify(0.35)
        if l.length < 45: continue
        out.append((list(l.coords), l.is_closed or math.dist(l.coords[0], l.coords[-1]) < 0.2))
    return out

def lamps(blocked):
    out = []; busy = unary_union([Point(P[k]).buffer(9) for k, t in TAGS.items() if t.get('highway') == 'crossing'] + [road, alley]); shapely.prepare(busy); shapely.prepare(blocked)
    seen = {}
    for r in sorted(LOW, key=lambda r: -r.kind):
        if r.kind < 1: continue
        step = 27 if r.kind > 1 else 34
        for side in ((-1, 1) if r.kind > 1 else (rng.choice((-1, 1)),)):
            l = r.line.offset_curve(side * (r.width / 2 + (0.55 if r.kind > 1 else 0.3)))
            for part in getattr(l, 'geoms', [l]):
                s = step / 2
                while s < part.length:
                    p = part.interpolate(s); t = part.interpolate(min(part.length, s + 0.5)); s += step
                    if shapely.contains_xy(busy, p.x, p.y) or shapely.contains_xy(blocked, p.x, p.y) or not AREA.contains(p): continue
                    cell = (int(p.x // 12), int(p.y // 12))
                    if any(math.dist(q, (p.x, p.y)) < 13 for i in (-1, 0, 1) for j in (-1, 0, 1) for q in seen.get((cell[0] + i, cell[1] + j), [])): continue
                    seen.setdefault(cell, []).append((p.x, p.y))
                    # The arm points over the road.
                    c = r.line.interpolate(r.line.project(p)); out.append((round(p.x, 2), round(p.y, 2), round(math.degrees(math.atan2(c.x - p.x, c.y - p.y))), 1 if r.kind > 1 else 0))
    return out

W, H = 2048, 1024
def light_map(path, lamps_, shops):
    """Red, green and blue of the light on the ground; the shaders square it."""
    from PIL import Image
    a = np.zeros((H, W, 3), np.float32); sx, sz = W / (X1 - X0), H / (Z1 - Z0)
    def splat(x, z, reach, color, power):
        i, j = (x - X0) * sx - 0.5, (z - Z0) * sz - 0.5; r = reach * sx; i0, i1, j0, j1 = max(0, int(i - r)), min(W, int(i + r) + 2), max(0, int(j - r)), min(H, int(j + r) + 2)
        if i0 >= i1 or j0 >= j1: return
        u, v = np.meshgrid((np.arange(i0, i1) - i) / sx, (np.arange(j0, j1) - j) / sz); d2 = u * u + v * v
        a[j0:j1, i0:i1] += (power / (1 + d2 / 55) ** 1.5 * np.clip(1 - d2 / reach ** 2, 0, 1))[..., None] * np.array(color)
    # New lamps are white, those in the side streets still yellow.
    for x, z, yaw, big in lamps_:
        t = math.radians(yaw); splat(x + 2.2 * math.sin(t), z + 2.2 * math.cos(t), 26 if big else 18, (1.0, 0.80, 0.55) if big and (int(x) // 300) % 2 else (1.0, 0.66, 0.34), 0.42 if big else 0.30)
    for x, z, c, k in shops: splat(x, z, 11, c, k)
    b = np.sqrt(np.clip(a / 3.2, 0, 1)); Image.fromarray((b[::-1] * 255).astype(np.uint8)).save(path, quality=92)
    print('light', float(a.max()), float(a.mean()))

if __name__ == '__main__':
    assets = Path(sys.argv[1])
    nodes, edges, gates = network(); signal, count = lights(nodes, edges); paths = footpaths()
    from buildings import survey
    blocks = survey(); solid = unary_union([b.shape.buffer(0.35) for b in blocks if b.base < 3 and b.top > 2]); L = lamps(unary_union([solid, canals.buffer(0.5), river]))
    colors = [(1, .55, .75), (.55, .85, 1), (1, .8, .5), (.9, 1, .95), (1, .35, .3), (.6, 1, .6)]
    shops = []
    tree = STRtree([r.line for r in LOW if r.kind >= 1]); main = [r for r in LOW if r.kind >= 1]
    for b in blocks:
        if b.base or b.style not in (0, 2, 5, 6): continue
        c = list(b.shape.exterior.coords)
        for p, q in zip(c, c[1:]):
            d = math.dist(p, q)
            if d < 3: continue
            m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2); near_ = [main[k] for k in tree.query(Point(m).buffer(12))]
            r = min(near_, key=lambda r: r.line.distance(Point(m)), default=None)
            if r is None or r.line.distance(Point(m)) > r.width / 2 + 14: continue
            t = r.line.interpolate(r.line.project(Point(m))); e = math.dist(m, (t.x, t.y)) or 1
            for k in range(max(1, int(d / 5))):
                f = (k + .5) / max(1, int(d / 5)); x, z = p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f
                if rng.random() < 0.8: shops.append((x + (t.x - m[0]) / e * 1.6, z + (t.y - m[1]) / e * 1.6, rng.choice(colors), rng.uniform(0.10, 0.34)))
    light_map(assets / 'Textures/BangkokLight.jpg', L, shops)
    offsets = {k: o for k, e in enumerate(edges) if (o := beside_piers(e, nodes))}; print(len(offsets), 'streets keep clear of columns')
    names = sorted({e['name'] for e in edges}); f = lambda v: int(v) if v == int(v) else v
    data = {
        'nodes': [f(v) for n in nodes for v in n], 'names': names, 'gates': gates, 'signals': signal,
        # a, b, lanes each way, one way, class, width, name, then x y z of the points between the ends
        'edges': [[e['a'], e['b'], e['lanes'], int(e['one']), e['kind'], e['width'], names.index(e['name']), *[f(v) for p in e['mid'] for v in p]] for e in edges],
        'offsets': {str(k): o for k, o in offsets.items()},
        'paths': [[int(c), *[f(round(v, 1)) for p in l for v in p]] for l, c in paths], 'lamps': [f(v) for x, z, yaw, _ in L for v in (round(x, 1), round(z, 1), yaw)],
    }
    head = '// Made by tools/bangkok/town.py from OpenStreetMap, (c) OpenStreetMap contributors, ODbL. Do not edit.\n'
    (assets / 'Scripts/lib/bangkok-map.ts').write_text(head + 'export const MAP: { nodes: number[]; names: string[]; gates: number[]; signals: number[]; edges: number[][]; offsets: Record<string, number[]>; paths: number[][]; lamps: number[] } = JSON.parse(`' + json.dumps(data, separators=(',', ':'), ensure_ascii=False).replace('\\', '\\\\').replace('`', "'") + '`)\n', encoding='utf8')
    json.dump([list(l) for l in L], open(Path(tempfile.gettempdir()) / 'neon-bay-lamps.json', 'w'))
    print(len(nodes), 'nodes', len(edges), 'edges', round(sum(e['length'] for e in edges) / 1000, 1), 'km', len(gates), 'gates', count, 'lights', len(paths), 'paths', round(sum(LineString(l).length for l, _ in paths) / 1000, 1), 'km', len(L), 'lamps', len(shops), 'shops')
