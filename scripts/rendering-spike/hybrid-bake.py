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


sys.path.insert(0, str(ROOT / "assets/shared"))
from light_atlas import glb_meshes, merge_for_bake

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


uvs = json.loads(uv_bytes)
target = bpy.data.images.new(
    "Indirect", width=SIZE, height=SIZE, float_buffer=True, alpha=False
)
target.colorspace_settings.name = "Non-Color"
proxy = merge_for_bake(static, uvs, scene, target)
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
