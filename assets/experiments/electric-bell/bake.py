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
    clamp strap, turned C36000 brass, etched brass nameplate with the experiment title,
    reversed-series metal-jacket R20 dry cells, phenolic bakelite & flexible PVC
"""

import math
import os
import sys
import bpy
import numpy as np

EXP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(EXP_DIR, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "assets", "shared"))

import blender_materials as bm
import instrument_materials as im

BUILD_DIR = os.path.join(EXP_DIR, "build")
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "electric-bell-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "electric-bell-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "electric-bell-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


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
    bell_ao = im.bake_local_contact_ao(bell_obj, size=1024, distance=0.032, margin=8)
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

    nrm_hi = im.height_to_normal_rgba(height, strength=0.95)
    nrm_1k = im.downsample_2x(nrm_hi)
    nn = nrm_1k[:, :, :3] * 2.0 - 1.0
    nn /= np.sqrt(np.sum(nn * nn, axis=2, keepdims=True) + 1e-12)
    nrm_1k[:, :, :3] = 0.5 + 0.5 * nn

    track_1k = im.downsample_2x(track)
    fine_1k = im.downsample_2x(fine_track)
    marks_1k = im.downsample_2x(marks)
    rr_1k = im.downsample_2x(rr)
    nx_1k = im.downsample_2x(nx)
    ny_1k = im.downsample_2x(ny)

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

    col_img = im.save_and_pack_rgba(TEX_DIR, "bell_basecolor", col, "sRGB")
    orm_img = im.save_and_pack_rgba(TEX_DIR, "bell_orm", orm, "Non-Color")
    nrm_img = im.save_and_pack_rgba(TEX_DIR, "bell_normal", nrm_1k, "Non-Color")

    mat = bm.make_gltf_pbr_material(
        "polished_brass", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.72
    )
    bell_obj.data.materials.clear()
    bell_obj.data.materials.append(mat)


def main():
    dynamic_objs = im.prepare_instrument(
        SCULTA_GLB, TEX_DIR, os.path.basename(EXP_DIR),
        ("moving_armature", "switch_lever", "bell_gong", "contact_screw", "contact_locknut"),
    )
    im.bake_benchmark_copper_coils(
        [bm.find_mesh_by_prefix("coil_bobbin_left"), bm.find_mesh_by_prefix("coil_bobbin_right")],
        dynamic_objs, TEX_DIR,
    )
    bake_benchmark_spun_brass_bell(bm.find_mesh_by_prefix("bell_dome"), dynamic_objs)

    shots = [
        ("01-hero-product.png",       ( 0.012, -0.258, 0.236), ( 0.000, -0.004, 0.016), 48),
        ("02-macro-battery.png",      (-0.056, -0.132, 0.098), (-0.096, -0.034, 0.022), 54),
        ("03-macro-coils-jumper.png", ( 0.032, -0.112, 0.096), (-0.004, -0.018, 0.026), 56),
        ("04-macro-contact.png",      ( 0.056,  0.002, 0.068), ( 0.014,  0.038, 0.027), 62),
        ("05-macro-switch-wire.png",  (-0.052, -0.068, 0.082), (-0.094,  0.022, 0.025), 54),
        ("06-macro-bell-plate.png",   ( 0.118, -0.145, 0.100), ( 0.078, -0.038, 0.025), 54),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR, hide_prefixes=("schem",))
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Electric Bell] Benchmark Blender bake complete.")


if __name__ == "__main__":
    main()
