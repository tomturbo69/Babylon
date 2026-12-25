"""Motorbikes of 1980, built from tubes and hulls.   blender -b --factory-startup --python bikes.py -- <out dir> <env.hdr|-> <picture dir|-> [names]

Nodes: Body, Fork (turns about the steering head, its origin), Wheel_F and Wheel_R (turn about their axles)."""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import *

def curve(rows, steps):
    """Catmull-Rom through rows of numbers."""
    out = []
    for i in range(len(rows) - 1):
        a, b, c, d = rows[max(0, i - 1)], rows[i], rows[i + 1], rows[min(len(rows) - 1, i + 2)]
        for s in range(steps):
            t = s / steps; out.append([.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - u) * t * t + (3 * q - p - 3 * r + u) * t ** 3) for p, q, r, u in zip(a, b, c, d)])
    return out + [list(rows[-1])]
def hull(p, rows, kind, n=24, steps=5, smooth=50, power=2.4):
    """Rows (z, y centre, half width, half height up, half height down) from tail to nose."""
    rings = []
    for z, y, w, u, d in curve(rows, steps):
        ring = []
        for i in range(n):
            a = i / n * math.tau; c, s = math.cos(a), math.sin(a); e = 2 / power
            ring.append((math.copysign(abs(c) ** e, c) * max(w, .002), y + math.copysign(abs(s) ** e, s) * max(u if s > 0 else d, .002), z))
        rings.append(ring)
    return p.loft(rings, kind, smooth=smooth)
def bend(p, pts, r, kind, sides=10, steps=5): return p.wire([tuple(q) for q in curve(pts, steps)], r, kind, sides=sides)
def lerp(a, b, t): return tuple(x + (y - x) * t for x, y in zip(a, b))

def wheel(name, z, r, w, kind, discs=(), drum=None, sprocket=None):
    """Round tyre, narrow rim, cast or laced."""
    p = Part(name, (0, r, z)); at = (0, r, z); h = w / 2; rr = r - w * .82
    tyre = [(rr + .004, -h * .62)] + [(r - h * .95 + math.cos(a) * h * .95, math.sin(a) * h) for a in [math.radians(d) for d in range(-105, 106, 15)]] + [(rr + .004, h * .62)]
    p.lathe(tyre, 'rubber', at=at, sides=44, cap=False, smooth=60)
    if kind == 'knob':
        for i in range(34):
            a = i / 34 * math.tau
            for x, q in ((-h * .62, .5), (0, 0), (h * .62, .5)):
                b = a + q * math.tau / 34; k = r - (.004 if x == 0 else .017); c, s = math.cos(b), math.sin(b); L = .013
                lo = [(x + dx, r + s * (k - .01) + c * e, z + c * (k - .01) - s * e) for dx, e in ((-.013, -L), (.013, -L), (.013, L), (-.013, L))]; hi = [(x + dx, r + s * (k + .010) + c * e, z + c * (k + .010) - s * e) for dx, e in ((-.011, -L * .8), (.011, -L * .8), (.011, L * .8), (-.011, L * .8))]
                p.loft([lo, hi], 'rubber', smooth=0)
    else:
        for x in (-h * .42, -h * .14, h * .14, h * .42): # grooves
            k = r - h * .95 + math.cos(math.asin(x / h)) * h * .95 + .0012; p.lathe([(k, x - .0025), (k, x + .0025)], 'black', at=at, sides=44, cap=False)
    cast = kind == 'cast'; m = 'gold' if cast else 'chrome'
    p.lathe([(rr + .010, -h * .66), (rr - .004, -h * .66), (rr - .016, -h * .40), (rr - .022, 0), (rr - .016, h * .40), (rr - .004, h * .66), (rr + .010, h * .66)], m, at=at, sides=44, cap=False, smooth=40)
    p.lathe([(.001, -.062), (.030, -.062), (.034, -.045), (.030, -.03), (.030, .03), (.034, .045), (.030, .062), (.001, .062)], 'alloy', at=at, sides=18)
    if cast:
        for i in range(7):
            for e in (-1, 1):
                a = i / 7 * math.tau; f = lambda q, o: (r + math.sin(a) * q + math.cos(a) * o, z + math.cos(a) * q - math.sin(a) * o); t = .0075
                ring = lambda q, o, x: [(-x, *f(q, o - t)), (x, *f(q, o - t)), (x, *f(q, o + t)), (-x, *f(q, o + t))]
                p.loft([ring(.028, e * .010, .017), ring(rr * .55, e * .022, .012), ring(rr - .014, e * .040, .012)], 'gold', smooth=30)
    else:
        for i in range(36):
            a = i / 36 * math.tau; s = 1 if i % 2 else -1; b = a + (.33 if i % 4 < 2 else -.33)
            p.rod((s * .040, r + math.sin(a) * .032, z + math.cos(a) * .032), (0, r + math.sin(b) * (rr - .018), z + math.cos(b) * (rr - .018)), .0022, 'chrome', sides=4)
    for s in discs:
        x = s * .072; p.lathe([(.075, x - .0025), (.142, x - .0025), (.142, x + .0025), (.075, x + .0025), (.075, x - .0025)], 'alloy', at=at, sides=40, cap=False, smooth=20)
        for i in range(5): a = i / 5 * math.tau; p.rod((x, r + math.sin(a) * .030, z + math.cos(a) * .030), (x, r + math.sin(a) * .085, z + math.cos(a) * .085), .007, 'black', sides=6)
    if drum: p.lathe([(.001, drum * .02), (drum and .085, .02 * drum), (.085, .055 * drum), (.07, .068 * drum), (.001, .068 * drum)], 'alloy', at=at, sides=28)
    if sprocket: p.lathe([(.05, sprocket * .083), (.095, sprocket * .083), (.095, sprocket * .088), (.05, sprocket * .088)], 'steel', at=at, sides=36, smooth=20)
    return p

def fins(p, a, b, r, n, kind='alloy', sides=20, gap=.5):
    """A cylinder with cooling fins from a to b."""
    p.rod(a, b, r * .80, 'steel', sides=sides)
    for i in range(n): t = (i + .25) / n; p.rod(lerp(a, b, t), lerp(a, b, t + gap / n), r, kind, sides=sides)
def stripe(p, tank, rows, width, kind='gold'):
    """A painted line along both sides of a tank, given as (z, y)."""
    skin = Skin(tank)
    for s in (-1, 1): q = skin.path(lambda z, y, s=s: skin.side(s, y, z), rows, .03); len(q[0]) > 1 and p.ribbon(q[0], q[1], width, kind, .0015)
def shock(p, a, b, r=.030, body='chrome'):
    p.rod(a, b, .011, 'chrome', sides=10); p.rod(a, lerp(a, b, .45), .019, 'black', sides=12)
    a_, b_ = Vector(lerp(a, b, .06)), Vector(lerp(a, b, .88)); d = b_ - a_; u = d.normalized(); v = u.orthogonal().normalized(); w = u.cross(v)
    p.wire([tuple(a_ + d * (i / 80) + (v * math.cos(i / 80 * math.tau * 9) + w * math.sin(i / 80 * math.tau * 9)) * r) for i in range(81)], .0048, body, sides=5)
def pipe(p, pts, r, kind='chrome', steps=6): return bend(p, pts, r, kind, sides=12, steps=steps)
def silencer(p, a, b, r, r0, kind='chrome'):
    L = [(0, r0), (.10, r * .92), (.16, r), (.86, r), (.95, r * .82), (1, r * .74)]
    for (s, q), (t, k) in zip(L, L[1:]): p.rod(lerp(a, b, s), lerp(a, b, t), q, kind, sides=18, r2=k)
    p.rod(lerp(a, b, .985), lerp(a, b, 1.004), r * .52, 'black', sides=14)
def gauge(p, c, up, r=.040):
    u = Vector(up).normalized(); a = Vector(c); p.rod(tuple(a - u * .06), tuple(a), r, 'black', sides=18); p.rod(tuple(a), tuple(a + u * .006), r * 1.06, 'chrome', sides=18); p.rod(tuple(a + u * .004), tuple(a + u * .0075), r * .9, 'plastic', sides=18)
    s = Vector((1, 0, 0)); f = u.cross(s); p.rod(tuple(a + u * .009), tuple(a + u * .009 + s * r * .5 + f * r * .5), .0018, 'white', sides=3)
def lamp(p, c, r=.088, shell='chrome', depth=.13):
    p.lathe([(.02, -depth), (r * .62, -depth * .86), (r * .92, -depth * .4), (r, 0), (r * 1.05, .006), (r * 1.05, .018), (r * .94, .022)], shell, axis='z', at=c, sides=28, smooth=50, cap=True)
    p.lathe([(r * .94, .018), (r * .7, .030), (r * .35, .037), (.001, .039)], 'head', axis='z', at=c, sides=28, cap=False)
def blinker(p, a, b):
    p.rod(a, b, .007, 'black', sides=8); z = 1 if b[2] > 0 else -1
    p.lathe([(.006, -.030 * z), (.026, -.012 * z), (.028, .010 * z)], 'chrome', axis='z', at=b, sides=16); p.lathe([(.027, .010 * z), (.018, .024 * z), (.001, .027 * z)], 'amber', axis='z', at=b, sides=16, cap=False)
def mirror(p, a, b, tilt=0):
    for s in (-1, 1):
        A, C = (a[0] * s, a[1], a[2]), (b[0] * s, b[1], b[2]); bend(p, [A, (a[0] * s, a[1] + .06, a[2] + .01), (b[0] * s * .97, b[1] - .04, b[2] + .005), C], .0055, 'chrome', sides=6, steps=3)
        p.lathe([(.001, .020), (.036, .014), (.046, 0), (.046, -.006)], 'chrome', axis='z', at=C, sides=20); p.lathe([(.042, -.0065), (.001, -.0065)], 'alloy', axis='z', at=C, sides=20, cap=False)
def bars(p, pts, r=.0115):
    """Right half of a handlebar from the middle outwards, mirrored; grips and levers at the end."""
    full = [(-x, y, z) for x, y, z in pts[:0:-1]] + list(pts); bend(p, full, r, 'chrome', sides=10, steps=4)
    for s in (-1, 1):
        e, f = Vector((pts[-1][0] * s, *pts[-1][1:])), Vector((pts[-2][0] * s, *pts[-2][1:])); d = (e - f).normalized(); g = e - d * .12
        p.rod(tuple(g), tuple(e + d * .004), .0175, 'rubber', sides=12); p.rod(tuple(g - d * .045), tuple(g), .021, 'black', sides=12)
        l = g - d * .02 + Vector((0, -.004, .032)); bend(p, [tuple(g - d * .03), tuple(l), tuple(l + d * .08 + Vector((0, -.004, .014))), tuple(l + d * .15 + Vector((0, -.010, .004)))], .0058, 'alloy', sides=6, steps=3)
def fender(p, c, r, w, a0, a1, kind, lift=0, edge=.018):
    """A shell round a wheel, from angle a0 to a1 in degrees: 0 = forward, 90 = up."""
    rows = []; n = 22
    for i in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * i / n); row = []
        for x, d in ((-1, -edge * 1.6), (-.94, -edge * .5), (-.7, 0), (-.35, edge * .35), (0, edge * .5), (.35, edge * .35), (.7, 0), (.94, -edge * .5), (1, -edge * 1.6)): q = r + d; row.append((x * w, c[1] + lift + math.sin(a) * q, c[2] + math.cos(a) * q))
        rows.append(row)
    under = [[(x * .97, y + (c[1] + lift - y) * .012, z + (c[2] - z) * .012) for x, y, z in row] for row in rows]
    p.loft([a + b[::-1] for a, b in zip(rows, under)], kind, smooth=50)
def chain(p, x, a, ra, b, rb):
    for s in (-1, 1): p.box(((x, (a[0] + s * ra + b[0] + s * rb) / 2, (a[1] + b[1]) / 2)), (.013, .013, abs(a[1] - b[1])), 'steel', rot=-math.degrees(math.atan2((b[0] + s * rb) - (a[0] + s * ra), b[1] - a[1])))
def plate(p, y, z, text, tilt=18): p.box((0, y, z), (.19, .11, .006), 'plate', rot=tilt, bevel=.002); p.text(text, (0, y, z - .003), (1, 0, 0), (0, math.cos(math.radians(tilt)), math.sin(math.radians(tilt))), .058, 'platetext', .004)
def pegs(p, x, y, z, stay): p.mirror(lambda s: (p.rod((s * .10, *stay), (s * (x - .05), y, z), .010, 'black', sides=8), p.rod((s * (x - .06), y, z), (s * (x + .045), y, z), .014, 'rubber', sides=10)))
def stand(p, z, x=-.10): p.rod((x, .26, z), (x - .13, .030, z - .10), .010, 'black', sides=8); p.box((x - .135, .026, z - .105), (.06, .010, .035), 'black', bevel=.003)
def legs(p, head, axle, d, gap, r=.018, lower='alloy', split=.52, boots=None):
    """Fork legs along the steering axis `d` through the axle."""
    A = Vector(axle); D = Vector(d); top = A - D * ((A - Vector(head)).dot(D) + .06)
    for s in (-1, 1):
        o = Vector((s * gap, 0, 0)); m = A + (top - A) * split; p.rod(tuple(top + o), tuple(A + o), r, 'chrome', sides=14); p.rod(tuple(m + o), tuple(A + o - D * -.015), r * 1.45, lower, sides=14)
        p.rod(tuple(m + o), tuple(m + o - D * .02), r * 1.62, 'black', sides=14); p.rod(tuple(A + o + Vector((s * .02, 0, 0))), tuple(A + o - Vector((s * .02, 0, 0))), .020, 'steel', sides=12)
        if boots:
            for i in range(9): q = m + (top - m) * (i / 9 * .55); p.rod(tuple(q + o), tuple(q + o + (top - m) * .03), r * (2.0 if i % 1 == 0 else 1.6), boots, sides=14)
    for t in (.02, .20): q = top + D * t; p.box(tuple(q), (gap * 2 + .07, .030, .065), 'black', bevel=.008, rot=-math.degrees(math.atan2(D[2], -D[1])))
    p.rod(tuple(A - Vector((gap, 0, 0))), tuple(A + Vector((gap, 0, 0))), .009, 'steel', sides=10)
    return top
def calipers(p, axle, z, sides):
    for s in sides: p.box((s * .072, axle[1] + .075, axle[2] - .105), (.052, .085, .055), 'black', bevel=.010, rot=-28)

def sport():
    """A works racer for the road: half fairing, clip-on bars, four cylinders."""
    b = Part('Body'); r = .325; zf, zr = .735, -.720; H = (0, .875, .455); f = Part('Fork', H); ax = (0, r, zf); D = (Vector(ax) - Vector(H)); D = Vector((0, D[1], D[2])).normalized()
    # Engine: crankcase, block and head leaning forward, carburettors.
    b.box((0, .365, .02), (.36, .24, .42), 'steel', bevel=.045, top=(1, .8)); b.box((0, .255, .02), (.25, .08, .34), 'alloy', bevel=.02)
    for s in (-1, 1): b.lathe([(.001, s * .245), (.075, s * .245), (.092, s * .232), (.098, s * .17)], 'alloy', at=(0, .375, .10), sides=26, smooth=50); b.lathe([(.001, s * .225), (.050, s * .225), (.066, s * .212), (.070, s * .17)], 'black', at=(0, .385, -.09), sides=22, smooth=50)
    for i in range(11): t = i / 10; b.box((0, .475 + t * .155, .125 + t * .040), (.445, .0065, .225), 'alloy', rot=-14)
    b.box((0, .55, .145), (.40, .17, .18), 'steel', rot=-14); b.box((0, .675, .175), (.43, .075, .20), 'black', bevel=.02, rot=-14); [b.lathe([(.001, s * .228), (.03, s * .228), (.03, s * .2)], 'alloy', at=(0, .69, .175 + q), sides=14) for s in (-1, 1) for q in (-.055, .055)]
    for i in range(4): x = -.155 + i * .1035; b.rod((x, .625, .06), (x, .630, -.045), .024, 'black', sides=12); b.lathe([(.001, -.035), (.028, -.03), (.03, .02), (.001, .03)], 'alloy', axis='y', at=(x, .59, 0), sides=12)
    # Four pipes into two.
    for i in range(4):
        x = -.155 + i * .1035; s = -1 if x < 0 else 1; b.rod((x, .60, .245), (x, .585, .285), .027, 'alloy', sides=14)
        pipe(b, [(x, .60, .24), (x, .575, .325), (x * 1.0, .42, .352), (x * .95, .255, .30), (x * .9 + s * .03, .192, .12), (s * .135, .185, -.10)], .0185)
    for s in (-1, 1): pipe(b, [(s * .135, .185, -.14), (s * .150, .195, -.26), (s * .185, .235, -.38)], .027); silencer(b, (s * .185, .235, -.38), (s * .212, .335, -.93), .048, .028)
    # Frame and swinging arm.
    for s in (-1, 1):
        pipe(b, [(0, .84, .44), (s * .07, .79, .36), (s * .11, .745, .10), (s * .115, .72, -.18), (s * .105, .50, -.27), (s * .10, .34, -.25)], .0155, 'black'); pipe(b, [(0, .79, .425), (s * .10, .58, .385), (s * .13, .30, .30), (s * .13, .215, .10), (s * .11, .26, -.24)], .0145, 'black')
        pipe(b, [(s * .115, .72, -.16), (s * .11, .755, -.45), (s * .09, .80, -.72)], .0125, 'black'); b.rod((s * .09, .375, -.25), (s * .115, r, zr), .021, 'alloy', sides=12); b.box((s * .115, r, zr), (.022, .055, .09), 'alloy', bevel=.008)
        shock(b, (s * .125, .745, -.46), (s * .125, .375, -.63), .029, 'red')
        b.rod((s * .118, r, zr), (s * .135, r, zr), .018, 'chrome', sides=6)
    chain(b, -.0855, (.365, -.16), .035, (r, zr), .093); b.box((-.088, .445, -.42), (.020, .012, .46), 'black', bevel=.004, rot=2)
    # Tank, seat with a hump, side covers.
    tank = hull(b, [(-.26, .775, .085, .035, .05), (-.20, .795, .115, .065, .075), (-.05, .835, .150, .098, .10), (.12, .865, .172, .108, .115), (.27, .875, .165, .100, .105), (.36, .865, .125, .070, .08), (.39, .855, .085, .035, .05)], 'Paint', n=32)
    stripe(b, tank, [(-.20, .815), (-.05, .862), (.12, .895), (.30, .900)], .026, 'white'); stripe(b, tank, [(-.19, .792), (-.05, .838), (.12, .871), (.30, .878)], .006, 'white')
    b.lathe([(.038, 0), (.038, .010), (.030, .014), (.001, .015)], 'chrome', axis='y', at=(0, .969, .13), sides=24)
    hull(b, [(-.63, .800, .115, .030, .035), (-.56, .790, .150, .030, .04), (-.40, .775, .150, .028, .04), (-.27, .775, .115, .030, .04), (-.20, .785, .080, .030, .03)], 'black', n=28, power=3)
    hull(b, [(-.985, .860, .045, .020, .020), (-.95, .855, .085, .040, .035), (-.84, .845, .125, .060, .055), (-.70, .830, .150, .070, .070), (-.60, .805, .155, .040, .060), (-.50, .765, .150, .010, .030)], 'Paint', n=28)
    for s in (-1, 1): b.box((s * .125, .640, -.235), (.022, .17, .20), 'Paint', bevel=.010, top=(1, 1.15), shift=(s * .008, -.02))
    b.box((0, .60, -.24), (.20, .22, .20), 'black', bevel=.02)
    fender(b, (0, r, zr), r + .022, .072, 68, 160, 'black'); b.box((0, .835, -.985), (.12, .055, .035), 'tail', bevel=.008); plate(b, .690, -1.005, 'NB 90', 22); b.box((0, .755, -.965), (.05, .11, .02), 'black', rot=22)
    for s in (-1, 1): blinker(b, (s * .07, .775, -.945), (s * .155, .775, -.955))
    # Fairing: one shell round the lamp, open towards the rider.
    rows = [(.36, 1.02, .625, .285), (.46, 1.045, .60, .280), (.58, 1.045, .635, .252), (.68, 1.020, .690, .205), (.76, .980, .745, .145), (.805, .925, .800, .070)]
    rings = []
    for z, top, bottom, w in curve(rows, 4):
        rings.append([(math.sin(a) * w * (1 if a < 2.2 else .97), (top + bottom) / 2 + math.cos(a) * (top - bottom) / 2, z + (.0 if a < 1.6 else -.05 * (a - 1.6))) for a in [math.radians(q) for q in range(-142, 143, 12)]])
    rings.append([(p_[0] * .5, .862 + (p_[1] - .862) * .5, .822) for p_ in rings[-1]])
    inner = [[(x * .97, y + (.84 - y) * .03, z - .012) for x, y, z in ring] for ring in rings]
    b.loft(rings, 'Paint', cap=False, closed=False, smooth=60); b.loft(inner, 'black', cap=False, closed=False, smooth=60)
    for ring, inn in ((rings[0], inner[0]),): b.loft([ring, inn], 'black', cap=False, closed=False)
    b.lathe([(.090, -.05), (.094, .012), (.084, .016)], 'black', axis='z', at=(0, .862, .806), sides=30); b.lathe([(.084, .006), (.06, .020), (.03, .027), (.001, .029)], 'head', axis='z', at=(0, .862, .808), sides=30, cap=False)
    # Screen.
    v = []; cols = 13
    for y, z, w, bow in ((1.020, .565, .205, .125), (1.085, .525, .200, .125), (1.150, .470, .180, .115), (1.205, .405, .145, .095)): v += [(math.sin(a) * w, y - .02 * (1 - math.cos(a)), z + (math.cos(a) - .35) * bow) for a in [math.radians(-82 + 164 * i / (cols - 1)) for i in range(cols)]]
    b.add(v, [(q * cols + i, q * cols + i + 1, (q + 1) * cols + i + 1, (q + 1) * cols + i) for q in range(3) for i in range(cols - 1)], 'Glass', fix=False, smooth=60); b.wire(v[-cols:], .004, 'black', sides=5)
    for s in (-1, 1): b.rod((s * .24, .93, .50), (s * .33, .985, .47), .008, 'black', sides=8); b.box((s * .355, 1.0, .465), (.105, .068, .035), 'Paint', bevel=.012); b.box((s * .355, 1.0, .446), (.092, .056, .004), 'chrome'); blinker(b, (s * .20, .74, .60), (s * .285, .74, .61))
    gauge(b, (-.055, .985, .505), (0, .75, -.65)); gauge(b, (.055, .985, .505), (0, .75, -.65)); pegs(b, .20, .375, -.33, (.40, -.25)); b.box((.17, .40, -.27), (.02, .12, .08), 'alloy', bevel=.006); stand(b, -.10)
    # Fork: clip-ons below the top yoke.
    top = legs(f, H, ax, D, .098, .0185); fender(f, ax, r + .028, .062, 20, 172, 'Paint'); calipers(f, ax, zf, (-1, 1))
    for s in (-1, 1): f.rod((s * .098, .905, .435), (s * .315, .885, .375), .0125, 'black', sides=10); f.rod((s * .215, .894, .403), (s * .335, .883, .369), .0175, 'rubber', sides=12); f.rod((s * .19, .888, .450), (s * .32, .872, .418), .006, 'alloy', sides=6); f.lathe([(.001, -.02), (.022, -.018), (.022, .02), (.001, .024)], 'black', axis='y', at=(s * .165, .945, .425), sides=12); f.box((s * .19, .90, .41), (.045, .035, .04), 'black', bevel=.008)
    return [b, f, wheel('Wheel_F', zf, r, .105, 'cast', (-1, 1)), wheel('Wheel_R', zr, r, .135, 'cast', (1,), sprocket=-1)]

def chopper():
    """Long fork, small tank, two big cylinders in a V."""
    b = Part('Body'); rf, rr = .355, .330; zf, zr = 1.10, -.700; H = (0, .895, .455); f = Part('Fork', H); ax = (0, rf, zf); D = (Vector(ax) - Vector(H)).normalized()
    # Engine.
    b.lathe([(.001, -.105), (.10, -.105), (.135, -.085), (.138, .085), (.10, .105), (.001, .105)], 'alloy', at=(0, .345, .12), sides=34, smooth=50); b.lathe([(.001, .150), (.075, .150), (.098, .132), (.103, .09)], 'chrome', at=(0, .345, .12), sides=30, smooth=50)
    for s in (-1, 1):
        d = Vector((0, math.cos(math.radians(22.5)), s * math.sin(math.radians(22.5)))); o = Vector((0, .345, .12)); fins(b, tuple(o + d * .12), tuple(o + d * .315), .074, 10); e = o + d * .315
        b.rod(tuple(e), tuple(e + d * .050), .076, 'alloy', sides=20); b.rod(tuple(e + d * .050), tuple(e + d * .085), .070, 'chrome', sides=20, r2=.052)
        b.rod(tuple(o + d * .10 + Vector((.088, 0, s * .025))), tuple(e + Vector((.075, .01, s * .005))), .0085, 'chrome', sides=8); b.rod(tuple(e + Vector((-.06, .02, 0))), tuple(e + Vector((-.095, .02, 0))), .012, 'white', sides=8)
    b.lathe([(.001, .165), (.055, .165), (.082, .150), (.082, .115), (.05, .10)], 'chrome', at=(0, .600, .12), sides=28, smooth=50); b.rod((0, .59, .12), (.12, .60, .12), .026, 'alloy', sides=12)
    b.box((0, .345, -.175), (.17, .19, .26), 'alloy', bevel=.04); b.lathe([(.001, -.155), (.105, -.155), (.118, -.142), (.118, -.10)], 'chrome', at=(0, .345, .10), sides=30, smooth=50); b.lathe([(.001, -.155), (.085, -.155), (.097, -.142), (.097, -.10)], 'chrome', at=(0, .345, -.175), sides=30, smooth=50); b.box((-.127, .345, -.04), (.052, .150, .27), 'chrome', bevel=.018)
    # Both pipes sweep down to the right.
    for z0, y0, y1, k in ((.255, .575, .235, 0), (-.015, .575, .325, 1)):
        pipe(b, [(.05, y0, z0), (.115, y0 + .005, z0 + (.055 if not k else -.03)), (.155, y0 - .13, z0 + (.075 if not k else -.03)), (.172, y1 + .02, z0 + (-.03 if not k else -.10)), (.175, y1, z0 - .22)], .021); silencer(b, (.175, y1, z0 - .22), (.185, y1 + .022, -.98 + k * .03), .036, .022)
    # Rigid-looking frame.
    for s in (-1, 1):
        pipe(b, [(0, .88, .44), (s * .03, .80, .30), (s * .06, .715, .0), (s * .09, .60, -.26), (s * .115, .44, -.52), (s * .118, rr, zr)], .0165, 'black'); pipe(b, [(0, .84, .455), (s * .06, .60, .44), (s * .10, .30, .40), (s * .10, .185, .28), (s * .10, .175, -.10), (s * .11, .23, -.40), (s * .118, rr, zr)], .0165, 'black')
        shock(b, (s * .125, .640, -.50), (s * .128, .36, -.67), .026); b.rod((s * .10, rr, zr), (s * .145, rr, zr), .019, 'chrome', sides=6)
    chain(b, -.0855, (.345, -.175), .045, (rr, zr), .093)
    # Teardrop tank with a dashboard, low seat, sissy bar.
    tank = hull(b, [(-.155, .765, .020, .015, .02), (-.10, .775, .060, .038, .04), (.02, .800, .110, .070, .07), (.16, .825, .140, .085, .085), (.28, .840, .130, .078, .08), (.36, .848, .085, .050, .055), (.385, .850, .040, .022, .025)], 'Paint', n=32, power=2.15)
    b.lathe([(.030, 0), (.030, .012), (.022, .018), (.001, .019)], 'chrome', axis='y', at=(.045, .908, .17), sides=22); b.lathe([(.030, 0), (.030, .012), (.022, .018), (.001, .019)], 'chrome', axis='y', at=(-.045, .908, .17), sides=22)
    stripe(b, tank, [(-.04, .800), (.08, .842), (.20, .862), (.31, .866)], .010); stripe(b, tank, [(-.03, .782), (.08, .820), (.20, .840), (.31, .848)], .004)
    hull(b, [(-.80, .845, .070, .025, .02), (-.74, .800, .115, .040, .03), (-.60, .735, .125, .042, .035), (-.50, .715, .130, .042, .035), (-.44, .700, .150, .030, .04), (-.32, .675, .165, .030, .045), (-.20, .695, .125, .030, .04), (-.11, .730, .060, .020, .025)], 'vinyl', n=28, power=2.8)
    for i in range(5): z = -.72 + i * .055; b.wire([(-.105, .812 - i * .019, z), (-.05, .834 - i * .019, z - .004), (0, .838 - i * .019, z - .005), (.05, .834 - i * .019, z - .004), (.105, .812 - i * .019, z)], .004, 'black', sides=4)
    b.wire(curve([(-.115, .40, -.71), (-.118, .75, -.80), (-.115, 1.10, -.93), (-.07, 1.24, -.975), (0, 1.27, -.985), (.07, 1.24, -.975), (.115, 1.10, -.93), (.118, .75, -.80), (.115, .40, -.71)], 4), .0105, 'chrome', sides=10); b.box((0, 1.08, -.905), (.17, .20, .045), 'vinyl', bevel=.02, rot=-20)
    fender(b, (0, rr, zr), rr + .032, .092, 48, 196, 'Paint', edge=.03); b.lathe([(.001, -.045), (.032, -.042), (.036, -.01), (.036, .02)], 'tail', axis='z', at=(0, .585, -.985), sides=20); b.lathe([(.040, -.008), (.040, .04), (.02, .07)], 'chrome', axis='z', at=(0, .585, -.985), sides=20); plate(b, .475, -1.055, 'NOMAD', 6)
    for s in (-1, 1): blinker(b, (s * .10, .545, -.95), (s * .165, .545, -.975))
    b.box((-.13, .50, -.27), (.10, .19, .16), 'black', bevel=.02); b.lathe([(.001, -.02), (.055, -.02), (.062, 0), (.062, .10), (.05, .12), (.001, .12)], 'chrome', at=(.05, .50, -.27), sides=24, smooth=50)
    b.mirror(lambda s: (b.rod((s * .08, .235, .36), (s * .19, .275, .47), .011, 'chrome', sides=8), b.rod((s * .165, .275, .47), (s * .285, .275, .47), .016, 'rubber', sides=10))); stand(b, .02)
    # Fork, lamp, tall bars.
    top = legs(f, H, ax, D, .092, .0195, 'chrome', .42); lamp(f, (0, .875, .635), .078); f.rod((0, .83, .56), (0, .815, .625), .010, 'chrome', sides=8); f.box((0, .845, .60), (.05, .02, .08), 'chrome', bevel=.005)
    bars(f, [(0, .985, .425), (.07, .985, .425), (.105, 1.02, .405), (.145, 1.20, .345), (.185, 1.265, .290), (.30, 1.270, .215), (.40, 1.255, .165)]); f.rod((0, .92, .44), (0, .985, .425), .022, 'chrome', sides=12); mirror(f, (.26, 1.275, .235), (.33, 1.42, .225)); gauge(f, (0, 1.005, .475), (0, .85, -.5), .034); calipers(f, ax, zf, (-1,))
    for s in (-1, 1): blinker(f, (s * .085, .80, .535), (s * .16, .80, .555))
    return [b, f, wheel('Wheel_F', zf, rf, .080, 'wire', (-1,)), wheel('Wheel_R', zr, rr, .150, 'wire', (), 1, -1)]

def enduro():
    """Tall and light, one cylinder, goes anywhere."""
    b = Part('Body'); rf, rr = .350, .325; zf, zr = .735, -.690; H = (0, .985, .395); f = Part('Fork', H); ax = (0, rf, zf); D = (Vector(ax) - Vector(H)).normalized()
    b.box((0, .405, -.03), (.21, .23, .34), 'steel', bevel=.05, top=(1, .85)); [b.lathe([(.001, s * .150), (.070, s * .150), (.085, s * .135), (.090, s * .09)], 'black', at=(0, .405, .02), sides=24, smooth=50) for s in (-1, 1)]
    a = Vector((0, .51, .055)); d = Vector((0, .965, .26)); fins(b, tuple(a), tuple(a + d * .185), .098, 9, 'black', 4 * 6); b.rod(tuple(a + d * .185), tuple(a + d * .26), .088, 'alloy', sides=20); b.rod((-.085, .725, .11), (-.12, .735, .115), .011, 'white', sides=8)
    b.lathe([(.001, -.05), (.032, -.045), (.035, .03), (.001, .045)], 'alloy', axis='y', at=(0, .625, -.10), sides=14); b.rod((0, .655, -.03), (0, .655, -.20), .026, 'black', sides=12)
    # The pipe climbs over the engine and leaves high on the right.
    pipe(b, [(0, .675, .175), (.035, .665, .245), (.105, .610, .245), (.135, .590, .13), (.135, .625, -.05), (.140, .655, -.20)], .021, 'black'); silencer(b, (.140, .655, -.20), (.165, .775, -.72), .044, .022, 'black'); b.box((.186, .705, -.42), (.010, .075, .26), 'alloy', bevel=.004, rot=-13)
    for i in range(5): b.rod((.180, .668 + i * .021, -.32 - i * .045), (.196, .668 + i * .021, -.32 - i * .045), .010, 'black', sides=8)
    for s in (-1, 1):
        pipe(b, [(0, .955, .385), (s * .05, .86, .28), (s * .085, .79, .02), (s * .10, .745, -.20), (s * .095, .52, -.235), (s * .09, .36, -.21)], .014, 'red'); pipe(b, [(0, .90, .40), (s * .06, .62, .33), (s * .085, .36, .235), (s * .085, .27, .10), (s * .09, .30, -.19)], .014, 'red'); pipe(b, [(s * .10, .745, -.18), (s * .10, .835, -.42), (s * .08, .895, -.66)], .012, 'red'); pipe(b, [(s * .095, .54, -.23), (s * .105, .73, -.40), (s * .10, .85, -.50)], .011, 'red')
        b.rod((s * .085, .40, -.21), (s * .108, rr, zr), .019, 'alloy', sides=12); shock(b, (s * .118, .80, -.40), (s * .118, .375, -.56), .028, 'amber'); b.rod((s * .10, rr, zr), (s * .128, rr, zr), .017, 'chrome', sides=6)
    chain(b, -.0855, (.40, -.13), .032, (rr, zr), .093); b.box((0, .270, .03), (.17, .012, .32), 'alloy', bevel=.004)
    hull(b, [(-.18, .840, .060, .020, .03), (-.12, .850, .085, .035, .055), (.0, .880, .112, .062, .085), (.13, .915, .135, .080, .110), (.24, .945, .120, .070, .110), (.31, .960, .075, .040, .07)], 'Paint', n=28); b.lathe([(.034, 0), (.034, .024), (.028, .030), (.001, .031)], 'black', axis='y', at=(0, .985, .12), sides=20)
    for s in (-1, 1): b.box((s * .112, .690, -.275), (.014, .155, .23), 'Paint', bevel=.006, top=(1, .8), shift=(-s * .004, .03)); b.text('25', (s * .1195, .69, -.275), (0, 0, s), (0, 1, 0), .11, 'black', .003)
    hull(b, [(-.78, .905, .075, .022, .025), (-.70, .900, .100, .032, .035), (-.50, .875, .112, .032, .04), (-.30, .855, .112, .030, .04), (-.12, .880, .085, .032, .04), (.0, .925, .055, .025, .035)], 'vinyl', n=26, power=2.9)
    # High mudguards that reach far out.
    def guard(p, pts, w):
        rows = curve(pts, 5); rings = []
        for i, (z, y) in enumerate(rows):
            t = i / (len(rows) - 1); k = w * (.72 + .28 * math.sin(math.pi * min(1, t * 1.4 + .1))); up = [(-k, y - .026, z), (-k * .8, y - .006, z), (-k * .3, y + .004, z), (0, y + .009, z), (k * .3, y + .004, z), (k * .8, y - .006, z), (k, y - .026, z)]; rings.append(up + [(x * .97, q - .006, u) for x, q, u in up[::-1]])
        p.loft(rings, 'Paint', smooth=50)
    guard(b, [(-.48, .800), (-.62, .845), (-.80, .868), (-.97, .855), (-1.08, .815)], .080); b.box((0, .800, -.985), (.085, .055, .045), 'tail', bevel=.010); plate(b, .685, -.985, 'NB 25', 14); b.box((0, .745, -.955), (.04, .11, .015), 'black', rot=14)
    for s in (-1, 1): blinker(b, (s * .05, .80, -.93), (s * .13, .795, -.94))
    pegs(b, .185, .355, -.145, (.36, -.12)); b.rod((.09, .42, -.03), (.165, .47, .05), .008, 'steel', sides=8); stand(b, -.12)
    top = legs(f, H, ax, D, .095, .0185, 'alloy', .44, 'black'); guard(f, [(.42, .735), (.55, .795), (.72, .822), (.92, .800), (1.06, .745)], .068)
    f.box((0, .955, .515), (.215, .235, .020), 'Paint', bevel=.03, rot=-14, top=(.8, 1)); f.box((0, .965, .500), (.17, .17, .05), 'black', bevel=.02, rot=-14); lamp(f, (0, .925, .535), .062, 'black', .05); gauge(f, (-.04, 1.045, .455), (0, .8, -.55), .030); gauge(f, (.04, 1.045, .455), (0, .8, -.55), .024)
    bars(f, [(0, 1.055, .380), (.075, 1.055, .380), (.17, 1.115, .355), (.27, 1.140, .315), (.41, 1.140, .265)]); f.rod((-.13, 1.095, .366), (.13, 1.095, .366), .008, 'chrome', sides=8); f.rod((-.06, 1.095, .366), (.06, 1.095, .366), .020, 'black', sides=12); mirror(f, (.29, 1.145, .315), (.36, 1.275, .305))
    for s in (-1, 1): blinker(f, (s * .09, .88, .47), (s * .17, .88, .485))
    return [b, f, wheel('Wheel_F', zf, rf, .080, 'knob', (), 1), wheel('Wheel_R', zr, rr, .110, 'knob', (), 1, -1)]

BIKES = {'Superbike': (sport, (.55, .02, .02, 1)), 'Chopper': (chopper, (.02, .02, .10, 1)), 'Enduro': (enduro, (.80, .52, .02, 1))}
if __name__ == '__main__':
    out, env, pics, *names = sys.argv[sys.argv.index('--') + 1:]; kit.ENV = env
    for name, (make, color) in BIKES.items():
        if names and name not in names: continue
        reset(); export(make(), f'{out}/{name}.glb')
        if pics != '-':
            next(n for n in bpy.data.materials['Paint'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = color
            picture(f'{pics}/{name}_a.png', (0, .55, .05), 4.0, 55, 10, (1000, 640)); picture(f'{pics}/{name}_b.png', (0, .55, .05), 4.0, 235, 16, (1000, 640))
