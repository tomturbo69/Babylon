# thai_looks.py   The wardrobe and the table of thai.py (which runs this file in its own namespace).
HAIR = {'black': '#1a1613', 'soft': '#1d1612', 'brown': '#2a1c14', 'gray': '#4a4744'}
SIGN = lambda t, s: f'<div style="font-weight:700;font-size:{s}px;line-height:1.12;white-space:nowrap">{t}</div>'
def panel(top, no): return dict(w=420, h=400, html=f'<div style="width:404px;height:384px;background:#f6f4ec;border:7px solid #1b1b1b;border-radius:14px;color:#14213f;display:flex;flex-direction:column;align-items:center;justify-content:center">{SIGN(top, 92)}<div style="font:800 215px/.95 Arial">{no}</div></div>')
TEXTS = {
    'win12': panel('วินสีลม', 12), 'win27': panel('วินศาลาแดง', 27).copy(), 'win12s': dict(w=300, h=170, html='<div style="width:290px;height:160px;background:#f6f4ec;border-radius:10px;color:#14213f;font:800 140px/160px Arial">12</div>'), 'win27s': dict(w=300, h=170, html='<div style="width:290px;height:160px;background:#f6f4ec;border-radius:10px;color:#14213f;font:800 140px/160px Arial">27</div>'),
    'winlow': dict(w=700, h=130, html='<div style="color:#fff;font-weight:700;font-size:76px;line-height:1.2;white-space:nowrap">จักรยานยนต์รับจ้าง</div>'),
    'krungthep': dict(w=640, h=420, html='<div style="color:#1d3f8f;font-weight:700;font-size:150px;line-height:1.15">กรุงเทพ</div><div style="color:#d8402f;font:italic 700 74px/1.1 Georgia">Bangkok</div>'),
    'wave': dict(w=600, h=600, html='<svg width="600" height="600" viewBox="0 0 600 600"><circle cx="300" cy="230" r="150" fill="#ff8a3c"/><g fill="none" stroke="#23737a" stroke-width="26" stroke-linecap="round"><path d="M60 330q60-50 120 0t120 0t120 0t120 0"/><path d="M60 400q60-50 120 0t120 0t120 0t120 0"/><path d="M110 470q48-42 96 0t96 0t96 0t96 0"/></g></svg>'),
    'aroi': dict(w=640, h=330, html='<div style="color:#fff4d6;font-weight:700;font-size:170px;line-height:1.2">อร่อย</div><div style="color:#fff4d6;font:700 52px/1 Arial;letter-spacing:9px">STREET FOOD</div>'),
    'rao': dict(w=640, h=300, html='<div style="color:#e9e6df;font-weight:700;font-size:140px;line-height:1.2;white-space:nowrap">สีลมซอย ๔</div>'),
    'guard': dict(w=700, h=150, html='<div style="color:#1c2a55;font-weight:700;font-size:74px;line-height:1.2;white-space:nowrap">รักษาความปลอดภัย</div>'),
}
TEXTS['win27']['html'] = TEXTS['win27']['html'].replace('font-size:92px', 'font-size:66px')

# ---------------------------------------------------------------- patterns: pictures as large as the texture
def flowers(bg, colours, seed=1, r=22, gap=46, leaf='#4c7a4a'):
    rs = np.random.default_rng(seed); im = np.empty((N, N, 3), np.float32); im[:] = rgb(bg)
    for gy in range(-1, N // gap + 2):
        for gx in range(-1, N // gap + 2):
            x, y = (gx + rs.uniform(-.3, .3) + .5 * (gy % 2)) * gap, (gy + rs.uniform(-.3, .3)) * gap; q = r * rs.uniform(.55, 1.1); c = rgb(colours[rs.integers(len(colours))]).tolist(); a0 = rs.uniform(0, 6)
            for k in range(2): a = a0 + 2 + k * 2.4; cv2.ellipse(im, (int(x + np.cos(a) * q * 1.15), int(y + np.sin(a) * q * 1.15)), (int(q * .55), int(q * .2)), np.degrees(a), 0, 360, rgb(leaf).tolist(), -1, cv2.LINE_AA)
            for k in range(5): a = a0 + k * 1.2566; cv2.circle(im, (int(x + np.cos(a) * q * .5), int(y + np.sin(a) * q * .5)), int(q * .42), c, -1, cv2.LINE_AA)
            cv2.circle(im, (int(x), int(y)), max(int(q * .24), 1), (.95, .82, .35), -1, cv2.LINE_AA)
    return im
def dots(bg, c, gap=26, r=4):
    im = np.empty((N, N, 3), np.float32); im[:] = rgb(bg)
    for j, y in enumerate(range(0, N, gap)):
        for x in range(gap // 2 * (j % 2), N, gap): cv2.circle(im, (x, y), r, rgb(c).tolist(), -1, cv2.LINE_AA)
    return im
def field(pos, size, seed):
    rs = np.random.default_rng(seed); d = rs.normal(size=(26, 3)); d /= np.linalg.norm(d, axis=1, keepdims=True); f = 6.283 / size * rs.uniform(.5, 1.6, 26); p = rs.uniform(0, 6.28, 26)
    return sum(np.cos((pos @ (d[i] * f[i]).astype(np.float32)) + p[i]) for i in range(26)) / 3.6
def camo(pos):
    im = np.empty((*pos.shape[:2], 3), np.float32); im[:] = rgb('#5d6440'); q = pos
    for c, s, t, sd in (('#36432a', .17, .15, 1), ('#4d3f2c', .15, .55, 2), ('#1f231b', .13, .8, 3), ('#7a7a55', .12, 1.05, 4)): im[field(q, s, sd) > t] = rgb(c)
    return im
hoops = lambda b, a, c, period, width: np.where(((b.z / period) % 1 < width)[..., None], rgb(c), rgb(a)).astype(np.float32)
def checks(a, c, d, n=40):
    im = np.empty((N, N, 3), np.float32); im[:] = rgb(a); y, x = np.mgrid[0:N, 0:N]
    for g in ((x % n) < n * .3, (y % n) < n * .3): im = mix(im, np.broadcast_to(rgb(c), im.shape), g * .45)
    for g in (np.abs(x % n - n * .65) < 1.3, np.abs(y % n - n * .65) < 1.3): im = mix(im, np.broadcast_to(rgb(d), im.shape), g * .8)
    return im.astype(np.float32)

# ---------------------------------------------------------------- pieces of clothing
def wear(top=None, bottom=None, shoes=None, *more, fade=0, ref=60):
    def dress(b):
        if top is not None: b.cloth(b.top, top(b) if callable(top) else top, ref=ref)
        if bottom is not None: b.cloth(b.bottom, bottom(b) if callable(bottom) else bottom, fade=fade)
        if shoes is not None: b.cloth(b.shoe, shoes, .9)
        for f in more: f(b)
    return dress
front = lambda b: (b.nor[..., 1] < -.05) & (b.kind == 1) & ~(b.arm | b.hand)
back = lambda b: (b.nor[..., 1] > .05) & (b.kind == 1) & ~(b.arm | b.hand)
line = lambda x, z, x0, z0, x1, z1: (lambda t: np.hypot(x - x0 - t * (x1 - x0), z - z0 - t * (z1 - z0)))(np.clip(((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / ((x1 - x0) ** 2 + (z1 - z0) ** 2), 0, 1))
def lanyard(cord='#2450a8', head='#2450a8', top=1.46, low=1.2, wide=.075):
    def f(b):
        m = front(b); d = np.minimum(line(b.x, b.z, -wide, top, -.003, low), line(b.x, b.z, wide, top, .003, low)); b.lay(m * step(-d, -.0075, -.005), cord)
        card = lambda x0, x1, z0, z1: m * step(b.x, x0, x0 + .002) * step(-b.x, -x1, -x1 + .002) * step(b.z, z0, z0 + .002) * step(-b.z, -z1, -z1 + .002)
        b.lay(card(-.034, .034, low - .098, low + .004), '#c9ccd0'); b.lay(card(-.031, .031, low - .095, low), '#f4f4f2'); b.lay(card(-.031, .031, low - .024, low), head); b.lay(card(-.013, .013, low - .062, low - .03), '#b98d6d'); b.lay(card(-.013, .013, low - .043, low - .03), '#1b1715')
        for i in range(2): b.lay(card(-.022, .022, low - .076 - i * .01, low - .072 - i * .01), '#777b84')
    return f
def tattoo(both=True, seed=3, zone='fore', size=.05):
    def f(b):
        a = np.char.find(b.bone.astype(str), 'Forearm') >= 0
        if zone == 'arm': a |= b.arm
        if not both: a &= b.x > 0
        v = field(b.pos, size, seed); w = field(b.pos, size * .5, seed + 7); r = np.hypot(b.x, b.z - 1.4); ink = np.maximum(step(-np.abs(v), -.13, -.06), step(w, .75, .85) * (v > .1)); ink = np.maximum(ink, step(-np.abs(((r / .055) % 1) - .5), -.07, -.04) * (v < -.35))
        edge = blur(a.astype(np.float32), 6); b.c = mix(b.c, b.c * .33 + rgb('#1d2b30') * .3, blur(ink * a * b.skin, .8) * step(edge, .5, .9) * .82)
    return f
def boots(top=.2, c='#1d1917'): return lambda b: setattr(b, 'c', mix(b.c, np.broadcast_to(rgb(c), b.c.shape), blur((b.kind != 1) & (b.z < top) & (b.z > .1), 1)))
def sandals(strap='#3b2a20', tone='tan'):
    """Turns shoes into feet with two straps and a sole."""
    def f(b):
        m = b.kind == 3; z0 = b.z[m].min(); sole = b.z < z0 + .022; c = np.empty_like(b.c); c[:] = rgb(SKIN[tone]) * .97; k = b.shade(m, .35, 25)[..., None]; c = c * k
        ys = b.y; y0, y1 = ys[m].min(), ys[m].max(); t = (ys - y0) / (y1 - y0)                          # 0 at the toes
        bands = (np.abs(t - .3) < .085) | (np.abs(t - .52) < .05); c = np.where((bands | sole)[..., None], rgb(strap) * np.clip(k, .7, 1.2), c); s = blur(m & ~(b.skin > .5), .7); b.c = mix(b.c, np.clip(c, 0, 1).astype(np.float32), s)
    return f
def vest(no, colour='#f2590c'):
    """The vest of a motorcycle-taxi rank: orange, two reflective hoops and braces, white number panel."""
    def f(b):
        torso = (b.kind == 1) & ~(b.arm | b.hand); dark = blur(((b.L < 47) & torso), 3) > .5; box = lambda x0, y0, x1, y1: (U > x0) & (U < x1) & (T > y0) & (T < y1); dark |= box(.43, .24, .57, .33) | box(.5, .54, .59, .61)
        v = blur(dark & torso & (b.z > np.where(np.abs(b.x) < .045, 1.035, .93)) & ~((np.abs(b.x) < .035) & (b.z > 1.385) & (b.nor[..., 1] < .2)), 1.); b.cloth(v, colour, .55, 26)
        b.cloth(blur((b.kind == 1) & box(.33, .86, .66, 1), 1), '#2a2c33' if no == 12 else '#454b57')   # the tie disappears in the shirt
        for z in (1.09, 1.21): b.lay(v * step(-np.abs(b.z - z), -.027, -.025), '#e8e337'); b.lay(v * step(-np.abs(b.z - z), -.018, -.016), '#cfd3d4')
        s = v * step(-np.abs(np.abs(b.x) - .115), -.021, -.019) * (b.z > 1.21); b.lay(s, '#cfd3d4')
        b.print(OUT / f'win{no}.png', 0, 1.33, .235, back=True, within=v); b.print(OUT / 'winlow.png', 0, 1.15, .25, back=True, within=v); b.print(OUT / f'win{no}s.png', .09, 1.32, .075, within=v)
    return f
def opened(inner='#d9d6cf', wide=.055, low=.95):
    """A shirt worn open over a T-shirt."""
    def f(b):
        w = wide + .02 * np.clip((1.4 - b.z) / .4, 0, 1); m = front(b) * (b.top > .5) * step(-np.abs(b.x), -w - .002, -w + .001); b.cloth(blur(m, .8), inner, .5); b.c = b.c * (1 - .45 * front(b) * step(-np.abs(np.abs(b.x) - w), -.006, -.001))[..., None]
    return f
def cord(colour='#b81f2a'):
    """The plaited cord of a guard: from the shoulder to the shirt buttons."""
    def f(b):
        side = (b.nor[..., 1] < .2) & (b.kind == 1); d = np.full((N, N), 9., np.float32)
        for sag in (.034, .043): t = np.linspace(0, 1, 9); px = -.17 + t * .165; pz = 1.455 - t * .085 - sag * 4 * t * (1 - t); d = np.minimum(d, np.min([line(b.x, b.z, px[i], pz[i], px[i + 1], pz[i + 1]) for i in range(8)], 0))
        b.lay(side * (b.top > .5) * step(-d, -.0055, -.0035), colour)
    return f
put = lambda file, z, w, **k: lambda b: b.print(OUT / f'{file}.png', 0, z, w, **k)
collar = lambda c, z=1.47: lambda b: b.lay((b.top > .5) * (b.z > z) * (np.abs(b.x) < .1), c)
belt = lambda z0, z1, c: lambda b: b.lay((b.kind != 3) * (b.skin < .5) * step(b.z, z0, z0 + .003) * step(-b.z, -z1, -z1 + .003) * ~(b.arm | b.hand), c)

# ---------------------------------------------------------------- hats: painted straight into the head texture
def throat(L):
    """The skin that hangs together with the face, so a hat can be painted around it."""
    hue = np.degrees(np.arctan2(L[..., 2], L[..., 1])); m = ((L[..., 0] > 30) & (np.hypot(L[..., 1], L[..., 2]) > 11) & (hue > 25) & (hue < 77)).astype(np.uint8); _, n = cv2.connectedComponents(cv2.erode(m, np.ones((3, 3)))); return cv2.dilate((n == n[int(.55 * N), N // 2]).astype(np.uint8), np.ones((9, 9))) > 0
def officer_cap(a, src, pos):
    L = lab(src); hat = (T > .59) & (EYE > .11) & (U > .1) & ~LOWER & ~throat(L); m = blur(hat, 1.); l = L[..., 0]; k = np.clip(.45 + l / 160, .3, 1.15)[..., None]; cloth = step(l, 45, 70)[..., None]
    o = np.where(cloth > .5, rgb('#6f5b3f') * k, rgb('#2e241b') * (np.clip(k, .3, .62) + .4)); return mix(a, np.clip(o, 0, 1).astype(np.float32), m)
def camo_cap(a, src, pos):
    L = lab(src); m = blur((T > .455) & (EYE > .11) & ~LOWER & ~throat(L) & (np.hypot(L[..., 1], L[..., 2]) < 13), 1.); return mix(a, camo(pos) * np.clip(.62 + blur(L[..., 0], 7)[..., None] / 130, .4, 1.15), m)

J = '#37465a' # jeans
LOOKS = {
    # men
    'ThSomchai': dict(body='Business_Male_06', head='Business_Male_02', skin='light', dress=wear('#c9dcf0', '#23262d', '#1c1815', lanyard())),
    'ThNat': dict(body='Male_Adult_16', head='Male_Adult_01', faces={'Male_Adult_10': .6, 'Business_Male_02': .4}, skin='golden', clean=[(.42, .52, .58, .74)], dress=wear('#f1efe8', J, '#e8e6e0', put('krungthep', 1.24, .23), fade=.45)),
    'ThPrasit': dict(body='Male_Adult_01', head='Male_Adult_07', faces={'Male_Adult_09': .75}, skin='medium', dress=wear('#2f7f79', '#9c8a66', None, sandals('#33261e', 'medium'))),
    'ThLung': dict(body='Male_Adult_11', head='Male_Adult_14', faces={'Male_Adult_09': .5, 'Business_Male_02': .2}, skin='tan', gray=.75, dress=wear(lambda b: checks('#dfe3dc', '#7c94b4', '#5a6e8c', 34), '#54524a', '#3a2a20')),
    'ThKrit': dict(body='Male_Adult_11', head='Male_Adult_08', faces={'Business_Male_02': .5, 'Male_Adult_09': .4}, skin='golden', scalp=.75, dress=wear('#93ab8c', '#33363c', '#5a4030')),
    'ThWit': dict(body='Male_Adult_08', head='Male_Adult_10', skin='medium', dress=wear('#f0f0ee', '#2b3142', '#1c1815', lanyard('#c8322e', '#c8322e'))),
    'ThTee': dict(body='Male_Adult_09', head='Male_Adult_20', faces={'Male_Adult_10': .5, 'Male_Adult_09': .4}, skin='medium', clean=[(.43, .515, .62, .71), (.53, .78, .66, .85)], dress=wear('#b8442f', '#39404c', '#d9d6cf', put('aroi', 1.25, .25), fade=.6)),
    # women
    'ThMalee': dict(body='Female_Adult_02', head='Female_Adult_11', skin='golden', dress=wear('#f3dfe0', '#262a38', '#1b1716', lanyard('#2f8a5b', '#2f8a5b', top=1.42, low=1.17, wide=.07))),
    'ThPloy': dict(body='Female_Adult_08', head='Female_Adult_08', faces={'Female_Adult_11': .55, 'Sports_Female_02': .4}, shape={'Female_Adult_03': .6, 'Sports_Female_02': .35}, skin='light', clean=[(.42, .44, .58, .62)], dress=wear('#e9e4da', '#46566c', '#a07a55', put('wave', 1.16, .15), fade=.7)),
    'ThPaa': dict(body='Female_Adult_01', head='Business_Female_03', faces={'Female_Adult_11': .55, 'Female_Adult_02': .45}, shape={'Female_Adult_11': .7}, tweak={'cheek': .004, 'jaw': .005, 'nose': .0015, 'bridge': .002}, skin='medium', girth=.24, gray=.22, dress=wear(lambda b: flowers('#6d2f6b', ['#f2b8c6', '#f6e3b0', '#e8743f'], 3), '#2f2d33', '#3a2c26')),
    'ThNok': dict(body='Female_Adult_03', head='Female_Adult_03', skin='golden', dress=wear('#cf6f5e', '#35363c', '#2a2320')),
    'ThFah': dict(body='Sports_Female_02', head='Sports_Female_02', skin='medium', dress=wear('#25a5a0', '#23262d', '#e9ebec')),
    'ThDao': dict(body='Female_Party_02', head='Female_Adult_05', faces={'Female_Adult_11': .95}, shape={'Female_Adult_11': .5, 'Female_Adult_03': .45}, skin='light', makeup=1, dress=wear(lambda b: flowers('#1f3b63', ['#f4efe4', '#ef8f8f', '#f4c95d'], 8, 18, 40), lambda b: flowers('#1f3b63', ['#f4efe4', '#ef8f8f', '#f4c95d'], 8, 18, 40), None)),
    'ThKan': dict(body='Female_Adult_17', head='Female_Adult_12', faces={'Sports_Female_02': .55, 'Female_Adult_03': .4}, skin='fair', makeup=1, cut=(.33, .75, .46, .91), dress=wear('#a9c8e8', '#2b2e38', '#241d1a')),
    # at work
    'ThWin1': dict(body='Police_Male_07', head='Male_Adult_07', faces={'Male_Adult_10': .7}, skin='tan', clean=[(.43, .25, .57, .33), (.49, .54, .6, .61), (.155, 0, .235, .065)], dress=wear('#2a2c33', '#28323f', '#26221f', vest(12), fade=.1)),
    'ThWin2': dict(body='Police_Male_07', head='Business_Male_06', faces={'Male_Adult_09': .55, 'Business_Male_02': .3}, skin='tan', clean=[(.43, .25, .57, .33), (.49, .54, .6, .61), (.155, 0, .235, .065)], dress=wear('#454b57', '#2c3037', '#26221f', vest(27, '#ee6410'), fade=.1)),
    'ThPolice': dict(body='Police_Male_01', head='Police_Male_05', skin='golden', gear=officer_cap, cut=(.1, .585, .245, .74), kit={'equipment': '#231c17', 'pistol': '#1b1a19'}, clean=[(.1, .48, .19, .57), (.8, .47, .9, .58), (.37, .345, .46, .41), (.54, .345, .63, .41)], dress=wear('#6b573c', '#655237', '#1d1917', boots())),
    'ThSoldier': dict(body='Police_Male_01', head='Military_Male_02', faces={'Male_Adult_10': .45}, skin='brown', gear=camo_cap, kit={'equipment': '#3b3d2c', 'pistol': '#1f1f1c'}, clean=[(.1, .48, .19, .57), (.8, .47, .9, .58), (.37, .345, .46, .41), (.54, .345, .63, .41)], dress=wear(lambda b: camo(b.pos), lambda b: camo(b.pos), '#1f1c19', boots())),
    'ThGang1': dict(body='Male_Adult_09', head='Male_Adult_09', skin='medium', clean=[(.43, .5, .62, .71), (.53, .78, .66, .85)], dress=wear('#17171a', '#272a30', '#d9d6cf', put('rao', 1.27, .24), tattoo(), fade=.4)),
    'ThGang2': dict(body='Male_Adult_11', head='Male_Adult_08', faces={'Male_Adult_10': .55, 'Male_Adult_09': .3}, skin='tan', scalp=.75, hair='brown', dress=wear(lambda b: flowers('#7d1f28', ['#f0dcb0', '#e39a3b', '#1f3a3a'], 5, 24, 48), '#22252b', '#191716', opened('#e6e3dc'), tattoo(seed=11))),
    'ThGang3': dict(body='Sports_Male_04', head='Male_Adult_20', faces={'Business_Male_02': .55, 'Male_Adult_10': .35}, skin='tan', dress=wear('#1b1b1f', '#4b4f57', '#dedbd4', tattoo(seed=21, zone='arm'))),
    'ThSecurity': dict(body='Police_Male_05', head='Business_Male_06', faces={'Male_Adult_07': .5, 'Male_Adult_14': .35}, skin='tan', dress=wear('#e9ecf0', '#1b2238', '#171514', cord(), put('guard', 1.33, .27, back=True))),
}
