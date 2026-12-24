"""Paints the alpha cards of palm fronds and leafy twigs.  python leaves.py <out dir>"""
import math, random, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

out = Path(sys.argv[1])
random.seed(7)
SS = 3


def leaf(draw, shade, base, angle, length, width, colour, bend=0.0, fold=0.75):
    """One leaflet: two halves in slightly different greens, bent along its length."""
    n, mid = 9, []
    x, y, a = *base, angle
    for i in range(n + 1):
        mid.append((x, y, a))
        x += math.cos(a) * length / n
        y += math.sin(a) * length / n
        a += bend / n
    left, right = [], []
    for i, (x, y, a) in enumerate(mid):
        t = i / n
        w = width * (math.sin(math.pi * min(1, t * 0.92 + 0.08)) ** 0.6) * (1 - t ** 3)
        left.append((x - math.sin(a) * w, y + math.cos(a) * w))
        right.append((x + math.sin(a) * w, y - math.cos(a) * w))
    spine = [(x, y) for x, y, _ in mid]
    dark = tuple(int(c * fold) for c in colour)
    draw.polygon(left + spine[::-1], fill=(*colour, 255))
    draw.polygon(right + spine[::-1], fill=(*dark, 255))
    draw.line(spine, fill=(*(min(255, int(c * 1.25)) for c in colour), 255), width=max(1, int(width * 0.16)))


def finish(im, name, size):
    im = im.resize(size, Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    rgb, alpha = a[..., :3], a[..., 3:] / 255
    # Spread the greens outwards, so that mipmaps don't pull a dark fringe in.
    acc, wsum = rgb * alpha, alpha.copy()
    for r in (2, 6, 18, 50):
        f = lambda c: np.asarray(Image.fromarray(np.clip(c, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)
        blur, w = f(rgb * alpha), f(np.repeat(alpha * 255, 3, 2)) / 255
        hole = np.clip(1 - wsum, 0, 1)
        acc += np.where(w > 0.004, blur / np.maximum(w, 0.004), 0) * hole * np.clip(w * 60, 0, 1)
        wsum += hole * np.clip(w * 60, 0, 1)[..., :1]
    base = rgb[alpha[..., 0] > 0.9].mean(0)
    rgb = np.where(wsum > 0.02, acc / np.maximum(wsum, 0.02), base)
    Image.fromarray(np.dstack([np.clip(rgb, 0, 255), alpha * 255]).astype(np.uint8), 'RGBA').save(out / name)


# Palm frond: the stem runs from the bottom to the top.
W, H = 256 * SS, 1024 * SS
im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for i in range(82):
    t = i / 81
    y = H * (0.93 - t * 0.86)
    reach = W * 0.49 * (math.sin(math.pi * (0.16 + 0.8 * t)) ** 0.55)
    for s in (-1, 1):
        lean = 0.45 + 0.75 * t + random.uniform(-0.09, 0.09)
        a = -math.pi / 2 + s * (math.pi / 2 - lean)
        g = random.uniform(0.82, 1.15)
        c = (int((84 + 28 * random.random()) * g), int(118 * g), int(44 * g))
        if random.random() < 0.05: c = (150, 130, 70)
        L = reach / max(0.35, abs(math.cos(a))) * random.uniform(0.86, 1.0)
        leaf(d, None, (W / 2, y), a, min(L, H * 0.2), W * 0.021, c, bend=s * random.uniform(0.0, 0.3))
d.polygon([(W * 0.478, H), (W * 0.522, H), (W * 0.503, H * 0.05), (W * 0.497, H * 0.05)], fill=(150, 142, 78, 255))
finish(im, 'frond.png', (256, 1024))

# Twig card: a spray of oval leaves from the bottom centre.
W = H = 512 * SS
im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
twigs = []
for k in range(9):
    a = -math.pi / 2 + (k - 4) * 0.3 + random.uniform(-0.1, 0.1)
    x, y, pts = W / 2, H * 0.80, []
    for i in range(12):
        pts.append((x, y, a))
        x += math.cos(a) * W * 0.041
        y += math.sin(a) * W * 0.041
        a += random.uniform(-0.12, 0.12)
    twigs.append(pts)
    d.line([p[:2] for p in pts], fill=(84, 66, 44, 255), width=SS * 3)
todo = [(p, s) for pts in twigs for p in pts[1:] for s in (-1, 1, -1, 1)]
random.shuffle(todo)
for k, ((x, y, a), s) in enumerate(todo):
    g = 0.62 + 0.55 * k / len(todo) + random.uniform(-0.08, 0.08)
    c = (int(random.uniform(66, 98) * g), int(random.uniform(104, 124) * g), int(random.uniform(34, 50) * g))
    leaf(d, None, (x, y), a + s * random.uniform(0.35, 1.3), W * random.uniform(0.075, 0.115), W * random.uniform(0.018, 0.027), c, bend=random.uniform(-0.5, 0.5), fold=0.82)
finish(im, 'twig.png', (512, 512))
