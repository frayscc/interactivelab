"""Inspect the relay's own bake UVs with the same Cycles settings.
After building the relay, run from the repository root:
blender -b assets/experiments/electromagnetic-relay/build/blender/electromagnetic-relay-refined.blend --python-exit-code 1 --python scripts/check-relay-coil-ao.py -- --write
This headless check never saves over the input scene.
"""

import json
from pathlib import Path
import sys

import bpy
import numpy as np

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "assets/shared"))
import blender_materials as bm

scene = bpy.context.scene
assert scene.render.engine == "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24
scene.cycles.use_denoising = False
scene.world = bpy.data.worlds.new("AO_World")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
coil = bm.find_mesh_by_prefix("coil_bobbin_main")
material = bpy.data.materials.new("test_ao")
material.use_nodes = True
coil.data.materials.clear()
coil.data.materials.append(material)
mechanism = ("moving_armature", "reset_spring", "switch_lever")
schematic = ("schematic_only", "schematic_coils")


def bake(hidden):
    for name in mechanism + schematic:
        nodes = bm.get_objects_under_ancestor(name)
        assert nodes, name
        for obj in nodes:
            obj.hide_render = name in hidden
    image = bm.create_image("test", 1024, "Non-Color")
    bm.bake_pass_on_material(coil, material, "AO", image, margin=6)
    return np.array(image.pixels[:], dtype=np.float32)[::4]


def delta(before, after):
    diff = np.abs(before - after)
    return {"changedTexels": int(np.count_nonzero(diff)), "maxAbs": float(diff.max())}


old = bake(())
static = bake(mechanism + schematic)
results = {
    "blender": bpy.app.version_string,
    "samples": scene.cycles.samples,
    "resolution": [1024, 1024],
    "allVisibleVsStaticOnly": delta(old, static),
    "mechanismOnlyVsStaticOnly": delta(bake(schematic), static),
    "schematicOnlyVsStaticOnly": delta(bake(mechanism), static),
    "repeatAllVisible": delta(old, bake(())),
}
assert results["allVisibleVsStaticOnly"]["changedTexels"] > 0
assert results["repeatAllVisible"]["changedTexels"] == 0
print(results)
if "--write" in sys.argv:
    out = root / "docs/classroom/relay-coil-ao.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
