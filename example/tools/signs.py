"""Paints the neon signs of the city into one atlas: 4 x 8 cells of 512 x 128.  python signs.py <out.jpg>"""
import sys
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

F = 'C:/Windows/Fonts/'
def font(*names):
    for n in names:
        try: ImageFont.truetype(F + n, 20); return F + n
        except OSError: pass
    raise SystemExit('no font')
SCRIPT, WIDE, BLOCK = font('BRUSHSCI.TTF', 'segoescb.ttf'), font('BROADW.TTF', 'GOTHICB.TTF', 'bahnschrift.ttf'), font('bahnschrift.ttf', 'arialbd.ttf')
PINK, CYAN, YELLOW, VIOLET, GREEN, RED, WHITE = (255, 50, 150), (40, 220, 255), (255, 200, 50), (165, 90, 255), (70, 255, 150), (255, 50, 60), (255, 240, 220)
SIGNS = [
    ('Flamingo', SCRIPT, PINK, CYAN), ('HOTEL OCEANA', WIDE, CYAN, PINK), ('ARCADE', BLOCK, YELLOW, PINK), ('Tropicana', SCRIPT, GREEN, YELLOW),
    ('THE PALMS', WIDE, GREEN, PINK), ('Cafe Sol', SCRIPT, YELLOW, RED), ('VIDEO RENTAL', BLOCK, VIOLET, CYAN), ('Moonlight Club', SCRIPT, VIOLET, PINK),
    ('RECORDS', BLOCK, CYAN, YELLOW), ('DISCO 82', WIDE, PINK, VIOLET), ('Pizza Napoli', SCRIPT, RED, GREEN), ('LIQUOR', BLOCK, RED, YELLOW),
    ('HOTEL CORAL', WIDE, PINK, WHITE), ('Rumba Bar', SCRIPT, YELLOW, PINK), ('ELECTRONICS', BLOCK, CYAN, RED), ('Sunset Grill', SCRIPT, YELLOW, PINK),
    ('CINEMA', WIDE, YELLOW, RED), ('PAWN SHOP', BLOCK, GREEN, YELLOW), ('Coconut Lounge', SCRIPT, GREEN, CYAN), ('AEROBICS', BLOCK, PINK, CYAN),
    ('BANK OF NEON BAY', WIDE, GREEN, WHITE), ('POLICE', BLOCK, CYAN, WHITE), ('HOSPITAL', BLOCK, RED, WHITE), ("GUNS & AMMO", BLOCK, YELLOW, RED),
    ('PAINT & BODY', BLOCK, VIOLET, CYAN), ('NEON BAY AIRPORT', WIDE, CYAN, WHITE), ('DINER 24 H', BLOCK, RED, CYAN), ('Marina', SCRIPT, CYAN, WHITE),
    ('LAUNDROMAT', BLOCK, CYAN, YELLOW), ('TAPES + HI-FI', BLOCK, YELLOW, VIOLET), ('Bikini Bay', SCRIPT, PINK, YELLOW), ('HOTEL AZUL', WIDE, CYAN, VIOLET),
]
S, W, H = 2, 512, 128
atlas = Image.new('RGB', (W * 4, H * 8))
for k, (text, face, colour, edge) in enumerate(SIGNS):
    w, h = W * S, H * S
    size = 170
    while True:
        f = ImageFont.truetype(face, size)
        l, t, r, b = f.getbbox(text)
        if r - l < w * 0.86 and b - t < h * 0.62: break
        size -= 4
    mask = Image.new('L', (w, h))
    ImageDraw.Draw(mask).text(((w - r + l) / 2 - l, (h - b + t) / 2 - t), text, font=f, fill=255)
    # A tube follows the outline of each letter.
    ring = ImageChops.subtract(mask.filter(ImageFilter.MaxFilter(5)), mask.filter(ImageFilter.MinFilter(3)))
    rim = Image.new('L', (w, h))
    ImageDraw.Draw(rim).rounded_rectangle((14, 14, w - 15, h - 15), 34, outline=255, width=6)
    pic = np.zeros((h, w, 3), np.float32) + np.array([13, 12, 18])
    pic += np.asarray(mask, np.float32)[..., None] / 255 * np.array(colour) * 0.34
    for m, c in ((ring, colour), (rim, edge)):
        c = np.array(c, np.float32)
        for radius, power in ((26, 1.0), (9, 1.0), (0, 1.0)):
            a = np.asarray(m.filter(ImageFilter.GaussianBlur(radius)) if radius else m.filter(ImageFilter.GaussianBlur(1)), np.float32)[..., None] / 255
            pic += a * power * (c if radius else c * 0.65 + 110)
    im = Image.fromarray(np.clip(pic, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)
    atlas.paste(im, (k % 4 * W, k // 4 * H))
atlas.save(sys.argv[1], quality=90)
