"""Puts the country around Bangkok into its scene and tells the scripts about its roads. Can be run again at any time: whatever it added before has an id that begins with land_.
Usage: python place.py <Assets>"""
import json, math, pickle, sys
from design import *
import roads
from roads import Edge
from build import A, E, Y, ends, height, nodes

M = A / 'Materials'; SCENE = A / 'Scenes/Bangkok.scene.json'
def material(name, shader, **p): (M / f'{name}.mat.json').write_text(json.dumps(dict(color='#ffffff', emissive='#000000', metallic=0, roughness=0.9, clearCoat=0, alpha=1, shader=f'Assets/Shaders/{shader}.pbr.glsl', shaderParams={k: v if v.startswith('#') else f'Assets/Textures/{v}' for k, v in p.items()}), indent=2) + '\n', encoding='utf8')
def thin(p, most=0.12):
    """Leaves out points that lie on the straight line between others."""
    keep = [0]; stack = [(0, len(p) - 1)]; more = set()
    while stack:
        a, b = stack.pop()
        if b - a < 2: continue
        t = np.linspace(0, 1, b - a + 1)[1:-1, None]; d = np.linalg.norm(p[a] + t * (p[b] - p[a]) - p[a + 1:b], axis=1); k = int(d.argmax())
        if d[k] > most: k += a + 1; more.add(k); stack += [(a, k), (k, b)]
    return p[sorted({0, len(p) - 1} | more)]
PL = json.loads((WORK / 'places.json').read_text())
def spots():
    s = PL['summit']; at = lambda name, x, z, icon, color: dict(name=name, x=round(x, 1), z=round(z, 1), icon=icon, color=color)
    return [at('Siam Bay International Airport', 4155, -1075, 'A', '#8fd0ff'), at('Siam Bay Beach', 5040, 3520, 'S', '#ffd98a'), at('Temple on Phaya Hill', s[0], s[2], 'T', '#ffce4a'), at('Lake', -330, 4160, 'L', '#7fc8e8'), *[at('Petrol station', f[0], f[2], 'F', '#8ce0a0') for f in PL['fuel']]]
def chart():
    """Roads for Net: nodes below zero are gates of the town, -1 - number."""
    ids, pts, names, edges, paths = {}, [], [], [], []
    def node(k):
        if k[0] == 'gate': return -1 - k[1]
        if k not in ids: ids[k] = len(ids); pts.extend([round(k[0], 1), round(float(Y[k]), 2), round(k[1], 1)])
        return ids[k]
    for e in E:
        if e.name not in names: names.append(e.name)
        p = thin(np.column_stack([e.p[:, 0], e.y, e.p[:, 1]]))[1:-1]; edges.append([node(e.a), node(e.b), e.lanes, int(e.one), e.kind, e.width, names.index(e.name), *np.round(p, 2).ravel().tolist()])
        if e.urban:
            d, r = roads.frame(e.p); t = np.linspace(0, e.length, len(e.p)); on = (t > e.cut[0] + 1) & (t < e.length - e.cut[1] - 1) & (e.y < 0.05)
            if on.sum() > 3:
                for s in (-1, 1): q = e.p[on][:, :2] + r[on] * s * (e.width / 2 + 1.6); paths.append([0, *np.round(thin(q, 0.2), 1).ravel().tolist()])
    data = json.dumps(dict(nodes=pts, names=names, edges=edges, paths=paths, lamps=PL['lamps'], spots=spots()), separators=(',', ':'))
    (A / 'Scripts/lib/country-map.ts').write_text('// Made by tools/land/place.py. Do not edit.\nexport const COUNTRY: { nodes: number[]; names: string[]; edges: number[][]; paths: number[][]; lamps: number[]; spots: { name: string; x: number; z: number; icon: string; color: string }[] } = JSON.parse(`' + data + '`)\n', encoding='utf8')
    print(len(ids), 'corners,', len(edges), 'roads,', len(paths), 'pavements,', len(data) // 1024, 'KB')
def near_summit():
    """In front of the temple, beside the way in."""
    s = PL['summit']; e = next(e for e in E if e.name == 'Summit Road'); p = min((e.p[0], e.p[-1]), key=lambda p: math.hypot(p[0] - s[0], p[1] - s[2])); d = np.array((s[0] - p[0], s[2] - p[1])); d /= np.linalg.norm(d); q = np.array((s[0], s[2])) + d * 15.6; return float(q[0]), float(q[1])
def Y_at(x, z): return PL['summit'][1] + .12
def scene():
    d = json.loads(SCENE.read_text(encoding='utf8')); old = {'beyond', 'ground_beyond'}; L = [e for e in d['entities'] if not e['id'].startswith('land_') and e['id'] not in old]; by = {e['id']: e for e in L}
    one = lambda: dict(position=dict(x=0.0, y=0.0, z=0.0), rotation=dict(x=0.0, y=0.0, z=0.0), scale=dict(x=1.0, y=1.0, z=1.0))
    def add(id, name, parent='land_', mesh=None, mat=None, solid=False, far=None, shadow=False, src=None):
        c = {}
        if mesh: c['mesh'] = dict(kind='model', src=f'Assets/Models/Country/{mesh}.glb', castShadows=shadow, receiveShadows=True, **({'drawDistance': far} if far else {}))
        if mat: c['material'] = f'Assets/Materials/{mat}.mat.json'
        if solid: c['physics'] = dict(body='static', shape='mesh', mass=1, friction=0.8, restitution=0.02)
        L.append(dict(id=id, name=name, parent=parent, enabled=True, static=True, transform=one(), components=c))
    add('land_', 'Country', None); del L[-1]['static']; L[-1]['components']['scripts'] = [dict(src=f'Assets/Scripts/{n}.ts', enabled=True) for n in ('Country', 'Forest', 'Undergrowth', 'Motes')]; by['barriers']['components']['mesh']['src'] = 'Assets/Models/Country/Barriers.glb'
    add('land_ground', 'Land', mesh='Ground', mat='Block_Country', solid=True); add('land_roads', 'Country roads', mesh='Roads', mat='Block_Road', solid=True, far=1500); add('land_bridges', 'Country bridges', mesh='Bridges', mat='Block_Road', solid=True, shadow=True, far=2000)
    add('land_rails', 'Guard rails', mesh='Rails', mat='Block_Road', solid=True, far=420, shadow=True); add('land_walks', 'Suburb pavements', mesh='Walks', mat='Block_BkkGround', solid=True, far=700)
    add('land_homes', 'Suburbs and villages', mesh='Homes', mat='Building_BkkFacade', solid=True, far=1300, shadow=True); add('land_dressing', 'Boats, awnings and fences', mesh='Dressing', mat='Building_BkkFacade', solid=True, far=700, shadow=True); add('land_lamps', 'Country lamps', mesh='Lamps', mat='Building_BkkFacade', solid=True, far=600)
    add('land_airport', 'Airport ground', mesh='Airport', mat='Block_Road', solid=True); add('land_lake', 'Lake', mesh='Lake', mat='Sea.Lake'); add('land_islands', 'Islands', mesh='Islands', mat='Block_Country', solid=True)
    models = dict(parasol=('ParasolPink', 'ParasolTeal', 'ParasolYellow'), lounger=('LoungerBlue', 'LoungerRed'), spirit=('Bangkok/SpiritHouse',))
    for k, (kind, x, y, z, yaw) in enumerate(PL['things']):
        src = models[kind][k // 3 % len(models[kind])]; add(f'land_{kind}_{k}', kind.capitalize(), 'land_', src='x'); e = L[-1]; e['transform']['position'] = dict(x=x, y=y, z=z); e['transform']['rotation']['y'] = yaw; e['tags'] = ['breakable']; e['components'] = dict(mesh=dict(kind='model', src=f'Assets/Models/{src}.glb', castShadows=True, receiveShadows=True, drawDistance=260))
    # Aircraft that wait for a pilot, like those on the old airfield.
    for k, (like, x, z, yaw) in enumerate((('Caribe', 3420, -1330, 180), ('Skyhopper', 3375, -1330, 180), ('Helicopter', 4700, -1330, 180), ('Skyhopper', 5010, 3260, 200), ('Helicopter', PL['summit'][0], PL['summit'][2], 0), ('Speedboat', 5290, 3535, 90))):
        e = next((e for e in L if e['parent'] == 'vehicles' and like in json.dumps(e['components'])), None)
        if not e: print('nothing like', like); continue
        y = float(height([x], [z])[0])
        if like == 'Helicopter' and k == 4: x, z = near_summit(); y = float(Y_at(x, z))
        if like == 'Skyhopper' and k == 3: continue
        e = json.loads(json.dumps(e)); e.update(id=f'land_vehicle_{k}', name=f'{like} {k}'); e['transform']['position'] = dict(x=float(x), y=(2.8 if z < 0 else -0.9 if like == 'Speedboat' else y) + .25, z=float(z)); e['transform']['rotation'] = dict(x=0.0, y=float(yaw), z=0.0); L.append(e)
    # What stands in the town is drawn as far as streets let one see; CameraRig.ts multiplies that by up to five high up.
    for k, far in dict(ground=1300, decks=1300, works=1300, houses=900, towers=2400, canals=900).items(): by[k]['components']['mesh']['drawDistance'] = far
    cam = by['camera']['components']['camera']; cam['far'] = 11000; cam['postFx'].update(volumetricFog=1, clouds=.5, lut='Assets/Textures/Luts/Day.cube', lutWeight=1, sunShafts=.35); d['environment']['ambientIntensity'] = .2; s = by['sky']['transform']['scale']; s.update(x=-9500, y=9500, z=9500); sea = by['sea']; sea['transform']['scale'].update(x=19000.0, z=19000.0); sea['components']['material'] = 'Assets/Materials/Sea.Ocean.mat.json'
    d['entities'] = L; SCENE.write_text(json.dumps(d, separators=(',', ':'), ensure_ascii=False), encoding='utf8'); print(len(L), 'entities')
if __name__ == '__main__':
    sys.modules['__main__'].Edge = Edge
    material('Block_Country', 'Country', mapPhoto='Country.png', grassColor='Grass_c.jpg', grassDetail='Grass_n.jpg', sandColor='Sand_c.jpg', sandDetail='Sand_n.jpg', rockColor='Rock_c.jpg', rockDetail='Rock_n.jpg', floorColor='Forest_c.jpg', floorDetail='Forest_n.jpg', landHeight='HeightLand.png', landShade='OcclusionLand.png')
    material('Block_Road', 'Road', asphaltColor='Asphalt_c.jpg', asphaltDetail='Asphalt_n.jpg', concreteColor='Plaster_c.jpg', gravelColor='Gravel_c.jpg', grassColor='Grass_c.jpg', gravelDetail='Gravel_n.jpg', concreteDetail='Plaster_n.jpg', townHeight='HeightTown.png', townShade='OcclusionTown.png'); material('Sea.Ocean', 'Ocean', mapPhoto='Country.png', shallow='#2ab7a8', deep='#0b4668', mud='#575238')
    (M / 'Sea.Lake.mat.json').write_text(json.dumps(dict(shader='Assets/Shaders/Sea.pbr.glsl', shaderParams=dict(shallow='#3f7f6a', deep='#173f45', river=1)), indent=2) + '\n')
    chart(); scene()
