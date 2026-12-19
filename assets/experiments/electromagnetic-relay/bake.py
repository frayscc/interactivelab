"""
Electromagnetic Relay Experiment — Blender Headless Bake Script
===============================================================
Uses InteractiveLab's shared AAA weathered PBR & light-wood Cycles baking library
(`assets/shared/blender_materials.py` & `assets/shared/label_utils.py`).
"""

import os
import sys

EXP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(EXP_DIR, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "assets", "shared"))

import blender_materials as bm
import instrument_materials as im

BUILD_DIR = os.path.join(EXP_DIR, "build")
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "electromagnetic-relay-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "electromagnetic-relay-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "electromagnetic-relay-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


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
    dynamic_objs = im.prepare_instrument(
        SCULTA_GLB, TEX_DIR, os.path.basename(EXP_DIR),
        ("moving_armature", "reset_spring", "switch_lever"),
    )
    im.bake_benchmark_copper_coils(
        [bm.find_mesh_by_prefix("coil_bobbin_main")], dynamic_objs, TEX_DIR, vertical=True, turns=30,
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
    bm.render_studio_verification_shots(shots, RENDER_DIR, hide_prefixes=("schem",))
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Electromagnetic Relay] Blender bake complete.")


if __name__ == "__main__":
    main()
