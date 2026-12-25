"""Paints what is written on the shipping containers: 6 rows, the name of a line on the left and its number on the right.
python containers.py <out.jpg>"""
import sys
from PIL import Image, ImageDraw, ImageFont

F = 'C:/Windows/Fonts/'
def font(*names):
    for n in names:
        try: ImageFont.truetype(F + n, 20); return F + n
        except OSError: pass
    raise SystemExit('no font')
BLOCK, WIDE, SERIF = font('impact.ttf', 'arialbd.ttf'), font('bahnschrift.ttf', 'arialbd.ttf'), font('georgiab.ttf', 'timesbd.ttf')
LINES = [('PALMETTO', BLOCK, 'PALU 418 207 3'), ('NEON BAY FREIGHT', WIDE, 'NBFU 260 914 8'), ('CORALINE', SERIF, 'CRLU 705 133 0'),
         ('SOLMAR', BLOCK, 'SLMU 352 668 5'), ('Blue Heron Line', SERIF, 'BHLU 811 492 6'), ('CONTIBAY', WIDE, 'CTBU 197 350 1')]
W, H = 1024, 128
sheet = Image.new('L', (W, H * len(LINES)))
draw = ImageDraw.Draw(sheet)
def fit(text, face, x, y, w, h):
    size = 200
    while True:
        f = ImageFont.truetype(face, size)
        l, t, r, b = f.getbbox(text)
        if r - l <= w and b - t <= h: break
        size -= 2
    draw.text((x - l, y + (h - b + t) / 2 - t), text, font=f, fill=255)
for k, (name, face, number) in enumerate(LINES):
    y = k * H
    fit(name, face, 12, y + 10, 700, 108)
    fit(number, WIDE, 768, y + 22, 236, 40)
    fit('MAX GROSS 30.480 KG', WIDE, 768, y + 74, 236, 14)
    fit('TARE 3.890 KG', WIDE, 768, y + 98, 160, 14)
sheet.convert('RGB').save(sys.argv[1], quality=88)
