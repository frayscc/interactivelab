"""Render the term study's material under rig D from the project root.

blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/wear-cycles.py -- C overview hammer
Use SCALE=200 SAMPLES=256 PREFIX=cycles-print for a separate 2x render.
A selects the clean control with the same four tangent repairs. B and C require their
own GLBs. Missing data must never silently substitute the clean version.
"""

import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path.cwd()
BUILD = ROOT / "assets/experiments/electric-bell/build/rendering-spike"
EVIDENCE = ROOT / "docs/rendering-evidence"
OUT = Path(os.getenv("OUTDIR", EVIDENCE / "term"))
SNAP = json.loads((EVIDENCE / "scene.json").read_text())
RIG = json.loads(Path(__file__).with_name("term.json").read_text())
HDR = ROOT / RIG["hdr"].lstrip("/")
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
MATERIAL = ARGS[0] if ARGS else "C"
ASSET = BUILD / {"A": "wear-A.glb", "B": "wear-B.glb", "C": "wear-C.glb"}[MATERIAL]
PREFIX = os.getenv("PREFIX", "cycles" if MATERIAL == "C" else f"cycles-{MATERIAL}")
VIEWS = {**SNAP["views"], **RIG.get("views", {})}
# These additional lens studies are not part of the matched eight-view comparison.
VIEWS.update(
    {
        "desk": dict(
            pos=[0.149, 0.158, 0.337],
            target=[0.005, -0.006, 0.010],
            focus=[0.038, 0.027, 0.021],
            fstop=11,
        ),
        "striker": dict(
            pos=[0.162, 0.087, 0.078],
            target=[0.063, 0.033, 0.005],
            focus=[0.091, 0.036, 0.019],
            fstop=18,
        ),
        "windings": dict(
            pos=[0.068, 0.086, 0.099],
            target=[0.001, 0.026, 0.014],
            focus=[0.014, 0.033, 0.019],
            fstop=16,
        ),
        "stud": dict(
            pos=[0.124, 0.098, -0.075],
            target=[0.076, 0.030, -0.002],
            focus=[0.077, 0.029, -0.014],
            fstop=13,
        ),
    }
)
RENDER = ARGS[1:] or list(SNAP["views"])
if set(RENDER) - VIEWS.keys():
    raise ValueError(f"Unknown camera in {RENDER}")
if not ASSET.is_file():
    raise FileNotFoundError(ASSET)
OUT.mkdir(exist_ok=True, parents=True)


Y_TO_Z = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def bvec(v):
    return Y_TO_Z @ Vector(v)


def linear_rgb(hex_color):
    def linear(byte):
        c = byte / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(map(linear, bytes.fromhex(hex_color.lstrip("#"))))


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def configure(scene):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = int(os.getenv("SAMPLES", 128))
    scene.cycles.seed = 21
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.008
    scene.cycles.max_bounces = 12
    scene.cycles.diffuse_bounces = 6
    scene.cycles.glossy_bounces = 8
    scene.render.resolution_x, scene.render.resolution_y = SNAP["dims"]
    scene.render.resolution_percentage = int(os.getenv("SCALE", 100))
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = math.log2(RIG["exposure"])
    scene.view_settings.gamma = 1
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dev in prefs.devices:
            dev.use = dev.type == "METAL"
        if any(dev.use for dev in prefs.devices):
            scene.cycles.device = "GPU"
    except (RuntimeError, TypeError) as error:
        print("Using Cycles CPU", error)
    return [dev.name for dev in prefs.devices if dev.use]


def multiply(tree, source, factor, destination):
    n = tree.nodes.new("ShaderNodeMath")
    n.operation = "MULTIPLY"
    tree.links.new(source, n.inputs[0])
    if isinstance(factor, float):
        n.inputs[1].default_value = factor
    else:
        tree.links.new(factor, n.inputs[1])
    tree.links.new(n.outputs[0], destination)


def spun_brass(tree, bsdf):
    # The CAD spindle is local Y in glTF, local Z after Blender conversion.
    # RADIAL computes a tangent along the lathe marks around that axis.
    tangent = tree.nodes.new("ShaderNodeTangent")
    tangent.direction_type = "RADIAL"
    tangent.axis = "Z"
    tree.links.new(tangent.outputs["Tangent"], bsdf.inputs["Tangent"])
    # Approximate the blue channel of createSpunBrassDirectionMap analytically.
    uv = tree.nodes.new("ShaderNodeTexCoord")
    radius = tree.nodes.new("ShaderNodeVectorMath")
    radius.operation = "DISTANCE"
    tree.links.new(uv.outputs["UV"], radius.inputs[0])
    radius.inputs[1].default_value = (0.5, 0.5, 0)

    def fade(lo, hi, a, b):
        n = tree.nodes.new("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        tree.links.new(radius.outputs["Value"], n.inputs[0])
        for i, v in enumerate([lo, hi, a, b], 1):
            n.inputs[i].default_value = v
        return n.outputs[0]

    multiply(
        tree,
        fade(0.015, 0.06, 0, 0.045),
        fade(0.48, 0.55, 1, 0),
        bsdf.inputs["Anisotropic"],
    )
    roughness = bsdf.inputs["Roughness"]
    multiply(tree, roughness.links[0].from_socket, 0.94, roughness)


def tune(mat, data):
    # Base colour, ORM and normal maps come directly from the common glTF.
    # Match the extra MeshPhysicalMaterial settings in the fidelity preview.
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["IOR"].default_value = data["ior"]
    bsdf.inputs["Coat Weight"].default_value = data["clearcoat"]
    bsdf.inputs["Coat Roughness"].default_value = data["clearcoatRoughness"]
    if mat.name.startswith("polished_brass"):
        spun_brass(tree, bsdf)
    elif mat.name.startswith("walnut_wood"):
        bsdf.inputs["Coat Weight"].default_value = 0.14
        bsdf.inputs["Coat Roughness"].default_value = 0.42
    elif mat.name.startswith("enameled_copper"):
        bsdf.inputs["Coat Weight"].default_value = 0.48
        multiply(
            tree,
            bsdf.inputs["Roughness"].links[0].from_socket,
            0.8,
            bsdf.inputs["Coat Roughness"],
        )
        normal = bsdf.inputs["Normal"].links[0].from_node
        coat = tree.nodes.new("ShaderNodeNormalMap")
        coat.inputs["Strength"].default_value = (
            normal.inputs["Strength"].default_value * 0.8
        )
        tree.links.new(
            normal.inputs["Color"].links[0].from_socket, coat.inputs["Color"]
        )
        tree.links.new(coat.outputs["Normal"], bsdf.inputs["Coat Normal"])


def match_model(scene):
    visible = {n["name"]: n for n in SNAP["nodes"]}
    tuned, hidden, matched = set(), [], set()
    max_error = 0.0
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        name = obj.name
        if name.startswith(("contact_locknut", "contact_screw")):
            name = name.replace(".001", "001")
        if name not in visible:
            hidden.append(name)
            obj.hide_render = obj.hide_viewport = True
            continue
        data = visible[name]
        # Three stores column-major matrices. Both local and world spaces
        # change basis when Blender imports a Y-up glTF.
        columns = Matrix([data["matrix"][i : i + 4] for i in range(0, 16, 4)])
        expected = Y_TO_Z @ columns.transposed() @ Y_TO_Z.transposed()
        error = max(abs(x) for row in (obj.matrix_world - expected) for x in row)
        if error > 1e-7:
            raise ValueError(f"Unexpected mesh transform for {name}")
        max_error = max(max_error, error)
        if len(obj.data.loop_triangles) * 3 != data["indices"]:
            raise ValueError(f"Unexpected triangle count for {name}")
        matched.add(name)
        for slot in obj.material_slots:
            if slot.material not in tuned:
                tune(slot.material, data)
                tuned.add(slot.material)
    if matched != visible.keys():
        raise ValueError(f"Missing meshes {visible.keys() - matched}")
    return {
        "matchedMeshes": len(matched),
        "maxMatrixError": max_error,
        "visibleTriangles": sum(n["indices"] for n in visible.values()) // 3,
        "materials": len(tuned),
        "hiddenMeshes": hidden,
    }


def setup_rig(scene):
    # Cycles traces actual occlusion and secondary illumination. Leave the glTF
    # AO export sockets disconnected and do not multiply the real-time table AO.
    bpy.ops.mesh.primitive_plane_add(size=1.8, location=bvec(SNAP["table"]["position"]))
    table = bpy.data.materials.new("studio_table")
    if table.node_tree is None:
        table.use_nodes = True
    bsdf = table.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*linear_rgb(RIG["table"]), 1)
    bsdf.inputs["Roughness"].default_value = RIG["tableRoughness"]
    nodes, links = table.node_tree.nodes, table.node_tree.links
    uv = nodes.new("ShaderNodeTexCoord")
    transform = nodes.new("ShaderNodeMapping")
    scale = 1.8 / RIG["paperSize"]
    transform.inputs["Scale"].default_value = (scale, scale, 1)
    transform.inputs["Location"].default_value = ((1 - scale) / 2, (1 - scale) / 2, 0)
    links.new(uv.outputs["UV"], transform.inputs["Vector"])
    paper = nodes.new("ShaderNodeTexImage")
    paper.image = bpy.data.images.load(str(ROOT / RIG["paper"].lstrip("/")))
    paper.extension = "EXTEND"
    links.new(transform.outputs[0], paper.inputs["Vector"])
    tint = nodes.new("ShaderNodeMixRGB")
    tint.blend_type = "MULTIPLY"
    tint.inputs[0].default_value = 1
    tint.inputs[1].default_value = (*linear_rgb(RIG["table"]), 1)
    links.new(paper.outputs[0], tint.inputs[2])
    links.new(tint.outputs[0], bsdf.inputs["Base Color"])
    bpy.context.object.data.materials.append(table)
    scene.world = bpy.data.worlds.new("Term rig D")
    if scene.world.node_tree is None:
        scene.world.use_nodes = True
    tree = scene.world.node_tree
    hdr = tree.nodes.new("ShaderNodeTexEnvironment")
    hdr.image = bpy.data.images.load(str(HDR))
    world = tree.nodes.get("Background")
    tree.links.new(hdr.outputs["Color"], world.inputs["Color"])
    world.inputs["Strength"].default_value = RIG["env"]
    # The WebGL blocker filter uses a radius of 0.19 times light-space
    # separation. Match its unclamped angular diameter on all receivers.
    for name in ("key", "fill"):
        cfg = RIG[name]
        data = bpy.data.lights.new(name, type="SUN")
        data.energy = cfg["intensity"]
        data.color = linear_rgb(cfg["color"])
        data.angle = 2 * math.atan(0.19)
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.rotation_euler = (
            (-bvec(cfg["position"])).to_track_quat("-Z", "Y").to_euler()
        )
    return math.degrees(data.angle)


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(ASSET), merge_vertices=False)
scene = bpy.context.scene
devices = configure(scene)
model = match_model(scene)
angle = setup_rig(scene)
bpy.ops.object.camera_add()
camera = bpy.context.object
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"
camera.data.sensor_height = 24
camera.data.lens = 24 / (2 * math.tan(math.radians(SNAP["fov"] / 2)))
camera.data.clip_start = SNAP["near"]
camera.data.clip_end = SNAP["far"]
metrics = {
    **model,
    "blender": bpy.app.version_string,
    "device": scene.cycles.device,
    "deviceNames": devices,
    "samples": scene.cycles.samples,
    "adaptiveThreshold": scene.cycles.adaptive_threshold,
    "denoising": scene.cycles.use_denoising,
    "seed": scene.cycles.seed,
    "material": MATERIAL,
    "assetSHA256": digest(ASSET),
    "hdrSHA256": digest(HDR),
    "rig": {k: v for k, v in RIG.items() if k != "views"},
    "sunAngleDegrees": angle,
    "exposureEV": scene.view_settings.exposure,
    "fov": SNAP["fov"],
    "lensMm": camera.data.lens,
    "width": scene.render.resolution_x * scene.render.resolution_percentage // 100,
    "height": scene.render.resolution_y * scene.render.resolution_percentage // 100,
}
for name in RENDER:
    pose = VIEWS[name]
    camera.location = bvec(pose["pos"])
    camera.rotation_euler = (
        (bvec(pose["target"]) - camera.location).to_track_quat("-Z", "Y").to_euler()
    )
    camera.data.dof.use_dof = "focus" in pose
    if camera.data.dof.use_dof:
        direction = (bvec(pose["target"]) - camera.location).normalized()
        camera.data.dof.focus_distance = (bvec(pose["focus"]) - camera.location).dot(
            direction
        )
        camera.data.dof.aperture_fstop = pose["fstop"]
        camera.data.dof.aperture_blades = 9
    path = OUT / f"{PREFIX}-{name}.png"
    scene.render.filepath = str(path)
    start = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    elapsed = time.perf_counter() - start
    result = {
        **metrics,
        "view": name,
        "camera": pose,
        "seconds": elapsed,
        "pngSHA256": digest(path),
    }
    path.with_suffix(".json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n"
    )
    print("DONE", path.name, f"{elapsed:.2f}s", devices, flush=True)
