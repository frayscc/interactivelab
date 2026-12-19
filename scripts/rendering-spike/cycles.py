"""Same exported GLB and fixed cameras, with controlled and look-dev Cycles runs."""

import bpy, json, math, time, sys
from pathlib import Path
from mathutils import Vector, Matrix

ROOT = Path.cwd()
BUILD = ROOT / "assets/experiments/electric-bell/build/rendering-spike"
OUT = ROOT / "docs/rendering-evidence"
SNAP = json.loads((OUT / "scene.json").read_text())
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUTPUT_MODE = ARGS[0] if ARGS else "B"
HERO = OUTPUT_MODE == "C-print"
MODE = "C-opt" if HERO else OUTPUT_MODE
VIEWS = ARGS[1:] or list(SNAP["views"])
SAMPLES = 256 if HERO else 128


def bvec(v):
    return Vector((v[0], -v[2], v[1]))


def camera_at(name):
    pose = SNAP["views"][name]
    camera.location = bvec(pose["pos"])
    target = bvec(pose["target"])
    camera.rotation_euler = (
        (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    )


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(BUILD / "decoded.glb"), merge_vertices=False)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 12
scene.cycles.diffuse_bounces = 6
scene.cycles.glossy_bounces = 8
scene.cycles.seed = 21
scene.render.resolution_x, scene.render.resolution_y = map(int, SNAP["dims"])
scene.render.resolution_percentage = 200 if HERO else 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "None"
scene.view_settings.exposure = math.log2(SNAP["exposure"])
scene.view_settings.gamma = 1
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for dev in prefs.devices:
        dev.use = dev.type == "METAL"
    if any(d.use for d in prefs.devices):
        scene.cycles.device = "GPU"
except Exception as e:
    print("METAL unavailable", e)
print("DEVICES", [(d.name, d.type, d.use) for d in prefs.devices], flush=True)
visible = {n["name"]: n for n in SNAP["nodes"]}
matched = []
unmatched = []
for obj in list(scene.objects):
    if obj.type != "MESH":
        continue
    runtime_name = (
        obj.name.replace(".001", "001")
        if obj.name.startswith(("contact_locknut", "contact_screw"))
        else obj.name
    )
    data = visible.get(runtime_name)
    if data is None:
        obj.hide_render = True
        obj.hide_viewport = True
        unmatched.append(runtime_name)
        continue
    matched.append(runtime_name)
    for slot in obj.material_slots:
        mat = slot.material
        if mat is None or not mat.use_nodes:
            continue
        bsdf = next(
            (n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None
        )
        if bsdf is None:
            continue
        bsdf.inputs["Coat Weight"].default_value = data["clearcoat"]
        bsdf.inputs["Coat Roughness"].default_value = data["clearcoatRoughness"]
        bsdf.inputs["IOR"].default_value = data["ior"]
        if (
            data["clearcoat"]
            and "enameled_copper" in mat.name
            and bsdf.inputs["Normal"].is_linked
        ):
            # Coat layer shares the copper normal, with the GLTF runtime's weaker coat strength.
            normal = bsdf.inputs["Normal"].links[0].from_node
            if normal.type == "NORMAL_MAP":
                coat = mat.node_tree.nodes.new("ShaderNodeNormalMap")
                coat.inputs["Strength"].default_value = (
                    normal.inputs["Strength"].default_value * 0.8
                )
                if normal.inputs["Color"].is_linked:
                    mat.node_tree.links.new(
                        normal.inputs["Color"].links[0].from_socket,
                        coat.inputs["Color"],
                    )
                mat.node_tree.links.new(
                    coat.outputs["Normal"], bsdf.inputs["Coat Normal"]
                )
        if data["anisotropy"]:
            bsdf.inputs["Anisotropic"].default_value = data["anisotropy"]
            tangent = mat.node_tree.nodes.new("ShaderNodeTangent")
            tangent.direction_type = "UV_MAP"
            tangent.uv_map = obj.data.uv_layers.active.name
            mat.node_tree.links.new(tangent.outputs["Tangent"], bsdf.inputs["Tangent"])
            # approximate runtime map orientation with angle derived from UV centered at (.5,.5).
            nodes = mat.node_tree.nodes
            links = mat.node_tree.links
            uv = nodes.new("ShaderNodeTexCoord")
            sep = nodes.new("ShaderNodeSeparateXYZ")
            links.new(uv.outputs["UV"], sep.inputs[0])

            def calc(operation, a, b):
                n = nodes.new("ShaderNodeMath")
                n.operation = operation
                for idx, val in enumerate((a, b)):
                    if isinstance(val, (int, float)):
                        n.inputs[idx].default_value = val
                    else:
                        links.new(val, n.inputs[idx])
                return n.outputs[0]

            dx = calc("SUBTRACT", sep.outputs["X"], 0.5)
            dy = calc("SUBTRACT", sep.outputs["Y"], 0.5)
            angle = calc("ARCTAN2", dx, dy)
            links.new(
                calc("DIVIDE", angle, 2 * math.pi), bsdf.inputs["Anisotropic Rotation"]
            )

missing = sorted(set(visible) - set(matched))
print(
    "Visible matching",
    len(matched),
    "missing",
    missing,
    "hidden",
    unmatched,
    flush=True,
)
if missing:
    raise RuntimeError("GLB mesh names differ from runtime snapshot")
# GLTF imported world transforms are retained; record bounding boxes for reproducible registration.
# At rest (theta=0 and switchAngle=0), scene visibility and geometry match A.

bpy.ops.mesh.primitive_plane_add(size=1.8, location=(0, 0, -0.0036))
table = bpy.context.object
table.name = "studio_table"
mat = bpy.data.materials.new("studio_table")
mat.diffuse_color = (*SNAP["table"]["color"], 1)
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
bsdf.inputs["Base Color"].default_value = mat.diffuse_color
bsdf.inputs["Roughness"].default_value = 0.84
table.data.materials.append(mat)
world = bpy.data.worlds.new("V8 reconstructed world")
scene.world = world
world.use_nodes = True
n = world.node_tree.nodes
l = world.node_tree.links
n.clear()
tex = n.new("ShaderNodeTexEnvironment")
tex.image = bpy.data.images.load(str(BUILD / "studio-v8.hdr"))
if MODE in ("C", "C-light", "C-opt"):
    tex.image = bpy.data.images.load(
        str(ROOT / "assets/shared/pbr/studio_small_09_1k.hdr")
    )
bg = n.new("ShaderNodeBackground")
bg.inputs["Strength"].default_value = (
    0.22 if MODE == "C-opt" else (0.72 if MODE in ("C", "C-light") else 1.05)
)
l.new(tex.outputs[0], bg.inputs[0])
out = n.new("ShaderNodeOutputWorld")
l.new(bg.outputs[0], out.inputs[0])
# Matching directional lights, Blender radiometric units approximate Three's irradiance.
for light in SNAP["lights"]:
    if light["type"] != "DirectionalLight" or MODE in ("C", "C-light", "C-opt"):
        continue
    data = bpy.data.lights.new("V8 directional", type="SUN")
    data.energy = light["intensity"]
    data.color = light["color"]
    data.angle = 0.004
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.rotation_euler = (-bvec(light["position"])).to_track_quat("-Z", "Y").to_euler()

if MODE in ("C", "C-light", "C-opt"):

    def softbox(label, pos, energy, size, sy, color):
        data = bpy.data.lights.new(label, "AREA")
        data.energy = energy
        data.shape = "RECTANGLE"
        data.size = size
        data.size_y = sy
        data.color = color
        obj = bpy.data.objects.new(label, data)
        scene.collection.objects.link(obj)
        obj.location = pos
        obj.rotation_euler = (-obj.location).to_track_quat("-Z", "Y").to_euler()

    softbox(
        "key",
        (-0.30, -0.12, 0.42),
        12 if MODE == "C-opt" else 19,
        0.29,
        0.22,
        (1, 0.96, 0.90),
    )
    softbox(
        "strip",
        (0.22, 0.12, 0.24),
        2.5 if MODE == "C-opt" else 9,
        0.07,
        0.38,
        (0.91, 0.96, 1),
    )
    softbox(
        "fill",
        (-0.06, 0.25, 0.35),
        1.3 if MODE == "C-opt" else 4,
        0.34,
        0.18,
        (1, 1, 1),
    )
    # Real scanned roughness, locally layered into existing UV roughness (no replacement geometry).
    for mat in bpy.data.materials:
        if MODE not in ("C", "C-opt") or not mat.use_nodes:
            continue
        name = mat.name
        if not any(
            key in name
            for key in ("polished_brass", "cast_iron", "enameled_copper", "walnut_wood")
        ):
            continue
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        bsdf = next((a for a in nodes if a.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        slot = bsdf.inputs["Roughness"]
        original = slot.links[0].from_socket if slot.is_linked else None
        source = (
            "walnut"
            if "walnut_wood" in name
            else ("metal_plate" if "cast_iron" in name else "metal_plate_02")
        )
        file = ROOT / "assets/shared/pbr" / source / "Rough.png"
        if not file.exists():
            continue
        image = nodes.new("ShaderNodeTexImage")
        image.image = bpy.data.images.load(str(file), check_existing=True)
        image.image.colorspace_settings.name = "Non-Color"
        image.label = "CC0 scan roughness"
        uv = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeVectorMath")
        mapping.operation = "SCALE"
        mapping.inputs["Scale"].default_value = 3 if source == "walnut" else 7
        links.new(uv.outputs["UV"], mapping.inputs[0])
        links.new(mapping.outputs[0], image.inputs[0])
        mix = nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MIX"
        mix.inputs[0].default_value = (
            {
                "polished_brass": 0.08,
                "cast_iron": 0.22,
                "enameled_copper": 0.06,
                "walnut_wood": 0.15,
            }[
                next(
                    k
                    for k in (
                        "polished_brass",
                        "cast_iron",
                        "enameled_copper",
                        "walnut_wood",
                    )
                    if k in name
                )
            ]
            if MODE == "C-opt"
            else (0.22 if "enameled" in name else 0.35)
        )
        if original is not None:
            links.new(original, mix.inputs[1])
        else:
            mix.inputs[1].default_value = (slot.default_value,) * 3 + (1,)
        links.new(image.outputs["Color"], mix.inputs[2])
        links.new(mix.outputs[0], slot)
    scene.view_settings.exposure = -0.42 if MODE == "C-opt" else -1.05

if HERO:
    # Keep the C-opt rig and camera. Allow highlight headroom on nickel and
    # varnish, soften the narrow strip and preserve contrast in the wood grain.
    scene.view_settings.exposure = -0.79
    bpy.data.lights["strip"].energy = 2.05
    bpy.data.lights["fill"].energy = 1.05
    scene.cycles.adaptive_threshold = 0.008

if MODE in ("BAKE", "BAKE-small"):
    # Bake only diffuse indirect illumination on the existing board UV atlas.
    # Exclude each motion root and its descendants; schematic meshes were hidden above.
    excluded = []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        ancestor = obj
        while ancestor:
            if ancestor.name.startswith(
                ("moving_armature", "switch_lever", "contact_screw", "bell_gong")
            ):
                obj.hide_render = True
                obj.hide_viewport = True
                excluded.append(obj.name)
                break
            ancestor = ancestor.parent
    board = bpy.data.objects["base_board"]
    bpy.ops.object.select_all(action="DESELECT")
    board.select_set(True)
    bpy.context.view_layer.objects.active = board
    size = 512 if MODE == "BAKE-small" else 1024
    image = bpy.data.images.new(
        "board_indirect", width=size, height=size, float_buffer=True, alpha=False
    )
    for slot in board.material_slots:
        material = slot.material
        n = material.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = image
        material.node_tree.nodes.active = n
    scene.cycles.samples = 64
    scene.render.bake.margin = 8
    scene.render.bake.use_clear = True
    start = time.perf_counter()
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"INDIRECT"})
    filename = (
        "board-indirect-small.exr" if MODE == "BAKE-small" else "board-indirect.exr"
    )
    target = BUILD / filename
    if MODE == "BAKE-small":
        scene.render.image_settings.file_format = "OPEN_EXR"
        scene.render.image_settings.color_depth = "16"
        scene.render.image_settings.exr_codec = "ZIP"
        image.save_render(str(target), scene=scene)
    else:
        image.file_format = "OPEN_EXR"
        image.filepath_raw = str(target)
        image.save()
    metrics_name = (
        "hybrid-bake-small.json" if MODE == "BAKE-small" else "hybrid-bake.json"
    )
    (OUT / metrics_name).write_text(
        json.dumps(
            {
                "seconds": time.perf_counter() - start,
                "bytes": target.stat().st_size,
                "samples": 64,
                "resolution": [size, size],
                "excluded": excluded,
                "device": scene.cycles.device,
            },
            indent=2,
        )
    )
    print("BAKE COMPLETE", flush=True)
    sys.exit(0)

bpy.ops.object.camera_add()
camera = bpy.context.object
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"
camera.data.sensor_height = 24
camera.data.lens = 24 / (2 * math.tan(math.radians(SNAP["fov"] / 2)))
camera.data.clip_start = SNAP["near"]
camera.data.clip_end = SNAP["far"]
MODE = OUTPUT_MODE
metrics = {
    "mode": MODE,
    "width": scene.render.resolution_x * scene.render.resolution_percentage // 100,
    "height": scene.render.resolution_y * scene.render.resolution_percentage // 100,
    "device": scene.cycles.device,
    "deviceNames": [d.name for d in prefs.devices if d.use],
    "samples": SAMPLES,
    "lensMm": camera.data.lens,
    "sensorFit": "VERTICAL",
    "sensorHeightMm": 24,
    "exposureEV": scene.view_settings.exposure,
    "matchedMeshes": len(matched),
    "hiddenMeshes": unmatched,
    "views": {},
}
for name in VIEWS:
    camera_at(name)
    scene.render.filepath = str(OUT / f"{MODE}-{name}.png")
    start = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    metrics["views"][name] = {"seconds": time.perf_counter() - start}
    print("DONE", MODE, name, metrics["views"][name], flush=True)
    (OUT / f"{MODE}-metrics.json").write_text(json.dumps(metrics, indent=2))
