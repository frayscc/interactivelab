"""
Electric Bell Experiment — Blender Headless Bake Script
=======================================================
Uses InteractiveLab's shared AAA weathered PBR & light-wood Cycles baking library
(`assets/shared/blender_materials.py` & `assets/shared/label_utils.py`).
"""

import math
import os
import subprocess
import sys
import numpy as np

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


def generate_experiment_labels():
    """Run pure-Pillow generator via system Python (Blender's bundled Python omits Pillow)."""
    code = (
        f"import sys; sys.path.insert(0, {os.path.join(ROOT, 'assets', 'shared')!r}); "
        f"import label_utils as lu; "
        f"lu.generate_brass_nameplate('直流电铃演示仪', '额定电压：DC 3V (1.5V×2 串联)', '初中物理电磁学教学实验器材', "
        f"{os.path.join(TEX_DIR, 'nameplate_col.png')!r}, {os.path.join(TEX_DIR, 'nameplate_orm.png')!r}); "
        f"lu.generate_battery_sleeve({os.path.join(TEX_DIR, 'battery_col.png')!r}, {os.path.join(TEX_DIR, 'battery_orm.png')!r})"
    )
    subprocess.run(["python3", "-c", code], check=True)


def apply_aged_spun_brass_bell(bell_obj):
    """Patinated heirloom spun-brass bell dome with striker impact wear near rim."""
    mesh = bell_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    cx, cy = (min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5
    max_r = max(math.hypot(v.co.x - cx, v.co.y - cy) for v in mesh.vertices) + 1e-5

    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            uv_layer[li].uv = (0.5 + 0.48 * ((v.x - cx) / max_r), 0.5 + 0.48 * ((v.y - cy) / max_r))

    s = 1024
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    nx = (xx - s * 0.5) / (s * 0.5)
    ny = (yy - s * 0.5) / (s * 0.5)
    rr = np.sqrt(nx * nx + ny * ny)
    ang = np.arctan2(ny, nx)

    rng = np.random.default_rng(909)
    ring_1d = rng.normal(0.0, 1.0, 256).astype(np.float32)
    ring_1d = np.convolve(ring_1d, np.array([0.15, 0.22, 0.26, 0.22, 0.15], dtype=np.float32), mode="same")
    spun = ring_1d[np.clip((rr * 240.0).astype(np.int32), 0, 255)]

    patina_macro = bm.make_seamless_noise(s, seed=910, exponent=1.35)
    patina_micro = bm.make_seamless_noise(s, seed=911, exponent=0.90)
    crevice_tarnish = np.clip((0.24 - rr) / 0.18, 0.0, 1.0) * 0.42
    rim_patina = np.clip((rr - 0.76) / 0.24, 0.0, 1.0) * 0.28
    strike_wear = np.exp(-((nx + 0.03) ** 2 + (ny - 0.90) ** 2) / 0.018) * 0.55
    tarnish = np.clip((patina_macro - 0.42) * 0.55 + crevice_tarnish + rim_patina - strike_wear * 0.35, 0.0, 0.65)

    col = np.ones((s, s, 4), dtype=np.float32)
    col[:, :, 0] = np.clip(0.84 - tarnish * 0.26 + spun * 0.022 + (patina_micro - 0.5) * 0.04 + strike_wear * 0.10, 0.52, 0.94)
    col[:, :, 1] = np.clip(0.64 - tarnish * 0.24 + spun * 0.018 + (patina_micro - 0.5) * 0.035 + strike_wear * 0.09, 0.36, 0.76)
    col[:, :, 2] = np.clip(0.24 - tarnish * 0.11 + spun * 0.010 + (patina_micro - 0.5) * 0.02 + strike_wear * 0.05, 0.11, 0.34)
    col_img = bm.create_image("bell_basecolor", s, "sRGB")
    col_img.pixels.foreach_set(col.ravel())
    bm.save_image(col_img, TEX_DIR, "bell_basecolor.png")
    col_img.pack()

    rgh = np.clip(0.25 + tarnish * 0.26 + spun * 0.025 + (patina_micro - 0.5) * 0.08 - strike_wear * 0.09, 0.16, 0.48)
    orm = np.ones((s, s, 4), dtype=np.float32)
    orm[:, :, 0] = np.clip(1.0 - crevice_tarnish * 0.45, 0.75, 1.0)
    orm[:, :, 1] = rgh
    orm[:, :, 2] = np.clip(0.92 - tarnish * 0.18, 0.74, 0.94)
    orm_img = bm.create_image("bell_orm", s, "Non-Color")
    orm_img.pixels.foreach_set(orm.ravel())
    bm.save_image(orm_img, TEX_DIR, "bell_orm.png")
    orm_img.pack()

    nrm_img = bm.make_normal_from_height("bell_normal", spun * 0.24 + (patina_micro - 0.5) * 0.32 + 0.03 * np.sin(ang * 4.0), TEX_DIR, strength=0.18)
    mat = bm.make_gltf_pbr_material("polished_brass", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.40)
    bell_obj.data.materials.clear()
    bell_obj.data.materials.append(mat)


def apply_nameplate(plate_obj):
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
    plate_obj.data.materials.clear()
    plate_obj.data.materials.append(bm.make_gltf_pbr_material("engraved_brass", base_img=col_img, orm_img=orm_img))


def apply_battery_sleeves(cell1_obj, cell2_obj):
    col_img = bm.load_packed_image(os.path.join(TEX_DIR, "battery_col.png"), "sRGB")
    orm_img = bm.load_packed_image(os.path.join(TEX_DIR, "battery_orm.png"), "Non-Color")
    mat = bm.make_gltf_pbr_material("battery_label", base_img=col_img, orm_img=orm_img)
    for obj, reverse_v in ((cell1_obj, False), (cell2_obj, True)):
        if not obj:
            continue
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active.data
        xs = [v.co.x for v in mesh.vertices]
        ys = [v.co.y for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        cx, cz, y0, y1 = (min(xs) + max(xs)) * 0.5, (min(zs) + max(zs)) * 0.5, min(ys), max(ys)
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                ang = math.atan2(v.x - cx if not reverse_v else -(v.x - cx), v.z - cz)
                vv_raw = (v.y - y0) / max(y1 - y0, 1e-5)
                uv_layer[li].uv = (ang / (2.0 * math.pi) + 0.5, (1.0 - vv_raw) if reverse_v else vv_raw)
        obj.data.materials.clear()
        obj.data.materials.append(mat)


def main():
    generate_experiment_labels()
    bm.reset_cycles_scene(samples=24)
    bm.import_sculta_glb(SCULTA_GLB)

    dynamic_objs = []
    for pref in ("moving_armature", "switch_lever", "bell_gong", "contact_screw", "contact_locknut", "schematic_only", "schematic_coils"):
        dynamic_objs.extend(bm.get_objects_under_ancestor(pref))

    patina_cloud, nrm_brushed = bm.assign_aaa_weathered_pbr_library(TEX_DIR)

    board_obj = bm.find_mesh_by_prefix("base_board")
    if board_obj:
        bm.bake_light_wood_baseboard(board_obj, dynamic_objs, TEX_DIR)

    bm.bake_aged_copper_coils(
        [bm.find_mesh_by_prefix("coil_bobbin_left"), bm.find_mesh_by_prefix("coil_bobbin_right")],
        patina_cloud,
        nrm_brushed,
        TEX_DIR,
    )

    bell_obj = bm.find_mesh_by_prefix("bell_dome")
    if bell_obj:
        apply_aged_spun_brass_bell(bell_obj)

    plate_obj = bm.find_mesh_by_prefix("nameplate")
    if plate_obj:
        apply_nameplate(plate_obj)

    apply_battery_sleeves(
        bm.find_mesh_by_prefix("battery_cell_left_body"),
        bm.find_mesh_by_prefix("battery_cell_right_body"),
    )

    shots = [
        ("01-hero-product.png",       (0.032, -0.252, 0.218), ( 0.000,  0.002, 0.018), 50),
        ("02-macro-battery.png",      (-0.056, -0.132, 0.098), (-0.096, -0.034, 0.024), 54),
        ("03-macro-coils-jumper.png", (0.032, -0.112, 0.096), (-0.004, -0.018, 0.026), 56),
        ("04-macro-contact.png",      (0.056,  0.002, 0.068), ( 0.014,  0.038, 0.027), 62),
        ("05-macro-switch-wire.png",  (-0.052, -0.068, 0.082), (-0.094,  0.022, 0.025), 54),
        ("06-macro-bell-plate.png",   (0.118, -0.145, 0.100), ( 0.078, -0.038, 0.025), 54),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR)
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Electric Bell] Blender bake complete.")


if __name__ == "__main__":
    main()
