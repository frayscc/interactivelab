"""From repository root, run with Blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/hybrid-bake.py -- C.

Atlas packaging runs in a separate Python process (TERM_PYTHON).
Set SIZE=4096 SAMPLES=512 for the larger offline validation.
Run again with SKY=1 and the same SIZE to bake the occluded HDR sky only,
using the completed indirect atlas and leaving it unchanged.
"""

import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

# Build the exact same static scene and D rig as the Cycles evidence camera.
wear = Path(__file__).with_name("wear-cycles.py")
source, split, _ = wear.read_text().partition("bpy.ops.object.camera_add()")
if not split:
    raise RuntimeError("Review wear-cycles.py camera setup")
exec(compile(source, str(wear), "exec"))
assert MATERIAL == "C"
SIZE = int(os.getenv("SIZE", 2048))
SAMPLES = int(os.getenv("SAMPLES", 256))
CALIBRATE = os.getenv("CALIBRATE") == "1"
SKY = os.getenv("SKY") == "1"
if SKY and CALIBRATE:
    raise ValueError("Choose one of SKY or CALIBRATE")
BUILD = BUILD / "hybrid"
BUILD.mkdir(exist_ok=True)
OUT = EVIDENCE / "hybrid"
OUT.mkdir(exist_ok=True)
PYTHON = os.getenv("TERM_PYTHON", str(BUILD.parent / "venv/bin/python"))
if SKY:
    indirect = json.loads((OUT / "bake.json").read_text())
    assert SIZE == indirect["atlas"]["size"]
    assert digest(ASSET) == indirect["assetSHA256"]
    assert digest(HDR) == indirect["hdrSHA256"]
    assert digest(BUILD / "indirect.exr") == indirect["exrSHA256"]
    assert digest(BUILD / "uv.json") == indirect["uvSHA256"]


def glb_meshes(filename):
    raw = filename.read_bytes()
    n, tag = struct.unpack_from("<II", raw, 12)
    assert tag == 0x4E4F534A
    doc = json.loads(raw[20 : 20 + n])

    def read(index, cols):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        dtype = {5123: "<u2", 5125: "<u4", 5121: "u1", 5126: "<f4"}[
            accessor["componentType"]
        ]
        width = np.dtype(dtype).itemsize
        return np.ndarray(
            (accessor["count"], cols),
            dtype=dtype,
            buffer=raw,
            offset=28 + n + view.get("byteOffset", 0) + accessor.get("byteOffset", 0),
            strides=(view.get("byteStride", cols * width), width),
        )

    out = {}
    for node in doc["nodes"]:
        if "mesh" not in node:
            continue
        (primitive,) = doc["meshes"][node["mesh"]]["primitives"]
        indices = read(primitive["indices"], 1).reshape(-1, 3).astype(np.uint32)
        pos = read(primitive["attributes"]["POSITION"], 3)
        out[node["name"]] = (pos, indices)
    return out


def moves(obj):
    while obj:
        if obj.name.startswith(
            ("moving_armature", "contact_screw", "switch_lever", "bell_gong")
        ):
            return True
        obj = obj.parent
    return False


def key(obj):
    return obj.name.replace("contact_locknut.001", "contact_locknut001").replace(
        "contact_screw.001", "contact_screw001"
    )


def collect():
    original = glb_meshes(ASSET)
    static, moving = {}, []
    arrays = {}
    for obj in scene.objects:
        if obj.type != "MESH" or obj.name not in original:
            continue
        if obj.hide_render:
            continue
        name = key(obj)
        if moves(obj):
            moving.append(name)
            obj.hide_render = True
            obj.hide_viewport = True
            continue
        static[name] = obj
        positions, indices = original[obj.name]
        converted = positions[:, [0, 2, 1]] * np.array([1, -1, 1], dtype="f")
        coords = np.empty(len(obj.data.vertices) * 3, dtype="f")
        obj.data.vertices.foreach_get("co", coords)
        vertices = np.empty(len(obj.data.loops), dtype=np.int32)
        obj.data.loops.foreach_get("vertex_index", vertices)
        # Blender may reindex vertices on import. Its triangle *corner*
        # order must still match glTF before attaching the lightmap UVs.
        if not np.allclose(
            converted[indices.reshape(-1)],
            coords.reshape(-1, 3)[vertices],
            atol=1e-7,
            rtol=0,
        ):
            raise RuntimeError("Imported corner order mismatch: " + name)
        shape = np.asarray(obj.matrix_world, dtype="f")[:3, :3]
        arrays[name + "-position"] = np.ascontiguousarray((converted @ shape.T) * 1000)
        arrays[name + "-index"] = indices
    assert len(static) == 34 and len(moving) == 11 and len(model["hiddenMeshes"]) == 5
    arrays["names"] = np.array(sorted(static))
    print("Motion excluded", moving, flush=True)
    if SKY:
        layout = indirect["atlas"]
        assert sorted(layout["meshes"]) == sorted(static)
        assert sorted(indirect["excludedMotion"]) == sorted(moving)
        assert sorted(indirect["excludedSchematic"]) == sorted(model["hiddenMeshes"])
        return static, moving, layout, (BUILD / "uv.json").read_bytes()
    with TemporaryDirectory(prefix="bell-atlas-") as folder:
        tmp = Path(folder)
        np.savez(tmp / "triangles.npz", **arrays)
        subprocess.run(
            [
                PYTHON,
                str(Path(__file__).with_name("hybrid-atlas.py")),
                folder,
                str(SIZE),
            ],
            check=True,
        )
        layout = json.loads((tmp / "layout.json").read_text())
        uv_bytes = (tmp / "uv.json").read_bytes()
    return static, moving, layout, uv_bytes


start = time.perf_counter()
static, moving, layout, uv_bytes = collect()


def merge_for_bake(static, atlas):
    # Combining receivers avoids recompiling one Cycles scene per object.
    # Keep split normals, world positions and the active *render* UV intact;
    # bake only to the separate atlas. The runtime GLB stays byte-identical.
    coords = []
    faces = []
    normals = []
    texcoords = []
    materials = []
    slots = []
    zero_uv = []
    offset = 0
    for name in sorted(static):
        obj = static[name]
        mesh = obj.data
        assert len(obj.material_slots) == 1
        mat = obj.material_slots[0].material
        if mat not in materials:
            materials.append(mat)
        slots.extend([materials.index(mat)] * len(mesh.polygons))
        xyz = np.empty(len(mesh.vertices) * 3, dtype="f")
        mesh.vertices.foreach_get("co", xyz)
        mat4 = np.array(obj.matrix_world, dtype="f")
        coords.extend(xyz.reshape(-1, 3) @ mat4[:3, :3].T + mat4[:3, 3])
        loop_count = len(mesh.loops)
        verts = np.empty(loop_count, dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", verts)
        faces.extend(verts.reshape(-1, 3) + offset)
        offset += len(mesh.vertices)
        nn = np.empty(loop_count * 3, dtype="f")
        mesh.corner_normals.foreach_get("vector", nn)
        world = nn.reshape(-1, 3) @ np.linalg.inv(mat4[:3, :3])
        normals.extend(
            world / np.maximum(np.linalg.norm(world, axis=1, keepdims=True), 1e-8)
        )
        uv = np.zeros(loop_count * 2, dtype="f")
        if mesh.uv_layers.active:
            mesh.uv_layers.active.data.foreach_get("uv", uv)
        else:
            zero_uv.append(name)
        texcoords.append(uv)
        obj.hide_render = obj.hide_viewport = True
    merged = bpy.data.meshes.new("Static bake proxy")
    merged.from_pydata(
        np.array(coords).tolist(), [], np.array(faces).tolist(), shade_flat=False
    )
    merged.update()
    for m in materials:
        merged.materials.append(m)
    merged.polygons.foreach_set("material_index", np.array(slots, dtype=np.int32))
    merged.normals_split_custom_set(np.array(normals).tolist())
    color = merged.uv_layers.new(name="UVMap")
    color.data.foreach_set("uv", np.concatenate(texcoords))
    lighting = merged.uv_layers.new(name="Indirect", do_init=False)
    lighting.data.foreach_set(
        "uv", np.array([uv for k in sorted(static) for uv in atlas[k]], dtype="f")
    )
    color = merged.uv_layers["UVMap"]
    color.active_render = True
    merged.uv_layers.active = lighting
    for mat in materials:
        tree = mat.node_tree
        for node in tree.nodes:
            if node.type in ("UVMAP", "NORMAL_MAP"):
                node.uv_map = color.name
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = target
        tree.nodes.active = node
    obj = bpy.data.objects.new("Static bell", merged)
    scene.collection.objects.link(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    assert color.active_render and merged.uv_layers.active.name == "Indirect"
    print("Merged", len(merged.polygons), len(materials), zero_uv, flush=True)
    return {
        "staticTriangles": len(merged.polygons),
        "materials": len(materials),
        "noSourceUV": zero_uv,
    }


uvs = json.loads(uv_bytes)
target = bpy.data.images.new(
    "Indirect", width=SIZE, height=SIZE, float_buffer=True, alpha=False
)
target.colorspace_settings.name = "Non-Color"
proxy = merge_for_bake(static, uvs)
scene.render.bake.margin = layout["bakeMargin"]
scene.render.bake.margin_type = "EXTEND"
scene.render.bake.use_clear = True
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
scene.cycles.sample_clamp_indirect = 8
if CALIBRATE:
    # Remove all other illumination and use a single white sun of irradiance pi.
    # Horizontal unoccluded texels measure pi / pi, so the indirect bake
    # expected by lightMapIntensity in r170 uses pi as a natural starting scale.
    scene.cycles.device = "CPU"
    scene.world.node_tree.nodes.get("Background").inputs["Strength"].default_value = 0
    for lamp in scene.objects:
        if lamp.type != "LIGHT":
            continue
        lamp.data.energy = np.pi if lamp.name.startswith("key") else 0
        lamp.data.angle = 0
        lamp.data.color = (1, 1, 1)
        lamp.rotation_euler = (0, 0, 0)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT"}, uv_layer="Indirect")
    rgba = np.empty(SIZE * SIZE * 4, dtype="f")
    target.pixels.foreach_get(rgba)
    rgb = rgba.reshape(SIZE, SIZE, 4)[:, :, :3]
    check = {
        "mode": "DIFFUSE / DIRECT only",
        "device": "CPU",
        "samples": SAMPLES,
        "size": SIZE,
        "normalIrradiance": math.pi,
        "environment": 0,
        "peak": float(rgb.max()),
        "p99": float(np.quantile(rgb, 0.99)),
    }
    assert abs(check["peak"] - 1) < 1e-4 and abs(check["p99"] - 1) < 0.01
    (OUT / "bake-calibration.json").write_text(json.dumps(check, indent=2) + "\n")
    print("CALIBRATED", check, flush=True)
    sys.exit(0)
rig = {k: v for k, v in RIG.items() if k != "views"}
if SKY:
    assert rig == indirect["rig"] and rig["env"] == 0.42
    lights = {obj.name: obj for obj in scene.objects if obj.type == "LIGHT"}
    assert set(lights) == {"key", "fill"}
    for name, lamp in lights.items():
        lamp.data.energy = 0
        lamp.hide_render = True
        rig[name] = {**rig[name], "intensity": lamp.data.energy}
    assert (
        abs(
            scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value
            - rig["env"]
        )
        < 1e-6
    )
pass_name = "DIRECT" if SKY else "INDIRECT"
before = time.perf_counter()
bpy.ops.object.bake(type="DIFFUSE", pass_filter={pass_name}, uv_layer="Indirect")
after = time.perf_counter()
rgba = np.empty(SIZE * SIZE * 4, dtype="f")
target.pixels.foreach_get(rgba)
rgb = rgba.reshape(SIZE, SIZE, 4)[:, :, :3]
assert np.isfinite(rgb).all() and rgb.max() > 0.001
for name, data in layout["meshes"].items():
    pairs = np.array(uvs[name]).reshape(-1, 3, 2)
    centers = np.floor(pairs.mean(axis=1) * SIZE).astype(int)
    val = rgb[centers[:, 1], centers[:, 0]].mean(axis=1)
    data["meanAtCentroids"] = float(np.mean(val))
    data["darkCentroids"] = int((val < 1e-6).sum())

scene.view_settings.view_transform = "Raw"
scene.view_settings.look = "None"
scene.view_settings.exposure = 0
scene.view_settings.gamma = 1
settings = scene.render.image_settings
settings.file_format = "OPEN_EXR"
settings.color_mode = "RGB"
settings.color_depth = "16"
settings.exr_codec = "ZIP"
output = BUILD / ("sky.exr" if SKY else "indirect.exr")
target.save_render(str(output), scene=scene)
if SKY:
    assert digest(BUILD / "indirect.exr") == indirect["exrSHA256"]
    assert (BUILD / "uv.json").read_bytes() == uv_bytes
else:
    (BUILD / "uv.json").write_bytes(uv_bytes)
metadata = {
    "asset": ASSET.name,
    "assetSHA256": digest(ASSET),
    "hdrSHA256": digest(HDR),
    "rig": rig,
    "device": scene.cycles.device,
    "devices": devices,
    "blender": bpy.app.version_string,
    "mode": f"DIFFUSE / {pass_name} only",
    "samples": SAMPLES,
    "bounces": scene.cycles.max_bounces,
    "seed": scene.cycles.seed,
    "clampIndirect": scene.cycles.sample_clamp_indirect,
    "excludedMotion": moving,
    "excludedSchematic": model["hiddenMeshes"],
    "exrBytes": output.stat().st_size,
    "exrSHA256": digest(output),
    "uvBytes": (BUILD / "uv.json").stat().st_size,
    "uvSHA256": digest(BUILD / "uv.json"),
    "bakeSeconds": after - before,
    "elapsedSeconds": time.perf_counter() - start,
    "rawPeak": float(rgb.max()),
    "rawMean": float(rgb.mean()),
    "proxy": proxy,
    "atlas": layout,
}
if SKY:
    metadata["indirectSHA256"] = indirect["exrSHA256"]
    assert metadata["uvSHA256"] == indirect["uvSHA256"]
(OUT / ("sky.json" if SKY else "bake.json")).write_text(
    json.dumps(metadata, indent=2) + "\n"
)
print(
    "DONE",
    SIZE,
    SAMPLES,
    metadata["bakeSeconds"],
    metadata["rawPeak"],
    metadata["rawMean"],
    metadata["exrBytes"],
    flush=True,
)
