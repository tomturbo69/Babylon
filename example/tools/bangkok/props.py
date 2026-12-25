"""Things on the pavements of Bangkok. All of them use the material of the houses; the middle of the foot is at 0, the front looks along +Z.
Usage: python props.py <Assets/Models/Bangkok>"""
import math, random, sys
from buildings import AWNING, BLANK, GLOW, GRILLE, METAL, PLAIN, TILES, sign
from mesh import Mesh, linear, write
U = lambda s: (256 * s, 0)
C = linear; steel = C('#b9bec0'); rng = random.Random(9)
WHITE_GLOW = (255, 244, 214)
def umbrella(m, x, z, y, r, c, second=None):
    m.tube([(x, 0, z), (x, y, z)], 0.025, steel, 5, U(METAL)); n = 8
    for k in range(n):
        a, b = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n; A, B, T = (x + r * math.cos(a), y - 0.42, z + r * math.sin(a)), (x + r * math.cos(b), y - 0.42, z + r * math.sin(b)), (x, y + 0.05, z); q = c if k % 2 or second is None else second; o = ((a + b) / 2)
        m.add([A, B, T], (0.35 * math.cos(o), 0.93, 0.35 * math.sin(o)), q, U(PLAIN)); m.add([A, B, T], (-0.35 * math.cos(o), -0.93, -0.35 * math.sin(o)), q, U(PLAIN))
def wheel(m, x, y, z, r, w=0.05): 
    pts = [(x, y + r * math.sin(a), z + r * math.cos(a)) for a in [k / 12 * 2 * math.pi for k in range(13)]]; m.tube(pts, w / 2, C('#1a1a1a'), 5, U(PLAIN)); m.tube([(x, y - r, z), (x, y + r, z)], 0.012, steel, 3, U(METAL)); m.tube([(x, y, z - r), (x, y, z + r)], 0.012, steel, 3, U(METAL))
def hub(m, x, y, z, r):
    """The disc inside a small wheel."""
    ring = [(math.cos(k / 10 * 2 * math.pi) * r, math.sin(k / 10 * 2 * math.pi) * r) for k in range(11)]
    for (a, b), (c, d) in zip(ring, ring[1:]):
        for s in (-1, 1): m.add([(x, y, z), (x + a, y + b, z), (x + c, y + d, z)], (0, 0, s), C('#8f9498'), U(METAL))
def stool(m, x, z, c):
    m.lathe((x, 0, z), [(0.17, 0), (0.13, 0.43), (0.15, 0.45), (0.0, 0.455)], c, 8, U(PLAIN))
def table(m, x, z, yaw=0.0):
    m.box((x, 0.70, z), (0.95, 0.03, 0.65), C('#c9ced0'), yaw, U(METAL), bottom=True)
    for i in (-1, 1):
        for k in (-1, 1): px, pz = x + math.cos(yaw) * i * 0.4 + math.sin(yaw) * k * 0.26, z - math.sin(yaw) * i * 0.4 + math.cos(yaw) * k * 0.26; m.tube([(px, 0, pz), (px, 0.7, pz)], 0.016, steel, 4, U(METAL))
    for k, c in enumerate(('#c1121f', '#e0b040', '#f2f2f2', '#6a3a1a')): m.lathe((x - 0.12 + k * 0.08, 0.73, z), [(0.03, 0), (0.03, 0.12), (0.0, 0.13)], C(c), 6, U(PLAIN))
def cart(m, w=1.7, d=0.75, body='#c4c9cb'):
    m.box((0, 0.42, 0), (w, 0.46, d), C(body), 0, U(METAL), bottom=True); m.box((0, 0.88, 0), (w + 0.12, 0.035, d + 0.14), steel, 0, U(METAL), bottom=True)
    for x in (-w / 2 + 0.25, w / 2 - 0.25):
        for z in (-d / 2 - 0.02, d / 2 + 0.02): m.tube([(x + 0.19 * math.cos(k / 10 * 2 * math.pi), 0.21 + 0.19 * math.sin(k / 10 * 2 * math.pi), z) for k in range(11)], 0.022, C('#1a1a1a'), 5, U(PLAIN)); hub(m, x, 0.21, z, 0.175)
    # The wheels run along X.
    m.tube([(w / 2, 0.85, -0.3), (w / 2 + 0.35, 0.95, -0.3), (w / 2 + 0.35, 0.95, 0.3), (w / 2, 0.85, 0.3)], 0.018, steel, 5, U(METAL))
def noodle():
    m = Mesh(); cart(m); 
    for x in (-0.5, 0.05): m.lathe((x, 0.9, 0.02), [(0.22, 0), (0.24, 0.3), (0.25, 0.31), (0.2, 0.32), (0.0, 0.29)], steel, 12, U(METAL))
    # Glass box with noodles and meat.
    m.box((0.55, 0.92, 0.12), (0.62, 0.06, 0.42), C('#e8e2cf'), 0, U(PLAIN))
    for k in range(5): m.box((0.33 + k * 0.11, 0.98, 0.12), (0.08, 0.10 + 0.03 * (k % 3), 0.32), C(('#efe3b8', '#f4efdf', '#b5532f', '#8a3a1f', '#4f8a3f')[k]), 0, U(PLAIN))
    for x in (0.24, 0.86):
        for z in (-0.09, 0.33): m.tube([(x, 0.92, z), (x, 1.42, z)], 0.012, steel, 4, U(METAL))
    m.box((0.55, 1.42, 0.12), (0.66, 0.02, 0.46), steel, 0, U(METAL), bottom=True)
    for x in (-0.8, 0.8): m.tube([(x, 0.9, -0.36), (x, 2.05, -0.36)], 0.016, steel, 4, U(METAL)); m.tube([(x, 0.9, 0.36), (x, 1.95, 0.36)], 0.016, steel, 4, U(METAL))
    for o in (0, 1): m.quad((-1.0, 1.9, 0.7), (1.0, 1.9, 0.7), (1.0, 2.12, -0.6), (-1.0, 2.12, -0.6), C('#c1272d'), ((256 * AWNING, 0), (256 * AWNING + 2, 0), (256 * AWNING + 2, 1), (256 * AWNING, 1)), (0, 1 if o == 0 else -1, 0.15))
    m.box((0, 1.82, 0.36), (1.0, 0.045, 0.045), (255, 250, 232), 0, U(GLOW), bottom=True)
    return m
def fruit():
    m = Mesh(); cart(m, 1.5, 0.7, '#e8e6df')
    for x in (-0.36, 0.0, 0.36): m.box((x, 0.92, 0.05), (0.33, 0.07, 0.46), C('#dfeef2'), 0, U(PLAIN))
    for k in range(26): m.lathe((-0.5 + rng.random(), 0.98 + 0.05 * (k % 2), -0.14 + 0.38 * rng.random()), [(0.0, 0), (0.055, 0.03), (0.06, 0.07), (0.0, 0.12)], C(rng.choice(('#e9b01f', '#d6322f', '#7fae2a', '#f3e6b0', '#e8842a', '#c9385a'))), 6, U(PLAIN))
    for x in (-0.55, 0.55):
        for z in (-0.2, 0.3): m.tube([(x, 0.9, z), (x, 1.4, z)], 0.012, steel, 4, U(METAL))
    m.box((0, 1.4, 0.05), (1.16, 0.02, 0.56), steel, 0, U(METAL), bottom=True); umbrella(m, -0.85, -0.2, 2.35, 1.15, C('#1f8f4a'), C('#e8e8e2')); m.box((0, 1.36, 0.05), (0.7, 0.03, 0.03), (255, 250, 232), 0, U(GLOW), bottom=True); return m
def grill():
    m = Mesh(); cart(m, 1.4, 0.7, '#8f9496'); m.box((-0.2, 0.92, 0.05), (0.9, 0.12, 0.36), C('#26221f'), 0, U(PLAIN)); m.box((-0.2, 1.03, 0.05), (0.82, 0.012, 0.28), (255, 70, 14), 0, U(GLOW))
    for k in range(9): m.box((-0.58 + k * 0.095, 1.06, 0.08), (0.045, 0.03, 0.30), C(rng.choice(('#7a3a16', '#94501f', '#5f2a10'))), 0, U(PLAIN), bottom=True); m.tube([(-0.58 + k * 0.095, 1.075, 0.2), (-0.58 + k * 0.095, 1.075, 0.38)], 0.004, C('#d9c08a'), 3, U(PLAIN))
    umbrella(m, 0.55, -0.25, 2.4, 1.2, C('#c1272d'), C('#f0b72a')); return m
def dining():
    m = Mesh()
    for x, z, y in ((-0.9, 0.0, 0.1), (0.9, 0.15, -0.12)):
        table(m, x, z, y); c = C(('#c1121f', '#1f5fae')[x > 0])
        for a, b in ((-0.65, 0), (0.65, 0), (0, 0.6), (0, -0.6)):
            if rng.random() < 0.85: stool(m, x + a, z + b, c)
    return m
def spirit():
    """A small house for the spirits of the place, on its pillar, with flowers and drinks in front."""
    m = Mesh(); w, g, r = C('#efe9da'), C('#d9a636'), C('#b5301f'); m.box((0, 0, 0), (1.7, 0.22, 1.7), w, 0, U(PLAIN)); m.box((0, 0.22, 0), (1.35, 0.12, 1.35), g, 0, U(METAL)); m.lathe((0, 0.34, 0), [(0.3, 0), (0.18, 0.12), (0.14, 0.6), (0.2, 0.85), (0.42, 1.0)], w, 8, U(PLAIN)); m.box((0, 1.34, 0), (1.25, 0.08, 1.25), g, 0, U(METAL), bottom=True); m.box((0, 1.42, -0.1), (0.62, 0.55, 0.62), w, 0, U(PLAIN)); m.box((0, 1.45, 0.215), (0.3, 0.4, 0.02), C('#3a1710'), 0, U(PLAIN))
    for x in (-0.42, 0.42):
        for z in (-0.5, 0.42): m.tube([(x, 1.42, z), (x, 2.0, z)], 0.03, g, 6, U(METAL))
    for t in range(3):
        l, h, y = 0.72 - 0.12 * t, 0.42, 1.95 + 0.16 * t; b = 0.62 - 0.1 * t
        for s in (-1, 1): m.quad((-b * s, y, l * s), (b * s, y, l * s), (0, y + h, l * s), (0, y + h, l * s), g, (U(METAL),) * 4, (0, 0, s)); m.quad((b * s, y, -l * s), (b * s, y, l * s), (0, y + h, l * s), (0, y + h, -l * s), r, ((256 * TILES, 0), (256 * TILES + 1, 0), (256 * TILES + 1, .7), (256 * TILES, .7)), (0.55 * s, 0.8, 0)); m.tube([(0, y + h, l * s), (0, y + h + 0.24, l * s * 1.1)], 0.018, g, 4, U(METAL))
    m.lathe((0, 2.7, -0.05), [(0.12, 0), (0.05, 0.2), (0.015, 0.75), (0, 0.8)], g, 7, U(METAL))
    for k in range(12): a = k / 12 * 2 * math.pi; m.lathe((0.56 * math.cos(a), 1.42, 0.56 * math.sin(a)), [(0.03, 0), (0.05, 0.05), (0, 0.09)], C(rng.choice(('#f09a10', '#f4c21a', '#e8e4d8', '#d62f6a'))), 5, U(PLAIN))
    for k in range(5): m.lathe((-0.4 + 0.2 * k, 0.34, 0.55), [(0.035, 0), (0.035, 0.16), (0.012, 0.2), (0, 0.21)], C(('#c1121f', '#d62f2f', '#1f7a2f', '#c1121f', '#e8842a')[k]), 6, U(PLAIN))
    return m
def winstand():
    """Where the motorcycle taxis wait: bench under a small roof, board with prices, helmets on hooks."""
    m = Mesh(); 
    for x in (-1.5, 1.5): 
        for z in (-0.5, 0.5): m.tube([(x, 0, z), (x, 2.35 - 0.2 * z, z)], 0.03, C('#6f7a80'), 6, U(METAL))
    for o in (1, -1): m.quad((-1.7, 2.2, 0.8), (1.7, 2.2, 0.8), (1.7, 2.5, -0.7), (-1.7, 2.5, -0.7), C('#e8701a'), ((256 * AWNING, 0), (256 * AWNING + 3, 0), (256 * AWNING + 3, 1), (256 * AWNING, 1)), (0, o, 0.2 * o))
    m.box((0, 0.42, -0.25), (2.7, 0.05, 0.42), C('#8a6a45'), 0, U(PLAIN), bottom=True); [m.box((x, 0, -0.25), (0.06, 0.42, 0.36), C('#6f7a80'), 0, U(PLAIN)) for x in (-1.2, 1.2)]
    m.box((0, 1.15, -0.52), (1.5, 0.8, 0.04), C('#e8701a'), 0, U(PLAIN)); m.box((0, 1.2, -0.495), (1.36, 0.68, 0.02), C('#f2efe4'), 0, U(PLAIN))
    for k in range(6): m.box((-0.2, 1.28 + k * 0.095, -0.482), (0.75, 0.03, 0.006), C('#20242c'), 0, U(PLAIN)); m.box((0.42, 1.28 + k * 0.095, -0.482), (0.22, 0.04, 0.006), C('#c1121f'), 0, U(PLAIN))
    for k in range(4): m.lathe((-1.25 + 0.27 * k if k < 2 else 0.7 + 0.27 * k - 0.27, 1.5, -0.45), [(0.12, 0), (0.135, 0.1), (0.1, 0.2), (0, 0.24)], C(('#e8701a', '#1d1d1f', '#c1c5c8', '#a01822')[k]), 9, U(METAL))
    return m
def pole(kind):
    """A concrete pole. Cables are strung by scene.py at 6.6, 6.9, 7.3 and 8.6 m."""
    m = Mesh(); c = C('#a7a298'); a, b, h = 0.15, 0.10, 9.2
    m.quad((-a, 0, -a), (a, 0, -a), (b, h, -b), (-b, h, -b), c, (U(PLAIN),) * 4); m.quad((a, 0, a), (-a, 0, a), (-b, h, b), (b, h, b), c, (U(PLAIN),) * 4); m.quad((a, 0, -a), (a, 0, a), (b, h, b), (b, h, -b), c, (U(PLAIN),) * 4); m.quad((-a, 0, a), (-a, 0, -a), (-b, h, -b), (-b, h, b), c, (U(PLAIN),) * 4); m.box((0, h, 0), (2 * b, 0.01, 2 * b), c, 0, U(PLAIN))
    m.box((0, 8.45, 0.12), (1.5, 0.1, 0.1), C('#8a857c'), 0, U(PLAIN), bottom=True)
    for x in (-0.65, 0, 0.65): m.lathe((x, 8.55, 0.12), [(0.03, 0), (0.06, 0.06), (0.03, 0.1), (0.055, 0.15), (0, 0.2)], C('#7a3f22'), 6, U(METAL))
    for y in (6.55, 6.95, 7.35): m.box((0, y, 0.14), (0.5, 0.07, 0.16), C('#3a3a3c'), 0, U(PLAIN), bottom=True)
    # Coils and boxes of the telephone companies.
    for y, r in ((6.1, 0.34), (5.75, 0.26)): m.tube([(r * math.cos(t), y + r * math.sin(t) - 0.1, 0.22) for t in [k / 11 * 2 * math.pi for k in range(12)]], 0.045, C('#141414'), 5, U(PLAIN))
    m.box((0.05, 5.0, 0.2), (0.34, 0.5, 0.18), C('#c7c9c6'), 0, U(PLAIN), bottom=True); m.box((0, 2.0, 0.17), (0.3, 0.42, 0.12), C('#9aa0a0'), 0, U(PLAIN), bottom=True)
    if kind == 'lamp': m.tube([(0, 6.0, 0.1), (0, 6.5, 0.9), (0, 6.6, 1.7)], 0.03, steel, 6, U(METAL)); m.box((0, 6.5, 1.8), (0.24, 0.1, 0.62), C('#8f9496'), 0, U(METAL)); m.box((0, 6.47, 1.8), (0.2, 0.03, 0.55), (255, 236, 196), 0, U(GLOW), bottom=True)
    if kind == 'grid':
        for x in (-0.55, 0.55): m.lathe((x, 6.9, -0.42), [(0.27, 0), (0.29, 0.1), (0.29, 0.95), (0.2, 1.05), (0.05, 1.08), (0.05, 1.3), (0, 1.32)], C('#8b9294'), 10, U(METAL))
        m.box((0, 6.78, -0.3), (1.9, 0.12, 0.7), C('#6d6a64'), 0, U(PLAIN), bottom=True)
    return m
def booth():
    m = Mesh(); m.box((0, 0, 0), (1.5, 1.05, 1.5), C('#7a1f28'), 0, U(PLAIN)); m.box((0, 1.05, 0), (1.42, 1.0, 1.42), C('#8fb0b8'), 0, U(METAL)); m.box((0, 2.05, 0), (1.9, 0.14, 1.9), C('#e8e6df'), 0, U(PLAIN), bottom=True); m.box((0, 2.19, 0), (0.7, 0.2, 0.2), (255, 40, 30), 0, U(GLOW)); [m.box((x, 1.05, z), (0.08, 1.0, 0.08), C('#e8e6df'), 0, U(PLAIN)) for x in (-.72, .72) for z in (-.72, .72)]; return m
def rack():
    """Shirts for tourists."""
    m = Mesh(); 
    for x in (-1.1, 1.1): m.tube([(x, 0, -0.3), (x, 2.0, 0), (x, 0, 0.3)], 0.02, steel, 5, U(METAL))
    m.tube([(-1.1, 2.0, 0), (1.1, 2.0, 0)], 0.02, steel, 5, U(METAL))
    for k in range(17): m.box((-0.98 + k * 0.122, 1.18 + 0.05 * (k % 3), 0), (0.035, 0.74, 0.48), C(rng.choice(('#c1272d', '#1f3f8a', '#e8b21c', '#f2f2ee', '#2f8f5a', '#e2762a', '#181818', '#7a2f8a', '#3fa0c0'))), rng.uniform(-0.1, 0.1), U(PLAIN), bottom=True)
    m.box((0, 0.3, 0.55), (2.1, 0.45, 0.7), C('#1f4f8f'), 0, U(PLAIN))
    for k in range(18): m.box((-0.9 + 0.225 * (k % 9), 0.75, 0.38 + 0.32 * (k // 9)), (0.16, 0.05, 0.24), C(rng.choice(('#d9a636', '#c1272d', '#8f6a3a', '#e8e8e2', '#2f6f8f'))), 0, U(PLAIN))
    m.box((0, 1.95, 0.02), (1.2, 0.04, 0.04), (255, 250, 232), 0, U(GLOW), bottom=True); return m
def pots():
    m = Mesh()
    for k in range(5):
        x, z, r = -1.1 + k * 0.55 + rng.uniform(-.1, .1), rng.uniform(-.12, .12), rng.uniform(.14, .22); m.lathe((x, 0, z), [(r * .7, 0), (r, 0.32), (r * 0.9, 0.33), (0, 0.3)], C(rng.choice(('#8a4a2a', '#3a3a3c', '#c9c4b8', '#2f5f7a'))), 8, U(PLAIN))
        for j in range(11):
            a, l, h = rng.uniform(0, 6.28), rng.uniform(.2, .42), rng.uniform(.35, .95); g = C(rng.choice(('#2f6a2f', '#437f35', '#5a9440', '#7a3a4a'))); s, c = math.sin(a), math.cos(a); A, B, T = (x - s * .04, .3, z + c * .04), (x + s * .04, .3, z - c * .04), (x + c * l, .3 + h, z + s * l); M = (x + c * l * .45 - s * .07, .3 + h * .75, z + s * l * .45 + c * .07); N = (x + c * l * .45 + s * .07, .3 + h * .75, z + s * l * .45 - c * .07)
            for o in (1, -1): m.quad(A, B, N, M, g, (U(PLAIN),) * 4, (-c * .6 * o, .6 * o, -s * .6 * o)); m.add([M, N, T], (-c * .3 * o, .9 * o, -s * .3 * o), g, U(PLAIN))
    return m
def cone():
    m = Mesh(); m.box((0, 0, 0), (0.38, 0.03, 0.38), C('#d9501a'), 0, U(PLAIN)); m.lathe((0, 0.03, 0), [(0.14, 0), (0.095, 0.25)], C('#e8601a'), 9, U(PLAIN)); m.lathe((0, 0.28, 0), [(0.095, 0), (0.065, 0.16)], C('#f2f2ee'), 9, U(PLAIN)); m.lathe((0, 0.44, 0), [(0.065, 0), (0.025, 0.24), (0, 0.24)], C('#e8601a'), 9, U(PLAIN)); return m
def shrub():
    """A cut hedge ball for the reservations."""
    m = Mesh()
    for k in range(26):
        a, h = rng.uniform(0, 6.28), rng.uniform(0.1, 0.95); r = 0.5 * math.sin(math.acos(min(1, abs(h - 0.45) / 0.6))); x, z = r * math.cos(a), r * math.sin(a); m.box((x * .8, h * .8, z * .8), (0.3, 0.24, 0.3), C(rng.choice(('#2f5f2a', '#3f7233', '#4d8038', '#27501f'))), a, U(PLAIN), pitch=0)
    return m
MODELS = {'NoodleCart': noodle, 'FruitCart': fruit, 'GrillCart': grill, 'Dining': dining, 'SpiritHouse': spirit, 'WinStand': winstand, 'Pole': lambda: pole(''), 'PoleLamp': lambda: pole('lamp'), 'PoleGrid': lambda: pole('grid'), 'PoliceBooth': booth, 'ShirtRack': rack, 'PlantPots': pots, 'Cone': cone, 'Shrub': shrub}
if __name__ == '__main__':
    for n, f in MODELS.items(): write(f'{sys.argv[1]}/{n}.glb', {n: ((0, 0, 0), f())})
