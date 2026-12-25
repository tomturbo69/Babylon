"""Puts the town together. Usage: python scene.py <Assets>. Writes the materials and Scenes/Bangkok.scene.json, and names.json for names.mjs into the temp folder."""
import json, math, random, sys, tempfile
from collections import defaultdict
from pathlib import Path
import numpy as np
import shapely
from shapely import LineString, Point, box
from shapely.ops import unary_union
from shapely.strtree import STRtree
from buildings import METAL, PLAIN, sign, survey
from mesh import Mesh, linear, write
from plan import *
from works import STATIONS, Tiles, Way, railway

A = Path(sys.argv[1]); rng = random.Random(77); scan = lambda n: f'Assets/Textures/{n}.jpg'
def material(name, shader, **p):
    (A / f'Materials/{name}.mat.json').write_text(json.dumps({'color': '#ffffff', 'emissive': '#000000', 'metallic': 0, 'roughness': 0.85, 'clearCoat': 0, 'alpha': 1, 'shader': f'Assets/Shaders/{shader}.pbr.glsl', 'shaderParams': p}, indent=2) + '\n', encoding='utf8'); return f'Assets/Materials/{name}.mat.json'
GROUND = material('Block_BkkGround', 'Ground', asphaltColor=scan('Asphalt_c'), asphaltDetail=scan('Asphalt_n'), pavingColor=scan('Sidewalk_c'), pavingDetail=scan('Sidewalk_n'), grassColor=scan('Grass_c'), lampMap=scan('BangkokLight'))
FACADE = material('Building_BkkFacade', 'Facade', plasterColor=scan('Plaster_c'), plasterDetail=scan('Plaster_n'), lampMap=scan('BangkokLight'))
SIGNS, NAMES = material('Billboard_BkkSigns', 'Signboard', atlas=scan('BangkokSigns')), material('Billboard_BkkNames', 'Signboard', atlas=scan('BangkokNames'))
WATER = material('Sea', 'Sea') if not (A / 'Materials/Sea.mat.json').exists() else 'Assets/Materials/Sea.mat.json'

entities, ids = [], defaultdict(int); v = lambda t: {'x': round(float(t[0]), 3), 'y': round(float(t[1]), 3), 'z': round(float(t[2]), 3)}
def entity(name, parent=None, at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), tags=None, static=False, **c):
    stem = re.sub(r'\W+', '_', name.lower()); ids[stem] += 1; n = ids[stem]; i = stem if n == 1 else f'{stem}_{n}'
    entities.append({'id': i, 'name': name if n == 1 else f'{name} {n}', 'parent': parent, 'enabled': True, **({'static': True} if static else {}), **({'tags': tags} if tags else {}), 'transform': {'position': v(at), 'rotation': v(rot), 'scale': v(scale)}, 'components': c}); return i
FIXED = {'body': 'static', 'shape': 'mesh', 'mass': 1, 'friction': 0.7, 'restitution': 0.05}
def model(name, far=None, shadow=True): return {'kind': 'model', 'src': f'Assets/Models/{name}.glb', 'castShadows': shadow, 'receiveShadows': True, **({'drawDistance': far} if far else {})}
scripts = lambda *l: [{'src': f'Assets/Scripts/{s}.ts', 'enabled': True} if isinstance(s, str) else {'src': f'Assets/Scripts/{s[0]}.ts', 'enabled': True, 'props': s[1]} for s in l if (A / f'Scripts/{s if isinstance(s, str) else s[0]}.ts').exists()]
city_ = json.loads((A / 'Scenes/City.scene.json').read_text(encoding='utf8')); old = {e['id']: e for e in city_['entities']}
def copy(i, **over):
    e = json.loads(json.dumps(old[i])); e.update({k: w for k, w in over.items() if k != 'at'}); 
    if 'at' in over: e['transform']['position'] = v(over['at'])
    entities.append(e); return e
START = (398.0, 0.17, 348.0)
copy('camera', at=(START[0], 6, START[2] - 8)); copy('sun')
# Only this scene has it: Assets/Scripts/lib/town.ts looks for it.
entity('Bangkok'); copy('game'); 
world = entity('World'); copy('sky', parent=world); copy('sea', parent=world, at=(-1700, -1.3, 0)); copy('seabed', parent=world, at=(0, -14, 0))
entities[-1]['transform']['scale'] = v((9000, 2, 6000))
B = 'Bangkok/'; town = entity('Town')
put = lambda name, file, mat, far=None, shadow=True, body=True: entity(name, town, static=True, mesh=model(B + file, far, shadow), **({'material': mat} if mat else {}), **({'physics': FIXED} if body else {}))
put('Ground', 'Ground', GROUND, None, False); put('Decks', 'Decks', GROUND, None, True); put('Houses', 'Houses', FACADE, 1100); put('Towers', 'Towers', FACADE); put('Works', 'Works', FACADE, 1300); put('Fittings', 'Fittings', FACADE, 300, True, False); put('Details', 'Details', FACADE, 210, True, False)
put('Signs', 'Signs', SIGNS, 330, False, False); put('Station names', 'Names', NAMES, 280, False, False); put('Canals', 'Canals', WATER, 700, False, False)

# --- What is taken, and what stands where ---------------------------------------------------------------------------------
blocks = survey(); solid = unary_union([b.shape for b in blocks if b.base < 4]); line = railway(); rail = LineString(line.p[:, [0, 2]])
streets = unary_union([road, alley]); stations = unary_union([Point(q).buffer(80) for *_, q in STATIONS]).intersection(rail.buffer(32)); high = unary_union([r.line.buffer(r.width / 2 + 1) for r in HIGH]); wet = unary_union([river, canals])
for g in (solid, streets, stations, high, wet, walk, green, road): shapely.prepare(g)
taken = defaultdict(list)
def free(x, z, r, keep=True, house=0.0):
    c = (int(x // 6), int(z // 6))
    if any(math.dist(q[:2], (x, z)) < q[2] + r for i in (-1, 0, 1) for j in (-1, 0, 1) for q in taken[(c[0] + i, c[1] + j)]): return False
    if house and shapely.dwithin(solid, Point(x, z), house): return False
    if keep: taken[c].append((x, z, r))
    return True
for x, z in ((START[0], START[2]),): free(x, z, 5)
props = entity('Props'); count = defaultdict(int)
def prop(name, file, x, z, yaw=0.0, y=0.15, scale=1.0, far=None, mat=None, tags=('breakable',), shadow=True): count[name] += 1; return entity(name, props, (x, y, z), (0, yaw, 0), (scale,) * 3, list(tags) if tags else None, True, mesh=model(file, far, shadow), **({'material': mat} if mat else {}))
level = lambda x, z: 0.15 if shapely.contains_xy(walk, x, z) else 0.02

lamps_ = json.load(open(Path(tempfile.gettempdir()) / 'neon-bay-lamps.json')); poles = []
for x, z, yaw, big in lamps_:
    if not big: poles.append((x, z, yaw)); free(x, z, 0.4); continue
    if shapely.contains_xy(high, x, z): continue
    free(x, z, 0.4); prop('Lamp post', 'Lamp', x, z, yaw, level(x, z), far=360)
# Cables between the poles of a street, thick bundles of them, as nowhere else.
wires = Tiles('Wires', 125); black = linear('#161616'); nodes_ = STRtree([Point(p[:2]) for p in poles]); done = set(); n_ = 0
for k, (x, z, yaw) in enumerate(poles):
    kind = 'PoleLamp' if k % 3 else 'PoleGrid'; prop('Pole', B + kind, x, z, yaw, level(x, z), far=260, mat=FACADE)
    near = sorted((math.dist(poles[j][:2], (x, z)), j) for j in nodes_.query(Point(x, z).buffer(46)) if j != k)[:3]; links = 0
    for d, j in near:
        if (min(j, k), max(j, k)) in done or links >= 2 or d < 14: continue
        p = poles[j]; l = LineString([(x, z), p[:2]])
        if l.intersection(solid).length > 0.8: continue
        done.add((min(j, k), max(j, k))); links += 1; n_ += 1; m = wires.at((x + p[0]) / 2, (z + p[1]) / 2)[1] if False else wires.at((x + p[0]) / 2, (z + p[1]) / 2)
        for h, r, sag, o in ((8.75, 0.014, 0.35, -0.6), (8.75, 0.014, 0.4, 0.6), (7.4, 0.035, 0.6, 0.1), (7.3, 0.022, 0.95, -0.12), (7.0, 0.05, 0.7, 0.05), (6.85, 0.025, 1.15, 0.16), (6.6, 0.06, 0.85, 0.0), (6.5, 0.02, 1.5, -0.08)):
            s = rng.uniform(0.8, 1.25) * sag; ex, ez = (p[1] - z) / d * o, -(p[0] - x) / d * o
            m.tube([(x + (p[0] - x) * f + ex, h - 4 * s * f * (1 - f), z + (p[1] - z) * f + ez) for f in (0, .2, .4, .6, .8, 1)], r, black, 3, (256 * PLAIN, 0))
wires.save(A / 'Models/Bangkok/Wires.glb'); put('Wires', 'Wires', FACADE, 230, False, False); print(n_, 'spans')

# Trees along the wide streets, in the parks and in the gardens.
def tree(x, z, s, kind='Tree'): prop('Tree' if kind == 'Tree' else 'Palm', kind, x, z, rng.uniform(0, 360), level(x, z), s, 420 if kind == 'Tree' else 460, tags=None)
for r in LOW:
    if r.kind < 2: continue
    for side in (-1, 1):
        l = r.line.offset_curve(side * (r.width / 2 + 0.95)); s = 9.0
        for part in getattr(l, 'geoms', [l]):
            s = 9.0
            while s < part.length:
                p = part.interpolate(s); s += rng.uniform(11, 19)
                if AREA.buffer(-5).contains(p) and shapely.contains_xy(walk, p.x, p.y) and not any(shapely.contains_xy(g, p.x, p.y) for g in (streets, stations, high, wet)) and rng.random() < 0.62 and not shapely.dwithin(rail, p, 9.5) and free(p.x, p.y, 2.2, house=1.6): tree(p.x, p.y, rng.uniform(0.62, 0.95))
parks = [p for p in polys(green) if p.area > 60]
for p in parks:
    x0, z0, x1, z1 = p.bounds; n = min(int(p.area / 150), 1100); shapely.prepare(p)
    for _ in range(n):
        x, z = rng.uniform(x0, x1), rng.uniform(z0, z1)
        if shapely.contains_xy(p, x, z) and not shapely.contains_xy(high, x, z) and not shapely.contains_xy(stations, x, z) and free(x, z, 3.0, house=3): tree(x, z, rng.uniform(0.85, 1.5), 'Tree' if rng.random() < 0.8 else rng.choice(['Palm', 'PalmTall']))
for p in polys(yard):
    x0, z0, x1, z1 = p.bounds; shapely.prepare(p)
    for _ in range(int((x1 - x0) * (z1 - z0) / 700)):
        x, z = rng.uniform(x0, x1), rng.uniform(z0, z1)
        if shapely.contains_xy(p, x, z) and not shapely.contains_xy(high, x, z) and not shapely.contains_xy(stations, x, z) and free(x, z, 2.5, house=2.6): tree(x, z, rng.uniform(0.6, 1.15), 'Tree' if rng.random() < 0.7 else rng.choice(['Palm', 'PalmTall']))

# Street life. Offsets from the kerb: carts stand at the kerb, facing the houses.
STUFF = [('Food cart', 'NoodleCart', 1.3, 15), ('Fruit cart', 'FruitCart', 1.2, 11), ('Grill', 'GrillCart', 1.2, 9), ('Tables', 'Dining', 1.7, 12), ('Plant pots', 'PlantPots', 1.4, 16), ('Bin', None, 0.5, 9), ('Shirts', 'ShirtRack', 1.4, 5), ('Cone', 'Cone', 0.3, 8)]
weights = [s[3] for s in STUFF]
for r in LOW:
    if r.kind < 1: continue
    busy = 0.62 if r.name.startswith(('Silom', 'Convent', 'Patpong', 'Thaniya', 'Sala Daeng', 'Charoen Krung', 'Surawong')) else 0.36 if r.kind > 1 else 0.24
    for side in (-1, 1):
        l = r.line.offset_curve(side * (r.width / 2 + (1.15 if r.kind > 1 else 0.85)))
        for part in getattr(l, 'geoms', [l]):
            s = 6.0
            while s < part.length:
                p = part.interpolate(s); q = part.interpolate(min(part.length, s + .5)); s += rng.uniform(6, 11)
                if rng.random() > busy or not AREA.buffer(-5).contains(p) or not shapely.contains_xy(walk, p.x, p.y) or any(shapely.contains_xy(g, p.x, p.y) for g in (stations, high, wet, streets)): continue
                c = r.line.interpolate(r.line.project(p)); yaw = math.degrees(math.atan2(p.x - c.x, p.y - c.y)); name, file, size, _ = rng.choices(STUFF, weights)[0]
                if not free(p.x, p.y, size, house=0.7): continue
                if file is None: prop('Bin', 'Bin', p.x, p.y, yaw, far=110); continue
                prop(name, B + file, p.x, p.y, yaw + rng.uniform(-6, 6), far=150 if size > 0.5 else 80, mat=FACADE)
# Stands of the motorcycle taxis where a lane meets a street.
ends = defaultdict(set); wins = []
for r in LOW:
    for k in r.nodes: ends[k].add(r.kind)
for k, kinds in ends.items():
    if 1 in kinds and max(kinds) >= 2 and AREA.buffer(-20).contains(Point(P[k])):
        for a in rng.sample(range(16), 16):
            x, z = P[k][0] + 11 * math.cos(a * math.pi / 8), P[k][1] + 11 * math.sin(a * math.pi / 8)
            if shapely.contains_xy(walk, x, z) and shapely.dwithin(road, Point(x, z), 2.4) and not any(shapely.contains_xy(g, x, z) for g in (stations, high, streets)) and min((math.dist(w[:2], (x, z)) for w in wins), default=999) > 90 and free(x, z, 2.1, house=0.5):
                e = shapely.shortest_line(Point(x, z), road).coords[-1]; yaw = math.degrees(math.atan2(e[0] - x, e[1] - z)); prop('Win stand', B + 'WinStand', x, z, yaw, far=170, mat=FACADE, tags=None); wins.append((round(x, 1), round(z, 1), round(yaw))); break
houses_ = sorted((b for b in blocks if b.base == 0 and b.top > 30 and b.shape.area > 500), key=lambda b: -b.top)
for b in houses_[:150]:
    c = b.shape.exterior
    for _ in range(12):
        p = c.interpolate(rng.uniform(0, c.length)); q = b.shape.centroid; d = math.dist((p.x, p.y), (q.x, q.y)); x, z = p.x + (p.x - q.x) / d * 5, p.y + (p.y - q.y) / d * 5
        if AREA.contains(Point(x, z)) and not any(shapely.contains_xy(g, x, z) for g in (streets, stations, high, wet, walk)) and free(x, z, 1.7, house=1.2): prop('Spirit house', B + 'SpiritHouse', x, z, rng.choice((0, 90, 180, 270)), far=170, mat=FACADE, tags=None); break
# Traffic lights and street names, as town.py groups the junctions.
import town as streets_
nodes, edges, _ = streets_.network(); group, count_ = streets_.lights(nodes, edges); thai = {}
for r in ROADS:
    if r.name and r.thai: thai.setdefault(r.name, r.thai)
length = defaultdict(float)
for e in edges: length[e['name']] += e['length'] * (1 + e['kind'])
listed = [n for n, _ in sorted(length.items(), key=lambda t: -t[1]) if n in thai][:44]
cells = [{'kind': 'station', 'name': n, 'thai': t, 'code': c} for n, t, c, _ in STATIONS] + [None] * 3 + [{'kind': 'info', 'name': n, 'thai': t, 'back': c} for n, t, c in (('Tickets', 'จำหน่ายตั๋ว', '#0f7a4f'), ('Exit', 'ทางออก', '#17408f'), ('To Trains', 'ไปชานชาลา', '#0f7a4f'), ('Mind the Gap', 'ระวังช่องว่าง', '#b02020'))]
cells += [None] * (16 - len(cells)) + [{'kind': 'street', 'name': n, 'thai': thai[n]} for n in listed]; (Path(tempfile.gettempdir()) / 'neon-bay-names.json').write_text(json.dumps(cells, ensure_ascii=False), encoding='utf8')
plates = Tiles('Plates', 250); lines = {}
def side_spot(e, end, back, out):
    """Beside edge e, a way before its end, on the left where people drive."""
    pts = [nodes[e['a']], *e['mid'], nodes[e['b']]]; pts = pts if end == e['b'] else pts[::-1]; w = Way(pts); s = max(0.5, w.length - back); return w.at(s, -(e['width'] / 2 + out)), w.yaw(s), w
for i, e in enumerate(edges):
    for end in (e['a'], e['b']):
        if e['high'] or e['kind'] < 1 or e['length'] < 24: continue
        inward = end == e['b'] or not e['one']
        if group[end] >= 0 and inward and group[e['a']] != group[e['b']]:
            p, yaw, w = side_spot(e, end, max(9.0, 0), 0.8)
            if not shapely.contains_xy(road, p[0], p[2]) and free(p[0], p[2], 0.35):
                # A light shows to drivers who look along its +Z; the name says which phase it follows, by compass.
                dx, dz = w.ahead(w.length); prop('Signal', 'Signal', p[0], p[2], math.degrees(yaw) + 180, level(p[0], p[2]), far=260, tags=('breakable', 'signal-ns' if abs(dz) > abs(dx) else 'signal-ew'))
        if e['name'] in listed and rng.random() < 0.55 and e['length'] > 45:
            p, yaw, w = side_spot(e, end, 13.0, 1.0)
            if shapely.contains_xy(walk, p[0], p[2]) and free(p[0], p[2], 0.4, house=0.6): m = plates.at(p[0], p[2]); sign(m, 'name', (p[0], 2.75, p[2]), 1.7, 0.43, yaw + math.pi / 2, rng, cell=16 + listed.index(e['name'])); [m.box((p[0] + math.sin(yaw) * k, 0.1, p[2] + math.cos(yaw) * k), (0.06, 2.9, 0.06), (150, 150, 150), 0, (-1, -1)) for k in (-0.8, 0.8)]; count['plates'] += 1
plates.save(A / 'Models/Bangkok/Plates.glb'); put('Street names', 'Plates', NAMES, 160, False, False)
(A / 'Scripts/lib/bangkok-wins.ts').write_text('// Made by tools/bangkok/scene.py. Do not edit.\n/** Stands of the motorcycle taxis: x, z and the way they look in degrees. */\nexport const WINS: [number, number, number][] = ' + json.dumps(wins) + '\n')
entity('Player', None, START, tags=['player'], **{k: w for k, w in old['player']['components'].items()})
env = city_['environment']; env['fog'] = {**env['fog'], 'density': 0.0006}
(A / 'Scenes/Bangkok.scene.json').write_text(json.dumps({'formatVersion': 1, 'name': 'Bangkok', 'environment': env, 'entities': entities}, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
print(len(entities), 'entities', dict(count), len(wins), 'stands')
