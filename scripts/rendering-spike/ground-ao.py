"""Bake Cycles ambient visibility on the tabletop under the stationary bell.

Run from the repository root after preparing the decoded glTF and scene.json.
The output is linear grayscale. TextureLoader's default flipY maps the PNG
top edge to the table's positive V direction (Three.js world -Z).
"""

import json
import time
from pathlib import Path

import bpy
import numpy as np

ROOT = Path.cwd()
SOURCE = ROOT / "assets/experiments/electric-bell/build/rendering-spike/decoded.glb"
EVIDENCE = ROOT / "docs/rendering-evidence"
OUTPUT = ROOT / "scripts/rendering-spike/ground-ao.png"
SIZE = 512
SPAN = 0.38
RADIUS = 0.05
SAMPLES = 64
AO_SAMPLES = 16
MOTION_ROOTS = ("moving_armature", "switch_lever", "contact_screw", "bell_gong")

snap = json.loads((EVIDENCE / "scene.json").read_text())
visible = {node["name"] for node in snap["nodes"]}
x, y, z = snap["table"]["position"]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(SOURCE), merge_vertices=False)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = SAMPLES
scene.cycles.seed = 21
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    if any(device.use for device in prefs.devices):
        scene.cycles.device = "GPU"
except (TypeError, RuntimeError) as exc:
    print("Using Cycles CPU", exc)


def moves(node):
    while node:
        if node.name.startswith(MOTION_ROOTS):
            return True
        node = node.parent
    return False


static, moving, schematic = [], [], []
for obj in scene.objects:
    if obj.type != "MESH":
        continue
    name = obj.name
    if name.startswith(("contact_screw", "contact_locknut")):
        name = name.replace(".001", "001")
    if name not in visible:
        schematic.append(obj.name)
    elif moves(obj):
        moving.append(obj.name)
    else:
        static.append(name)
        continue
    obj.hide_render = True
    obj.hide_viewport = True
if len(static) + len(moving) != len(visible) or len(moving) != 11:
    raise RuntimeError("Verify the visible mesh list and motion roots before baking.")

bpy.ops.mesh.primitive_plane_add(size=SPAN, location=(x, -z, y))
receiver = bpy.context.object
receiver.name = "Tabletop AO receiver"
material = bpy.data.materials.new("Tabletop visibility")
material.use_nodes = True
receiver.data.materials.append(material)
nodes = material.node_tree.nodes
links = material.node_tree.links
nodes.clear()
ambient = nodes.new("ShaderNodeAmbientOcclusion")
ambient.samples = AO_SAMPLES
ambient.inputs["Distance"].default_value = RADIUS
emission = nodes.new("ShaderNodeEmission")
links.new(ambient.outputs["AO"], emission.inputs["Color"])
surface = nodes.new("ShaderNodeOutputMaterial")
links.new(emission.outputs["Emission"], surface.inputs["Surface"])
target = nodes.new("ShaderNodeTexImage")
target.image = bpy.data.images.new(
    "ground-ao", SIZE, SIZE, alpha=False, float_buffer=True
)
target.image.colorspace_settings.name = "Non-Color"
nodes.active = target
scene.render.bake.margin = 0
scene.render.bake.use_clear = True
start = time.perf_counter()
bpy.ops.object.bake(type="EMIT")
elapsed = time.perf_counter() - start

values = np.empty(SIZE * SIZE * 4, dtype=np.float32)
target.image.pixels.foreach_get(values)
ao = values.reshape(SIZE, SIZE, 4)[:, :, 0]
border = np.concatenate((ao[0], ao[-1], ao[:, 0], ao[:, -1]))
if border.min() < 0.999 or ao[SIZE // 2, SIZE // 2] > 0.05:
    raise RuntimeError("Unexpected AO range or clipped support.")

scene.render.dither_intensity = 0
scene.view_settings.view_transform = "Raw"
scene.view_settings.look = "None"
scene.view_settings.exposure = 0
scene.view_settings.gamma = 1
settings = scene.render.image_settings
settings.file_format = "PNG"
settings.color_mode = "BW"
settings.color_depth = "8"
settings.compression = 100
target.image.save_render(str(OUTPUT), scene=scene)
stats = {
    "source": str(SOURCE.relative_to(ROOT)),
    "output": str(OUTPUT.relative_to(ROOT)),
    "bytes": OUTPUT.stat().st_size,
    "resolution": [SIZE, SIZE],
    "encoding": "linear grayscale PNG, white = unoccluded",
    "worldCenterThree": [x, y, z],
    "worldSpanMeters": SPAN,
    "imageRight": "+X",
    "imageUp": "-Z",
    "aoRadiusMeters": RADIUS,
    "engine": "Cycles, Ambient Occlusion node via EMIT pass",
    "samples": SAMPLES,
    "aoNodeSamples": AO_SAMPLES,
    "seed": scene.cycles.seed,
    "bakeSeconds": elapsed,
    "device": scene.cycles.device,
    "devices": [dev.name for dev in prefs.devices if dev.use],
    "stationaryMeshes": len(static),
    "excludedMoving": moving,
    "excludedSchematic": schematic,
    "minimumEdgeVisibility": float(border.min()),
    "visibilityAlongXAtZ0": {
        str(mm) + "mm": float(ao[SIZE // 2, int(SIZE * (0.5 + mm / (1000 * SPAN)))])
        for mm in (0, 120, 127, 128, 129, 133, 138, 148, 158, 178)
    },
}
(EVIDENCE / "ground-ao.json").write_text(json.dumps(stats, indent=2) + "\n")
print(json.dumps(stats, indent=2))
