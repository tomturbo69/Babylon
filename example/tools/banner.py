"""Paints the banner behind the aeroplane: two rows of sewn letters, 2048 x 394.  python banner.py <out.jpg>"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, S = 2048, 394, 2
im = Image.new('RGB', (W * S, H * S), (246, 240, 224))
d = ImageDraw.Draw(im)
def font(size): return ImageFont.truetype('C:/Windows/Fonts/impact.ttf', size * S)
def line(y, t, size, fill): d.text((W * S / 2, y * S), t, font=font(size), fill=fill, anchor='mm')
line(128, 'GOLDEN GLOW SUN OIL', 215, (208, 34, 62))
line(302, 'GET YOURS AT SUNSET GRILL!', 128, (18, 96, 128))
im = im.resize((W, H), Image.LANCZOS)
a = np.asarray(im, np.float32)
for x in range(0, W, 128): a[:, x:x + 2] *= 0.86  # seams
a[:6] *= 0.8; a[-6:] *= 0.8
a += np.random.default_rng(3).normal(0, 4, (H, W, 1))
Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((2048, 512), Image.LANCZOS).save(sys.argv[1], quality=88)
