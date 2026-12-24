"""Cars of the late seventies and early eighties, built from tables.   blender -b --factory-startup --python cars.py -- <out dir> <env.hdr> <picture dir|-> [names]"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import *

def body(p, c):
    """c['deck']: stations (z, half width, bottom, shoulder, top) from tail to nose."""
    prof = lambda z, w, b, s, t: [(0, b), (w * .80, b), (w * .965, b + .07), (w, b + (s - b) * .52), (w * .992, s - .07), (w * .955, s - .005), (w * .55, t - .004), (0, t)]
    rings = []; n = 14
    for st in c['deck']:
        h = prof(*st); ring = [(x, y, st[0]) for x, y in h] + [(-x, y, st[0]) for x, y in h[6:0:-1]]; rings.append(ring)
    v = [q for r in rings for q in r]; f = []; cr = {}
    z0, z1 = c['hole']
    for r in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n; zs = (c['deck'][r][0], c['deck'][r + 1][0])
            if i in (5, 6, 7, 8) and zs[0] >= z0 - .001 and zs[1] <= z1 + .001: continue
            f.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
        for i, k in ((2, .5), (12, .5), (5, c.get('edge', .75)), (9, c.get('edge', .75)), (3, .35), (11, .35)): cr[(r * n + i, (r + 1) * n + i)] = k
    for r, base in ((0, 0), (len(rings) - 1, (len(rings) - 1) * n)):
        m = lambda i: (n - i) % n
        for i in range(7): f.append((base + i, base + i + 1, base + m(i + 1), base + m(i)))
        for i in range(n): cr[(base + i, base + (i + 1) % n)] = c.get('blunt', .7)
    o = p.add(v, f, 'Paint', crease=cr, subdiv=2, smooth=38)
    skin = Skin(o)
    # Wheel arches, dark inside.
    R = c['r'] * c.get('arch', 1.17)
    for z in c['axles']:
        
        for s in (-1, 1): t = Part('t'); cyl = t.lathe([(R, -.35), (R, .35)], 'black', at=(s * .85, c['r'] * 1.02, z), sides=40); boolean(o, cyl)
    dark = {q.index for q in o.data.polygons for z in c['axles'] if abs(math.hypot(G(q.center)[2] - z, G(q.center)[1] - c['r'] * 1.02) - R) < .012 and abs(q.normal.x) < .15} | {q.index for q in o.data.polygons for z in c['axles'] if abs(abs(q.center.x) - .5) < .004 and abs(q.normal.x) > .9 and abs(G(q.center)[2] - z) < R}
    paint(o, 'black', dark)
    under = {q.index for q in o.data.polygons if G(q.center)[1] < c['deck'][len(c['deck']) // 2][2] + .025 and q.normal.z < -.8}
    paint(o, 'black', under)
    return o, skin

def cabin(p, c):
    """Pillars and roof as one shell with real windows. c['cab']: belt, roof, widths, wind (zb, zt), back (zb, zt), windows [(front bottom, front top, rear bottom, rear top)]."""
    k = c['cab']; yb, yt, wb, wt = k['belt'], k['roof'], k['wb'], k['wt']; tilt = lambda t: wb + (wt - wb) * t
    trim = k.get('trim', 'chrome')
    side = []
    for a, b, d, e in k['windows']: side += [((a, b), True), ((d, e), False)]
    arc = lambda z, bow, w, u: (w * u, z + bow * (1 - u * u))
    U = (0, .35, .68, .93, 1)
    per = [('f', arc(k['wind'][0], .10, wb, u), arc(k['wind'][1], .06, wt, u), i < 3) for i, u in enumerate(U)]
    per += [('s', (wb, a), (wt, b), w) for (a, b), w in side]
    per += [('r', arc(k['back'][0], -.07, wb, u), arc(k['back'][1], -.04, wt, u), i > 0) for i, u in enumerate((1, .92, .68, .35, 0))]
    levels = (0, k.get('sill', .03), 1 - k.get('head', .13), 1)
    ring = lambda t: [(a[0] + (b[0] - a[0]) * t, yb + (yt - yb) * t, a[1] + (b[1] - a[1]) * t) for _, a, b, _ in per]
    rows = [ring(t) for t in levels]; n = len(per)
    # The roof goes over in a shallow curve.
    crown = k.get('crown', .045)
    rows.append([(x * .93, yt + .022, z + (.035 if z < sum(k['wind']) / 2 - .6 else -.035)) for x, y, z in rows[3]])
    v = [q for r in rows for q in r]; f, glass, hole = [], [], []
    m0 = len(v); v += [(-x, y, z) for x, y, z in v[:m0]]
    for r in range(4):
        for i in range(n - 1):
            q = (r * n + i, r * n + i + 1, (r + 1) * n + i + 1, (r + 1) * n + i); w = r == 1 and per[i][3]
            for off in (0, m0): (glass if w else f).append(tuple(a + off for a in q))
    last = 4 * n
    mid = lambda i: (0, yt + .022 + crown, v[last + i][2])
    for i in range(n - 1):
        a, b = last + i, last + i + 1
        if v[a][0] < 1e-6 and v[b][0] < 1e-6: continue
    # Roof skin as a grid from side to side.
    # The roof ring runs front centre -> side -> rear centre; strips join equal positions along the length.
    ring4 = rows[4]; zf = max(q[2] for q in ring4); zr = min(q[2] for q in ring4); zc = [q[2] for q in ring4]
    def widthAt(z):
        best = 0
        for a, b in zip(ring4, ring4[1:]):
            lo, hi = sorted((a[2], b[2]))
            if lo - 1e-9 <= z <= hi + 1e-9: t = 0 if hi - lo < 1e-9 else (z - a[2]) / (b[2] - a[2]); best = max(best, a[0] + (b[0] - a[0]) * t)
        return best
    S = 9; cols = 9; grid = []
    for i in range(S):
        t = i / (S - 1); z = zr + (zf - zr) * (.5 - .5 * math.cos(t * math.pi)); w = widthAt(min(max(z, zr + 1e-4), zf - 1e-4))
        grid.append([(w * (j / (cols - 1) * 2 - 1), yt + .02 + crown * (1 - (j / (cols - 1) * 2 - 1) ** 2) * min(1, 4 * t * (1 - t) + .35), z) for j in range(cols)])
    top = p.add([q for g in grid for q in g], [(i * cols + j, i * cols + j + 1, (i + 1) * cols + j + 1, (i + 1) * cols + j) for i in range(S - 1) for j in range(cols - 1)], k.get('roofkind', 'Paint'), smooth=60)
    if top.data.polygons[0].normal.z < 0: top.data.flip_normals()
    shell = p.add(v, f, k.get('roofkind', 'Paint'), smooth=40, fix=False); orient(shell, (0, (yb + yt) / 2, (k['wind'][0] + k['back'][0]) / 2))
    # An inner lining, so that the pillars have thickness when seen through the glass.
    scale = lambda q: (q[0] * .955, q[1] - .012, q[2] * .985 + (k['wind'][0] + k['back'][0]) * .0075)
    lin = p.add([scale(q) for q in v], f, 'plastic', smooth=40, fix=False); orient(lin, (0, (yb + yt) / 2, 0)); lin.data.flip_normals()
    lid = p.add([(x * .96, y - .03, z * .985) for g in grid for x, y, z in g], [(i * cols + j, i * cols + j + 1, (i + 1) * cols + j + 1, (i + 1) * cols + j) for i in range(S - 1) for j in range(cols - 1)], 'cream', smooth=60)
    if lid.data.polygons[0].normal.z > 0: lid.data.flip_normals()
    g = p.add(v, glass, 'Glass', smooth=40, fix=False); orient(g, (0, (yb + yt) / 2, (k['wind'][0] + k['back'][0]) / 2))
    # Seals and chrome around the openings.
    def frame(ids, kind, r):
        for off, s in ((0, 1), (m0, -1)):
            p.wire([v[i + off] for i in ids], r, kind, closed=True, sides=5)
    i0 = 5
    for w in range(len(k['windows'])): a = i0 + w * 2; frame((n + a, n + a + 1, 2 * n + a + 1, 2 * n + a), trim, .011)
    def across(first, last_):
        up_, lo = [2 * n + i for i in range(first, last_)], [n + i for i in range(first, last_)]
        loop = lambda ids: [v[i] for i in ids]
        full = loop(lo) + loop(up_)[::-1]; mir = [(-x, y, z) for x, y, z in full]
        half = len(lo); ring_ = (loop(lo)[::-1] + mir[1:half] + mir[half:][:0]) if v[lo[0]][0] == 0 else None
        return lo, up_
    lo, up_ = across(0, 4)
    L = [v[i] for i in lo]; T = [v[i] for i in up_]; mir = lambda l: [(-x, y, z) for x, y, z in l]
    p.wire(L[::-1] + mir(L)[1:] + mir(T)[::-1] + T[1:], .012, trim, closed=True, sides=5)
    a = n - 4; L = [v[n + i] for i in range(a, n)]; T = [v[2 * n + i] for i in range(a, n)]
    p.wire(L + mir(L)[::-1][1:] + mir(T) + T[::-1][1:], .012, trim, closed=True, sides=5)
    return shell, g

def orient(o, centre):
    c = B(centre)
    bm = bmesh.new(); bm.from_mesh(o.data); flip = [f for f in bm.faces if f.normal.dot(f.calc_center_median() - c) < 0]; bmesh.ops.reverse_faces(bm, faces=flip); bm.to_mesh(o.data); bm.free()

def interior(p, c):
    k = c['cab']; zw = k['wind'][0]; col = c.get('seat', 'tan'); y0 = c['deck'][len(c['deck']) // 2][2] + .06; w = k['wb']
    R = c['r'] * 1.2; a, b = max(k['back'][0], c['axles'][0] + R), min(zw + .2, c['axles'][1] - R)
    p.box((0, y0, (a + b) / 2), (w * 1.9, .04, b - a), 'dash'); p.box((0, y0 + .01, (zw + k['back'][0]) / 2), (.98, .04, zw - k['back'][0] - .06), 'dash')
    p.box((0, k['belt'] - .10, zw - .16), (w * 1.86, .22, .42), 'dash', bevel=.05, top=(1, .6), shift=(0, .06))
    seat_z = k.get('seat', zw - 1.12); base = c.get('hip', y0 + .24); n = 2 if c.get('rows', 2) > 1 else 1
    for row in range(n):
        z = seat_z - row * .92
        if z - .3 < k['back'][0]: break
        for s in (-1, 1) if row == 0 else (0,):
            ww = .52 if row == 0 else w * 1.6
            p.box((s * w * .46, base, z), (ww, .17, .5), col, bevel=.05); p.box((s * w * .46, base + (.33 if row == 0 else .22), z - .27), (ww, .58 if row == 0 else .40, .14), col, bevel=.05, shift=(0, -.10)); row == 0 and p.box((s * w * .46, base + .69, z - .37), (.26, .16, .08), col, bevel=.03)
    print('SEAT', round(-w * .46, 2), round(base + .09, 2), round(seat_z, 2)); x = -w * .46; c_ = (x, k['belt'] - .02, zw - .47); ring = []
    for i in range(16): t = i / 16 * math.tau; ring.append((x + math.cos(t) * .185, c_[1] + math.sin(t) * .16, c_[2] + math.sin(t) * .095))
    p.wire(ring, .013, 'black', closed=True, sides=5); p.rod((x - .17, c_[1], c_[2]), (x + .17, c_[1], c_[2]), .014, 'black'); p.rod((x, c_[1], c_[2]), (x, c_[1] - .1, c_[2] + .22), .025, 'black')
    for s in (-1, 1): p.box((s * w * .97, (y0 + k['belt']) / 2, (a + b) / 2), (.05, k['belt'] - y0, b - a), col); yy = c['r'] + R + .03; yy < k['belt'] - .03 and p.box((s * w * .97, (yy + k['belt']) / 2, (zw + k['back'][0]) / 2), (.05, k['belt'] - yy, zw - k['back'][0]), col)

def wheel(name, c, x, z):
    r, w, kind = c['r'], c.get('tyre', .21), c.get('rim', 'cap'); s = 1 if x > 0 else -1; p = Part(name, (x, r, z)); at = (x, r, z); X = lambda d: s * d
    k = c.get('rimsize', .64); rr = r * k
    p.lathe([(rr * .98, X(-w * .46)), (r * .90, X(-w * .52)), (r * .985, X(-w * .42)), (r, X(-w * .25)), (r, X(w * .25)), (r * .985, X(w * .42)), (r * .90, X(w * .52)), (rr * 1.02, X(w * .47)), (rr * .98, X(w * .40))], 'rubber', at=at, sides=30, cap=False, smooth=50)
    if c.get('whitewall'): p.lathe([(rr * 1.10, X(w * .505)), (r * .80, X(w * .53))], 'whitewall', at=at, sides=30, cap=False)
    p.lathe([(rr, X(w * .46)), (rr * .94, X(w * .44)), (rr * .88, X(w * .30)), (rr * .86, X(-w * .4))], 'chrome' if kind in ('cap', 'wire') else 'alloy', at=at, sides=30, cap=False)
    if kind == 'cap':
        p.lathe([(rr * .9, X(w * .30)), (rr * .80, X(w * .40)), (rr * .56, X(w * .42)), (rr * .50, X(w * .48)), (rr * .30, X(w * .52)), (.001, X(w * .53))], 'chrome', at=at, sides=30, cap=False)
        for i in range(16): a = i / 16 * math.tau; q = lambda f: (x + X(w * .425), r + math.sin(a) * rr * f, z + math.cos(a) * rr * f); p.rod(q(.60), q(.76), .013, 'black', sides=4)
    elif kind in ('five', 'blade', 'dish'):
        n = {'five': 5, 'blade': 14, 'dish': 8}[kind]
        p.lathe([(rr * .9, X(w * .10)), (.001, X(w * .10))], 'black', at=at, sides=24, cap=False)
        p.lathe([(rr * .30, X(w * .2)), (rr * .28, X(w * .42)), (rr * .18, X(w * .46)), (.001, X(w * .46))], c.get('rimcolor', 'alloy'), at=at, sides=18, cap=False)
        for i in range(n):
            a = i / n * math.tau; t = (.16, .05, .085)[('five', 'blade', 'dish').index(kind)] * rr / .22; d = lambda f, e: (r + math.sin(a) * rr * f + math.cos(a) * e, z + math.cos(a) * rr * f - math.sin(a) * e)
            lo = [(x + X(w * .24), *d(.2, -t * .6)), (x + X(w * .24), *d(.2, t * .6)), (x + X(w * .44), *d(.2, t * .5)), (x + X(w * .44), *d(.2, -t * .5))]; hi = [(x + X(w * .20), *d(.93, -t * .45)), (x + X(w * .20), *d(.93, t * .45)), (x + X(w * .40), *d(.93, t * .35)), (x + X(w * .40), *d(.93, -t * .35))]
            p.loft([lo, hi], c.get('rimcolor', 'alloy'), smooth=20)
    elif kind == 'wire':
        p.lathe([(rr * .9, X(w * .12)), (.001, X(w * .12))], 'black', at=at, sides=24, cap=False); p.lathe([(rr * .2, X(w * .2)), (rr * .17, X(w * .5)), (.001, X(w * .55))], 'chrome', at=at, sides=14, cap=False)
        for i in range(24): a = i / 24 * math.tau; b = a + (.35 if i % 2 else -.35); p.rod((x + X(w * .45), r + math.sin(a) * rr * .18, z + math.cos(a) * rr * .18), (x + X(w * .34), r + math.sin(b) * rr * .9, z + math.cos(b) * rr * .9), .004, 'chrome', sides=3)
    else:
        p.lathe([(rr * .9, X(w * .36)), (rr * .74, X(w * .22)), (rr * .4, X(w * .22)), (rr * .34, X(w * .40)), (.001, X(w * .42))], c.get('rimcolor', 'white'), at=at, sides=24, cap=False)
        for i in range(8): a = i / 8 * math.tau; p.lathe([(.022, X(w * .2)), (.022, X(w * .24))], 'black', at=(x, r + math.sin(a) * rr * .57, z + math.cos(a) * rr * .57), sides=8)
    return p

def bumper(p, c, end):
    """Follows the nose or the tail."""
    y, zf, w, kind, h = c['bumper'][end]; s = 1 if end == 'front' else -1
    path = [(x * w, zf - d) for x, d in ((-1.0, .52), (-1.0, .16), (-.93, .05), (-.6, .012), (0, 0), (.6, .012), (.93, .05), (1.0, .16), (1.0, .52))]
    rings = []
    for x, z in path: rings.append([(x * a, y + b * h, (z - .0 + e) * s) for a, b, e in ((.93, -.5, -.10), (.99, -.46, -.01), (1, -.2, .035), (1, .2, .035), (.99, .46, -.01), (.93, .5, -.10))])
    p.loft(rings, kind, smooth=30)
    if kind != 'black': p.loft([[(x * a, y + b * .045, (z + e) * s) for a, b, e in ((.98, -.5, .02), (1.004, -.4, .044), (1.004, .4, .044), (.98, .5, .02))] for x, z in path], 'rubber', smooth=30)
    for t in (-.42, .42): p.box((t * w, y, (zf + .035) * s), (.055, h * 1.15, .06), 'rubber' if kind != 'black' else 'plastic', bevel=.012)

def details(p, c, skin, shell):
    k = c['cab']; belt = k['belt']; line = lambda fn, pts, w=.009, kind='black', lift=.0025: (lambda q: len(q[0]) > 1 and p.ribbon(q[0], q[1], w, kind, lift))(skin.path(fn, pts))
    dk = c['deck']; low = dk[len(dk) // 2][2] + .09; zf, zr = dk[-1][0], dk[0][0]; w = max(d[1] for d in dk)
    sh = lambda z: next((a[3] + (b[3] - a[3]) * (z - a[0]) / (b[0] - a[0]) for a, b in zip(dk, dk[1:]) if a[0] <= z <= b[0]), dk[0][3]) - .012
    wd = lambda z: next((a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]) for a, b in zip(dk, dk[1:]) if a[0] <= z <= b[0]), dk[0][1])
    for s in (-1, 1):
        f = lambda z, y, s=s: skin.side(s, y, z)
        for d in c['doors']: line(f, [(d, sh(d)), (d, low)])
        line(f, [(min(c['doors']), low), (max(c['doors']), low)])
        for d in c['handles']: h = skin.side(s, sh(d) - .1, d); h and (p.box((h[0][0] + s * .014, h[0][1], d), (.022, .024, .15), c.get('bright', 'chrome'), bevel=.006), p.box((h[0][0] + s * .003, h[0][1] - .004, d), (.008, .045, .17), 'black'))
        if c.get('molding'):
            y = c['molding']; ends = [zr + .22, *sum(([a - c['r'] * 1.25, a + c['r'] * 1.25] for a in c['axles']), []), zf - .22]
            for a, b in zip(ends[::2], ends[1::2]): b - a > .1 and line(f, [(a, y), (b, y)], .045, 'rubber', .010), b - a > .1 and line(f, [(a, y + .026), (b, y + .026)], .008, c.get('bright', 'chrome'), .012)
        if c.get('stripe'): y, sw, kind = c['stripe']; line(f, [(zr + .12, y), (zf - .12, y)], sw, kind, .0035)
        # Lips around the wheel openings.
        for a in c['axles']:
            R = c['r'] * c.get('arch', 1.17); pts = [(a + math.cos(t / 20 * math.pi * 1.16 - .08 * math.pi) * (R + .012), c['r'] * 1.02 + math.sin(t / 20 * math.pi * 1.16 - .08 * math.pi) * (R + .012)) for t in range(21)]
            line(f, pts, .026, c.get('lip', c.get('bright', 'chrome')), .006)
        mz = k['windows'][0][0] - .10; h = skin.side(s, belt - .03, mz)
        if h: p.box((h[0][0] + s * .09, belt + .085, mz), (.17, .105, .07), c.get('mirror', 'Paint'), bevel=.018); p.rod((h[0][0] - s * .01, belt - .02, mz), (h[0][0] + s * .06, belt + .06, mz), .014, c.get('bright', 'chrome')); p.box((h[0][0] + s * .09, belt + .085, mz - .037), (.145, .08, .004), 'chrome')
        h = skin.side(s, dk[-2][3] - .24, zf - .3); h and p.box((h[0][0], h[0][1], zf - .3), (.02, .05, .12), 'amber', bevel=.006)
        h = skin.side(s, dk[1][3] - .24, zr + .3); h and p.box((h[0][0], h[0][1], zr + .3), (.02, .05, .12), 'tail', bevel=.006)
    t = lambda x, z: skin.top(x, z)
    hood = k['wind'][0] + .14
    line(t, [(-w * .84, hood), (w * .84, hood)]); [line(t, [(s * wd(hood) * .84, hood), (s * wd(zf - .06) * .84, zf - .05)]) for s in (-1, 1)]
    for a in c.get('creases', ()): [line(t, [(s * a, hood + .05), (s * a * .92, zf - .12)], .012, 'Paint', .008) for s in (-1, 1)]
    lid = k['back'][0] - c.get('decklid', .16)
    if c.get('trunk', True) and lid > zr + .3: line(t, [(-w * .8, lid), (w * .8, lid)]); [line(t, [(s * wd(lid) * .8, lid), (s * wd(zr + .05) * .8, zr + .05)]) for s in (-1, 1)]
    p.box((0, belt - .005, hood - .055), (k['wb'] * 1.75, .014, .10), 'black')
    for x in (-.42, .1): p.rod((x * k['wb'], belt + .012, hood - .07), (x * k['wb'] + .42 * k['wb'], belt + .028, hood - .10), .007, 'black'), p.rod((x * k['wb'], belt + .01, hood - .07), (x * k['wb'], belt + .0, hood - .02), .01, 'black')
    if c.get('aerial', True): h = t(w * .82, hood + .2); h and p.rod(h[0], (h[0][0], h[0][1] + .75, h[0][2] - .12), .0035, 'chrome', sides=4)

def face(p, c, skin):
    """Lights, grille and plates."""
    dk = c['deck']
    for e, s in (('front', 1), ('rear', -1)):
        for kind, x, y, w, h, opt in c[e]:
            for m in ((1,) if x and kind == 'plate' else (-1, 1) if x else (0,)):
                q = skin.front(m * x, y, s); z = q[0][2] if q else dk[-1 if s > 0 else 0][0]
                X, Z = m * x, z
                if kind == 'lamp': p.box((X, y, Z), (w + .035, h + .035, .05), 'chrome', bevel=.008); p.box((X, y, Z + s * .022), (w, h, .02), 'head', bevel=.006)
                elif kind == 'round': p.lathe([(w * .62, s * -.05), (w * .60, s * .03), (w * .54, s * .036)], 'chrome', axis='z', at=(X, y, Z), sides=24); p.lathe([(w * .54, s * .02), (w * .4, s * .042), (.001, s * .05)], 'head', axis='z', at=(X, y, Z), sides=24)
                elif kind == 'grille':
                    p.box((X, y, Z - s * .02), (w, h, .06), 'black'); n = opt or 7
                    if n > 0:
                        for i in range(n): p.box((X, y - h / 2 + h * (i + .5) / n, Z + s * .012), (w, .008, .02), c.get('bright', 'chrome'))
                    else:
                        for i in range(-n): p.box((X - w / 2 + w * (i + .5) / -n, y, Z + s * .012), (.008, h, .02), c.get('bright', 'chrome'))
                    p.wire([(X - w / 2, y - h / 2, Z + s * .014), (X + w / 2, y - h / 2, Z + s * .014), (X + w / 2, y + h / 2, Z + s * .014), (X - w / 2, y + h / 2, Z + s * .014)], .012, c.get('bright', 'chrome'), closed=True, sides=4)
                elif kind == 'panel': p.box((X, y, Z - s * .012), (w, h, .05), opt or 'black', bevel=.008)
                elif kind in ('tail', 'amber', 'reverse'):
                    p.box((X, y, Z), (w + .02, h + .02, .04), c.get('bright', 'chrome') if opt != 'plain' else 'black', bevel=.006); p.box((X, y, Z + s * .02), (w, h, .016), kind, bevel=.005)
                    if opt == 'ribs':
                        for i in range(1, 4): p.box((X, y - h / 2 + h * i / 4, Z + s * .028), (w, .008, .008), 'chrome')
                elif kind == 'plate': p.box((X, y, Z + s * .015), (.31, .155, .014), 'plate', bevel=.003); p.text('NB·' + str(opt), (X, y - .008, Z + s * .024), (-s, 0, 0), (0, 1, 0), .1, 'platetext'); p.text('FLORIDA', (X, y + .055, Z + s * .024), (-s, 0, 0), (0, 1, 0), .034, 'platetext')
                elif kind == 'badge': p.text(opt, (X, y, Z), (-s, 0, 0), (0, 1, 0), h, 'chrome', .006)

FULL = [(-2.62, .86, .40, .80, .86), (-2.52, .90, .30, .87, .93), (-2.0, .945, .24, .90, .955), (-1.32, .955, .235, .915, .965), (-1.12, .955, .235, .915, .96), (.2, .955, .235, .915, .95), (1.02, .955, .235, .905, .945), (1.24, .955, .235, .90, .945), (2.0, .94, .25, .87, .92), (2.50, .915, .30, .845, .885), (2.60, .885, .36, .80, .83)]
def full(**o):
    c = dict(deck=FULL, hole=(-1.12, 1.02), axles=(-1.47, 1.45), track=.79, r=.345, tyre=.215, doors=(1.0, -.02, -.92), handles=(.18, -.76), molding=.52, creases=(.42,), seat='maroon', whitewall=True,
        cab=dict(belt=.925, roof=1.385, wb=.835, wt=.67, wind=(1.06, .36), back=(-1.42, -1.02), windows=[(.86, .30, .04, .04), (-.06, -.06, -.78, -.70), (-.86, -.77, -1.02, -.84)]),
        bumper=dict(front=(.50, 2.68, .95, 'chrome', .17), rear=(.50, 2.70, .95, 'chrome', .17)),
        front=[('grille', 0, .715, .78, .20, -17), ('lamp', .54, .735, .17, .115, 0), ('lamp', .735, .735, .17, .115, 0), ('amber', .64, .635, .36, .05, 0), ('plate', 0, .47, 0, 0, '482')],
        rear=[('panel', 0, .71, 1.62, .20, 'steel'), ('tail', .58, .71, .44, .15, 'ribs'), ('reverse', .30, .71, .10, .15, 0), ('plate', 0, .70, 0, 0, '482')])
    c.update(o); return c
def scaled(deck, zs=1, ws=1, dz=0): return [(z * zs + dz, w * ws, b, s, t) for z, w, b, s, t in deck]

WEDGE = [(-2.08, .84, .46, .82, .87), (-1.98, .92, .32, .87, .91), (-1.45, .985, .22, .88, .915), (-1.0, .985, .19, .85, .89), (-.72, .97, .185, .80, .84), (.1, .95, .18, .79, .82), (.72, .945, .18, .78, .815), (1.0, .945, .18, .77, .805), (1.5, .93, .19, .715, .75), (2.02, .87, .22, .57, .60), (2.18, .81, .27, .49, .505)]
LOW = [(-2.18, .82, .42, .78, .82), (-2.08, .88, .31, .85, .89), (-1.5, .925, .23, .885, .915), (-1.0, .925, .21, .87, .90), (-.78, .92, .21, .86, .895), (.1, .905, .20, .83, .865), (.62, .905, .20, .82, .86), (.84, .905, .20, .815, .86), (1.5, .90, .21, .76, .83), (2.08, .85, .26, .66, .73), (2.26, .78, .33, .60, .63)]
HATCH = [(-1.92, .76, .42, .84, .88), (-1.84, .80, .32, .89, .92), (-1.5, .825, .25, .91, .94), (-1.32, .83, .24, .91, .94), (-1.14, .83, .24, .91, .94), (0, .83, .235, .905, .935), (.74, .83, .235, .895, .93), (.92, .83, .235, .89, .93), (1.4, .82, .25, .85, .90), (1.84, .79, .30, .81, .85), (1.93, .76, .36, .77, .79)]
TRUCK = [(-2.72, .93, .50, .98, 1.0), (-2.66, .95, .46, 1.02, 1.04), (-1.8, .97, .42, 1.05, 1.07), (-.8, .975, .42, 1.06, 1.08), (-.62, .975, .42, 1.06, 1.08), (.2, .975, .42, 1.06, 1.08), (.66, .975, .42, 1.055, 1.085), (.88, .975, .42, 1.05, 1.085), (1.6, .965, .43, 1.02, 1.06), (2.36, .94, .47, .98, 1.02), (2.46, .92, .52, .93, .95)]
VAN = [(-2.5, .97, .46, 1.10, 1.12), (-2.44, .99, .40, 1.14, 1.15), (-1.6, 1.0, .36, 1.16, 1.17), (-1.2, 1.0, .36, 1.16, 1.17), (-.6, 1.0, .36, 1.16, 1.17), (.6, 1.0, .36, 1.155, 1.165), (1.2, 1.0, .36, 1.14, 1.16), (1.62, 1.0, .36, 1.11, 1.15), (2.1, .985, .38, 1.05, 1.10), (2.46, .95, .43, .98, 1.02), (2.54, .92, .5, .92, .94)]

def cars():
    out = {}
    out['Sedan'] = full()
    out['Taxi'] = full(whitewall=False, seat='black', extra='taxi', rim='steel', rimcolor='steel')
    out['Police'] = full(whitewall=False, seat='black', extra='police', rim='steel', rimcolor='silver', molding=None)
    lim = [(z + (-.75 if z < -.5 else .0), *r) for z, *r in FULL]
    out['Limo'] = full(deck=lim, hole=(-1.87, 1.02), axles=(-2.22, 1.45), doors=(1.0, -.02, -.75, -1.67), handles=(.18, -1.5), seat='greyseat', rim='wire',
        cab=dict(belt=.925, roof=1.385, wb=.835, wt=.67, wind=(1.06, .36), back=(-2.17, -1.77), windows=[(.86, .30, .04, .04), (-.06, -.06, -.70, -.70), (-.80, -.80, -1.56, -1.46), (-1.64, -1.54, -1.80, -1.62)]), bumper=dict(front=(.50, 2.68, .95, 'chrome', .17), rear=(.50, 3.45, .95, 'chrome', .17)))
    cd = scaled(FULL, .955, .965)
    out['Coupe'] = full(deck=cd, hole=(-1.075, .98), axles=(-1.36, 1.38), track=.77, doors=(.95, -.42), handles=(-.26,), seat='tan', rim='wire', creases=(.3, .5), stripe=(.80, .012, 'gold'), molding=.45,
        cab=dict(belt=.925, roof=1.345, wb=.815, wt=.65, wind=(1.0, .26), back=(-1.32, -.72), roofkind='vinyl', windows=[(.80, .20, -.36, -.30), (-.60, -.50, -.92, -.62)]),
        bumper=dict(front=(.48, 2.56, .925, 'chrome', .16), rear=(.48, 2.58, .925, 'chrome', .16)),
        front=[('grille', .19, .70, .34, .22, -9), ('lamp', .54, .735, .165, .11, 0), ('lamp', .72, .735, .165, .11, 0), ('amber', .63, .62, .3, .045, 0), ('plate', 0, .45, 0, 0, '731')],
        rear=[('tail', .66, .68, .26, .22, 'ribs'), ('reverse', .43, .62, .12, .08, 0), ('plate', 0, .66, 0, 0, '731')])
    sp = dict(bright='black', lip='Paint', mirror='black', molding=None, aerial=False, whitewall=False, hip=.30, rows=1, seat='tan')
    out['Stiletto'] = dict(arch=1.10, deck=WEDGE, hole=(-.72, .72), axles=(-1.22, 1.24), track=.80, r=.335, tyre=.30, rim='dish', doors=(.86, -.62), handles=(-.45,), creases=(.3,), edge=.95, trunk=False, extra='wedge', **sp,
        cab=dict(belt=.785, roof=1.055, wb=.80, wt=.50, trim='black', wind=(1.02, -.02), back=(-1.12, -.62), crown=.02, head=.10, seat=-.12, windows=[(.72, -.10, -.42, -.30)]),
        bumper=dict(front=(.31, 2.18, .88, 'black', .12), rear=(.40, 2.12, .93, 'black', .16)),
        front=[('amber', .56, .425, .30, .05, 'plain'), ('lamp', .56, .355, .24, .045, 0)], rear=[('panel', 0, .70, 1.5, .16, 'black'), ('tail', .55, .70, .36, .10, 'plain'), ('amber', .74, .70, .06, .10, 'plain'), ('plate', 0, .56, 0, 0, 'VICE')])
    out['Spider'] = dict(deck=LOW, hole=(-.78, .62), axles=(-1.24, 1.26), track=.77, r=.325, tyre=.25, rim='five', doors=(.80, -.50), handles=(-.34,), creases=(.25,), edge=.5, extra='open', **{**sp, 'bright': 'chrome', 'seat': 'cream'},
        cab=dict(belt=.865, roof=1.20, wb=.78, wt=.64, wind=(.86, .36), back=(-1.0, -.8), open=True, seat=-.18, windows=[(.70, .34, .5, .30)]),
        bumper=dict(front=(.42, 2.28, .84, 'black', .10), rear=(.44, 2.22, .88, 'black', .12)),
        front=[('grille', 0, .50, .95, .10, 4), ('lamp', .60, .60, .28, .075, 0), ('amber', .60, .52, .24, .04, 'plain')], rear=[('panel', 0, .67, 1.45, .15, 'black'), ('tail', .60, .67, .13, .13, 0), ('tail', .43, .67, .13, .13, 0), ('plate', 0, .56, 0, 0, 'SUN')])
    mus = scaled(LOW, 1.075, 1.02)
    out['Muscle'] = dict(deck=mus, hole=(-.84, .67), axles=(-1.36, 1.38), track=.78, r=.34, tyre=.26, rim='blade', rimcolor='gold', doors=(.85, -.55), handles=(-.38,), creases=(.22,), edge=.7, extra='muscle', stripe=(.70, .014, 'gold'), **{**sp, 'seat': 'black'},
        cab=dict(belt=.875, roof=1.255, wb=.79, wt=.60, trim='black', wind=(.90, .10), back=(-1.52, -.72), crown=.03, seat=-.2, windows=[(.72, .04, -.50, -.40), (-.72, -.56, -1.05, -.70)]),
        bumper=dict(front=(.40, 2.44, .87, 'black', .13), rear=(.44, 2.40, .90, 'black', .15)),
        front=[('grille', .27, .56, .38, .10, 5), ('lamp', .58, .575, .15, .10, 0), ('lamp', .74, .575, .15, .10, 0)], rear=[('panel', 0, .69, 1.6, .15, 'black'), ('tail', .50, .69, .56, .12, 'ribs'), ('plate', 0, .52, 0, 0, '10-4')])
    out['Hatch'] = full(deck=HATCH, hole=(-1.32, .74), axles=(-1.16, 1.24), track=.70, r=.295, tyre=.17, whitewall=False, rim='steel', rimcolor='alloy', doors=(.76, -.34), handles=(-.2,), seat='greyseat', bright='black', trunk=False, creases=(.34,), blunt=.85,
        cab=dict(belt=.915, roof=1.385, wb=.735, wt=.60, trim='black', wind=(.80, .22), back=(-1.74, -1.36), windows=[(.60, .16, -.30, -.28), (-.40, -.38, -1.16, -1.10)]),
        bumper=dict(front=(.46, 1.99, .82, 'black', .13), rear=(.46, 1.98, .82, 'black', .13)),
        front=[('grille', 0, .70, 1.38, .19, 8), ('round', .53, .70, .17, .17, 0), ('amber', .66, .55, .16, .05, 'plain'), ('plate', 0, .46, 0, 0, '119')], rear=[('tail', .58, .69, .24, .16, 'plain'), ('reverse', .40, .69, .09, .16, 'plain'), ('plate', 0, .66, 0, 0, '119')])
    out['Pickup'] = dict(deck=TRUCK, hole=(-.62, .66), axles=(-1.66, 1.56), track=.80, r=.385, tyre=.235, rim='steel', rimcolor='white', doors=(.72, -.46), handles=(-.3,), molding=.70, stripe=(.90, .05, 'orange'), creases=(.4,), blunt=.9, edge=.85, trunk=False, extra='bed', seat='tan', rows=1,
        cab=dict(belt=1.075, roof=1.70, wb=.86, wt=.70, wind=(.74, .20), back=(-.70, -.64), windows=[(.54, .14, -.42, -.42)]),
        bumper=dict(front=(.56, 2.54, .97, 'chrome', .18), rear=(.58, 2.80, .95, 'chrome', .16)),
        front=[('grille', 0, .80, 1.10, .22, 4), ('round', .70, .81, .19, .19, 0), ('amber', .70, .66, .24, .05, 0), ('plate', 0, .54, 0, 0, '55T')], rear=[('tail', .82, .80, .13, .26, 0), ('badge', 0, .82, 0, .14, 'RANCHERO'), ('plate', 0, .58, 0, 0, '55T')])
    suv = [(-2.32, .93, .50, 1.0, 1.02), (-2.26, .95, .46, 1.04, 1.06), *[(z, w, b, s, t) for z, w, b, s, t in TRUCK[2:]]]
    out['Suv'] = dict(deck=[(z if z > -1.7 else z, *r) for z, *r in suv], hole=(-1.8, .66), axles=(-1.36, 1.50), track=.80, r=.385, tyre=.235, rim='dish', rimcolor='alloy', doors=(.72, -.26, -.98), handles=(-.1, -.86), molding=.70, creases=(.4,), blunt=.9, edge=.85, trunk=False, extra='wagon', seat='tan',
        cab=dict(belt=1.075, roof=1.74, wb=.86, wt=.72, wind=(.74, .22), back=(-2.24, -2.04), windows=[(.54, .16, -.20, -.20), (-.32, -.32, -.94, -.94), (-1.06, -1.06, -2.0, -1.90)]),
        bumper=dict(front=(.56, 2.54, .97, 'chrome', .18), rear=(.56, 2.40, .96, 'chrome', .18)),
        front=[('grille', 0, .80, 1.0, .22, -14), ('lamp', .70, .84, .20, .13, 0), ('amber', .70, .72, .20, .05, 0), ('plate', 0, .54, 0, 0, '908')], rear=[('tail', .84, .82, .11, .30, 0), ('plate', .5, .74, 0, 0, '908')])
    vn = dict(deck=VAN, hole=(-2.44, 1.62), axles=(-1.42, 1.50), track=.83, r=.36, tyre=.22, rim='steel', rimcolor='silver', doors=(1.56, .52), handles=(.66,), molding=.72, creases=(), blunt=.85, edge=.6, trunk=False, seat='greyseat', rows=1,
        cab=dict(belt=1.15, roof=1.98, wb=.955, wt=.86, wind=(1.72, 1.16), back=(-2.42, -2.36), head=.2, crown=.03, seat=.66, trim='black', windows=[(1.50, 1.12, .58, .58)]),
        bumper=dict(front=(.52, 2.62, .97, 'chrome', .16), rear=(.52, 2.58, .97, 'chrome', .16)),
        front=[('grille', 0, .80, 1.05, .20, 5), ('round', .70, .80, .18, .18, 0), ('amber', .70, .665, .2, .05, 0), ('plate', 0, .50, 0, 0, '3G7')], rear=[('tail', .88, .92, .10, .28, 0), ('plate', .3, .72, 0, 0, '3G7')])
    out['Van'] = dict(vn, extra='panel'); out['Ambulance'] = dict(vn, extra='ambulance', molding=None); out['Swatvan'] = dict(vn, extra='swat', molding=None, bright='black')
    return out

def build(name, c):
    reset(); p = Part('Body'); o, skin = body(p, c); shell = None
    if not c['cab'].get('open'): shell, glass = cabin(p, c)
    else:
        k = c['cab']; P = []
        for u in (-1, -.68, -.35, 0, .35, .68, 1): b = 1 - u * u; P.append(((k['wb'] * u, k['belt'] - .01, k['wind'][0] + .1 * b), (k['wt'] * 1.06 * u, k['roof'], k['wind'][1] + .06 * b)))
        v = [q for a in P for q in a]; g = p.add(v, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(6)], 'Glass', fix=False, smooth=60); p.wire([a for a, _ in P] + [b for _, b in P[::-1]], .016, 'black', closed=True)
        p.box((0, .90, -.92), (1.36, .14, .42), 'black', bevel=.05)
    interior(p, c); details(p, c, skin, shell); face(p, c, skin)
    for e in ('front', 'rear'): bumper(p, c, e)
    k = c['cab']; x = c.get('extra'); parts = [p]; yr = k['roof'] + .05
    p.rod((-.45, c['deck'][0][2] - .02, c['deck'][0][0] + .5), (-.45, c['deck'][0][2] - .04, c['deck'][0][0] - .07), .028, 'steel', sides=10)
    if x == 'taxi':
        p.box((0, yr + .10, -.3), (.62, .15, .2), 'taxi', bevel=.03, top=(.9, .7)); [p.text('TAXI', (0, yr + .10, -.3 + s * .088), (-s, 0, 0), (0, 1, 0), .15, 'black', .006) for s in (1, -1)]
        for s in (-1, 1):
            for z in range(20):
                for r in (0, 1):
                    if (z + r) % 2: h = skin.side(s, .665 + r * .045, .95 - z * .1); h and p.ribbon([(h[0][0], h[0][1], h[0][2] - .05), (h[0][0], h[0][1], h[0][2] + .05)], [h[1]] * 2, .045, 'black', .004)
            h = skin.side(s, .55, .45); p.text('NEON CAB', (h[0][0] + s * .006, .56, -.2), (0, 0, s), (0, 1, 0), .12, 'black')
    if x == 'police':
        for s in (-1, 1):
            f = lambda z, y, s=s: skin.side(s, y, z); q = skin.path(f, [(.98, .585), (-.90, .585)]); p.ribbon(q[0], q[1], .56, 'white', .003)
            h = skin.side(s, .6, .4); p.text('POLICE', (h[0][0] + s * .012, .62, .02), (0, 0, s), (0, 1, 0), .24, 'blue', .004); p.text('CITY OF NEON BAY', (h[0][0] + s * .012, .44, .02), (0, 0, s), (0, 1, 0), .075, 'blue', .004)
            p.lathe([(.075, 0), (.075, .13), (.06, .15)], 'chrome', axis='z', at=(s * .82, 1.02, .86), sides=14); p.lathe([(.062, .15), (.001, .16)], 'head', axis='z', at=(s * .82, 1.02, .86), sides=14)
        p.box((0, yr + .035, -.3), (1.18, .03, .24), 'alloy', bevel=.008); p.box((0, yr + .10, -.3), (.24, .12, .2), 'alloy', bevel=.02); p.box((0, .53, 2.76), (1.0, .34, .05), 'black', bevel=.02); [p.box((q * .3, .60, 2.76), (.06, .52, .09), 'black', bevel=.015) for q in (-1, 1)]
        for n, s, q in (('SirenL', -1, 'sirenred'), ('SirenR', 1, 'sirenblue')): a = Part(n, (0, 0, 0)); a.box((s * .36, yr + .115, -.3), (.46, .14, .22), q, bevel=.03, top=(.96, .8)); parts.append(a)
    if x in ('ambulance', 'swat'):
        for n, s, q in (('SirenL', -1, 'sirenred'), ('SirenR', 1, 'sirenred' if x == 'ambulance' else 'sirenblue')): a = Part(n, (0, 0, 0)); a.box((s * .38, yr + .10, 1.0), (.5, .15, .22), q, bevel=.03, top=(.96, .8)); parts.append(a)
        p.box((0, yr + .02, 1.0), (1.35, .04, .26), 'alloy', bevel=.008); word, col = ('AMBULANCE', 'red') if x == 'ambulance' else ('S.W.A.T.', 'white')
        for s in (-1, 1):
            xx = s * (k['wb'] - .035); p.text(word, (xx + s * .006, 1.58, -.95), (0, 0, s), (0, 1, 0), .30, col)
            if x == 'ambulance': f = lambda z, y, s=s: skin.side(s, y, z); q = skin.path(f, [(2.3, .92), (-2.4, .92)]); p.ribbon(q[0], q[1], .16, 'orange', .004)
    if x in ('panel', 'ambulance', 'swat'):
        for s in (-1, 1): p.box((s * .012, 1.1, -2.505), (.012, 1.3, .01), 'black'); p.box((s * .09, .95, -2.525), (.05, .12, .03), 'chrome', bevel=.006); p.box((s * .43, 1.62, -2.42), (.56, .40, .02), 'black', bevel=.01)
    if x == 'wedge':
        p.box((0, 1.17, -1.86), (1.72, .035, .30), 'Paint', bevel=.012); [p.box((s * .62, 1.03, -1.80), (.04, .28, .22), 'black', shift=(0, -.05)) for s in (-1, 1)]
        for i in range(5): h = skin.top(0, -1.2 - i * .13); p.box((0, h[0][1] + .022, -1.2 - i * .13), (1.0, .012, .10), 'black', rot=-12)
        for s in (-1, 1):
            h = skin.side(s, .60, -.55); p.box((h[0][0] - s * .01, .60, -.62), (.03, .20, .34), 'black', bevel=.01, shift=(0, -.12))
            for q in (.10, .22): p.lathe([(.05, -.1), (.05, .0), (.04, .0)], 'chrome', axis='z', at=(s * q * 2, .34, -2.12), sides=12)
    if x == 'muscle': p.box((0, .895, 1.05), (.50, .09, .62), 'Paint', bevel=.03, top=(.85, .8), shift=(0, -.05)); p.box((0, .905, .735), (.40, .05, .03), 'black'); p.box((0, .965, -2.12), (1.7, .05, .26), 'Paint', bevel=.02); [p.box((s * .80, .91, -2.10), (.10, .1, .24), 'Paint', bevel=.02) for s in (-1, 1)]
    if x == 'bed':
        # The load bed: a black floor sunk into the deck.
        t = Part('t'); boolean(o, t.box((0, 1.0, -1.70), (1.56, .72, 1.86), 'black')); dark = {q.index for q in o.data.polygons if abs(G(q.center)[0]) < .79 and -2.64 < G(q.center)[2] < -.76 and G(q.center)[1] > .6 and G(q.center)[1] < 1.055}; paint(o, 'plastic', dark)
        for i in range(8): p.box((-.63 + i * .18, .645, -1.70), (.05, .012, 1.84), 'black')
        p.wire([(-.80, 1.09, -.75), (-.80, 1.75, -.80), (.80, 1.75, -.80), (.80, 1.09, -.75)], .035, 'chrome'); [p.lathe([(.09, -.03), (.09, .05), (.07, .06)], 'black', axis='z', at=(s, 1.84, -.78), sides=14) or p.lathe([(.07, .06), (.001, .07)], 'head', axis='z', at=(s, 1.84, -.78), sides=14) for s in (-.5, -.2, .2, .5)]
    if x == 'wagon':
        for s in (-1, 1):
            f = lambda z, y, s=s: skin.side(s, y, z)
            for a, b in ((-2.2, -1.36 - .47), (-1.36 + .47, 1.5 - .47)): q = skin.path(f, [(a, .86), (b, .86)]); p.ribbon(q[0], q[1], .24, 'wood', .003)
            p.rod((s * .62, yr + .06, -1.95), (s * .62, yr + .06, .1), .016, 'chrome'); [p.rod((s * .62, yr - .02, z), (s * .62, yr + .06, z), .014, 'chrome') for z in (-1.9, -.9, .05)]
        for z in (-1.6, -1.0, -.4): p.rod((-.62, yr + .07, z), (.62, yr + .07, z), .013, 'chrome')
    for n, sx, z in (('Wheel_FL', -1, 1), ('Wheel_FR', 1, 1), ('Wheel_RL', -1, 0), ('Wheel_RR', 1, 0)): parts.append(wheel(n, c, sx * c['track'], c['axles'][z]))
    return parts

if __name__ == '__main__':
    out, env, pics, *names = sys.argv[sys.argv.index('--') + 1:]; kit.ENV = env
    for name, c in cars().items():
        if names and name not in names: continue
        try:
            export(build(name, c), f'{out}/{name}.glb')
            if pics != '-':
                bpy.data.materials['Paint'].node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = {'Taxi': (.75, .42, .01, 1), 'Police': (.012, .014, .02, 1), 'Stiletto': (.8, .8, .78, 1), 'Spider': (.01, .01, .012, 1), 'Coupe': (.02, .16, .17, 1), 'Muscle': (.01, .01, .012, 1), 'Ambulance': (.8, .8, .78, 1), 'Van': (.35, .27, .16, 1)}.get(name, (.35, .02, .03, 1))
                picture(f'{pics}/{name}_a.png'); picture(f'{pics}/{name}_b.png', yaw=215)
        except Exception as e:
            import traceback; traceback.print_exc(); print('FAILED', name, e)
