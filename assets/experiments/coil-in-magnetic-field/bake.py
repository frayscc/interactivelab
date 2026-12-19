"""
Current-Carrying Coil Rotating in Magnetic Field — Blender Headless Bake Script
===============================================================================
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
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "coil-in-magnetic-field-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "coil-in-magnetic-field-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "coil-in-magnetic-field-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


def main():
    im.prepare_instrument(
        SCULTA_GLB, TEX_DIR, os.path.basename(EXP_DIR),
        ("moving_coil", "moving_flex", "switch_lever", "bearing_forks"),
    )

    # Keep the bores optically clear in both Cycles and the GLB. Alpha blend
    # avoids displacing or doubling the two current paths by refraction.
    clear = bm.make_gltf_pbr_material("clear_polycarbonate", base_color=(0.45, 0.73, 0.81), roughness=0.13)
    clear.use_backface_culling = True
    clear.surface_render_method = "BLENDED"
    surface = next(n for n in clear.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    surface.inputs["Alpha"].default_value = 0.135
    surface.inputs["IOR"].default_value = 1.5
    for part in ("coil_insulators", "bearing_forks"):
        obj = bm.find_mesh_by_prefix(part)
        obj.data.materials.clear()
        obj.data.materials.append(clear)

    shots = [
        ("01-hero-product.png",      ( 0.025, -0.275, 0.232), (-0.006,  0.004, 0.036), 48),
        ("02-macro-coil-poles.png",  (-0.042, -0.140, 0.095), (-0.042,  0.010, 0.054), 52),
        ("03-macro-front-brg.png",   (-0.008, -0.105, 0.088), (-0.042, -0.024, 0.048), 58),
        ("04-macro-switch.png",      ( 0.105, -0.105, 0.078), ( 0.074, -0.034, 0.026), 56),
        ("05-macro-battery.png",     ( 0.118, -0.066, 0.111), ( 0.076,  0.027, 0.024), 52),
        ("06-clear-bearings.png",    ( 0.037, -0.069, 0.144), (-0.042,  0.008, 0.054), 58),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR, hide_prefixes=("schem",))
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Coil in Magnetic Field] Blender bake complete.")


if __name__ == "__main__":
    main()
