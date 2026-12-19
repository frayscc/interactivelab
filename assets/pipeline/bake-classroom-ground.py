"""Bake table visibility from CAD with CPU Cycles. Requires npm ci and Blender.
blender -b --factory-startup --python-exit-code 1 --python assets/pipeline/bake-classroom-ground.py
"""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SIZE, SPAN, HEIGHT, RADIUS = 512, 0.38, -0.0036, 0.05
SOURCES = ("base_board", "base_feet")
EXPERIMENTS = sorted(p.parent.name for p in (ROOT / "assets/experiments").glob("*/model.sculta")
                     if p.parent.name != "electric-bell")


def static_geometry(exp):
    # Use the same millimetre CAD as the shipped models without loading any
    # glTF compression add-ons or relying on ignored Blender build outputs.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    source = Path(subprocess.check_output([
        "node", "assets/pipeline/assemble-sculta.mjs", "--exp", exp,
    ], text=True, cwd=ROOT).strip())
    with tempfile.TemporaryDirectory() as tmp:
        glb = Path(tmp) / "table-source.glb"
        subprocess.run([
            "node", "node_modules/sculta-3d/bin/sculta.mjs", "eval", "--strict",
            "--scene", "--out", str(glb), str(source),
        ], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        bpy.ops.import_scene.gltf(filepath=str(glb), merge_vertices=False)
    scene = bpy.context.scene
    # Include only these two static meshes, never the moving assemblies or
    # schematic, even if a future apparatus adds extra animation groups.
    for obj in list(scene.objects):
        if obj.type == "MESH" and obj.name not in SOURCES:
            bpy.data.objects.remove(obj, do_unlink=True)
    meshes = {obj.name: obj for obj in scene.objects if obj.type == "MESH"}
    assert set(meshes) == set(SOURCES), (exp, meshes)
    bounds = {}
    for name, obj in meshes.items():
        assert obj.parent and obj.parent.name == "realistic_baseboard", name
        points = np.array([obj.matrix_world @ v.co for v in obj.data.vertices])
        bounds[name] = np.round([points.min(axis=0)*1000, points.max(axis=0)*1000], 3).tolist()
    assert 0.0 < bounds["base_feet"][0][2] * 0.001 - HEIGHT < 0.0002, bounds
    return {"sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(), "xyzBoundsBlenderMm": bounds}


def bake(exp):
    result = static_geometry(exp)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 64
    scene.cycles.seed = 21
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    # Blender +Y corresponds to Three.js -Z. The default plane UVs put it
    # at the top of the PNG. Use TextureLoader's default flipY for this map.
    bpy.ops.mesh.primitive_plane_add(size=SPAN, location=(0, 0, HEIGHT))
    receiver = bpy.context.object
    material = bpy.data.materials.new("Table visibility")
    material.use_nodes = True
    receiver.data.materials.append(material)
    nodes, links = material.node_tree.nodes, material.node_tree.links
    nodes.clear()
    ambient = nodes.new("ShaderNodeAmbientOcclusion")
    ambient.samples = 16
    ambient.inputs["Distance"].default_value = RADIUS
    emission = nodes.new("ShaderNodeEmission")
    links.new(ambient.outputs["AO"], emission.inputs["Color"])
    links.new(emission.outputs["Emission"], nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    target = nodes.new("ShaderNodeTexImage")
    image = bpy.data.images.new("Table AO", SIZE, SIZE, alpha=False, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    target.image = image
    nodes.active = target
    scene.render.bake.margin = 0
    scene.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type="EMIT")

    values = np.empty(SIZE * SIZE * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    ao = values.reshape(SIZE, SIZE, 4)[:, :, 0]
    edge = float(min(ao[0].min(), ao[-1].min(), ao[:, 0].min(), ao[:, -1].min()))
    center = float(ao[SIZE // 2, SIZE // 2])
    assert np.isfinite(ao).all() and edge >= 0.999 and center <= 0.05, (exp, edge, center)
    scene.render.dither_intensity = 0
    scene.view_settings.view_transform = "Raw"
    scene.view_settings.look = "None"
    settings = scene.render.image_settings
    settings.file_format = "PNG"
    settings.color_mode = "BW"
    settings.color_depth = "8"
    settings.compression = 100
    output = ROOT / "public/models" / (exp + "-ground.png")
    image.save_render(str(output), scene=scene)
    result.update(centerVisibility=center, minimumBorderVisibility=edge, bytes=output.stat().st_size,
                  sha256=hashlib.sha256(output.read_bytes()).hexdigest())
    print(exp, result, flush=True)
    return result


out = ROOT / "docs/classroom/ground-ao.json"
requested = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
if requested and (len(requested)!=1 or requested[0] not in EXPERIMENTS):
    raise ValueError(requested)
# Read the other experiments only after this bake completes. A second
# process can finish a different board while Cycles is running.
finished = {exp: bake(exp) for exp in (requested or EXPERIMENTS)}
previous = json.loads(out.read_text())["experiments"] if requested and out.exists() else {}
info = {
    "blender": bpy.app.version_string, "renderer": "Cycles CPU", "samples": 64, "aoSamples": 16,
    "resolution": [SIZE, SIZE], "spanMeters": SPAN, "centerThree": [0, HEIGHT, 0],
    "png": "linear visibility, white = open, right +X, down +Z",
    "radiusMeters": RADIUS, "occluders": SOURCES,
    "experiments": dict(sorted({**previous, **finished}.items())),
}
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
