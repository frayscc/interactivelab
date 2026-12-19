"""
Current-Carrying Conductor Rod in Magnetic Field — Blender Headless Bake Script
===============================================================================
Uses InteractiveLab's shared AAA weathered PBR & light-wood Cycles baking library
(`assets/shared/blender_materials.py` & `assets/shared/label_utils.py`).
"""

import math
import os
import sys

EXP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(EXP_DIR, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "assets", "shared"))

import blender_materials as bm
import instrument_materials as im

BUILD_DIR = os.path.join(EXP_DIR, "build")
SCULTA_GLB = os.path.join(BUILD_DIR, "sculta", "ampere-force-sculta.glb")
OUT_DIR = os.path.join(BUILD_DIR, "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "ampere-force-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "ampere-force-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


def repeat_cell_print():
    # Both sides of a reversible cell carry the same silk-screen. Map the
    # lower half of the cylinder to the existing print at the same scale.
    for side in ("left", "right"):
        mesh = bm.find_mesh_by_prefix(f"battery_cell_{side}_body").data
        uv = mesh.uv_layers.active.data
        xs = [v.co.x for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        cx, cz = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
        for poly in mesh.polygons:
            if poly.normal.z >= 0 or abs(poly.normal.y) > 0.85:
                continue
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                uv[li].uv.x = math.atan2(cx - co.x, cz - co.z) / math.tau + 0.5


def main():
    im.prepare_instrument(
        SCULTA_GLB, TEX_DIR, os.path.basename(EXP_DIR),
        ("magnet_assembly", "conductor_rod", "rheostat_wiper", "battery_polarity_unit", "switch_lever"),
    )

    repeat_cell_print()

    shots = [
        ("01-hero-product.png",     ( 0.025, -0.275, 0.228), (-0.004,  0.002, 0.032), 48),
        ("02-macro-magnet-rod.png", (-0.020, -0.118, 0.102), (-0.054,  0.008, 0.044), 54),
        ("03-macro-rheostat.png",   ( 0.036, -0.120, 0.088), ( 0.018, -0.048, 0.028), 54),
        ("04-macro-switch.png",     ( 0.112, -0.088, 0.078), ( 0.082, -0.022, 0.026), 56),
        ("05-macro-battery.png",    ( 0.120, -0.062, 0.105), ( 0.078,  0.038, 0.026), 54),
    ]
    bm.render_studio_verification_shots(shots, RENDER_DIR, hide_prefixes=("schem",))
    bm.export_baked_outputs(OUT_BLEND, OUT_GLB)
    print("[Ampere Force] Blender bake complete.")


if __name__ == "__main__":
    main()
