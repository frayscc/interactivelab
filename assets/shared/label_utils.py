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
import re
from pathlib import Path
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


def experiment_title(exp_id: str) -> str:
    """Use the UI title as the only inscription on the brass plate."""
    # The catalogue is also available while a new module is being built.
    src = Path(__file__).resolve().parents[2] / "src" / "core" / "ExperimentRegistry.ts"
    text = src.read_text(encoding="utf-8")
    match = re.search(r"""\bid:\s*['"]""" + re.escape(exp_id) + r"""['"],\s*title:\s*['"]([^'"]+)['"]""", text)
    if not match:
        raise ValueError(f"Cannot find experiment title in {src}")
    return match.group(1)


def make_nameplate(tex_dir: str, title_str: str):
    # 1. Clean Etched Satin-Brass Nameplate
    w, h = 1024, 280
    rng = random.Random(2026)
    img = Image.new("RGB", (w, h), (196, 158, 82))
    draw = ImageDraw.Draw(img)

    for y in range(h):
        d = rng.uniform(-5.5, 5.5) + 2.5 * math.sin(y * 0.11)
        r = max(0, min(255, int(198 + d)))
        g = max(0, min(255, int(160 + d * 0.82)))
        b = max(0, min(255, int(82 + d * 0.45)))
        draw.line([(0, y), (w - 1, y)], fill=(r, g, b))

    # Subtle warm patina vignette near edges & rivet positions
    px = img.load()
    rivets = [(0.052, 0.17), (0.948, 0.17), (0.052, 0.83), (0.948, 0.83)]
    for y in range(h):
        ny = y / h
        edge_y = max(0.0, 1.0 - min(ny, 1.0 - ny) / 0.10)
        for x in range(w):
            nx = x / w
            edge_x = max(0.0, 1.0 - min(nx, 1.0 - nx) / 0.035)
            riv_d = min(math.hypot((nx - rx) * 3.7, ny - ry) for rx, ry in rivets)
            riv_halo = max(0.0, 1.0 - riv_d / 0.14) * 0.55
            pat = min(1.0, max(edge_x, edge_y) * 0.35 + riv_halo)
            r, g, b = px[x, y]
            px[x, y] = (
                max(0, min(255, int(r * (1.0 - pat * 0.20)))),
                max(0, min(255, int(g * (1.0 - pat * 0.22)))),
                max(0, min(255, int(b * (1.0 - pat * 0.25)))),
            )

    # Fine micro-brushing lines
    for _ in range(90):
        sy = rng.randint(4, h - 5)
        sx = rng.randint(0, w - 120)
        ln = rng.randint(60, 260)
        c_off = rng.randint(-8, 10)
        draw.line([(sx, sy), (min(w - 1, sx + ln), sy)], fill=(198 + c_off, 160 + c_off, 84 + c_off // 2), width=1)

    mask = Image.new("L", (w, h), 0)
    d_mask = ImageDraw.Draw(mask)
    # Fit between the rivets. Center on the ink bounds, not the ascender.
    spaced_title = (" " if len(title_str) <= 6 else "").join(title_str)
    for size in range(142, 48, -2):
        font_main = load_cjk_font(size)
        left, top, right, bottom = d_mask.textbbox((0, 0), spaced_title, font=font_main, stroke_width=1)
        if right - left <= 854 and bottom - top <= 149:
            break
    else:
        raise ValueError(f"Title too long for plate: {title_str}")
    xy = ((w - right - left) // 2, (h - bottom - top) // 2)
    ink = (42, 31, 16)
    draw.text(xy, spaced_title, font=font_main, fill=ink, stroke_width=1, stroke_fill=ink)
    d_mask.text(xy, spaced_title, font=font_main, fill=255, stroke_width=1, stroke_fill=255)
    mask_blur = mask.filter(ImageFilter.GaussianBlur(radius=1.4))

    img.save(os.path.join(tex_dir, "nameplate_col.png"))

    orm = Image.new("RGB", (w, h))
    nrm = Image.new("RGB", (w, h), (128, 128, 255))
    p_orm = orm.load()
    p_m = mask.load()
    for y in range(h):
        for x in range(w):
            m = p_m[x, y] / 255.0
            ao = max(0, min(255, int(255 * (1.0 - m * 0.42))))
            rgh = max(0, min(255, int(255 * (0.27 + m * 0.48 + ((x * 13 + y * 37) % 11 - 5) * 0.004))))
            met = max(0, min(255, int(255 * (0.92 * (1.0 - m)))))
            p_orm[x, y] = (ao, rgh, met)

    p_nrm = nrm.load()
    p_m = mask_blur.load()
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            dx = (p_m[x + 1, y] - p_m[x - 1, y]) / 255.0
            dy = (p_m[x, y + 1] - p_m[x, y - 1]) / 255.0
            # Recessed groove -> invert height (-m)
            nx = dx * 0.85
            ny = -dy * 0.85
            nz = 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            p_nrm[x, y] = (
                max(0, min(255, int(128 + 127 * nx * inv))),
                max(0, min(255, int(128 + 127 * ny * inv))),
                max(128, min(255, int(128 + 127 * nz * inv))),
            )

    orm.save(os.path.join(tex_dir, "nameplate_orm.png"))
    nrm.save(os.path.join(tex_dir, "nameplate_nrm.png"))


def make_cell_sleeve(tex_dir: str, prefix: str, pos_at_bottom: bool):
    s = 1024
    c_img = Image.new("RGB", (s, s), (26, 48, 86))
    c_draw = ImageDraw.Draw(c_img)
    rng_b = random.Random(707 if pos_at_bottom else 808)

    # Subtle vertical brushed tin-jacket variation
    for x in range(s):
        d = rng_b.uniform(-4.0, 4.0) + 3.0 * math.sin(x * 0.025)
        c_draw.line([(x, 0), (x, s - 1)], fill=(
            max(0, min(255, int(25 + d * 0.7))),
            max(0, min(255, int(47 + d * 0.85))),
            max(0, min(255, int(86 + d))),
        ))

    if pos_at_bottom:
        cop_y0, cop_y1 = int(s * 0.76), s - 1
        stripe_y0, stripe_y1 = int(s * 0.742), int(s * 0.76)
        neg_y0, neg_y1 = 0, int(s * 0.045)
        badge_cy = int(s * 0.43)
        plus_cy = int(s * 0.87)
    else:
        cop_y0, cop_y1 = 0, int(s * 0.24)
        stripe_y0, stripe_y1 = int(s * 0.24), int(s * 0.258)
        neg_y0, neg_y1 = int(s * 0.955), s - 1
        badge_cy = int(s * 0.57)
        plus_cy = int(s * 0.13)

    # Metallic copper-gold positive band
    for y in range(cop_y0, cop_y1 + 1):
        d = rng_b.uniform(-5, 5)
        c_draw.line([(0, y), (s - 1, y)], fill=(
            max(0, min(255, int(198 + d))),
            max(0, min(255, int(136 + d * 0.75))),
            max(0, min(255, int(74 + d * 0.45))),
        ))

    # Crisp cream-gold separator pinstripe & rolled steel edge trim
    c_draw.rectangle([0, stripe_y0, s - 1, stripe_y1], fill=(234, 218, 184))
    c_draw.rectangle([0, neg_y0, s - 1, neg_y1], fill=(165, 172, 182))

    # Jacket longitudinal crimp seam on back side (x ~ 32)
    c_draw.rectangle([22, 0, 27, s - 1], fill=(16, 28, 52))
    c_draw.line([(28, 0), (28, s - 1)], fill=(63, 81, 112), width=2)

    # Subtle realistic chalk/handling micro-scuffs on navy jacket
    for _ in range(42):
        sx = rng_b.randint(40, s - 40)
        sy = rng_b.randint(int(s * 0.08), int(s * 0.92))
        if cop_y0 <= sy <= cop_y1:
            continue
        c_draw.line([(sx, sy), (sx + rng_b.randint(-22, 22), sy + rng_b.randint(-14, 14))], fill=(42, 66, 106), width=1)

    # High-contrast silk-screen lettering, without a fictional brand or model.
    cx = s // 2
    ink_mask = Image.new("L", (s, s), 0)
    ink_draw = ImageDraw.Draw(ink_mask)
    f_brand = load_cjk_font(58)
    f_volt = load_cjk_font(52)
    f_sub = load_cjk_font(31)
    f_sign = load_cjk_font(70)
    labels = [
        (badge_cy - 51, "实验电池", f_brand, (244, 246, 248)),
        (badge_cy + 27, "1.5 V", f_volt, (244, 221, 170)),
        (badge_cy + 83, "R20 · 教学专用", f_sub, (212, 225, 239)),
        (plus_cy, "+", f_sign, (37, 27, 17)),
        (int(s * (0.10 if pos_at_bottom else 0.90)), "−", f_sign, (231, 240, 247)),
    ]
    for cy, label, font, ink_color in labels:
        c_draw.text((cx, cy), label, font=font, fill=ink_color, anchor="mm", stroke_width=1, stroke_fill=ink_color)
        ink_draw.text((cx, cy), label, font=font, fill=255, anchor="mm", stroke_width=1, stroke_fill=255)
    c_draw.line([(cx - 122, badge_cy - 4), (cx + 122, badge_cy - 4)], fill=(217, 229, 241), width=3)
    c_img.save(os.path.join(tex_dir, f"{prefix}_col.png"))

    # Printed sleeve is a dielectric film above the metal can. The gold band
    # has metallic ink, and the folded seam is slightly rougher than the label.
    b_orm = Image.new("RGB", (s, s), (255, 90, 17))
    o_draw = ImageDraw.Draw(b_orm)
    o_draw.rectangle([0, cop_y0, s - 1, cop_y1], fill=(255, 69, 218))
    o_draw.rectangle([0, neg_y0, s - 1, neg_y1], fill=(255, 69, 230))
    for _ in range(34):
        sx = rng_b.randint(38, s - 10)
        sy = rng_b.randint(int(s * 0.08), int(s * 0.92))
        if cop_y0 <= sy <= cop_y1:
            o_draw.line([(sx, sy), (min(s - 1, sx + rng_b.randint(8, 54)), sy)], fill=(255, 89, 217), width=1)
        else:
            o_draw.line([(sx, sy), (sx, min(s - 1, sy + rng_b.randint(15, 85)))], fill=(255, 107, 17), width=1)
    o_draw.rectangle([22, 0, 29, s - 1], fill=(255, 128, 17))
    b_orm.paste(Image.new("RGB", (s, s), (255, 106, 10)), mask=ink_mask)
    b_orm.save(os.path.join(tex_dir, f"{prefix}_orm.png"))


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("folder")
    parser.add_argument("experiment")
    parser.add_argument("--plate-only", action="store_true")
    args = parser.parse_args()
    os.makedirs(args.folder, exist_ok=True)
    make_nameplate(args.folder, experiment_title(args.experiment))
    if not args.plate_only:
        make_cell_sleeve(args.folder, "battery_left", pos_at_bottom=True)
        make_cell_sleeve(args.folder, "battery_right", pos_at_bottom=False)
