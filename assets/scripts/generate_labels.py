"""
Generate ultra-crisp Chinese apparatus nameplate & 1.5V dry-cell battery sleeve
PBR textures (BaseColor + ORM) using pure Pillow + macOS CJK fonts (zero numpy dependency).
"""

import os
import random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TEX_DIR = os.path.join(ROOT, "assets", "source", "blender", "textures")
os.makedirs(TEX_DIR, exist_ok=True)

FONT_CANDIDATES = [
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
]


def load_cjk_font(size: int):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def clamp8(v: float) -> int:
    return max(0, min(255, int(round(v))))


def generate_nameplate():
    w, h = 1024, 512
    rng = random.Random(101)

    # Subtle brushed brass horizontal streaks (zero tile seams!)
    img = Image.new("RGB", (w, h), (212, 164, 62))
    draw_bg = ImageDraw.Draw(img)
    for y in range(h):
        delta = rng.uniform(-10, 10)
        r = clamp8(212 + delta)
        g = clamp8(164 + delta * 0.78)
        b = clamp8(62 + delta * 0.40)
        draw_bg.line([(0, y), (w - 1, y)], fill=(r, g, b))

    # Gentle soft patina cloud
    cloud = Image.new("L", (64, 32))
    cloud.putdata([rng.randint(110, 146) for _ in range(64 * 32)])
    cloud = cloud.resize((w, h), Image.Resampling.BICUBIC)
    px_img = img.load()
    px_cld = cloud.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px_img[x, y]
            k = (px_cld[x, y] - 128) * 0.45
            px_img[x, y] = (clamp8(r + k), clamp8(g + k * 0.8), clamp8(b + k * 0.45))

    mask = Image.new("L", (w, h), 0)
    draw_col = ImageDraw.Draw(img)
    draw_mask = ImageDraw.Draw(mask)
    ink_rgb = (24, 17, 10)

    # Double etched technical border
    for dr, fill in ((draw_col, ink_rgb), (draw_mask, 255)):
        dr.rectangle([28, 28, w - 29, h - 29], outline=fill, width=8)
        dr.rectangle([46, 46, w - 47, h - 47], outline=fill, width=3)
        dr.line([88, 256, w - 89, 256], fill=fill, width=4)

    font_title = load_cjk_font(80)
    font_sub = load_cjk_font(44)
    font_spec = load_cjk_font(34)

    for dr, fill in ((draw_col, ink_rgb), (draw_mask, 255)):
        dr.text((w // 2, 150), "J2415 型直流电铃", font=font_title, fill=fill, anchor="mm")
        dr.text((w // 2, 326), "额定电压：DC 3V (1.5V×2 串联)", font=font_sub, fill=fill, anchor="mm")
        dr.text((w // 2, 404), "初中物理电磁学教学演示仪", font=font_spec, fill=fill, anchor="mm")

    col_path = os.path.join(TEX_DIR, "v4_nameplate_col.png")
    img.save(col_path)

    # Pack ORM: R=AO, G=Roughness, B=Metallic
    orm = Image.new("RGB", (w, h))
    px_orm = orm.load()
    px_m = mask.load()
    for y in range(h):
        for x in range(w):
            ink_f = px_m[x, y] / 255.0
            c_off = (px_cld[x, y] - 128) / 255.0
            ao = clamp8(255 * (1.0 - ink_f * 0.32))
            rgh = clamp8(255 * max(0.18, min(0.76, 0.27 + c_off * 0.14 + ink_f * 0.42)))
            met = clamp8(255 * (0.90 * (1.0 - ink_f) + 0.12 * ink_f))
            px_orm[x, y] = (ao, rgh, met)
    orm_path = os.path.join(TEX_DIR, "v4_nameplate_orm.png")
    orm.save(orm_path)
    print(f"[Labels] Saved Chinese nameplate -> {col_path}")


def generate_battery_label():
    """
    Cylindrical dry-cell sleeve texture (1024x1024).
    PIL y=0 (top) maps to Blender UV v=1.0 (NEGATIVE - end).
    PIL y=1024 (bottom) maps to Blender UV v=0.0 (POSITIVE + end).
    u=0.5 (x=512) maps straight UP (+Z) on top crown of cylinder!
    """
    s = 1024
    rng = random.Random(202)
    img = Image.new("RGB", (s, s), (19, 34, 58))
    draw = ImageDraw.Draw(img)

    # Subtle vertical sheen variation along jacket
    for x in range(s):
        d = rng.uniform(-4, 4)
        draw.line([(x, 0), (x, s - 1)], fill=(clamp8(19 + d), clamp8(34 + d), clamp8(58 + d)))

    # Negative end band (top of PIL -> v=0.90..1.00)
    draw.rectangle([0, 0, s - 1, 92], fill=(56, 64, 78))
    draw.rectangle([0, 92, s - 1, 108], fill=(38, 114, 220))

    # Positive end golden-copper band (bottom of PIL -> v=0.00..0.22)
    draw.rectangle([0, 786, s - 1, 806], fill=(238, 240, 244))
    draw.rectangle([0, 806, s - 1, s - 1], fill=(208, 120, 42))

    # Subtle seam underneath
    draw.rectangle([14, 0, 26, s - 1], fill=(12, 22, 38))

    cx = s // 2
    font_sym = load_cjk_font(78)
    font_volt = load_cjk_font(66)
    font_title = load_cjk_font(50)
    font_small = load_cjk_font(36)

    cream = (242, 245, 250)
    gold = (246, 198, 92)
    dark_ink = (26, 16, 8)

    # Polarity markers & clear centered labels on top face (u=0.5)
    draw.text((cx, 48), "−", font=font_sym, fill=cream, anchor="mm")
    draw.text((cx, 916), "+", font=font_sym, fill=dark_ink, anchor="mm")
    draw.text((cx, 285), "教学干电池", font=font_title, fill=cream, anchor="mm")
    draw.text((cx, 445), "1.5V  R20", font=font_volt, fill=gold, anchor="mm")
    draw.text((cx, 595), "直流 1.5V · 串联", font=font_small, fill=cream, anchor="mm")

    col_path = os.path.join(TEX_DIR, "v4_battery_col.png")
    img.save(col_path)

    # ORM: satin foil jacket (rough ~0.34, met ~0.18) + metallic copper positive collar (met ~0.72)
    orm = Image.new("RGB", (s, s), (255, 86, 46))
    draw_orm = ImageDraw.Draw(orm)
    draw_orm.rectangle([0, 806, s - 1, s - 1], fill=(255, 68, 184))
    orm = orm.filter(ImageFilter.GaussianBlur(radius=1.0))
    orm_path = os.path.join(TEX_DIR, "v4_battery_orm.png")
    orm.save(orm_path)
    print(f"[Labels] Saved Chinese battery sleeve -> {col_path}")


if __name__ == "__main__":
    generate_nameplate()
    generate_battery_label()
