"""Tank, helicopters, aeroplanes and a boat.   blender -b --factory-startup --python heavy.py -- <out dir> <env.hdr> <picture dir|-> [names]"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import *

def oval(z, w, h, y, n=16, sq=.8):
    """A rounded cross-section around the length axis."""
    out = []
    for i in range(n): a = (i + .5) / n * math.tau; c, s = math.cos(a), math.sin(a); out.append((math.copysign(abs(c) ** sq, c) * w, y + math.copysign(abs(s) ** sq, s) * h, z))
    return out
def tube(p, rows, kind='Paint', sub=1, n=16, sq=.8, smooth=50): return p.loft([oval(*r, n=n, sq=sq) for r in rows], kind, subdiv=sub, smooth=smooth)
def windows(p, o, test, cuts=(), frame='black'):
    """Turns the faces of a hull that pass `test` into glass with seals around them. `cuts` (axis, value) give the panes straight edges."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    for axis, value in cuts:
        q, n = [0, 0, 0], [0, 0, 0]; q['xyz'.index(axis)] = value; n['xyz'.index(axis)] = 1
        for m in (1, -1) if axis == 'x' else (1,): q[0] *= m; bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=B(q), plane_no=B(n), dist=1e-5)
    bm.to_mesh(o.data); bm.free()
    ids = {q.index for q in o.data.polygons if test(*G(q.center), G(q.normal))}; paint(o, 'Glass', ids)
    edges = {}
    for q in o.data.polygons:
        if q.index in ids:
            for e in q.edge_keys: edges[e] = edges.get(e, 0) + 1
    for a, b in (e for e, n in edges.items() if n == 1): p.rod(G(o.data.vertices[a].co), G(o.data.vertices[b].co), .014, frame, sides=4)
def wing(p, root, tip, kind='Paint', thick=.12, smooth=50):
    """root/tip: (x, y, z of the leading edge, chord)."""
    prof = [(0, 0), (.04, .45), (.14, .85), (.32, 1), (.6, .72), (1, .05), (.6, -.30), (.32, -.42), (.14, -.40), (.04, -.28)]
    ring = lambda x, y, z, c: [(x, y + b * thick * c, z - a * c) for a, b in prof]
    return p.loft([ring(*root), ring(*tip)], kind, smooth=smooth)
def fin(p, pts, w, kind='Paint'):
    """An upright plate, outline in (z, y)."""
    n = len(pts); return p.add([(s * w / 2 * (.4 if False else 1), y, z) for s in (-1, 1) for z, y in pts], [tuple(range(n)), tuple(range(n, 2 * n)), *[(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]], kind, smooth=30)

def tank():
    hull, C, D = Part('Body'), 'Army', 'grime'
    sec = lambda z, y0, y1, w0, w1: [(-w0, y0, z), (w0, y0, z), (w1, y1, z), (-w1, y1, z)]
    hull.loft([sec(-3.25, .75, 1.55, .95, .95), sec(-3.1, .48, 1.62, .95, .95), sec(2.6, .48, 1.40, .95, .95), sec(3.35, .98, 1.12, .95, .95)], C, smooth=20)
    hull.loft([sec(-3.3, 1.22, 1.62, 1.72, 1.66), sec(1.55, 1.22, 1.62, 1.72, 1.66), sec(3.2, 1.10, 1.17, 1.72, 1.70)], C, smooth=20)
    for s in (-1, 1):
        x = s * 1.42; path = []
        for a in range(-90, 91, 18): path.append((2.95 + math.cos(math.radians(a)) * .37, .74 + math.sin(math.radians(a)) * .37))
        for a in range(90, 271, 18): path.append((-2.85 + math.cos(math.radians(a)) * .37, .74 + math.sin(math.radians(a)) * .37))
        pts = [(2.3, .06), *[q for q in path if q[1] > .36 or q[0] < 0 or q[0] > 2.9][0:0]]
        loop = [(-2.2, .05), (2.2, .05), *path[:11], *path[11:]]; dense = []
        for a, b in zip(loop, loop[1:] + loop[:1]):
            n = max(1, round(math.dist(a, b) / .155)); dense += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
        rings = [[(x - .27, y, z), (x + .27, y, z)] for z, y in dense]
        for i, (z, y) in enumerate(dense):
            zz, yy = dense[(i + 1) % len(dense)]; ang = math.degrees(math.atan2(yy - y, zz - z)); hull.box((x, (y + yy) / 2, (z + zz) / 2), (.56, .055, .135), D, rot=ang)
            if i % 2: hull.box((x, (y + yy) / 2 , (z + zz) / 2), (.42, .085, .05), 'rubber', rot=ang)
        for i in range(6): z = -2.0 + i * .82; hull.lathe([(.33, -.20), (.36, -.18), (.36, .18), (.33, .20)], 'rubber', at=(x, .42, z), sides=20); hull.lathe([(.27, s * .19), (.25, s * .215), (.10, s * .16), (.09, s * .24), (.001, s * .25)], C, at=(x, .42, z), sides=18, cap=False)
        for z in (-2.85, 2.95): hull.lathe([(.31, -.2), (.31, .2)], C, at=(x, .74, z), sides=16); hull.lathe([(.12, .2 * s), (.1, .26 * s), (.001, .27 * s)], D, at=(x, .74, z), sides=12, cap=False)
        for i in range(5): hull.box((s * 1.735, 1.12, -2.55 + i * 1.12), (.03, .42, 1.09), C, bevel=.008)
        hull.box((s * 1.4, 1.71, -1.9), (.5, .18, 1.5), C, bevel=.02); hull.box((s * 1.4, 1.70, .3), (.5, .14, 1.0), C, bevel=.02); hull.lathe([(.09, -.06), (.10, .05), (.08, .06)], 'black', axis='z', at=(s * 1.2, 1.28, 3.0), sides=14); hull.lathe([(.08, .06), (.001, .07)], 'head', axis='z', at=(s * 1.2, 1.28, 3.0), sides=14)
        hull.rod((s * 1.5, 1.2, -3.3), (s * 1.5, 1.2, -3.55), .06, D); hull.box((s * 1.45, 1.35, -3.32), (.2, .1, .05), 'tail', bevel=.01)
        hull.rod((s * .5, .75, 3.0), (s * .5, .75, 3.3), .05, 'steel')
    for i in range(9): hull.box((0, 1.64, -3.0 + i * .13), (1.7, .02, .07), 'black')
    hull.box((0, 1.66, 1.45), (.8, .08, .5), C, bevel=.02); hull.box((0, 1.72, 1.66), (.34, .06, .08), 'black')
    star = lambda q, at, r, right, up: q.add([tuple(Vector(at) + (Vector(right) * math.sin(a * math.tau / 10) + Vector(up) * math.cos(a * math.tau / 10)) * (r if a % 2 == 0 else r * .4)) for a in range(10)] + [at], [(i, (i + 1) % 10, 10) for i in range(10)], 'white', fix=False)
    T = Part('Turret', (0, 1.62, -.25)); o = T.loft([[(math.sin(a) * w * (1.0 if abs(math.cos(a)) < .7 else .94), y, -.25 + math.cos(a) * l + dz) for a in [i / 14 * math.tau for i in range(14)]] for y, w, l, dz in ((1.62, 1.18, 1.35, 0), (1.80, 1.32, 1.62, .05), (2.10, 1.18, 1.42, -.05), (2.32, .86, 1.0, -.15), (2.36, .3, .4, -.15))], C, smooth=32)
    T.box((0, 2.02, -1.95), (1.7, .42, .75), C, bevel=.05); [T.box((x, 2.02, -2.36), (.03, .36, .05), 'black') for x in (-.6, -.2, .2, .6)]
    T.lathe([(.40, 0), (.40, .20), (.34, .24), (.001, .25)], C, axis='y', at=(.42, 2.28, -.35), sides=20); T.lathe([(.32, 0), (.32, .10), (.001, .11)], C, axis='y', at=(-.48, 2.32, -.3), sides=18)
    T.rod((.42, 2.55, -.1), (.42, 2.72, -.1), .03, D); T.box((.42, 2.76, .02), (.09, .12, .5), 'black', bevel=.01); T.rod((.42, 2.77, .2), (.42, 2.77, .95), .018, 'black'); T.box((.30, 2.72, .05), (.12, .14, .18), 'olivedark', bevel=.01)
    for s in (-1, 1):
        T.rod((s * .9, 2.2, -1.9), (s * 1.0, 3.7, -2.05), .008, 'black', sides=4)
        for i in range(3): T.rod((s * (1.18 + .02 * i), 1.98 + .0 * i, .62 - i * .16), (s * (1.34 + .02 * i), 2.12, .72 - i * .16), .045, D, sides=8)
        T.text('07', (s * 1.255, 1.98, -.55), (0, .12 * 0, s), (-s * .45, 1, 0), .34, 'white', .05)
    M = Part('Barrel', (0, 1.98, 1.15)); M.box((0, 1.98, 1.28), (.72, .46, .42), C, bevel=.08); M.lathe([(.17, 1.4), (.12, 1.62), (.105, 2.7), (.15, 2.74), (.15, 3.2), (.10, 3.25), (.085, 4.7), (.125, 4.72), (.125, 5.05), (.07, 5.06), (.055, 4.9)], C, axis='z', at=(0, 1.98, 0), sides=18, cap=False); M.rod((.25, 2.02, 1.4), (.25, 2.02, 1.75), .03, 'black')
    return [hull, T, M]

def heli(kind):
    p = Part('Body'); pol = kind == 'PoliceHeli'
    o = tube(p, [(2.55, .12, .12, 1.02), (2.35, .48, .42, 1.10), (1.75, .78, .68, 1.28), (1.0, .92, .84, 1.42), (.2, .95, .90, 1.47), (-.6, .92, .88, 1.50), (-1.25, .72, .66, 1.66), (-1.75, .40, .38, 1.86), (-2.3, .26, .25, 1.98)], sub=1, n=16)
    windows(p, o, lambda x, y, z, n: (z > .66 and 1.26 < y < 2.12 and abs(x) > .05 or z > .66 and abs(x) > .05 and y > 1.26 and z > 1.0) or (-.48 < z < .54 and 1.30 < y < 2.05 and abs(x) > .5) or (1.15 < z < 2.15 and .80 < y < 1.12 and .08 < abs(x) < .60 and n[2] > .1), [('z', .66), ('z', .54), ('z', -.48), ('z', 1.0), ('z', 1.15), ('z', 2.15), ('y', 1.26), ('y', 1.30), ('y', 2.05), ('y', 2.12), ('y', .8), ('y', 1.12), ('x', .05), ('x', .08), ('x', .6), ('x', .5)])
    tube(p, [(-2.2, .27, .26, 1.98), (-4.4, .19, .19, 2.10), (-6.2, .12, .13, 2.22)], sub=0, n=12, sq=1)
    tube(p, [(.75, .22, .10, 2.36), (.45, .42, .22, 2.44), (-.6, .46, .26, 2.46), (-1.5, .28, .18, 2.32), (-1.9, .12, .1, 2.22)], sub=1, n=12)
    p.box((0, 2.52, .52), (.5, .18, .05), 'black', bevel=.01); p.lathe([(.10, -1.45), (.10, -2.0), (.08, -2.0)], 'grime', axis='z', at=(.2, 2.44, 0), sides=12)
    fin(p, [(-5.7, 2.2), (-6.3, 3.35), (-6.65, 3.35), (-6.35, 2.2), (-6.55, 1.55), (-6.25, 1.55)], .07)
    for s in (-1, 1): wing(p, (s * .1, 2.12, -4.6, .5), (s * 1.15, 2.12, -4.68, .42), thick=.1); fin(p, [], .1) if False else p.box((s * 1.16, 2.16, -4.9), (.03, .42, .5), 'Paint', bevel=.01, shift=(0, -.1))
    for s in (-1, 1):
        p.wire([(s * 1.12, .32, 2.05), (s * 1.12, .10, 1.80), (s * 1.12, .04, 1.4), (s * 1.12, .04, -1.45)], .04, 'black', sides=8)
        for z in (.95, -.75): p.wire([(s * .45, .78, z), (s * .85, .55, z), (s * 1.12, .06, z)], .035, 'black', sides=8)
        p.ribbon(*Skin(o).path(lambda z, y, s=s: Skin(o).side(s, y, z), [(.60, 2.05), (.60, .85), (-.58, .85)], .1), .012, 'black') if s else 0
        p.box((s * .955, 1.28, -.42), (.02, .03, .13), 'chrome', bevel=.005)
        q = Skin(o).path(lambda z, y, s=s: Skin(o).side(s, y, z), [(1.9, 1.16), (-1.7, 1.16)], .1); p.ribbon(q[0], q[1], .13 if not pol else .24, 'white' if pol else 'orange', .004)
        p.text('POLICE' if pol else 'NEON AIR', (s * .245, 2.03, -3.3), (0, 0, s), (0, 1, 0), .30, 'white' if pol else 'black', .02)
        p.box((s * .3, 1.0, .75), (.44, .14, .46), 'tan', bevel=.04); p.box((s * .3, 1.36, .48), (.44, .62, .12), 'tan', bevel=.04)
    p.box((0, 1.0, 1.55), (.9, .34, .3), 'dash', bevel=.05); p.box((0, .80, .2), (1.3, .05, 2.6), 'dash'); p.lathe([(.11, 0), (.10, .08), (.001, .10)], 'head', axis='z', at=(0, .70, 2.1), sides=14)
    p.lathe([(.12, 0), (.09, .5), (.09, .55)], 'steel', axis='y', at=(0, 2.6, -.35), sides=12)
    if pol: p.lathe([(.15, -.2), (.17, .1), (.16, .14)], 'black', axis='z', at=(0, .52, 1.6), sides=18); p.lathe([(.155, .14), (.001, .15)], 'head', axis='z', at=(0, .52, 1.6), sides=18)
    R = Part('Rotor', (0, 3.16, -.35)); R.lathe([(.17, 3.08), (.17, 3.2), (.07, 3.26)], 'steel', axis='y', at=(0, 0, -.35), sides=12)
    for s in (-1, 1): R.box((0, 3.16, -.35 + s * 2.75), (.30, .035, 4.9), 'plastic', bevel=.01); R.box((0, 3.16, -.35 + s * 5.0), (.30, .037, .4), 'orange', bevel=.01)
    t = Part('TailRotor', (.20, 2.55, -6.32)); t.lathe([(.06, .08), (.05, .24)], 'steel', at=(0, 2.55, -6.32), sides=8); [t.box((.2, 2.55 + s * .48, -6.32), (.03, .86, .12), 'plastic', bevel=.006) for s in (-1, 1)]
    return [p, R, t]

def plane(kind):
    p = Part('Body')
    if kind == 'Skyhopper':
        # High-wing single, the kind that tows banners along the beach.
        o = tube(p, [(2.45, .30, .30, 1.42), (2.2, .46, .40, 1.40), (1.55, .55, .50, 1.42), (1.05, .58, .56, 1.46), (.55, .60, .74, 1.60), (-.5, .60, .76, 1.62), (-1.2, .50, .60, 1.62), (-2.2, .33, .38, 1.60), (-4.0, .16, .22, 1.66), (-4.9, .06, .14, 1.72)], n=16)
        windows(p, o, lambda x, y, z, n: (.62 < z < 1.10 and y > 1.72 and n[2] > .1) or (-.38 < z < .54 and 1.70 < y < 2.16 and abs(x) > .3) or (-1.1 < z < -.46 and 1.74 < y < 2.12 and abs(x) > .3), [('z', .62), ('z', 1.10), ('z', -.38), ('z', .54), ('z', -1.1), ('z', -.46), ('y', 1.72), ('y', 1.70), ('y', 2.16), ('y', 1.74), ('y', 2.12), ('x', .3)])
        for s in (-1, 1):
            wing(p, (s * .1, 2.36, .70, 1.62), (s * 2.9, 2.42, .68, 1.60), thick=.12); wing(p, (s * 2.9, 2.42, .68, 1.60), (s * 5.4, 2.52, .52, 1.12), thick=.11)
            p.rod((s * .56, 1.12, .10), (s * 2.75, 2.38, .05), .042, 'Paint', sides=8); p.box((s * 1.7, 2.405, -.70), (1.9, .02, .012), 'black'); p.box((s * 4.1, 2.47, -.56), (2.2, .02, .012), 'black')
            wing(p, (s * .05, 1.78, -4.05, .95), (s * 1.75, 1.80, -4.25, .65), thick=.09)
            p.wire([(s * .42, 1.02, -.1), (s * 1.18, .42, -.18)], .045, 'steel', sides=8); p.lathe([(.12, -.07), (.2, -.09), (.22, -.04), (.22, .04), (.2, .09), (.12, .07)], 'rubber', at=(s * 1.22, .22, -.18), sides=18)
            sk = Skin(o); q = sk.path(lambda z, y, s=s: sk.side(s, y, z), [(2.2, 1.42), (-4.3, 1.66)], .15); p.ribbon(q[0], q[1], .14, 'orange', .005); q = sk.path(lambda z, y, s=s: sk.side(s, y, z), [(2.2, 1.30), (-4.0, 1.58)], .15); p.ribbon(q[0], q[1], .04, 'maroon', .005)
            p.text('N1980V', (s * .335, 1.86, -2.3), (0, 0, s), (0, 1, 0), .24, 'maroon', .03); p.lathe([(.07, 0), (.001, .05)], 'sirenred' if s < 0 else 'sirenblue', at=(s * 5.42, 2.52, .3), sides=8)
        fin(p, [(-3.6, 1.8), (-4.5, 3.05), (-5.0, 3.05), (-5.15, 1.7)], .09); p.wire([(0, 1.05, 1.75), (0, .3, 1.95)], .045, 'steel', sides=8); p.lathe([(.10, -.06), (.17, -.07), (.19, 0), (.17, .07), (.10, .06)], 'rubber', at=(0, .19, 1.95), sides=16)
        prop, r, pz, py = Part('Prop', (0, 1.42, 2.52)), .98, 2.52, 1.42
    else:
        # A twin turboprop for longer hauls and smuggling runs.
        o = tube(p, [(5.2, .10, .10, 1.55), (4.7, .42, .38, 1.60), (3.8, .68, .64, 1.74), (2.9, .80, .84, 1.88), (1.5, .84, .88, 1.90), (-2.2, .84, .88, 1.90), (-3.8, .62, .68, 2.02), (-5.6, .30, .36, 2.22), (-6.8, .08, .16, 2.36)], n=18)
        windows(p, o, lambda x, y, z, n: (3.05 < z < 3.95 and 1.98 < y < 2.46 and abs(x) > .03) or (-2.4 < z < 2.4 and 2.02 < y < 2.36 and abs(x) > .4 and (z + 2.4) % .6 < .36), [('z', 3.05), ('z', 3.95), ('y', 1.98), ('y', 2.46), ('y', 2.02), ('y', 2.36), ('x', .03), ('x', .4), *[('z', -2.4 + i * .6 + d) for i in range(8) for d in (0, .36)]])
        for s in (-1, 1):
            wing(p, (s * .4, 1.28, .95, 2.2), (s * 2.7, 1.42, .85, 2.0), thick=.13); wing(p, (s * 2.7, 1.42, .85, 2.0), (s * 7.6, 1.86, .30, 1.1), thick=.11)
            tube(p, [(2.55, s * .001 + .24, .24, 1.55), (2.3, .34, .34, 1.55), (1.2, .38, .40, 1.52), (-.4, .32, .30, 1.48), (-1.3, .08, .08, 1.50)], n=12); eng = p.objects[-1]
            for v in eng.data.vertices: v.co.x += -s * 2.45
            p.rod((s * 2.45, 1.4, 1.75), (s * 2.45, 1.38, 1.0), .1, 'grime') if False else None
            [p.lathe([(.07, -.05), (.07, .12)], 'grime', axis='x', at=(s * 2.45 + q * .40, 1.60, 1.75), sides=10) for q in (-1, 1)]
            wing(p, (s * .05, 3.92, -5.9, 1.2), (s * 2.6, 3.96, -6.3, .75), thick=.09); p.wire([(s * 2.45, 1.2, .2), (s * 2.45, .45, .1)], .07, 'steel', sides=8)
            for q in (-.13, .13): p.lathe([(.16, -.08), (.30, -.10), (.34, -.04), (.34, .04), (.30, .10), (.16, .08)], 'rubber', at=(s * 2.45 + q, .34, .1), sides=20)
            sk = Skin(o); q = sk.path(lambda z, y, s=s: sk.side(s, y, z), [(4.4, 1.70), (-5.6, 2.12)], .2); p.ribbon(q[0], q[1], .20, 'blue', .006); q = sk.path(lambda z, y, s=s: sk.side(s, y, z), [(4.4, 1.52), (-5.6, 1.98)], .2); p.ribbon(q[0], q[1], .05, 'orange', .006)
            p.text('CARIBE AIR', (s * .86, 2.52, 0), (0, 0, s), (-s * .7, 1, 0), .34, 'blue', .02)
        fin(p, [(-4.6, 2.3), (-6.1, 4.0), (-7.2, 4.0), (-6.9, 2.3)], .14); p.wire([(0, 1.3, 3.9), (0, .4, 4.0)], .06, 'steel', sides=8); p.lathe([(.14, -.09), (.26, -.11), (.29, 0), (.26, .11), (.14, .09)], 'rubber', at=(0, .29, 4.0), sides=18)
        prop, r, pz, py = Part('Prop', (-2.45, 1.55, 2.64)), 1.15, 2.64, 1.55
    def spin(q, x, n):
        q.lathe([(.001, .28), (.10, .18), (.17, .02), (.18, -.1)], 'chrome', axis='z', at=(x, py, pz), sides=16)
        for i in range(n):
            a = i / n * math.tau; d = (math.cos(a), math.sin(a)); e = (-d[1], d[0]); sec = lambda f, w, t: [(x + d[0] * f + e[0] * u, py + d[1] * f + e[1] * u, pz + v) for u, v in ((-w, -t), (w, t * .2), (w, t), (-w, -t * .2))]
            q.loft([sec(.12, .05, .05), sec(r * .5, .085, .035), sec(r * .9, .06, .015)], 'black'); q.loft([sec(r * .9, .06, .015), sec(r, .035, .01)], 'white')
    spin(prop, prop.at[0], 2 if kind == 'Skyhopper' else 3); parts = [p, prop]
    if kind != 'Skyhopper': q = Part('Prop2', (2.45, 1.55, 2.64)); spin(q, 2.45, 3); parts.append(q)
    sz, sy, sx = (.35, 1.28, .26) if kind == 'Skyhopper' else (3.05, 1.55, .32)
    for s in (-1, 1): p.box((s * sx, sy, sz), (.40, .12, .42), 'tan', bevel=.03); p.box((s * sx, sy + .34, sz - .24), (.40, .58, .1), 'tan', bevel=.03)
    p.box((0, sy + .20, sz + .55), (.95, .28, .2), 'dash', bevel=.03)
    return parts

def boat():
    p = Part('Body'); rows = []
    # A thirty-foot offshore racer.
    for z, w, chine, keel, deck in ((-4.4, 1.10, .10, -.30, .80), (-3.0, 1.18, .08, -.38, .86), (0, 1.22, .14, -.40, .98), (2.4, 1.02, .34, -.18, 1.10), (4.2, .55, .74, .36, 1.18), (5.1, .10, 1.08, .98, 1.22)):
        half = [(0, keel), (w * .86, chine), (w, chine + .06), (w * 1.0, deck - .06), (w * .95, deck), (w * .5, deck + .07), (0, deck + .09)]; rows.append([(x, y, z) for x, y in half] + [(-x, y, z) for x, y in half[-2:0:-1]])
    o = p.loft(rows, 'Paint', subdiv=1, smooth=35)
    t = Part('t'); boolean(o, t.box((0, 1.2, -1.75), (1.72, 1.3, 2.9), 'cream')); paint(o, 'cream', {q.index for q in o.data.polygons if abs(G(q.center)[0]) < .87 and -3.22 < G(q.center)[2] < -.28 and G(q.center)[1] < .985 and G(q.center)[1] > .5})
    sk = Skin(o)
    for s in (-1, 1):
        for y, w, kind in ((.62, .16, 'orange'), (.47, .07, 'maroon')): q = sk.path(lambda z, yy, s=s: sk.side(s, yy, z), [(-4.2, y), (3.4, y + .32)], .2); q[0] and p.ribbon(q[0], q[1], w, kind, .006)
        p.box((s * .42, .92, -1.55), (.56, .62, .5), 'white', bevel=.08); p.box((s * .42, 1.32, -1.78), (.56, .5, .14), 'white', bevel=.05); p.wire([(s * 1.08, .98, -.2), (s * .95, 1.22, 1.2), (s * .45, 1.40, 3.8)], .018, 'chrome')
        for x in (.25, .62): p.lathe([(.11, -.06), (.11, .10), (.08, .10)], 'chrome', axis='z', at=(s * x, .30, -4.5), sides=12)
        p.box((s * .45, .02, -4.62), (.20, .62, .34), 'black', bevel=.04); p.lathe([(.05, .0), (.06, .2), (.02, .3)], 'chrome', axis='z', at=(s * .45, -.22, -5.0), sides=10)
    p.box((0, .85, -2.95), (1.6, .42, .5), 'white', bevel=.08); p.box((0, .94, -3.85), (1.7, .12, 1.0), 'Paint', bevel=.04)
    v = [q for u in (-1, -.6, 0, .6, 1) for q in ((.86 * u, 1.05, -.42 + .42 * (1 - u * u)), (.74 * u, 1.42, -.72 + .3 * (1 - u * u)))]; p.add(v, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(4)], 'Glass', fix=False, smooth=60); p.wire(v[1::2], .014, 'chrome')
    p.box((0, 1.02, -.62), (1.66, .3, .22), 'dash', bevel=.04); p.wire([(.42 + math.cos(a / 14 * math.tau) * .18, 1.18 + math.sin(a / 14 * math.tau) * .15, -.88 + math.sin(a / 14 * math.tau) * .08) for a in range(14)], .013, 'black', closed=True)
    p.text('SCARLET', (0, .52, -4.415), (1, 0, 0), (0, 1, 0), .24, 'gold', .03)
    return [p]

ALL = {'Tank': tank, 'Helicopter': lambda: heli('Helicopter'), 'PoliceHeli': lambda: heli('PoliceHeli'), 'Skyhopper': lambda: plane('Skyhopper'), 'Caribe': lambda: plane('Caribe'), 'Speedboat': boat}
if __name__ == '__main__':
    out, env, pics, *names = sys.argv[sys.argv.index('--') + 1:]; kit.ENV = env
    for name, fn in ALL.items():
        if names and name not in names: continue
        try:
            reset(); export(fn(), f'{out}/{name}.glb')
            if pics != '-':
                bpy.data.materials['Paint'].node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = {'Tank': (.075, .085, .035, 1), 'PoliceHeli': (.012, .02, .06, 1), 'Helicopter': (.75, .75, .72, 1)}.get(name, (.8, .8, .78, 1)); d = {'Tank': 12, 'Speedboat': 13, 'Caribe': 23}.get(name, 16)
                picture(f'{pics}/{name}_a.png', (0, 1.4, 0), d); picture(f'{pics}/{name}_b.png', (0, 1.4, 0), d, yaw=215)
        except Exception as e:
            import traceback; traceback.print_exc(); print('FAILED', name, e)
