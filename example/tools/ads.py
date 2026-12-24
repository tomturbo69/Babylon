"""Paints eight billboards of brands that never existed into one atlas: 2 x 4 cells of 1024 x 512.  python ads.py <out.jpg>"""
import math, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

F = 'C:/Windows/Fonts/'
def font(size, *names):
    for n in names:
        try: return ImageFont.truetype(F + n, size)
        except OSError: pass
    raise SystemExit('no font')
def script(s): return font(s, 'BRUSHSCI.TTF', 'segoescb.ttf')
def wide(s): return font(s, 'BROADW.TTF', 'GOTHICB.TTF', 'bahnschrift.ttf')
def heavy(s): return font(s, 'impact.ttf', 'arialbd.ttf')
def plain(s): return font(s, 'bahnschrift.ttf', 'arialbd.ttf')

W, H, S = 1024, 512, 2
random.seed(82)
def sky(*stops):
    y = np.linspace(0, len(stops) - 1, H * S)
    i = np.minimum(y.astype(int), len(stops) - 2)
    c = np.array(stops, np.float32)
    rows = c[i] + (c[i + 1] - c[i]) * (y - i)[:, None]
    return Image.fromarray(np.repeat(rows[:, None].astype(np.uint8), W * S, 1))
def text(im, xy, t, f, fill, anchor='mm', edge=None, width=0, shadow=None):
    d, (x, y) = ImageDraw.Draw(im), (xy[0] * S, xy[1] * S)
    if shadow: d.text((x + 7 * S, y + 7 * S), t, font=f, fill=shadow, anchor=anchor, stroke_width=width * S, stroke_fill=shadow)
    d.text((x, y), t, font=f, fill=fill, anchor=anchor, stroke_width=width * S, stroke_fill=edge or fill)
def disc(im, x, y, r, c): ImageDraw.Draw(im).ellipse([(x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S], fill=c)
def poly(im, pts, c): ImageDraw.Draw(im).polygon([(x * S, y * S) for x, y in pts], fill=c)
def palm(im, x, y, h, c, lean=0.15):
    top = (x + h * lean, y - h)
    n = 14
    left = [(x + h * lean * (k / n) ** 1.6 - h * 0.025 * (1 - 0.5 * k / n), y - h * k / n) for k in range(n + 1)]
    right = [(x + h * lean * (k / n) ** 1.6 + h * 0.025 * (1 - 0.5 * k / n), y - h * k / n) for k in range(n, -1, -1)]
    poly(im, left + right, c)
    for k in range(9):
        a, r = math.pi * (k / 8 * 1.5 - 0.25), h * 0.48
        dx, dy = math.cos(a), -math.sin(a)
        mid = (top[0] + dx * r * 0.55, top[1] + dy * r * 0.5 - h * 0.05)
        end = (top[0] + dx * r, top[1] + dy * r * 0.55 + h * 0.16)
        curve = [((1 - t) ** 2 * top[0] + 2 * t * (1 - t) * mid[0] + t * t * end[0], (1 - t) ** 2 * top[1] + 2 * t * (1 - t) * mid[1] + t * t * end[1]) for t in np.linspace(0, 1, 14)]
        for q, (px, py) in enumerate(curve[:-1]):
            w = h * 0.075 * math.sin(math.pi * (q + 1) / 14)
            poly(im, [(px, py - w * 0.3), (curve[q + 1][0], curve[q + 1][1] - w * 0.3), (px + dx * w * 0.5, py + w * 1.6)], c)
def striped_sun(im, x, y, r, top, low):
    layer = Image.new('RGBA', im.size)
    d = ImageDraw.Draw(layer)
    for k in range(int(2 * r * S)):
        v = k / (2 * r * S)
        half = math.sqrt(max(r * r - (r - v * 2 * r) ** 2, 0))
        if v > 0.45 and (v * 13) % 1 < (v - 0.45) * 1.2: continue
        d.line([((x - half) * S, (y - r) * S + k), ((x + half) * S, (y - r) * S + k)], fill=tuple(int(a + (b - a) * v) for a, b in zip(top, low)) + (255,))
    im.paste(layer, (0, 0), layer)
def bottle(im, x, y, h, glass, label):
    w = h * 0.17
    poly(im, [(x - w, y), (x + w, y), (x + w, y - h * 0.55), (x + w * 0.38, y - h * 0.72), (x + w * 0.38, y - h), (x - w * 0.38, y - h), (x - w * 0.38, y - h * 0.72), (x - w, y - h * 0.55)], glass)
    poly(im, [(x - w, y - h * 0.12), (x + w, y - h * 0.12), (x + w, y - h * 0.45), (x - w, y - h * 0.45)], label)
    poly(im, [(x - w * 0.75, y - h * 0.03), (x - w * 0.5, y - h * 0.03), (x - w * 0.5, y - h * 0.53), (x - w * 0.75, y - h * 0.53)], (255, 255, 255))

def suntan():
    im = sky((255, 214, 92), (255, 150, 60), (240, 84, 70)); striped_sun(im, 760, 270, 190, (255, 246, 190), (255, 210, 90))
    palm(im, 900, 540, 380, (120, 30, 40), -0.2); bottle(im, 720, 480, 330, (150, 60, 20), (255, 236, 200)); text(im, (720, 385), 'SPF 2', heavy(46), (190, 50, 40))
    text(im, (330, 190), 'Solara', script(420), (255, 255, 245), shadow=(150, 40, 50)); text(im, (330, 350), 'GOLDEN SUNTAN OIL', plain(98), (110, 20, 30)); return im
def airline():
    im = sky((20, 60, 140), (70, 150, 210), (190, 226, 235))
    for _ in range(26): x, y, r = random.randrange(W), random.randrange(400, 520), random.randrange(26, 70); disc(im, x, y, r, (248, 250, 252))
    white, teal, pink = (250, 250, 250), (0, 160, 165), (240, 70, 140)
    poly(im, [(470, 250), (560, 215), (900, 190), (985, 215), (900, 250), (560, 282)], white); poly(im, [(520, 262), (560, 282), (900, 250), (985, 215), (940, 228), (700, 256)], teal)
    poly(im, [(500, 246), (455, 130), (505, 130), (590, 222)], pink); poly(im, [(690, 245), (600, 400), (655, 395), (800, 240)], (225, 230, 236)); poly(im, [(720, 205), (680, 130), (715, 130), (800, 200)], (205, 212, 220))
    for k in range(17): disc(im, 620 + k * 16, 226 - k * 1.2, 3.4, (40, 60, 90))
    text(im, (40, 105), 'AeroSol', script(300), white, 'lm', shadow=(10, 30, 90)); text(im, (44, 215), 'Rio. Havana. Tonight.', plain(76), white, 'lm'); text(im, (44, 330), 'from $99', heavy(170), (255, 226, 70), 'lm', shadow=(10, 40, 100)); return im
def club():
    im = sky((14, 4, 40), (70, 10, 90), (220, 40, 130)); d = ImageDraw.Draw(im)
    striped_sun(im, 512, 300, 210, (255, 220, 90), (255, 60, 150))
    for k in range(-14, 15): d.line([((512 + k * 26) * S, 400 * S), ((512 + k * 120) * S, 512 * S)], fill=(60, 230, 255), width=3 * S)
    for k in range(7): y = 400 + 112 * (k / 6) ** 1.8; d.line([(0, y * S), (W * S, y * S)], fill=(60, 230, 255), width=3 * S)
    palm(im, 130, 430, 330, (10, 2, 26)); palm(im, 890, 430, 330, (10, 2, 26), -0.15)
    text(im, (512, 235), 'Moonlight', script(400), (255, 255, 255), edge=(255, 40, 150), width=5, shadow=(20, 0, 50)); text(im, (512, 460), 'LADIES FREE FRIDAY', heavy(110), (255, 255, 255), edge=(20, 0, 50), width=4); return im
def soda():
    im = Image.new('RGB', (W * S, H * S), (214, 30, 44))
    for k in range(-4, 12): poly(im, [(k * 120, 512), (k * 120 + 60, 512), (k * 120 + 360, 0), (k * 120 + 300, 0)], (226, 46, 58))
    bottle(im, 860, 490, 440, (60, 140, 90), (255, 250, 235)); text(im, (860, 366), 'KOLA', heavy(66), (214, 30, 44))
    text(im, (400, 200), 'Tropi-Kola', script(400), (255, 250, 235), shadow=(120, 8, 20)); text(im, (400, 370), 'ICE COLD. RED HOT.', heavy(140), (255, 214, 64)); return im
def car():
    im = sky((250, 120, 60), (250, 170, 110), (90, 40, 70)); d = ImageDraw.Draw(im)
    for k in range(9): d.rectangle([0, (300 + k * 24) * S, W * S, (306 + k * 24) * S], fill=(70 + k * 4, 34, 62))
    red, dark = (200, 16, 30), (24, 18, 28)
    poly(im, [(330, 430), (345, 372), (470, 352), (585, 296), (735, 292), (830, 346), (975, 372), (990, 430)], red); poly(im, [(500, 352), (595, 306), (655, 304), (650, 354)], dark); poly(im, [(668, 354), (672, 304), (728, 302), (800, 350)], dark)
    poly(im, [(330, 430), (990, 430), (985, 446), (340, 446)], dark); poly(im, [(352, 392), (985, 392), (985, 400), (350, 400)], (240, 200, 180))
    for x in (455, 865): disc(im, x, 436, 48, dark); disc(im, x, 436, 30, (190, 190, 198)); disc(im, x, 436, 10, dark)
    text(im, (44, 96), 'STILETTO', wide(210), (255, 255, 255), 'lm', shadow=(120, 30, 30)); text(im, (48, 210), 'Nobody needs one.', plain(92), (60, 16, 34), 'lm'); return im
def radio():
    im = Image.new('RGB', (W * S, H * S), (250, 226, 60)); cols = [(240, 60, 140), (30, 180, 190), (110, 70, 200), (250, 130, 40)]
    for k in range(24): a, b = k / 24 * 2 * math.pi, (k + 0.5) / 24 * 2 * math.pi; poly(im, [(512, 256), (512 + 900 * math.cos(a), 256 + 900 * math.sin(a)), (512 + 900 * math.cos(b), 256 + 900 * math.sin(b))], cols[k % 4])
    poly(im, [(90, 120), (940, 90), (930, 400), (100, 420)], (20, 16, 34)); text(im, (512, 215), 'NEON FM 98.2', heavy(260), (255, 255, 255), shadow=(240, 60, 140)); text(im, (512, 355), 'turn it up, Neon Bay!', script(160), (250, 226, 60)); return im
def lawyer():
    im = sky((18, 34, 70), (30, 60, 120)); poly(im, [(700, 512), (720, 380), (800, 340), (900, 340), (975, 380), (1000, 512)], (60, 64, 74)); poly(im, [(815, 340), (885, 340), (850, 470)], (245, 245, 245)); poly(im, [(842, 352), (858, 352), (866, 460), (850, 480), (834, 460)], (190, 20, 40))
    poly(im, [(828, 300), (872, 300), (876, 350), (850, 368), (824, 350)], (208, 150, 118)); disc(im, 850, 240, 72, (222, 164, 130)); poly(im, [(772, 236), (784, 160), (850, 140), (920, 160), (928, 236), (905, 200), (850, 188), (795, 200)], (50, 32, 24))
    poly(im, [(796, 228), (846, 228), (840, 256), (804, 256)], (16, 16, 22)); poly(im, [(854, 228), (904, 228), (896, 256), (860, 256)], (16, 16, 22)); poly(im, [(812, 276), (888, 276), (872, 298), (828, 298)], (250, 250, 250))
    text(im, (44, 92), 'BUSTED?', heavy(250), (255, 220, 60), 'lm', shadow=(6, 12, 34)); text(im, (46, 230), 'Call Vic Marlowe', script(180), (255, 255, 255), 'lm'); text(im, (46, 345), '555-0182', heavy(200), (255, 255, 255), 'lm'); text(im, (48, 455), 'ATTORNEY. MOSTLY.', plain(66), (160, 190, 235), 'lm'); return im
def homes():
    im = sky((120, 205, 220), (200, 236, 230), (250, 226, 200)); disc(im, 860, 110, 60, (255, 244, 190)); poly(im, [(0, 400), (W, 380), (W, 512), (0, 512)], (90, 160, 80))
    poly(im, [(560, 250), (960, 250), (960, 410), (560, 410)], (250, 178, 190)); poly(im, [(530, 258), (600, 180), (920, 180), (990, 258)], (214, 100, 62)); poly(im, [(640, 300), (700, 300), (700, 410), (640, 410)], (36, 120, 124))
    for x in (740, 850): poly(im, [(x, 296), (x + 80, 296), (x + 80, 356), (x, 356)], (60, 110, 140))
    palm(im, 535, 430, 290, (30, 92, 62)); palm(im, 985, 440, 250, (30, 92, 62), -0.15)
    text(im, (40, 110), 'Coral Pines', script(260), (200, 50, 90), 'lm', shadow=(255, 255, 255)); text(im, (44, 235), 'Your own place', plain(86), (24, 70, 84), 'lm'); text(im, (44, 310), 'in the sun', plain(86), (24, 70, 84), 'lm'); text(im, (44, 440), 'from $39,900', heavy(130), (255, 255, 255), 'lm', edge=(24, 70, 84), width=3); return im

atlas = Image.new('RGB', (W * 2, H * 4))
for k, paint in enumerate((suntan, airline, club, soda, car, radio, lawyer, homes)):
    im = paint().resize((W, H), Image.LANCZOS)
    # Sheets of paper, a little faded, with visible seams.
    a = np.asarray(im, np.float32)
    grey = a.mean(2, keepdims=True)
    a = (a * 0.86 + grey * 0.08 + 10)
    for x in range(256, W, 256): a[:, x - 1:x + 1] *= 0.9
    a[H // 2 - 1:H // 2 + 1] *= 0.92
    a[:8] = a[-8:] = 226; a[:, :8] = a[:, -8:] = 226
    a += np.random.default_rng(k).normal(0, 3, (H, W, 1))
    atlas.paste(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), (k % 2 * W, k // 2 * H))
atlas.save(sys.argv[1], quality=88)
