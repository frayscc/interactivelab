"""
InteractiveLab Shared Label & Texture Utilities (Pure Pillow, Zero NumPy).
========================================================================
Provides reusable generators for:
  - Aged antique-brass Chinese instrument nameplates (no fabricated model numbers)
  - Subtly weathered 1.5V dry-cell battery sleeves (BaseColor + ORM)
"""

import math
import os
import random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FONT_CANDIDATES = [
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
]


def load_cjk_font(size: int):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _clamp8(v: float) -> int:
    return max(0, min(255, int(round(v))))


def generate_brass_nameplate(
    title: str,
    subtitle: str,
    footer: str,
    out_col_path: str,
    out_orm_path: str,
    seed: int = 505,
):
    """Generate a weathered antique-brass Chinese nameplate (BaseColor + ORM)."""
    os.makedirs(os.path.dirname(out_col_path), exist_ok=True)
    os.makedirs(os.path.dirname(out_orm_path), exist_ok=True)

    w, h = 1024, 512
    rng = random.Random(seed)

    img = Image.new("RGB", (w, h), (190, 144, 54))
    draw_bg = ImageDraw.Draw(img)
    for y in range(h):
        delta = rng.uniform(-12, 12)
        draw_bg.line(
            [(0, y), (w - 1, y)],
            fill=(_clamp8(190 + delta), _clamp8(144 + delta * 0.78), _clamp8(54 + delta * 0.42)),
        )

    cloud = Image.new("L", (48, 24))
    cloud.putdata([rng.randint(85, 175) for _ in range(48 * 24)])
    cloud = cloud.resize((w, h), Image.Resampling.BICUBIC)

    scuff = Image.new("L", (128, 64))
    scuff.putdata([rng.randint(105, 150) for _ in range(128 * 64)])
    scuff = scuff.resize((w, h), Image.Resampling.BILINEAR)

    px_img = img.load()
    px_cld = cloud.load()
    px_scf = scuff.load()
    for y in range(h):
        ny = (y / h - 0.5) * 2.0
        for x in range(w):
            nx = (x / w - 0.5) * 2.0
            edge_dark = min(1.0, (nx * nx + ny * ny) * 0.55)
            r, g, b = px_img[x, y]
            k = (px_cld[x, y] - 128) * 0.55 + (px_scf[x, y] - 128) * 0.25 - edge_dark * 32.0
            px_img[x, y] = (_clamp8(r + k), _clamp8(g + k * 0.80), _clamp8(b + k * 0.48))

    for _ in range(24):
        sx = rng.randint(40, w - 40)
        sy = rng.randint(40, h - 40)
        ln = rng.randint(25, 120)
        ang = rng.uniform(-0.18, 0.18)
        draw_bg.line(
            [(sx, sy), (int(sx + math.cos(ang) * ln), int(sy + math.sin(ang) * ln))],
            fill=(214, 172, 78),
            width=1,
        )

    mask = Image.new("L", (w, h), 0)
    draw_col = ImageDraw.Draw(img)
    draw_mask = ImageDraw.Draw(mask)
    ink_rgb = (26, 20, 12)

    for dr, fill in ((draw_col, ink_rgb), (draw_mask, 255)):
        dr.rectangle([28, 28, w - 29, h - 29], outline=fill, width=8)
        dr.rectangle([46, 46, w - 47, h - 47], outline=fill, width=3)
        dr.line([88, 252, w - 89, 252], fill=fill, width=4)

    font_title = load_cjk_font(84)
    font_sub = load_cjk_font(44)
    font_spec = load_cjk_font(34)

    for dr, fill in ((draw_col, ink_rgb), (draw_mask, 255)):
        dr.text((w // 2, 148), title, font=font_title, fill=fill, anchor="mm")
        dr.text((w // 2, 322), subtitle, font=font_sub, fill=fill, anchor="mm")
        dr.text((w // 2, 402), footer, font=font_spec, fill=fill, anchor="mm")

    img.save(out_col_path)

    orm = Image.new("RGB", (w, h))
    px_orm = orm.load()
    px_m = mask.load()
    for y in range(h):
        ny = (y / h - 0.5) * 2.0
        for x in range(w):
            nx = (x / w - 0.5) * 2.0
            edge_ox = min(1.0, (nx * nx + ny * ny) * 0.55)
            ink_f = px_m[x, y] / 255.0
            c_off = (px_cld[x, y] - 128) / 255.0
            ao = _clamp8(255 * (1.0 - ink_f * 0.35 - edge_ox * 0.14))
            rgh = _clamp8(255 * max(0.22, min(0.82, 0.30 + edge_ox * 0.18 + c_off * 0.18 + ink_f * 0.40)))
            met = _clamp8(255 * (0.86 * (1.0 - ink_f) * (1.0 - edge_ox * 0.15) + 0.10 * ink_f))
            px_orm[x, y] = (ao, rgh, met)
    orm.save(out_orm_path)
    print(f"[Labels] Saved aged Chinese nameplate -> {out_col_path}")


def generate_battery_sleeve(out_col_path: str, out_orm_path: str, seed: int = 606):
    """Generate subtly weathered 1.5V R20 teaching dry-cell sleeve texture (1024x1024)."""
    os.makedirs(os.path.dirname(out_col_path), exist_ok=True)
    os.makedirs(os.path.dirname(out_orm_path), exist_ok=True)

    s = 1024
    rng = random.Random(seed)
    img = Image.new("RGB", (s, s), (22, 36, 58))
    draw = ImageDraw.Draw(img)

    for x in range(s):
        d = rng.uniform(-5, 5)
        draw.line([(x, 0), (x, s - 1)], fill=(_clamp8(22 + d), _clamp8(36 + d), _clamp8(58 + d)))

    draw.rectangle([0, 0, s - 1, 92], fill=(60, 68, 80))
    draw.rectangle([0, 92, s - 1, 108], fill=(42, 108, 204))
    draw.rectangle([0, 786, s - 1, 806], fill=(226, 228, 230))
    draw.rectangle([0, 806, s - 1, s - 1], fill=(192, 114, 42))
    draw.rectangle([14, 0, 26, s - 1], fill=(14, 24, 38))

    for _ in range(36):
        sx = rng.randint(60, s - 60)
        sy = rng.randint(120, 770)
        draw.line([(sx, sy), (sx + rng.randint(-18, 18), sy + rng.randint(14, 55))], fill=(34, 48, 70), width=2)

    cx = s // 2
    font_sym = load_cjk_font(78)
    font_volt = load_cjk_font(66)
    font_title = load_cjk_font(50)
    font_small = load_cjk_font(36)

    cream = (232, 235, 240)
    gold = (236, 186, 86)
    dark_ink = (26, 16, 8)

    draw.text((cx, 48), "−", font=font_sym, fill=cream, anchor="mm")
    draw.text((cx, 916), "+", font=font_sym, fill=dark_ink, anchor="mm")
    draw.text((cx, 285), "教学干电池", font=font_title, fill=cream, anchor="mm")
    draw.text((cx, 445), "1.5V  R20", font=font_volt, fill=gold, anchor="mm")
    draw.text((cx, 595), "直流 1.5V · 串联", font=font_small, fill=cream, anchor="mm")

    img.save(out_col_path)

    orm = Image.new("RGB", (s, s), (255, 102, 42))
    draw_orm = ImageDraw.Draw(orm)
    draw_orm.rectangle([0, 806, s - 1, s - 1], fill=(255, 82, 174))
    for _ in range(45):
        sx = rng.randint(20, s - 20)
        sy = rng.randint(20, s - 20)
        r = rng.randint(15, 55)
        draw_orm.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(248, rng.randint(86, 128), 44))
    orm = orm.filter(ImageFilter.GaussianBlur(radius=6.0))
    orm.save(out_orm_path)
    print(f"[Labels] Saved weathered battery sleeve -> {out_col_path}")
