"""The plan of the town: streets, pavements, water, green and footprints in metres, +X east, +Z north, from osm.json.gz."""
import gzip, heapq, json, math, os, pickle, re, tempfile
from collections import defaultdict
from pathlib import Path
import shapely
from shapely import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union
from shapely.strtree import STRtree

LON, LAT = 100.5285, 13.7245
KX, KZ = 111320 * math.cos(math.radians(LAT)), 110600
X0, Z0, X1, Z1 = -2050, -930, 1990, 1090
AREA = box(X0, Z0, X1, Z1)
def local(lon, lat): return ((lon - LON) * KX, (lat - LAT) * KZ)

data = json.load(gzip.open(Path(__file__).with_name('osm.json.gz'), 'rt', encoding='utf8'))
P = [local(*n) for n in data['nodes']]
TAGS = {int(k): t for k, t in data['tags'].items()}
WAYS = [(i, t, n) for i, t, n in data['ways']]
BY = {i: (t, n) for i, t, n in WAYS}
def grid(g, s=0.01): return shapely.set_precision(g, s)
def polys(g):
    if g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [p for q in getattr(g, 'geoms', []) for p in polys(q)]
def number(s, d=0.0):
    m = re.search(r'-?\d+(\.\d+)?', str(s or ''))
    return float(m[0]) if m else d
def ring(n):
    p = Polygon([P[k] for k in n]) if len(n) > 3 else Polygon()
    return p if p.is_valid else p.buffer(0)
def relation(ms):
    outer = [LineString([P[k] for k in BY[r][1]]) for r, role in ms if role != 'inner' and r in BY and len(BY[r][1]) > 1]
    inner = [LineString([P[k] for k in BY[r][1]]) for r, role in ms if role == 'inner' and r in BY and len(BY[r][1]) > 1]
    a = unary_union(list(polygonize(unary_union(outer)))) if outer else Polygon()
    b = unary_union(list(polygonize(unary_union(inner)))) if inner else Polygon()
    return a.difference(b)

# --- Streets --------------------------------------------------------------------------------------------------------------
LANE = 3.15
KIND = {'motorway': 5, 'motorway_link': 5, 'primary': 4, 'primary_link': 4, 'secondary': 3, 'secondary_link': 3, 'tertiary': 2, 'tertiary_link': 2, 'residential': 1, 'unclassified': 1, 'living_street': 1, 'service': 0}
LANES = {'motorway': 3, 'motorway_link': 1, 'primary': 4, 'primary_link': 1, 'secondary': 3, 'secondary_link': 1, 'tertiary': 2, 'tertiary_link': 1, 'residential': 1, 'unclassified': 2, 'living_street': 1, 'service': 1}
"""Metres of pavement on each side."""
WALK = {5: 0, 4: 3.6, 3: 3.4, 2: 2.8, 1: 1.7, 0: 0}
class Road: pass
ROADS = []
for i, t, n in WAYS:
    h = t.get('highway')
    if h not in KIND or t.get('area') == 'yes' or t.get('tunnel') in ('yes', 'building_passage') or len(n) < 2: continue
    if h == 'service' and t.get('service') in ('parking_aisle', 'driveway', 'drive-through', 'emergency_access'): continue
    r = Road(); r.id = i; r.kind = KIND[h]; r.highway = h; r.name = t.get('name:en') or ''; r.thai = t.get('name') or ''
    r.oneway = t.get('oneway') in ('yes', '-1') or h.startswith('motorway') or t.get('junction') == 'roundabout'
    r.nodes = n[::-1] if t.get('oneway') == '-1' else n
    lanes = number(t.get('lanes')) or LANES[h] * (1 if r.oneway else 2)
    if not r.oneway: lanes = max(2, lanes)
    r.lanes = int(lanes); r.each = r.lanes if r.oneway else max(1, r.lanes // 2)
    r.width = max(lanes * LANE + (0.9 if r.kind > 1 else 0.3), 4.2 if r.kind else 3.8)
    if r.kind == 1 and not r.oneway: r.width = 6.0
    r.high = bool(t.get('bridge')) and number(t.get('layer'), 1) >= 1 and r.kind > 0
    # Little bridges over the canals stay level.
    r.line = LineString([P[k] for k in r.nodes])
    if r.high and r.kind < 4 and r.line.length < 90: r.high = False
    r.layer = int(number(t.get('layer'), 1)) if r.high else 0
    ROADS.append(r)
# Dead straight joints: how high every node is. High roads climb from where they meet the ground.
TOP = {1: 7.0, 2: 9.0, 3: 9.0}
at_ground = {k for r in ROADS if not r.high for k in r.nodes}
HEIGHT, queue = {}, []
near = defaultdict(list); top = {}
for r in ROADS:
    if not r.high: continue
    for a, b in zip(r.nodes, r.nodes[1:]):
        d = math.dist(P[a], P[b]); near[a].append((b, d)); near[b].append((a, d))
    for k in r.nodes: top[k] = max(top.get(k, 0), 11.0 if 'Krung Thon' in r.name else TOP.get(r.layer, 9.0))
for k in near:
    if k in at_ground: HEIGHT[k] = 0.0; heapq.heappush(queue, (0.0, k))
dist = dict(HEIGHT)
while queue:
    d, k = heapq.heappop(queue)
    if d > dist[k]: continue
    for m, e in near[k]:
        if d + e < dist.get(m, 1e9): dist[m] = d + e; heapq.heappush(queue, (d + e, m))
def climb(d, h):
    # A soft start and a soft end.
    L = h / 0.062; t = min(1.0, d / L); return h * (t * t * (3 - 2 * t))
for k in near: HEIGHT[k] = climb(dist.get(k, 1e9), top[k])

LOW = [r for r in ROADS if not r.high and r.line.intersects(AREA)]
HIGH = [r for r in ROADS if r.high and r.line.intersects(AREA)]

# --- Water and green -------------------------------------------------------------------------------------------------------
def areas(test):
    out = [ring(n) for _, t, n in WAYS if test(t) and n[0] == n[-1]]
    out += [relation(ms) for t, ms in data['relations'] if test(t)]
    return unary_union([a for a in out if not a.is_empty]).intersection(AREA)
# The outline of the river goes on beyond the map, so the edge of the map closes it.
banks = [LineString([P[k] for k in BY[r][1]]) for t, ms in data['relations'] if t.get('water') == 'river' for r, _ in ms if r in BY]
river = unary_union([p for p in polygonize(unary_union([b.intersection(AREA) for b in banks] + [AREA.boundary])) if p.contains(Point(-1725, 100)) or p.contains(Point(-1735, -600))])
water = areas(lambda t: t.get('natural') == 'water' and t.get('water') != 'river')
pools = areas(lambda t: t.get('leisure') == 'swimming_pool')
green = areas(lambda t: t.get('leisure') in ('park', 'garden', 'pitch', 'playground', 'dog_park') or t.get('natural') in ('wood', 'grassland', 'scrub', 'wetland') or t.get('landuse') in ('grass', 'forest', 'recreation_ground', 'cemetery', 'flowerbed', 'meadow', 'village_green'))
wood = areas(lambda t: t.get('natural') in ('wood', 'scrub') or t.get('landuse') == 'forest')
pitch = areas(lambda t: t.get('leisure') == 'pitch')
CANALS = [LineString([P[k] for k in n]) for _, t, n in WAYS if t.get('waterway') == 'canal' and not t.get('tunnel')]

def clean(g, d): return g.buffer(-d, join_style='mitre').buffer(d, join_style='mitre')
def layers():
    strips = defaultdict(list)
    for r in LOW: strips[r.kind].append(r.line.buffer(r.width / 2, cap_style='round' if r.kind else 'flat', join_style='round', quad_segs=4))
    main = unary_union([s for k, v in strips.items() if k for s in v])
    # Rounded kerbs at the corners.
    main = main.buffer(3.5, quad_segs=4).buffer(-3.5, quad_segs=4).union(main)
    alleys = unary_union(strips[0]).difference(main)
    canals = unary_union([c.buffer(3.6, cap_style='flat') for c in CANALS]).union(water)
    wide = unary_union([r.line.buffer(r.width / 2 + WALK[r.kind], cap_style='flat', join_style='round', quad_segs=4) for r in LOW if WALK[r.kind]])
    wide = wide.union(wide.buffer(2.5, quad_segs=3).buffer(-2.5, quad_segs=3))
    road = grid(main.intersection(AREA)).difference(river)
    walk = grid(wide.intersection(AREA)).difference(unary_union([road, river, alleys]))
    canals = grid(canals.intersection(AREA)).difference(unary_union([main.buffer(0.3), river]))
    walk = walk.difference(canals)
    alley = grid(alleys.intersection(AREA)).difference(unary_union([road, walk, canals, river]))
    river_ = grid(river)
    street = unary_union([road, walk, alley])
    free = AREA.difference(unary_union([street, canals, river]))
    green_ = grid(green.intersection(free))
    yard = grid(free.difference(green_))
    return road, walk, canals, alley, river_, street, green_, yard
"""Kept between runs, because it takes a while."""
_cache = Path(tempfile.gettempdir()) / 'neon-bay-plan.pickle'; _stamp = max(Path(__file__).with_name(f).stat().st_mtime for f in ('plan.py', 'osm.json.gz'))
if _cache.exists() and _cache.stat().st_mtime > _stamp: _made = pickle.loads(_cache.read_bytes())
else: _made = layers(); _cache.write_bytes(pickle.dumps(_made))
road, walk, canals, alley, river, street, green, yard = _made

# --- Footprints --------------------------------------------------------------------------------------------------------------
class House: pass
HOUSES, PARTS = [], []
def house(t, p, i):
    p = p.simplify(0.25)
    if p.is_empty or p.area < 12: return
    h = House(); h.id, h.tags, h.shape = i, t, p
    h.name = t.get('name:en') or t.get('name') or ''
    h.levels = number(t.get('building:levels')); h.height = number(t.get('height')) or (h.levels * 3.5 + 0.8 if h.levels else 0)
    h.base = number(t.get('min_height')) or number(t.get('building:min_level')) * 3.5
    h.kind = t.get('building') or 'yes'
    (PARTS if 'building:part' in t else HOUSES).append(h)
for i, t, n in WAYS:
    if ('building' in t or 'building:part' in t) and n[0] == n[-1] and t.get('building') not in ('roof', 'carport', 'ruins') or i == 'none':
        p = ring(n)
        if AREA.contains(p.centroid if not p.is_empty else Point(1e9, 0)): house(t, p, i)
for t, ms in data['relations']:
    if 'building' in t or 'building:part' in t:
        p = relation(ms)
        if not p.is_empty and AREA.contains(p.centroid):
            for q in polys(p): house(t, q, 'r')
BTS = [LineString([P[k] for k in n]) for _, t, n in WAYS if t.get('railway') == 'subway' and str(t.get('layer')) == '3']
if __name__ == '__main__':
    import sys
    from PIL import Image, ImageDraw
    s = float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
    im = Image.new('RGB', (int((X1 - X0) * s), int((Z1 - Z0) * s)), '#d8d2c6'); d = ImageDraw.Draw(im)
    q = lambda c: [((x - X0) * s, (Z1 - z) * s) for x, z in c]
    for g, c in ((yard, '#e8e2d6'), (green, '#a9c98f'), (walk, '#c9c4bd'), (alley, '#b0a89c'), (road, '#6d6f74'), (canals, '#5e8f86'), (river, '#6f95a8')):
        for p in polys(g):
            d.polygon(q(p.exterior.coords), fill=c)
            for h in p.interiors: d.polygon(q(h.coords), fill='#ff00ff' if g is not road and g is not walk and g is not green and g is not yard and g is not canals and g is not river and g is not alley else None) if False else None
    for g, c in ((canals, '#5e8f86'), (green, '#a9c98f'), (alley, '#b0a89c')):
        for p in polys(g): d.polygon(q(p.exterior.coords), fill=c)
    for r in LOW: d.line(q(r.line.coords), fill='#55575c', width=max(1, int(r.width * s)))
    for h in HOUSES: d.polygon(q(h.shape.exterior.coords), fill='#%02x5a4a' % min(255, 110 + int(h.height)))
    for r in HIGH: d.line(q(r.line.coords), fill='#e09030', width=max(1, int(r.width * s)))
    for b in BTS: d.line(q(b.coords), fill='#10a040', width=3)
    im.save(sys.argv[1])
    print(len(LOW), 'streets', len(HIGH), 'high', len(HOUSES), 'houses', len(PARTS), 'parts', 'road ha', road.area / 1e4, 'river', river.area / 1e4, 'canals', canals.area / 1e4, 'green', green.area / 1e4)
