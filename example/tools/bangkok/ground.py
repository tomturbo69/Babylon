"""Everything flat: asphalt with its markings, pavements and kerbs, yards, lawns, canals. One mesh per tile, whose texture coordinates say what a triangle is made of."""
import math, sys
from collections import defaultdict
import numpy as np
import shapely
from shapely import LineString, MultiLineString, Point, Polygon, box
from shapely.affinity import rotate, translate
from shapely.ops import unary_union
from shapely.strtree import STRtree
from mesh import Mesh, write
from plan import *

"""First texture coordinate; Ground.pbr.glsl has the same list."""
ASPHALT, WHITE, YELLOW, PAVING, CONCRETE, YARD, GRASS, KERB, WALL, SOIL, TACTILE = range(11)
CURB, BED, TILE = 0.15, -2.6, 500

def degree():
    """Junctions of roads with traffic, with the half width of the widest of them."""
    ends = defaultdict(set); wide = defaultdict(float)
    for r in LOW:
        if not r.kind: continue
        for a, b in zip(r.nodes, r.nodes[1:]): ends[a].add(b); ends[b].add(a)
        for k in r.nodes: wide[k] = max(wide[k], r.width / 2)
    return {k: wide[k] for k, e in ends.items() if len(e) > 2}
JUNCTIONS = degree()
def markings():
    white, yellow = [], []
    crossings = [k for k, t in TAGS.items() if t.get('highway') == 'crossing']
    zebra = []
    tree = STRtree([r.line for r in LOW])
    for k in crossings:
        for i in tree.query(Point(P[k]).buffer(0.5)):
            r = LOW[i]
            if r.kind < 2 or r.line.distance(Point(P[k])) > 0.3: continue
            s = r.line.project(Point(P[k])); a, b = r.line.interpolate(max(0, s - 1)), r.line.interpolate(min(r.line.length, s + 1)); d = math.atan2(b.y - a.y, b.x - a.x); x, y = P[k]
            c, q = math.cos(d), math.sin(d); n = int((r.width - 0.8) / 1.0)
            for m in range(n):
                o = (m - (n - 1) / 2) * 1.0; cx, cy = x - q * o, y + c * o
                white.append(Polygon([(cx + c * u - q * v, cy + q * u + c * v) for u, v in ((-2, -0.25), (2, -0.25), (2, 0.25), (-2, 0.25))]))
            zebra.append(Point(x, y).buffer(r.width / 2 + 2.5))
            # Drivers stop in front of it.
            for e in ((-1,) if r.oneway else (-1, 1)):
                span = (-r.width / 2 + 0.4, r.width / 2 - 0.4) if r.oneway else ((0.2, r.width / 2 - 0.4) if e < 0 else (-r.width / 2 + 0.4, -0.2))
                white.append(Polygon([(x + c * u - q * v, y + q * u + c * v) for u, v in ((e * 3.4, span[0]), (e * 3.8, span[0]), (e * 3.8, span[1]), (e * 3.4, span[1]))]))
    keep = unary_union(zebra + [Point(P[k]).buffer(w + 4.5) for k, w in JUNCTIONS.items()])
    shapely.prepare(keep)
    for r in LOW:
        if r.kind < 2 and not (r.kind == 1 and r.lanes >= 2 and r.width > 5.5): continue
        lane = LANE; half = r.lanes * lane / 2
        # Offsets of the dashed lines between the lanes.
        if r.oneway: dashed, solid = [k * lane - half for k in range(1, r.lanes)], [-half, half]
        else: dashed, solid = [k * lane - half for k in range(1, r.lanes) if abs(k * lane - half) > 0.5], [-half, half] if r.kind > 1 else []
        def along(o, on, off, w, into):
            l = r.line.offset_curve(o) if o else r.line
            for part in getattr(l, 'geoms', [l]):
                n = part.length; s = off / 2
                while s < n - 0.5:
                    e = min(n, s + on)
                    mid = part.interpolate((s + e) / 2)
                    if not shapely.contains(keep, mid): into.append(shapely.ops.substring(part, s, e).buffer(w / 2, cap_style='flat', join_style='mitre'))
                    s = e + off
        for o in dashed: along(o, 3, 6, 0.11, white)
        for o in solid: along(o, 24, 0.0, 0.11, white)
        if not r.oneway:
            if r.kind > 1: along(0.13, 24, 0, 0.1, yellow); along(-0.13, 24, 0, 0.1, yellow)
            else: along(0, 3, 6, 0.1, yellow)
    return [g for g in white if not g.is_empty], [g for g in yellow if not g.is_empty]

def tiles(size=TILE):
    for i in range(math.floor(X0 / size), math.ceil(X1 / size)):
        for j in range(math.floor(Z0 / size), math.ceil(Z1 / size)): yield i, j, box(i * size, j * size, (i + 1) * size, (j + 1) * size)

def only(g):
    """The areas without stray lines and points."""
    return MultiPolygon(polys(g)) if g.geom_type != 'Polygon' else g

class Cells:
    """A layer cut into tiles. Quarters first, so that no cut has to look at the whole town."""
    def __init__(self, g): self.g = {}; self.split(shapely.make_valid(g), math.floor(X0 / TILE) - 1, math.floor(Z0 / TILE) - 1, 32)
    def split(self, g, i, j, n):
        g = shapely.clip_by_rect(g, i * TILE - 1, j * TILE - 1, (i + n) * TILE + 1, (j + n) * TILE + 1)
        if g.is_empty: return
        if n == 1: self.g[i, j] = only(shapely.make_valid(g)); return
        h = n // 2
        for a in (0, h):
            for b in (0, h): self.split(g, i + a, j + b, h)
    def __getitem__(self, k): return self.g.get(k, Polygon())

def tile(job):
    (i, j), g = job
    cell = box(i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE).intersection(AREA); m = Mesh(); cut = lambda k: grid(g[k].intersection(cell))
    r = cut('road')
    for kind in (WHITE, YELLOW):
        if r.is_empty or not g[kind]: continue
        paint = grid(unary_union(g[kind]).intersection(r))
        for p in polys(paint): m.flat(p, 0, (255, 255, 255), (kind, 0))
        r = r.difference(paint)
    for p in polys(r): m.flat(p, 0, (255, 255, 255), (ASPHALT, 0))
    walk_ = cut('walk'); tactile = grid(g['tactile'].intersection(walk_)) if not g['tactile'].is_empty else Polygon()
    for a, kind, y in ((cut('alley'), CONCRETE, 0), (walk_.difference(tactile), PAVING, CURB), (tactile, TACTILE, CURB), (cut('yard'), YARD, CURB), (cut('green'), GRASS, CURB)):
        for p in polys(a): m.flat(p, y, (255, 255, 255), (kind, 0))
    high = only(unary_union([g[k] for k in ('walk', 'yard', 'green')])); low = only(unary_union([g['road'], g['alley']])); wet = only(unary_union([g['canals'], g['river']]))
    def edges(high, low, y0, y1, kind):
        if high.is_empty or low.is_empty: return
        line = high.boundary.intersection(low.buffer(0.03)).intersection(cell); shapely.prepare(high)
        for part in getattr(shapely.line_merge(line) if line.geom_type == 'MultiLineString' else line, 'geoms', [line]):
            if part.geom_type != 'LineString': continue
            c = list(part.simplify(0.03).coords); s = 0
            for a, b in zip(c, c[1:]):
                d = math.dist(a, b)
                if d < 0.02: continue
                mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2; nx, nz = (b[1] - a[1]) / d * 0.05, -(b[0] - a[0]) / d * 0.05
                sa, sb = s, s + d; s += d
                if shapely.contains_xy(high, mx + nx, mz + nz): a, b, sa, sb = b, a, sb, sa
                # The second coordinate runs along the kerb, not up it: its paint is measured by it.
                m.quad((a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1]), (255, 255, 255), ((kind, sa), (kind, sb), (kind, sb), (kind, sa)), ((b[1] - a[1]) / d, 0, -(b[0] - a[0]) / d))
    edges(high, low, 0, CURB, KERB); edges(only(unary_union([high, low])), wet, BED, 0.0, WALL); edges(high, wet, 0, CURB, WALL)
    for p in polys(cut('canals')): m.flat(p, BED + 0.7, (255, 255, 255), (SOIL, 0))
    return (i, j), m

def build(out, pool):
    white, yellow = markings()
    tactile = unary_union([s for r in LOW if r.kind >= 3 for o in (-1, 1) for s in [r.line.offset_curve(o * (r.width / 2 + 1.55), join_style='mitre').buffer(0.16, cap_style='flat')]]).difference(road.buffer(0.6))
    layers = {k: Cells(g) for k, g in dict(road=road, walk=walk, alley=alley, yard=yard, green=green, canals=canals, river=river, tactile=tactile).items()}
    trees = {WHITE: (STRtree(white), white), YELLOW: (STRtree(yellow), yellow)}
    jobs = [((i, j), {**{k: c[i, j] for k, c in layers.items()}, **{k: [a[n] for n in t.query(cell)] for k, (t, a) in trees.items()}}) for i, j, cell in tiles() if cell.intersects(AREA)]
    nodes = {f'Ground {i} {j}': (((i + 0.5) * TILE, 0, (j + 0.5) * TILE), m) for (i, j), m in pool.map(tile, jobs, chunksize=4) if m.count}
    write(f'{out}/Ground.glb', nodes)
    w = Mesh()
    for p in polys(grid(canals.simplify(0.2))): w.flat(p, -1.15, (255, 255, 255), (0, 0))
    write(f'{out}/Canals.glb', {'Canals': ((0, 0, 0), w)})
if __name__ == '__main__':
    from multiprocessing import Pool
    Path(sys.argv[1]).mkdir(parents=True, exist_ok=True)
    with Pool(6) as pool: build(sys.argv[1], pool)
