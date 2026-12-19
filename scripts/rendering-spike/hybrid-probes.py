"""Static scene-linear radiance for the bell's hybrid C and D experiments.

Run at repo root after term-assets.mjs:
PROBE_WIDTH=1024 SAMPLES=128 blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/hybrid-probes.py
Then run node scripts/rendering-spike/check-hybrid-probes.mjs.
"""

from pathlib import Path
import json
import math
import os
import sys
import time
import numpy as np
import bpy

# Reuse the exact rig, glTF conversion, material tuning and mesh checks of E.
# Do not execute the camera or still-image export sections of that script.
source = Path(__file__).with_name("wear-cycles.py")
prefix, sep, _ = source.read_text().partition("bpy.ops.object.camera_add()")
if not sep or "--" in sys.argv:
    raise RuntimeError("Run standalone, with the term camera entry unchanged")
exec(compile(prefix, str(source), "exec"))
assert MATERIAL == "C"
directory = Path(os.getenv("PROBE_ROOT", BUILD / "hybrid"))
evidence = Path(os.getenv("PROBE_LOG", EVIDENCE / "hybrid"))
directory.mkdir(parents=True, exist_ok=True)
evidence.mkdir(parents=True, exist_ok=True)
size = int(os.getenv("PROBE_WIDTH", 1024))
samples = int(os.getenv("SAMPLES", 128))
assert size >= 128 and not (size & (size - 1))
if os.getenv("PROBE_CPU"):
    scene.cycles.device = "CPU"
    devices = ["CPU"]

# Y-up metres. Each receiver is absent from its own cubemap, along with parts
# inside the reflector (e.g. the bell pillar and iron inside the winding).
# Both windings share the same primitive, so excluding it removes both coils.
specs = {
    "dome": ([0.079, 0.0288, 0.0141], ["bell_dome", "bell_cap_nut"], ["bell_pillar"]),
    "hammer": ([0.078, 0.027, -0.02535], ["hammer_ball", "hammer_rod"], []),
    "coilL": ([-0.024, 0.027, 0.0125], ["coil_bobbin_left"], ["u_core"]),
    "coilR": ([0.016, 0.027, 0.0125], ["coil_bobbin_left"], ["u_core"]),
    "contact": (
        [0.014, 0.027, -0.0442],
        [
            "contact_screw001",
            "contact_locknut001",
            "contact_bridge",
            "contact_pad",
            "contact_leaf_strip",
        ],
        [],
    ),
    "switch": (
        [-0.094, 0.027, -0.014],
        ["switch_contacts", "switch_blade", "switch_handle"],
        [],
    ),
    # The divider at x=-94 mm reaches the battery equator. Choose the left
    # cell axis to keep the probe origin in open space after hiding both cells.
    "battery": (
        [-0.1008, 0.0248, 0.0346],
        [
            "battery_cell_left_body",
            "battery_cell_right_body",
            "battery_cells_metal_ends",
            "battery_neg_springs",
            "battery_series_contacts",
        ],
        [],
    ),
}


def webname(obj):
    if obj.name.startswith(("contact_screw", "contact_locknut")):
        return obj.name.replace(".001", "001")
    return obj.name


visible = {n["name"] for n in SNAP["nodes"]}
mesh = {
    webname(o): o for o in scene.objects if o.type == "MESH" and webname(o) in visible
}
assert set(mesh) == visible
roots = {"switch_lever", "moving_armature", "contact_screw", "bell_gong"}


def moves(obj):
    while obj:
        if obj.name in roots:
            return True
        obj = obj.parent
    return False


dynamic = {k for k, v in mesh.items() if moves(v)}
assert dynamic == {
    "switch_blade",
    "switch_handle",
    "armature_bar",
    "armature_rivets",
    "spring_strip",
    "contact_pad",
    "contact_leaf_strip",
    "hammer_ball",
    "hammer_rod",
    "bell_dome",
    "contact_screw001",
}, dynamic
for obj in scene.objects:
    if obj.type == "LIGHT":
        # Preserve illumination and secondary highlights on neighbouring objects.
        # The directional lights themselves are already present in the live BRDF.
        obj.visible_camera = False


def configure_camera():
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    scene.camera = cam
    cam.data.type = "PANO"
    cam.data.panorama_type = "EQUIRECTANGULAR"
    cam.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    cam.data.clip_start = 0.00005
    cam.data.clip_end = 10
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "16"
    scene.render.image_settings.exr_codec = "ZIP"
    # EXR stores scene-linear radiance. Avoid any display transform or exposure.
    scene.view_settings.view_transform = "Raw"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    scene.render.film_transparent = False
    return cam


def capture(filename, width, spp):
    scene.render.resolution_x = width
    scene.render.resolution_y = width // 2
    scene.cycles.samples = spp
    scene.render.filepath = str(directory / filename)
    start = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    elapsed = time.perf_counter() - start
    file = directory / filename
    im = bpy.data.images.load(str(file), check_existing=False)
    pixels = np.empty(width * (width // 2) * 4, dtype="f")
    im.pixels.foreach_get(pixels)
    rgb = pixels.reshape(width // 2, width, 4)[:, :, :3]
    bpy.data.images.remove(im)
    assert np.isfinite(rgb).all() and rgb.max() > 0.01, filename
    return {
        "file": filename,
        "seconds": round(elapsed, 3),
        "bytes": file.stat().st_size,
        "sha256": digest(file),
        "peak": float(rgb.max()),
        "mean": rgb.mean((0, 1)).tolist(),
    }


def calibrate():
    # Encode a known vector field in the actual camera. This exposes seams,
    # mirroring, up-axis, transfer function and intensity errors after parsing
    # the half-float output with the project's Three.js EXRLoader.
    hidden = [
        o for o in scene.objects if o.type in ("LIGHT", "MESH") and not o.hide_render
    ]
    for o in hidden:
        o.hide_render = True
    rig = scene.world
    world = bpy.data.worlds.new("Direction calibration")
    if world.node_tree is None:
        world.use_nodes = True
    scene.world = world
    tree = world.node_tree
    incoming = tree.nodes.new("ShaderNodeNewGeometry")
    calc = tree.nodes.new("ShaderNodeVectorMath")
    calc.operation = "MULTIPLY_ADD"
    calc.inputs[1].default_value = (-2, -2, -2)
    calc.inputs[2].default_value = (2, 2, 2)
    tree.links.new(incoming.outputs["Incoming"], calc.inputs[0])
    bg = tree.nodes.get("Background")
    bg.inputs["Strength"].default_value = 1.0
    tree.links.new(calc.outputs[0], bg.inputs["Color"])
    device = scene.cycles.device
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    try:
        return capture("probe-axes.exr", 256, 8)
    finally:
        scene.world = rig
        scene.cycles.device = device
        scene.cycles.use_denoising = True
        for o in hidden:
            o.hide_render = False
        bpy.data.worlds.remove(world)


cam = configure_camera()
check = calibrate()
manifest = {"width": size, "height": size // 2, "probes": []}
log = {
    "assetSHA256": digest(ASSET),
    "hdrSHA256": digest(HDR),
    "paperSHA256": digest(ROOT / RIG["paper"].lstrip("/")),
    "blender": bpy.app.version_string,
    "device": scene.cycles.device,
    "deviceNames": devices,
    "samples": samples,
    "denoise": scene.cycles.use_denoising,
    "seed": scene.cycles.seed,
    "adaptiveThreshold": scene.cycles.adaptive_threshold,
    "model": model,
    "rig": {k: v for k, v in RIG.items() if k != "views"},
    "sunAngle": angle,
    "cameraVisibleLights": [
        o.name for o in scene.objects if o.type == "LIGHT" and o.visible_camera
    ],
    "motionExclusion": sorted(dynamic),
    "calibration": check,
    "captures": [],
}
assert not log["cameraVisibleLights"]
for id, (position, receivers, extra) in specs.items():
    excluded = dynamic.union(receivers, extra)
    assert excluded <= visible
    for k, o in mesh.items():
        o.hide_render = k in excluded
    assert not any(
        not o.hide_render and webname(o) in model["hiddenMeshes"] for o in scene.objects
    )
    cam.location = bvec(position)
    stats = capture(f"probe-{id}.exr", size, samples)
    stats["device"] = scene.cycles.device
    item = {
        "id": id,
        "position": position,
        "file": stats["file"],
        "receivers": receivers,
        "exclude": sorted(excluded),
    }
    manifest["probes"].append(item)
    log["captures"].append(
        {**item, **stats, "includedMeshes": sorted(visible - excluded)}
    )
    print(
        "PROBE",
        id,
        stats["seconds"],
        "max",
        stats["peak"],
        "mean",
        stats["mean"],
        flush=True,
    )
assert len(log["captures"]) == 7
(directory / "probes.json").write_text(json.dumps(manifest, indent=2) + "\n")
(evidence / "probes.json").write_text(json.dumps({**log, **manifest}, indent=2) + "\n")
