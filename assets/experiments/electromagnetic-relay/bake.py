"""
Electromagnetic Relay Experiment — Blender Headless Bake Script
===============================================================
Uses InteractiveLab's shared AAA weathered PBR & light-wood Cycles baking library
(`assets/shared/blender_materials.py` & `assets/shared/label_utils.py`).
"""

import math
import os
import subprocess
import sys

EXP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(EXP_DIR, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "assets", "shared"))

import blender_materials as bm

BUILD_DIR = os.path.join(EXP_DIR, "build")
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "electromagnetic-relay-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "electromagnetic-relay-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "electromagnetic-relay-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


def generate_experiment_labels():
    """Run pure-Pillow generator via system Python (Blender's bundled Python omits Pillow)."""
    code = (
        f"import sys; sys.path.insert(0, {os.path.join(ROOT, 'assets', 'shared')!r}); "
        f"import label_utils as lu; "
        f"lu.generate_brass_nameplate('电磁继电器演示仪', '控制电路：DC 3V  |  工作电路：独立电源', '初中物理电磁学教学实验器材', "
        f"{os.path.join(TEX_DIR, 'nameplate_col.png')!r}, {os.path.join(TEX_DIR, 'nameplate_orm.png')!r}); "
        f"lu.generate_battery_sleeve({os.path.join(TEX_DIR, 'battery_col.png')!r}, {os.path.join(TEX_DIR, 'battery_orm.png')!r})"
    )
    subprocess.run(["python3", "-c", code], check=True)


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


def apply_indicator_lamp_glass(green_obj, red_obj):
    """Assign rich glossy tinted laboratory indicator bulb PBR materials (runtime drives emissive)."""
    if green_obj:
        mat_g = bm.make_gltf_pbr_material(
            "glass_green_lamp", base_color=(0.06, 0.44, 0.16), metallic=0.0, roughness=0.14
        )
        green_obj.data.materials.clear()
        green_obj.data.materials.append(mat_g)
    if red_obj:
        mat_r = bm.make_gltf_pbr_material(
            "glass_red_lamp", base_color=(0.56, 0.06, 0.06), metallic=0.0, roughness=0.14
        )
        red_obj.data.materials.clear()
        red_obj.data.materials.append(mat_r)


def main():
    generate_experiment_labels()
    bm.reset_cycles_scene(samples=24)
    bm.import_sculta_glb(SCULTA_GLB)

    # Static AO rule: hide ALL moving & schematic nodes before baking baseboard AO!
    dynamic_objs = []
    for pref in ("moving_armature", "reset_spring", "switch_lever", "schematic_only", "schematic_coils"):
        dynamic_objs.extend(bm.get_objects_under_ancestor(pref))

    patina_cloud, nrm_brushed = bm.assign_aaa_weathered_pbr_library(TEX_DIR)

    board_obj = bm.find_mesh_by_prefix("base_board")
    if board_obj:
        bm.bake_light_wood_baseboard(board_obj, dynamic_objs, TEX_DIR)

    # The board bake restores visibility. The winding also uses scene AO
    # for its albedo and ORM, so keep the armature and schematic out again.
    visibility = [(o, o.hide_render) for o in dynamic_objs]
    try:
        for obj, _ in visibility:
            obj.hide_render = True
        bm.bake_aged_copper_coils(
            [bm.find_mesh_by_prefix("coil_bobbin_main")],
            patina_cloud,
            nrm_brushed,
            TEX_DIR,
        )
    finally:
        for obj, hidden in visibility:
            obj.hide_render = hidden

    plate_obj = bm.find_mesh_by_prefix("nameplate")
    if plate_obj:
        apply_nameplate(plate_obj)

    apply_battery_sleeves(
        bm.find_mesh_by_prefix("battery_cell_left_body"),
        bm.find_mesh_by_prefix("battery_cell_right_body"),
    )

    apply_indicator_lamp_glass(
        bm.find_mesh_by_prefix("lamp_green_bulb"),
        bm.find_mesh_by_prefix("lamp_red_bulb"),
    )

    shots = [
        ("01-hero-product.png",    (0.036, -0.275, 0.228), ( 0.000,  0.000, 0.028), 48),
        ("02-macro-control.png",   (-0.055, -0.145, 0.112), (-0.102, -0.010, 0.026), 52),
        ("03-macro-relay-core.png",(0.026, -0.115, 0.108), (-0.006,  0.006, 0.044), 56),
        ("04-macro-contacts.png",  (0.072, -0.062, 0.088), ( 0.032,  0.008, 0.056), 62),
        ("05-macro-lamps.png",     (0.135, -0.135, 0.115), ( 0.092,  0.006, 0.030), 52),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR)
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Electromagnetic Relay] Blender bake complete.")


if __name__ == "__main__":
    main()
