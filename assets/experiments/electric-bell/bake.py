"""
Electric Bell Visual Benchmark — Blender 5.x Headless PBR & Cycles Baking Pipeline
==================================================================================
Builds AAA commercial product-photography grade PBR assets for `electric-bell`:
  - Reuses `assets/shared/blender_materials.py` & `assets/shared/label_utils.py`
  - Activates Apple Metal / GPU Cycles acceleration when available (CPU fallback)
  - 2048x2048 distortion-free Birch/Oak Veneer + 9-Ply Birch Plywood edge atlas
    with raytraced Static-Only Cycles Ambient Occlusion (zero moving-part ghosts)
  - 4x supersampled (2048->1024) multi-layer helical enameled copper wire normals
    + inter-strand crevice AO + raytraced scene AO
  - 4x supersampled (2048->1024) lathe-spun antique brass bell dome with fine
    concentric turning grooves, raytraced cap-nut collar AO & subtle strike burnish
  - Distinct physically accurate material signatures for sand-cast iron U-core,
    linear-ground dark-steel armature, raw tumbled-steel mount block, black-oxide
    clamp strap, turned C36000 brass, etched brass nameplate ("电 铃 演 示 器"),
    reversed-series metal-jacket R20 dry cells, phenolic bakelite & flexible PVC
"""

import math
import os
import subprocess
import sys
import bpy
import numpy as np
from mathutils import Vector

EXP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(EXP_DIR, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "assets", "shared"))

import blender_materials as bm

BUILD_DIR = os.path.join(EXP_DIR, "build")
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "electric-bell-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "electric-bell-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "electric-bell-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def srgb_tuple_to_lin(rgb):
    return tuple(srgb_to_lin(v) for v in rgb)


def enable_cycles_gpu_if_available(samples: int = 48):
    bm.reset_cycles_scene(samples=samples)
    scene = bpy.context.scene
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for backend in ("METAL", "CUDA", "OPTIX", "HIP"):
            try:
                prefs.compute_device_type = backend
                prefs.get_devices()
                gpu_devs = [d for d in prefs.devices if d.type == backend]
                if gpu_devs:
                    for d in prefs.devices:
                        d.use = (d.type == backend)
                    scene.cycles.device = "GPU"
                    print(f"[Electric Bell Bake] Activated Cycles GPU backend: {backend} ({[d.name for d in gpu_devs]})")
                    return
            except Exception:
                continue
    except Exception as exc:
        print(f"[Electric Bell Bake] Cycles GPU probe fallback to CPU: {exc}")


def downsample_2x(arr: np.ndarray) -> np.ndarray:
    """2x2 box-filter supersampling downsample (2N x 2N -> N x N)."""
    h, w = arr.shape[:2]
    if arr.ndim == 2:
        return arr.reshape(h // 2, 2, w // 2, 2).mean(axis=(1, 3))
    c = arr.shape[2]
    return arr.reshape(h // 2, 2, w // 2, 2, c).mean(axis=(1, 3))


def save_and_pack_rgba(name: str, arr: np.ndarray, colorspace: str) -> bpy.types.Image:
    h, w = arr.shape[:2]
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    if arr.shape[2] == 3:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr, 0.0, 1.0)
    else:
        rgba = np.clip(arr.astype(np.float32), 0.0, 1.0)
    img.pixels.foreach_set(rgba.ravel())
    bm.save_image(img, TEX_DIR, f"{name}.png")
    img.pack()
    return img


def height_to_normal_rgba(height: np.ndarray, strength: float = 1.0) -> np.ndarray:
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(height, dtype=np.float32)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-12)
    out = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    out[:, :, 0] = np.clip(0.5 + 0.5 * nx * inv, 0.0, 1.0)
    out[:, :, 1] = np.clip(0.5 + 0.5 * ny * inv, 0.0, 1.0)
    out[:, :, 2] = np.clip(0.5 + 0.5 * nz * inv, 0.5, 1.0)
    return out


def bake_local_contact_ao(target_obj, size: int, distance: float = 0.068, margin: int = 10) -> np.ndarray:
    """Bake crisp distance-limited Ambient Occlusion via ShaderNodeAmbientOcclusion -> EMIT."""
    prev_mats = list(target_obj.data.materials)
    ao_mat = bpy.data.materials.new(name=f"_tmp_ao_{target_obj.name}")
    ao_mat.use_nodes = True
    nt = ao_mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 8
    ao.inputs["Distance"].default_value = distance
    nt.links.new(ao.outputs["AO"], emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

    bake_img = bpy.data.images.new(name=f"_tmp_ao_img_{target_obj.name}", width=size, height=size, alpha=False, float_buffer=True)
    bake_img.colorspace_settings.name = "Non-Color"
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = bake_img
    nt.nodes.active = tex_node
    tex_node.select = True

    target_obj.data.materials.clear()
    target_obj.data.materials.append(ao_mat)

    bm.set_active_and_select(target_obj)
    scene = bpy.context.scene
    prev_samples = scene.cycles.samples
    scene.cycles.samples = 16
    scene.render.bake.margin = margin
    scene.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type="EMIT")
    scene.cycles.samples = prev_samples

    px = np.array(bake_img.pixels[:], dtype=np.float32).reshape(size, size, 4)[:, :, 0].copy()

    target_obj.data.materials.clear()
    for m in prev_mats:
        target_obj.data.materials.append(m)
    bpy.data.images.remove(bake_img)
    bpy.data.materials.remove(ao_mat)
    return np.clip(px, 0.0, 1.0)


def generate_benchmark_labels():
    """Run Pillow via system Python to craft etched brass nameplate & metallic R20 dry-cell sleeves."""
    script = f"""
import math, os, random
import sys
sys.path.insert(0, {os.path.join(ROOT, 'assets', 'shared')!r})
import label_utils as lu
from PIL import Image, ImageDraw, ImageFilter

tex_dir = {TEX_DIR!r}
os.makedirs(tex_dir, exist_ok=True)

# 1. Clean Etched Satin-Brass Nameplate ("电 铃 演 示 器") matching reference photo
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
font_main = lu.load_cjk_font(86)
font_rating = lu.load_cjk_font(37)
title_str = "电  铃  演  示  器"
ink = (42, 31, 16)
draw.text((w // 2, 108), title_str, font=font_main, fill=ink, anchor="mm", stroke_width=1, stroke_fill=ink)
d_mask.text((w // 2, 108), title_str, font=font_main, fill=255, anchor="mm", stroke_width=1, stroke_fill=255)
draw.text((w // 2, 202), "额定电压  3 V", font=font_rating, fill=ink, anchor="mm")
d_mask.text((w // 2, 202), "额定电压  3 V", font=font_rating, fill=255, anchor="mm")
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

# 2. Classic Metallic Navy-Blue & Copper-Gold R20 Dry-Cell Sleeves (Left & Right oriented upright!)
def make_cell_sleeve(prefix: str, pos_at_bottom: bool):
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
    f_brand = lu.load_cjk_font(58)
    f_volt = lu.load_cjk_font(52)
    f_sub = lu.load_cjk_font(31)
    f_sign = lu.load_cjk_font(70)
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
    c_img.save(os.path.join(tex_dir, f"{{prefix}}_col.png"))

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
    b_orm.save(os.path.join(tex_dir, f"{{prefix}}_orm.png"))

make_cell_sleeve("battery_left", pos_at_bottom=True)
make_cell_sleeve("battery_right", pos_at_bottom=False)
print("[Electric Bell Labels] Generated etched nameplate & upright dual-polarity battery sleeves.")
"""
    subprocess.run(["python3", "-c", script], check=True)


def unwrap_baseboard_benchmark_uvs(board_obj):
    """Distortion-free 2K atlas UV layout:
      - Top veneer + top bevel + screw countersinks -> u in [0.025, 0.975], v in [0.340, 0.975] (~7.6 px/mm!)
      - Continuous 4-side plywood perimeter -> u in [0.500, 0.975], v in [0.040, 0.290] (exact Z -> v!)
      - Bottom face -> u in [0.025, 0.465], v in [0.040, 0.290]
    """
    mesh = board_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    z0, z1 = min(zs), max(zs)
    dx = max(x1 - x0, 1e-5)
    dy = max(y1 - y0, 1e-5)
    dz = max(z1 - z0, 1e-5)

    for poly in mesh.polygons:
        nz = poly.normal.z
        if nz > 0.42:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                u = 0.025 + 0.950 * ((co.x - x0) / dx)
                v = 0.340 + 0.635 * ((co.y - y0) / dy)
                uv_layer[li].uv = (u, v)
        elif nz < -0.42:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                u = 0.025 + 0.440 * ((co.x - x0) / dx)
                v = 0.040 + 0.250 * ((co.y - y0) / dy)
                uv_layer[li].uv = (u, v)
        else:
            # Continuous perimeter unwrap cut cleanly at back-center (x=0, y=+82mm -> angle = +pi/2)
            loop_angles = []
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                ang = (math.atan2(co.y, co.x) - math.pi * 0.5) % (2.0 * math.pi)
                loop_angles.append(ang)
            # Unwind within polygon so no face straddles 2*pi -> 0
            a_ref = loop_angles[0]
            for idx, li in enumerate(poly.loop_indices):
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                a = loop_angles[idx]
                if a - a_ref > math.pi:
                    a -= 2.0 * math.pi
                elif a - a_ref < -math.pi:
                    a += 2.0 * math.pi
                u = 0.505 + 0.460 * np.clip(a / (2.0 * math.pi), -0.01, 1.01)
                v = 0.040 + 0.250 * ((co.z - z0) / dz)
                uv_layer[li].uv = (float(u), float(v))


def bake_benchmark_plywood_baseboard(board_obj, hidden_dynamic_objs):
    """Synthesize 2048x2048 natural birch/oak veneer + 9-ply birch plywood edge + Cycles Static AO."""
    print("[Electric Bell Bake] Crafting 2048x2048 Multi-Ply Birch Plywood baseboard + Static Cycles AO...")
    unwrap_baseboard_benchmark_uvs(board_obj)

    for o in hidden_dynamic_objs:
        o.hide_render = True
    static_ao = bake_local_contact_ao(board_obj, size=2048, distance=0.072, margin=12)
    for o in hidden_dynamic_objs:
        o.hide_render = False

    s = 2048
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    uu = xx / s
    vv = yy / s

    # Load real walnut grain micro-detail and re-map smoothly horizontally along X
    wal_img = bpy.data.images.load(os.path.join(bm.SHARED_PBR_DIR, "walnut", "Diffuse.png"), check_existing=True)
    w_sz = wal_img.size[0]
    wal_arr = np.array(wal_img.pixels[:], dtype=np.float32).reshape(wal_img.size[1], w_sz, 4)[:, :, :3]
    wal_lum = 0.299 * wal_arr[:, :, 0] + 0.587 * wal_arr[:, :, 1] + 0.114 * wal_arr[:, :, 2]
    wal_lum = (wal_lum - wal_lum.mean()) / max(wal_lum.std(), 1e-4)

    # Map a single continuous cut of real veneer into the top island.
    tx = np.clip(((uu - 0.025) / 0.950 * (w_sz - 1)).astype(np.int32), 0, w_sz - 1)
    ty = np.clip(((vv - 0.340) / 0.635 * (wal_img.size[1] - 1)).astype(np.int32), 0, wal_img.size[1] - 1)
    real_grain = np.clip(wal_lum[ty, tx], -2.2, 2.2)

    # Multi-scale anisotropic birch/oak fiber, cathedral rings & fine vessel pores
    fiber_long = bm.make_seamless_noise(s, seed=301, aniso_x=5.8, aniso_y=0.25, exponent=1.35)
    cathedral_warp = bm.make_seamless_noise(s, seed=302, aniso_x=3.0, aniso_y=0.55, exponent=1.65)
    pores_fine = bm.make_seamless_noise(s, seed=303, aniso_x=4.8, aniso_y=0.45, exponent=1.25)
    macro_warmth = bm.make_seamless_noise(s, seed=304, aniso_x=1.0, aniso_y=1.0, exponent=1.48)

    ring_coord = vv * 11.5 + (cathedral_warp - 0.5) * 0.8
    latewood = 0.5 + 0.5 * np.sin(ring_coord * 2.0 * math.pi)
    latewood = latewood ** 1.65  # Crisp warm latewood bands, wider pale earlywood

    pore_pit = np.clip((pores_fine - 0.77) / 0.23, 0.0, 1.0)
    wood_tone = np.clip(
        0.52
        + 0.09 * (fiber_long - 0.5)
        - 0.045 * latewood
        + 0.17 * real_grain
        - 0.06 * pore_pit
        + 0.045 * (macro_warmth - 0.5),
        0.12,
        0.95,
    )

    col = np.ones((s, s, 4), dtype=np.float32)
    # Warm natural school-bench birch/oak palette matching reference benchmark photo
    col[:, :, 0] = np.clip(0.64 + (wood_tone - 0.20) * 0.36, 0.40, 0.88)
    col[:, :, 1] = np.clip(0.49 + (wood_tone - 0.20) * 0.34, 0.31, 0.76)
    col[:, :, 2] = np.clip(0.33 + (wood_tone - 0.20) * 0.31, 0.21, 0.63)

    height = (
        fiber_long * 0.13
        - latewood * 0.05
        - pore_pit * 0.20
        + real_grain * 0.095
    ).astype(np.float32)
    rough = np.clip(0.39 + latewood * 0.05 + pore_pit * 0.20 - (fiber_long - 0.5) * 0.04 - real_grain * 0.025, 0.30, 0.66)

    # Dedicated 9-Ply Birch Plywood edge laminations in side perimeter UV strip: u >= 0.49, v <= 0.32
    side_mask = (uu >= 0.49) & (vv <= 0.32)
    tz = np.clip((vv - 0.040) / 0.250, 0.0, 1.0)
    n_plies = 9.0
    ply_f = tz * n_plies
    ply_idx = np.floor(ply_f).astype(np.int32)
    ply_frac = ply_f - np.floor(ply_f)
    is_cross_ply = (ply_idx % 2) == 1

    # Phenolic glue lines at ply boundaries
    glue_dist = np.minimum(ply_frac, 1.0 - ply_frac)
    glue_line = np.clip((0.085 - glue_dist) / 0.085, 0.0, 1.0)

    end_stipple = bm.make_seamless_noise(s, seed=309, aniso_x=0.65, aniso_y=2.0, exponent=1.25)
    long_ply_streak = bm.make_seamless_noise(s, seed=310, aniso_x=6.0, aniso_y=0.35, exponent=1.4)

    ply_r = np.where(is_cross_ply, 0.59 + (end_stipple - 0.5) * 0.13, 0.77 + (long_ply_streak - 0.5) * 0.10)
    ply_g = np.where(is_cross_ply, 0.43 + (end_stipple - 0.5) * 0.11, 0.62 + (long_ply_streak - 0.5) * 0.09)
    ply_b = np.where(is_cross_ply, 0.28 + (end_stipple - 0.5) * 0.08, 0.44 + (long_ply_streak - 0.5) * 0.07)

    # Blend dark phenolic glue line
    ply_r = ply_r * (1.0 - glue_line * 0.52)
    ply_g = ply_g * (1.0 - glue_line * 0.56)
    ply_b = ply_b * (1.0 - glue_line * 0.60)

    col[:, :, 0] = np.where(side_mask, np.clip(ply_r, 0.18, 0.88), col[:, :, 0])
    col[:, :, 1] = np.where(side_mask, np.clip(ply_g, 0.11, 0.74), col[:, :, 1])
    col[:, :, 2] = np.where(side_mask, np.clip(ply_b, 0.07, 0.56), col[:, :, 2])

    ply_h = np.where(is_cross_ply, end_stipple * 0.34, long_ply_streak * 0.20) - glue_line * 0.45
    height = np.where(side_mask, ply_h.astype(np.float32), height)
    rough = np.where(side_mask, np.clip(np.where(is_cross_ply, 0.54, 0.40) + glue_line * 0.12, 0.34, 0.68), rough)

    # Moving components are excluded from the board AO, including the vibrating gong.
    combined_ao = np.clip(0.26 + static_ao * 0.74, 0.26, 1.0)

    # The optical contact darkening belongs in ORM; retain the veneer color
    # independently of the mounted parts so direct and indirect light agree.
    col_img = save_and_pack_rgba("plywood_2k_basecolor", col, "sRGB")
    nrm_img = save_and_pack_rgba("plywood_2k_normal", height_to_normal_rgba(height, strength=1.1), "Non-Color")

    orm = np.ones((s, s, 4), dtype=np.float32)
    orm[:, :, 0] = combined_ao
    orm[:, :, 1] = rough
    orm[:, :, 2] = 0.0
    orm_img = save_and_pack_rgba("plywood_2k_orm", orm, "Non-Color")

    final_mat = bm.make_gltf_pbr_material(
        "walnut_wood", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.65
    )
    board_obj.data.materials.clear()
    board_obj.data.materials.append(final_mat)


def unwrap_cylindrical_coil(coil_obj):
    """Seam-hidden cylindrical UV unwrap (seam at -Z facing baseboard; barrel in v=[0.06, 0.96])."""
    mesh = coil_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    cx = (min(xs) + max(xs)) * 0.5
    cz = (min(zs) + max(zs)) * 0.5
    y0, y1 = min(ys), max(ys)
    dy = max(y1 - y0, 1e-5)

    for poly in mesh.polygons:
        if abs(poly.normal.y) > 0.82:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                uv_layer[li].uv = (0.02 + 0.03 * ((co.x - cx) / 0.012), 0.02 + 0.02 * ((co.z - cz) / 0.012))
        else:
            angs = []
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                # ang = 0 at +Z (top), +-pi at -Z (bottom hidden seam!)
                angs.append(math.atan2(co.x - cx, co.z - cz))
            a0 = angs[0]
            for idx, li in enumerate(poly.loop_indices):
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                a = angs[idx]
                if a - a0 > math.pi:
                    a -= 2.0 * math.pi
                elif a - a0 < -math.pi:
                    a += 2.0 * math.pi
                u = np.clip(a / (2.0 * math.pi) + 0.5, -0.02, 1.02)
                v = 0.06 + 0.90 * ((co.y - y0) / dy)
                uv_layer[li].uv = (float(u), float(v))


def bake_benchmark_copper_coils(coil_left, coil_right, hidden_dynamic_objs):
    """4x supersampled (2048->1024) multi-layer helical enameled copper strand normal + Cycles scene AO."""
    valid = [o for o in (coil_left, coil_right) if o is not None]
    if not valid:
        return
    print("[Electric Bell Bake] Baking 4x supersampled helical enameled copper windings + Cycles AO...")
    for o in valid:
        unwrap_cylindrical_coil(o)

    for o in hidden_dynamic_objs:
        o.hide_render = True
    ao_left = bake_local_contact_ao(valid[0], size=1024, distance=0.048, margin=8)
    for o in hidden_dynamic_objs:
        o.hide_render = False

    # Synthesize 2048x2048 supersampled 44-turn helical round copper wire heightfield
    hi = 2048
    yy, xx = np.mgrid[0:hi, 0:hi].astype(np.float32)
    uu = xx / hi
    vv = np.clip((yy / hi - 0.06) / 0.90, 0.0, 1.0)

    n_turns = 44.0
    # Subtle natural multi-layer winding cross-over wobble & per-turn height variation
    rng = np.random.default_rng(4242)
    turn_jitter = rng.normal(0.0, 0.055, int(n_turns) + 6).astype(np.float32)
    turn_finish = rng.normal(0.0, 0.021, int(n_turns) + 6).astype(np.float32)
    layer_wave = 0.055 * np.sin(uu * 2.0 * math.pi * 2.0 + vv * 11.0) + 0.035 * np.cos(uu * 2.0 * math.pi * 3.0 - vv * 7.0)

    helix_coord = vv * n_turns + uu * 1.0 + layer_wave
    turn_idx = np.clip(np.floor(helix_coord).astype(np.int32), 0, len(turn_jitter) - 1)
    phase = helix_coord - np.floor(helix_coord)

    # Round copper wire cross-section profile (0 at crevice between wires, 1 at wire crown)
    x_rel = (phase - 0.5) * 2.0
    wire_arc = np.sqrt(np.clip(1.0 - x_rel * x_rel * 0.96, 0.0, 1.0))
    wire_height = wire_arc * (1.0 + turn_jitter[turn_idx]) + 0.10 * layer_wave

    # Fine axial wire-drawing striations along u
    wire_draw_grain = bm.make_seamless_noise(hi, seed=405, aniso_x=0.12, aniso_y=5.5, exponent=0.85)
    total_h = (wire_height * 0.85 + (wire_draw_grain - 0.5) * 0.045).astype(np.float32)

    nrm_hi = height_to_normal_rgba(total_h, strength=3.4)
    nrm_1k = downsample_2x(nrm_hi)
    # Re-normalize downsampled normal vectors
    nn = nrm_1k[:, :, :3] * 2.0 - 1.0
    nn /= np.sqrt(np.sum(nn * nn, axis=2, keepdims=True) + 1e-12)
    nrm_1k[:, :, :3] = 0.5 + 0.5 * nn

    crevice_1k = downsample_2x(wire_arc)
    var_1k = bm.make_seamless_noise(1024, seed=406, aniso_x=0.6, aniso_y=1.6, exponent=1.25)
    turn_finish_1k = downsample_2x(turn_finish[turn_idx])

    scene_ao = np.clip(0.38 + ao_left * 0.62, 0.38, 1.0)
    full_ao = np.clip(scene_ao * (0.28 + 0.72 * (crevice_1k ** 0.75)), 0.14, 1.0)

    # Rich polyurethane-enameled reddish-amber copper (dark burnt-amber crevices -> glowing copper crowns)
    crown = np.clip((crevice_1k - 0.15) / 0.85, 0.0, 1.0)
    col = np.ones((1024, 1024, 4), dtype=np.float32)
    col[:, :, 0] = np.clip((0.26 + 0.54 * (crown ** 0.72) + (var_1k - 0.5) * 0.06), 0.10, 0.86)
    col[:, :, 1] = np.clip((0.065 + 0.255 * (crown ** 0.88) + (var_1k - 0.5) * 0.03), 0.02, 0.39)
    col[:, :, 2] = np.clip((0.018 + 0.082 * (crown ** 1.05) + (var_1k - 0.5) * 0.015), 0.008, 0.14)

    orm = np.ones((1024, 1024, 4), dtype=np.float32)
    orm[:, :, 0] = full_ao
    orm[:, :, 1] = np.clip(0.36 - 0.16 * crown + (var_1k - 0.5) * 0.04 + turn_finish_1k, 0.15, 0.45)
    orm[:, :, 2] = np.clip(0.74 + 0.18 * crown, 0.70, 0.93)

    col_img = save_and_pack_rgba("copper_basecolor", col, "sRGB")
    orm_img = save_and_pack_rgba("copper_orm", orm, "Non-Color")
    nrm_img = save_and_pack_rgba("copper_normal", nrm_1k, "Non-Color")

    copper_mat = bm.make_gltf_pbr_material(
        "enameled_copper", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.88
    )
    # Add polyurethane enamel clearcoat for glTF / Cycles
    bsdf = next(n for n in copper_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.62
        bsdf.inputs["Coat Roughness"].default_value = 0.14

    for o in valid:
        o.data.materials.clear()
        o.data.materials.append(copper_mat)


def bake_benchmark_spun_brass_bell(bell_obj, hidden_dynamic_objs):
    """4x supersampled (2048->1024) lathe-spun antique brass bell dome + Cycles cap-nut AO."""
    print("[Electric Bell Bake] Crafting 4x supersampled lathe-spun antique brass bell dome...")
    mesh = bell_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    cx, cy = (min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5
    max_r = max(math.hypot(v.co.x - cx, v.co.y - cy) for v in mesh.vertices) + 1e-5
    min_z = min(v.co.z for v in mesh.vertices)
    max_z = max(v.co.z for v in mesh.vertices)

    for poly in mesh.polygons:
        # Outer and inner shells must occupy separate UV islands. Otherwise
        # the strongly occluded inside can overwrite the visible outer dome.
        radial_dot = poly.normal.x * (poly.center.x - cx) + poly.normal.y * (poly.center.y - cy)
        exterior = radial_dot > 0 or poly.normal.z > 0.02
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            radius = math.hypot(v.x - cx, v.y - cy)
            arc = 0.72 * radius / max_r + 0.28 * (max_z - v.z) / (max_z - min_z)
            if exterior:
                scale = 0.475 * arc / max(radius, 1e-6)
                uv_layer[li].uv = (0.5 + scale * (v.x - cx), 0.5 + scale * (v.y - cy))
            else:
                scale = 0.065 * arc / max(radius, 1e-6)
                uv_layer[li].uv = (0.91 + scale * (v.x - cx), 0.91 + scale * (v.y - cy))

    # Bake real Cycles AO from top stepped washer & hex nut onto bell dome!
    other_dyn = [o for o in hidden_dynamic_objs if o != bell_obj]
    for o in other_dyn:
        o.hide_render = True
    bell_ao = bake_local_contact_ao(bell_obj, size=1024, distance=0.032, margin=8)
    for o in other_dyn:
        o.hide_render = False

    hi = 2048
    yy, xx = np.mgrid[0:hi, 0:hi].astype(np.float32)
    nx = (xx - hi * 0.5) / (hi * 0.475)
    ny = (yy - hi * 0.5) / (hi * 0.475)
    rr = np.sqrt(nx * nx + ny * ny)
    ang = np.arctan2(ny, nx)

    # Finite tool feed: primary turning grooves remain resolved at 1K and
    # smaller finishing passes add microtexture without a noisy heightfield.
    rng = np.random.default_rng(1909)
    feed = rng.uniform(0.76, 1.24, 132).astype(np.float32)
    feed_positions = np.concatenate(([0.0], np.cumsum(feed)))
    feed_positions /= feed_positions[-1]
    phase = np.interp(rr, feed_positions, np.arange(len(feed_positions))).astype(np.float32)
    phase += 0.035 * np.sin(ang * 3.0 + rr * 25.0)
    track = np.exp(-((phase - np.floor(phase) - 0.5) / 0.13) ** 2)
    fine_phase = rr * 213.0 + 0.11 * np.sin(rr * 18.0 + 1.4)
    fine_track = 0.5 + 0.5 * np.sin(fine_phase * 2.0 * math.pi)
    feed_variation = rng.uniform(0.65, 1.35, 136).astype(np.float32)
    track *= feed_variation[np.clip(phase.astype(np.int32), 0, 135)]

    # Segmented circumferential micro-scuffs along the working direction.
    # Individual arcs vary in depth, arc length and radial position.
    scuffs = np.zeros_like(rr, dtype=np.float32)
    for _ in range(46):
        radius = rng.uniform(0.10, 0.97)
        center = rng.uniform(-math.pi, math.pi)
        length = rng.uniform(0.08, 0.72)
        width = rng.uniform(0.0009, 0.0021)
        angular_distance = np.arctan2(np.sin(ang - center), np.cos(ang - center))
        scratch = np.exp(-((rr - radius) / width) ** 2)
        scratch *= np.clip(1.0 - np.abs(angular_distance) / length, 0.0, 1.0)
        scuffs += scratch * rng.uniform(0.25, 0.85)

    # A handful of short handling scratches crossing the turning direction.
    handling = np.zeros_like(rr, dtype=np.float32)
    for _ in range(13):
        radius = rng.uniform(0.22, 0.89)
        center = rng.uniform(-math.pi, math.pi)
        length = rng.uniform(0.012, 0.062)
        angular_distance = np.arctan2(np.sin(ang - center), np.cos(ang - center))
        scratch = np.exp(-((angular_distance - (rr - radius) * 1.2) * radius / 0.0015) ** 2)
        scratch *= np.clip(1.0 - np.abs(rr - radius) / length, 0.0, 1.0)
        handling += scratch * rng.uniform(0.3, 0.75)
    marks = scuffs + handling
    height = (-0.19 * track + 0.055 * fine_track - 0.20 * marks).astype(np.float32)

    nrm_hi = height_to_normal_rgba(height, strength=0.95)
    nrm_1k = downsample_2x(nrm_hi)
    nn = nrm_1k[:, :, :3] * 2.0 - 1.0
    nn /= np.sqrt(np.sum(nn * nn, axis=2, keepdims=True) + 1e-12)
    nrm_1k[:, :, :3] = 0.5 + 0.5 * nn

    track_1k = downsample_2x(track)
    fine_1k = downsample_2x(fine_track)
    marks_1k = downsample_2x(marks)
    rr_1k = downsample_2x(rr)
    nx_1k = downsample_2x(nx)
    ny_1k = downsample_2x(ny)

    # Tarnishing is concentrated at the collar, exposed rim and tool valleys.
    # AO is kept exclusively in the occlusion channel, not multiplied into
    # conductor reflectance or reused as a stain mask.
    collar_ox = np.clip((0.24 - rr_1k) / 0.16, 0.0, 1.0) * 0.34
    rim_ox = np.clip((rr_1k - 0.82) / 0.18, 0.0, 1.0) * 0.18
    strike_burnish = np.exp(-((nx_1k + 0.03) ** 2 + (ny_1k - 0.92) ** 2) / 0.014) * 0.45
    tarnish = np.clip(collar_ox + rim_ox + 0.075 * track_1k + 0.10 * marks_1k - strike_burnish * 0.18, 0.0, 0.48)

    # Clean brass conductor reflectance (sRGB texture, approximately
    # 0.74/0.52/0.19 in scene-linear at the polished areas).
    col = np.ones((1024, 1024, 4), dtype=np.float32)
    col[:, :, 0] = np.clip(0.875 - tarnish * 0.21 - track_1k * 0.024 - marks_1k * 0.035, 0.58, 0.90)
    col[:, :, 1] = np.clip(0.750 - tarnish * 0.22 - track_1k * 0.029 - marks_1k * 0.039, 0.39, 0.77)
    col[:, :, 2] = np.clip(0.465 - tarnish * 0.17 - track_1k * 0.023 - marks_1k * 0.033, 0.21, 0.48)

    # Local polish tracks and oxidized grooves produce distinct specular widths.
    rim_finish = np.clip((rr_1k - 0.72) / 0.23, 0.0, 1.0) ** 1.6
    rgh = np.clip(0.235 + tarnish * 0.13 + track_1k * 0.043 + fine_1k * 0.022
                  + rim_finish * 0.105 + marks_1k * 0.11 - strike_burnish * 0.06, 0.18, 0.49)
    orm = np.ones((1024, 1024, 4), dtype=np.float32)
    orm[:, :, 0] = np.clip(0.44 + bell_ao * 0.56, 0.44, 1.0)
    orm[:, :, 1] = rgh
    orm[:, :, 2] = np.clip(0.98 - tarnish * 0.12, 0.88, 0.98)

    col_img = save_and_pack_rgba("bell_basecolor", col, "sRGB")
    orm_img = save_and_pack_rgba("bell_orm", orm, "Non-Color")
    nrm_img = save_and_pack_rgba("bell_normal", nrm_1k, "Non-Color")

    mat = bm.make_gltf_pbr_material(
        "polished_brass", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.72
    )
    bell_obj.data.materials.clear()
    bell_obj.data.materials.append(mat)


def unwrap_milled_faces(obj):
    """Project planar milling along each rectangular face's machine axes."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        axis = max(range(3), key=lambda i: abs(poly.normal[i]))
        # Keep tool strokes along the longer horizontal machine axis.
        u_axis, v_axis = ((1, 2), (0, 2), (0, 1))[axis]
        for loop_index in poly.loop_indices:
            co = mesh.vertices[mesh.loops[loop_index].vertex_index].co
            uv[loop_index].uv = (co[u_axis] / 0.014, co[v_axis] / 0.014)


def unwrap_cell_end_faces(obj):
    """Center circular machining around the two real cell axes in CAD space."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    x_centers = (-0.1008, -0.0872)
    z_center = 0.0248
    for poly in mesh.polygons:
        for loop_index in poly.loop_indices:
            co = obj.matrix_world @ mesh.vertices[mesh.loops[loop_index].vertex_index].co
            cx = min(x_centers, key=lambda x: abs(co.x - x))
            uv[loop_index].uv = (0.5 + (co.x - cx) / 0.0124, 0.5 + (co.z - z_center) / 0.0124)


def assign_benchmark_material_library():
    """Create distinct, physically grounded PBR materials for each alloy & polymer (no shared cloud mud!)."""
    print("[Electric Bell Bake] Generating distinct material-specific PBR textures...")
    s = 512

    # 1. Isotropic sand-cast / shot-blasted dark iron (for U-shaped electromagnet core)
    cast_pit_a = bm.make_seamless_noise(s, seed=511, aniso_x=1.0, aniso_y=1.0, exponent=0.62)
    cast_pit_b = bm.make_seamless_noise(s, seed=512, aniso_x=1.0, aniso_y=1.0, exponent=1.05)
    cast_macro = bm.make_seamless_noise(s, seed=513, aniso_x=1.0, aniso_y=1.0, exponent=1.35)
    cast_h = (cast_pit_a * 0.62 + cast_pit_b * 0.38 - np.clip((0.28 - cast_pit_a) * 1.4, 0.0, 0.35)).astype(np.float32)
    nrm_cast = save_and_pack_rgba("eb_cast_iron_nrm", height_to_normal_rgba(cast_h, strength=1.55), "Non-Color")

    col_cast = np.ones((s, s, 4), dtype=np.float32)
    cast_v = 0.29 + (cast_macro - 0.5) * 0.07 + (cast_pit_a - 0.5) * 0.065
    col_cast[:, :, 0] = np.clip(cast_v * 0.98, 0.14, 0.38)
    col_cast[:, :, 1] = np.clip(cast_v * 1.00, 0.15, 0.39)
    col_cast[:, :, 2] = np.clip(cast_v * 1.05, 0.16, 0.41)
    img_col_cast = save_and_pack_rgba("eb_cast_iron_col", col_cast, "sRGB")

    orm_cast = np.ones((s, s, 4), dtype=np.float32)
    orm_cast[:, :, 0] = np.clip(0.82 + cast_pit_a * 0.18, 0.78, 1.0)
    orm_cast[:, :, 1] = np.clip(0.45 + (1.0 - cast_pit_a) * 0.14 + (cast_macro - 0.5) * 0.06, 0.36, 0.62)
    orm_cast[:, :, 2] = 0.87
    img_orm_cast = save_and_pack_rgba("eb_cast_iron_orm", orm_cast, "Non-Color")

    # 2. Directional surface-ground dark steel (for rectangular armature bar)
    grind_fine = bm.make_seamless_noise(s, seed=521, aniso_x=0.16, aniso_y=5.2, exponent=0.88)
    grind_med = bm.make_seamless_noise(s, seed=522, aniso_x=0.35, aniso_y=2.8, exponent=1.12)
    nrm_ground = save_and_pack_rgba("eb_ground_steel_nrm", height_to_normal_rgba(grind_fine * 0.72 + grind_med * 0.28, strength=0.85), "Non-Color")

    col_arm = np.ones((s, s, 4), dtype=np.float32)
    arm_v = 0.27 + (grind_fine - 0.5) * 0.045 + (grind_med - 0.5) * 0.035
    col_arm[:, :, 0] = np.clip(arm_v * 0.96, 0.18, 0.38)
    col_arm[:, :, 1] = np.clip(arm_v * 1.00, 0.19, 0.40)
    col_arm[:, :, 2] = np.clip(arm_v * 1.07, 0.21, 0.43)
    img_col_arm = save_and_pack_rgba("eb_armature_col", col_arm, "sRGB")

    orm_arm = np.ones((s, s, 4), dtype=np.float32)
    orm_arm[:, :, 1] = np.clip(0.31 + (1.0 - grind_fine) * 0.09, 0.24, 0.42)
    orm_arm[:, :, 2] = 0.89
    img_orm_arm = save_and_pack_rgba("eb_armature_orm", orm_arm, "Non-Color")

    # 3. Raw tumbled/milled lighter grey steel (for left spring mounting block)
    tumble = bm.make_seamless_noise(s, seed=531, aniso_x=0.85, aniso_y=1.25, exponent=0.84)
    col_blk = np.ones((s, s, 4), dtype=np.float32)
    blk_v = 0.52 + (tumble - 0.5) * 0.07 + (grind_med - 0.5) * 0.04
    col_blk[:, :, 0] = np.clip(blk_v * 0.98, 0.38, 0.64)
    col_blk[:, :, 1] = np.clip(blk_v * 1.00, 0.39, 0.66)
    col_blk[:, :, 2] = np.clip(blk_v * 1.04, 0.41, 0.68)
    img_col_blk = save_and_pack_rgba("eb_mount_steel_col", col_blk, "sRGB")

    orm_blk = np.ones((s, s, 4), dtype=np.float32)
    orm_blk[:, :, 1] = np.clip(0.36 + (1.0 - tumble) * 0.12, 0.28, 0.50)
    orm_blk[:, :, 2] = 0.88
    img_orm_blk = save_and_pack_rgba("eb_mount_steel_orm", orm_blk, "Non-Color")

    # 4. Black-oxide & blued spring steel (for U-core clamp strap & spring leaf)
    col_ox = np.ones((s, s, 4), dtype=np.float32)
    ox_v = 0.16 + (grind_fine - 0.5) * 0.025 + (tumble - 0.5) * 0.025
    col_ox[:, :, 0] = np.clip(ox_v * 0.96, 0.10, 0.24)
    col_ox[:, :, 1] = np.clip(ox_v * 1.00, 0.11, 0.25)
    col_ox[:, :, 2] = np.clip(ox_v * 1.08, 0.12, 0.27)
    img_col_ox = save_and_pack_rgba("eb_black_oxide_col", col_ox, "sRGB")

    orm_ox = np.ones((s, s, 4), dtype=np.float32)
    orm_ox[:, :, 1] = np.clip(0.35 + (1.0 - grind_fine) * 0.08, 0.28, 0.45)
    orm_ox[:, :, 2] = 0.78
    img_orm_ox = save_and_pack_rgba("eb_black_oxide_orm", orm_ox, "Non-Color")

    # 5. Turned & Milled C36000 Instrument Brass (clean directional finish, zero mud clouds!)
    lathe_brass = bm.make_seamless_noise(s, seed=541, aniso_x=0.20, aniso_y=4.5, exponent=0.92)
    brass_soft = bm.make_seamless_noise(s, seed=542, aniso_x=1.0, aniso_y=1.0, exponent=1.40)
    # Fine directional tool paths, with interrupted longer wiping scratches.
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    tool_feed = 0.5 + 0.5 * np.sin(xx * (2.0 * math.pi / 5.7) + 0.09 * np.sin(yy * 0.021))
    scratch_height = np.zeros((s, s), dtype=np.float32)
    rng = np.random.default_rng(541)
    for _ in range(38):
        sx, sy = rng.uniform(0, s, 2)
        dy = np.minimum(np.abs(yy - sy), s - np.abs(yy - sy))
        dx = np.minimum(np.abs(xx - sx), s - np.abs(xx - sx))
        scratch_height += np.exp(-(dx / rng.uniform(0.6, 1.1)) ** 2) * np.clip(1 - dy / rng.uniform(16, 82), 0, 1) * rng.uniform(0.10, 0.40)
    brass_height = lathe_brass * 0.45 + brass_soft * 0.08 - tool_feed * 0.12 - scratch_height * 0.23
    nrm_brass = save_and_pack_rgba("eb_turned_brass_nrm", height_to_normal_rgba(brass_height, strength=0.95), "Non-Color")

    col_br = np.ones((s, s, 4), dtype=np.float32)
    br_pat = (brass_soft - 0.5) * 0.045 + (lathe_brass - 0.5) * 0.035 - tool_feed * 0.022 - scratch_height * 0.055
    col_br[:, :, 0] = np.clip(0.79 + br_pat, 0.66, 0.88)
    col_br[:, :, 1] = np.clip(0.62 + br_pat * 0.85, 0.49, 0.72)
    col_br[:, :, 2] = np.clip(0.28 + br_pat * 0.45, 0.19, 0.36)
    img_col_br = save_and_pack_rgba("eb_turned_brass_col", col_br, "sRGB")

    orm_br = np.ones((s, s, 4), dtype=np.float32)
    orm_br[:, :, 1] = np.clip(0.26 + (1.0 - lathe_brass) * 0.07 + tool_feed * 0.035 + scratch_height * 0.08, 0.20, 0.42)
    orm_br[:, :, 2] = 0.93
    img_orm_br = save_and_pack_rgba("eb_turned_brass_orm", orm_br, "Non-Color")

    # 6. Bright Nickel-Plated Steel & Mirror-Satin Chrome
    orm_nickel = np.ones((s, s, 4), dtype=np.float32)
    orm_nickel[:, :, 1] = np.clip(0.21 + (1.0 - lathe_brass) * 0.085 + scratch_height * 0.08, 0.17, 0.36)
    orm_nickel[:, :, 2] = 0.94
    img_orm_nickel = save_and_pack_rgba("eb_nickel_orm", orm_nickel, "Non-Color")

    orm_chrome = np.ones((s, s, 4), dtype=np.float32)
    orm_chrome[:, :, 1] = np.clip(0.12 + (1.0 - lathe_brass) * 0.05, 0.09, 0.18)
    orm_chrome[:, :, 2] = 0.96
    img_orm_chrome = save_and_pack_rgba("eb_chrome_orm", orm_chrome, "Non-Color")

    # Stamped dry-cell end discs have a circular die/brushed finish, distinct
    # from the helically formed nickel spring and the polished hammer.
    cap_radius = np.hypot((xx + 0.5) / s - 0.5, (yy + 0.5) / s - 0.5)
    cap_rings = 0.14 * np.sin(cap_radius * 2.0 * math.pi * 98) + 0.05 * np.sin(cap_radius * 2.0 * math.pi * 192)
    cap_normal = save_and_pack_rgba("eb_cell_end_nrm", height_to_normal_rgba(cap_rings, strength=0.70), "Non-Color")

    # 7. Molded Phenolic Bakelite & Extruded Flexible PVC Wire Insulation
    mold_micro = bm.make_seamless_noise(s, seed=551, aniso_x=1.0, aniso_y=1.0, exponent=0.75)
    pvc_extrude = bm.make_seamless_noise(s, seed=552, aniso_x=0.22, aniso_y=4.2, exponent=0.95)
    nrm_mold = save_and_pack_rgba("eb_phenolic_nrm", height_to_normal_rgba(mold_micro, strength=0.35), "Non-Color")
    nrm_pvc = save_and_pack_rgba("eb_pvc_wire_nrm", height_to_normal_rgba(pvc_extrude * 0.7 + mold_micro * 0.3, strength=0.32), "Non-Color")

    orm_phenolic = np.ones((s, s, 4), dtype=np.float32)
    orm_phenolic[:, :, 1] = np.clip(0.37 + (mold_micro - 0.5) * 0.13, 0.28, 0.48)
    orm_phenolic[:, :, 2] = 0.0
    img_orm_phenolic = save_and_pack_rgba("eb_phenolic_orm", orm_phenolic, "Non-Color")

    orm_pvc = np.ones((s, s, 4), dtype=np.float32)
    orm_pvc[:, :, 1] = np.clip(0.29 + (pvc_extrude - 0.5) * 0.075, 0.23, 0.37)
    orm_pvc[:, :, 2] = 0.0
    img_orm_pvc = save_and_pack_rgba("eb_pvc_orm", orm_pvc, "Non-Color")

    orm_rubber = np.ones((s, s, 4), dtype=np.float32)
    orm_rubber[:, :, 1] = np.clip(0.82 + (mold_micro - 0.5) * 0.10, 0.74, 0.92)
    orm_rubber[:, :, 2] = 0.0
    img_orm_rubber = save_and_pack_rgba("eb_rubber_orm", orm_rubber, "Non-Color")

    # Note: BaseColor scalar tuples in Blender Principled BSDF are Scene Linear!
    library = {
        "cast_iron_core": bm.make_gltf_pbr_material("cast_iron_core", base_img=img_col_cast, orm_img=img_orm_cast, normal_img=nrm_cast, normal_strength=0.55, uv_scale=(3.2, 3.2)),
        "soft_iron": bm.make_gltf_pbr_material("soft_iron", base_img=img_col_arm, orm_img=img_orm_arm, normal_img=nrm_ground, normal_strength=0.32, uv_scale=(2.4, 2.4)),
        "cast_steel_block": bm.make_gltf_pbr_material("cast_steel_block", base_img=img_col_blk, orm_img=img_orm_blk, normal_img=nrm_cast, normal_strength=0.28, uv_scale=(2.6, 2.6)),
        "black_oxide_steel": bm.make_gltf_pbr_material("black_oxide_steel", base_img=img_col_ox, orm_img=img_orm_ox, normal_img=nrm_ground, normal_strength=0.26, uv_scale=(2.5, 2.5)),
        "blued_spring_steel": bm.make_gltf_pbr_material("blued_spring_steel", base_img=img_col_ox, orm_img=img_orm_ox, normal_img=nrm_ground, normal_strength=0.22, uv_scale=(2.5, 2.5)),
        "nickel_steel": bm.make_gltf_pbr_material("nickel_steel", base_color=srgb_tuple_to_lin((0.80, 0.82, 0.85)), orm_img=img_orm_nickel, normal_img=nrm_brass, normal_strength=0.14, uv_scale=(2.5, 2.5)),
        "stamped_nickel": bm.make_gltf_pbr_material("stamped_nickel", base_color=srgb_tuple_to_lin((0.78, 0.80, 0.82)), orm_img=img_orm_nickel, normal_img=cap_normal, normal_strength=0.37),
        "milled_brass": bm.make_gltf_pbr_material("milled_brass", base_img=img_col_br, orm_img=img_orm_br, normal_img=nrm_ground, normal_strength=0.45),
        "machined_steel": bm.make_gltf_pbr_material("machined_steel", base_color=srgb_tuple_to_lin((0.66, 0.69, 0.73)), orm_img=img_orm_nickel, normal_img=nrm_ground, normal_strength=0.20, uv_scale=(2.0, 2.0)),
        "polished_chrome": bm.make_gltf_pbr_material("polished_chrome", base_color=srgb_tuple_to_lin((0.86, 0.88, 0.90)), orm_img=img_orm_chrome, normal_img=nrm_brass, normal_strength=0.08, uv_scale=(2.0, 2.0)),
        "silver_contact": bm.make_gltf_pbr_material("silver_contact", base_color=srgb_tuple_to_lin((0.89, 0.90, 0.92)), orm_img=img_orm_chrome, normal_img=None),
        "machined_brass": bm.make_gltf_pbr_material("machined_brass", base_img=img_col_br, orm_img=img_orm_br, normal_img=nrm_brass, normal_strength=0.43, uv_scale=(2.5, 2.5)),
        "knurled_brass": bm.make_gltf_pbr_material("knurled_brass", base_img=img_col_br, orm_img=img_orm_br, normal_img=nrm_brass, normal_strength=0.40, uv_scale=(3.0, 3.0)),
        "phosphor_bronze": bm.make_gltf_pbr_material("phosphor_bronze", base_color=srgb_tuple_to_lin((0.76, 0.56, 0.26)), orm_img=img_orm_br, normal_img=nrm_brass, normal_strength=0.20, uv_scale=(2.5, 2.5)),
        "real_coil_jumper": bm.make_gltf_pbr_material("real_coil_jumper", base_color=srgb_tuple_to_lin((0.77, 0.39, 0.16)), metallic=0.91, roughness=0.20),
        "schematic_copper": bm.make_gltf_pbr_material("schematic_copper", base_color=srgb_tuple_to_lin((0.82, 0.44, 0.19)), metallic=0.88, roughness=0.26),
        "bakelite_black": bm.make_gltf_pbr_material("bakelite_black", base_color=srgb_tuple_to_lin((0.125, 0.128, 0.138)), orm_img=img_orm_phenolic, normal_img=nrm_mold, normal_strength=0.28, uv_scale=(3.0, 3.0)),
        "crimson_bakelite": bm.make_gltf_pbr_material("crimson_bakelite", base_color=srgb_tuple_to_lin((0.63, 0.085, 0.085)), orm_img=img_orm_phenolic, normal_img=nrm_mold, normal_strength=0.26, uv_scale=(3.0, 3.0)),
        "matte_rubber": bm.make_gltf_pbr_material("matte_rubber", base_color=srgb_tuple_to_lin((0.11, 0.11, 0.12)), orm_img=img_orm_rubber, normal_img=nrm_mold, normal_strength=0.24, uv_scale=(2.5, 2.5)),
        "porcelain_ceramic": bm.make_gltf_pbr_material("porcelain_ceramic", base_color=srgb_tuple_to_lin((0.84, 0.81, 0.74)), metallic=0.0, roughness=0.30),
        "wire_insulation_red": bm.make_gltf_pbr_material("wire_insulation_red", base_color=srgb_tuple_to_lin((0.66, 0.095, 0.090)), orm_img=img_orm_pvc, normal_img=nrm_pvc, normal_strength=0.16, uv_scale=(5.0, 2.0)),
        "wire_insulation_black": bm.make_gltf_pbr_material("wire_insulation_black", base_color=srgb_tuple_to_lin((0.135, 0.140, 0.152)), orm_img=img_orm_pvc, normal_img=nrm_pvc, normal_strength=0.16, uv_scale=(5.0, 2.0)),
        "schematic_wire": bm.make_gltf_pbr_material("schematic_wire", base_color=srgb_tuple_to_lin((0.22, 0.26, 0.33)), metallic=0.12, roughness=0.42),
        "pole_blue": bm.make_gltf_pbr_material("pole_blue", base_color=srgb_tuple_to_lin((0.16, 0.42, 0.86)), metallic=0.12, roughness=0.36),
        "pole_red": bm.make_gltf_pbr_material("pole_red", base_color=srgb_tuple_to_lin((0.84, 0.18, 0.18)), metallic=0.12, roughness=0.36),
    }

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for i, slot in enumerate(obj.data.materials):
            if slot is None:
                continue
            key = slot.name.split(".")[0]
            if obj.name.startswith("contact_bridge") and key == "machined_brass":
                key = "milled_brass"
                unwrap_milled_faces(obj)
            elif obj.name.startswith("battery_cells_metal_ends") and key == "nickel_steel":
                key = "stamped_nickel"
                unwrap_cell_end_faces(obj)
            if key in library:
                if not obj.data.uv_layers:
                    bm.smart_unwrap_mesh(obj, angle_deg=64.0, margin=0.016)
                obj.data.materials[i] = library[key]


def apply_etched_nameplate(plate_obj):
    mesh = plate_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            uv_layer[li].uv = ((v.x - x0) / max(x1 - x0, 1e-5), (v.y - y0) / max(y1 - y0, 1e-5))
    col_img = bm.load_packed_image(os.path.join(TEX_DIR, "nameplate_col.png"), "sRGB")
    orm_img = bm.load_packed_image(os.path.join(TEX_DIR, "nameplate_orm.png"), "Non-Color")
    nrm_img = bm.load_packed_image(os.path.join(TEX_DIR, "nameplate_nrm.png"), "Non-Color")
    plate_obj.data.materials.clear()
    plate_obj.data.materials.append(
        bm.make_gltf_pbr_material("engraved_brass", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.20)
    )


def apply_upright_battery_sleeves(cell1_obj, cell2_obj):
    """Map upright R20 battery jackets preserving reversed-series polarity:
       - cell1 (Left):  (+) copper band at front (-Y -> v=0 -> bottom of battery_left_col.png), text upright!
       - cell2 (Right): (+) copper band at back  (+Y -> v=1 -> top of battery_right_col.png),   text upright!
    """
    for obj, prefix in ((cell1_obj, "battery_left"), (cell2_obj, "battery_right")):
        if not obj:
            continue
        col_img = bm.load_packed_image(os.path.join(TEX_DIR, f"{prefix}_col.png"), "sRGB")
        orm_img = bm.load_packed_image(os.path.join(TEX_DIR, f"{prefix}_orm.png"), "Non-Color")
        mat = bm.make_gltf_pbr_material(f"{prefix}_mat", base_img=col_img, orm_img=orm_img)

        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active.data
        xs = [v.co.x for v in mesh.vertices]
        ys = [v.co.y for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        cx, cz = (min(xs) + max(xs)) * 0.5, (min(zs) + max(zs)) * 0.5
        y0, y1 = min(ys), max(ys)
        dy = max(y1 - y0, 1e-5)

        for poly in mesh.polygons:
            if abs(poly.normal.y) > 0.85:
                for li in poly.loop_indices:
                    uv_layer[li].uv = (0.04, 0.50)
            else:
                angs = []
                for li in poly.loop_indices:
                    co = mesh.vertices[mesh.loops[li].vertex_index].co
                    angs.append(math.atan2(co.x - cx, co.z - cz))
                a0 = angs[0]
                for idx, li in enumerate(poly.loop_indices):
                    co = mesh.vertices[mesh.loops[li].vertex_index].co
                    a = angs[idx]
                    if a - a0 > math.pi:
                        a -= 2.0 * math.pi
                    elif a - a0 < -math.pi:
                        a += 2.0 * math.pi
                    u = np.clip(a / (2.0 * math.pi) + 0.5, -0.02, 1.02)
                    v = (co.y - y0) / dy
                    uv_layer[li].uv = (float(u), float(v))

        obj.data.materials.clear()
        obj.data.materials.append(mat)


def main():
    generate_benchmark_labels()
    enable_cycles_gpu_if_available(samples=48)
    bm.import_sculta_glb(SCULTA_GLB)

    dynamic_objs = []
    for pref in (
        "moving_armature",
        "switch_lever",
        "bell_gong",
        "contact_screw",
        "contact_locknut",
        "schematic_only",
        "schematic_coils",
    ):
        dynamic_objs.extend(bm.get_objects_under_ancestor(pref))

    assign_benchmark_material_library()

    board_obj = bm.find_mesh_by_prefix("base_board")
    if board_obj:
        bake_benchmark_plywood_baseboard(board_obj, dynamic_objs)

    bake_benchmark_copper_coils(
        bm.find_mesh_by_prefix("coil_bobbin_left"),
        bm.find_mesh_by_prefix("coil_bobbin_right"),
        dynamic_objs,
    )

    bell_obj = bm.find_mesh_by_prefix("bell_dome")
    if bell_obj:
        bake_benchmark_spun_brass_bell(bell_obj, dynamic_objs)

    plate_obj = bm.find_mesh_by_prefix("nameplate")
    if plate_obj:
        apply_etched_nameplate(plate_obj)

    apply_upright_battery_sleeves(
        bm.find_mesh_by_prefix("battery_cell_left_body"),
        bm.find_mesh_by_prefix("battery_cell_right_body"),
    )

    shots = [
        ("01-hero-product.png",       ( 0.012, -0.258, 0.236), ( 0.000, -0.004, 0.016), 48),
        ("02-macro-battery.png",      (-0.056, -0.132, 0.098), (-0.096, -0.034, 0.022), 54),
        ("03-macro-coils-jumper.png", ( 0.032, -0.112, 0.096), (-0.004, -0.018, 0.026), 56),
        ("04-macro-contact.png",      ( 0.056,  0.002, 0.068), ( 0.014,  0.038, 0.027), 62),
        ("05-macro-switch-wire.png",  (-0.052, -0.068, 0.082), (-0.094,  0.022, 0.025), 54),
        ("06-macro-bell-plate.png",   ( 0.118, -0.145, 0.100), ( 0.078, -0.038, 0.025), 54),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR)
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Electric Bell] Benchmark Blender bake complete.")


if __name__ == "__main__":
    main()
