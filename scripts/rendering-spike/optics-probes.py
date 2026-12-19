"""Run from the repository root after term-assets.mjs.

SAMPLES=96 blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/optics-probes.py
Set ADD_FLANGE_FACES=1 to reuse the original ten captures and their calibration.
The existing term Python venv supplies Pillow for the preview sheet only.
"""

import json
import os
from pathlib import Path
import subprocess
import sys


def contact_sheet():
    from PIL import Image, ImageDraw, ImageFont

    folder = Path(sys.argv[2])
    info = json.loads((folder / "probes.json").read_text())
    width, height = info["width"], info["height"]
    w, h = 480, 240
    count = len(info["captures"])
    grid = Image.new("RGB", (2 * w + 12, ((count + 1) // 2) * (h + 32) + 6), "#1c2422")
    draw = ImageDraw.Draw(grid)
    font = ImageFont.load_default(size=15)
    for i, item in enumerate(info["captures"]):
        raw = sys.stdin.buffer.read(width * height * 3)
        im = Image.frombytes("RGB", (width, height), raw)
        x, y = 4 + (i % 2) * (w + 4), (i // 2) * (h + 32)
        grid.paste(im.resize((w, h), Image.Resampling.LANCZOS), (x, y + 30))
        title = item["id"] + "  /  " + " + ".join(item["receivers"])
        draw.text((x + 8, y + 7), title, fill="white", font=font)
    grid.save(folder / "probes.jpg", quality=95, subsampling=0)


if "--sheet" in sys.argv:
    contact_sheet()
    sys.exit(0)

import bpy
import numpy as np

# Reuse the hybrid PANO camera, calibration and C + D import exactly. The
# hybrid capture loop is deliberately skipped. Existing EXRs stay untouched.
base = Path(__file__).with_name("hybrid-probes.py")
prefix, sep, _ = base.read_text().partition("cam = configure_camera()")
if not sep:
    raise RuntimeError("Review hybrid-probes.py PANO setup")
os.environ["PROBE_ROOT"] = (
    "assets/experiments/electric-bell/build/rendering-spike/optics"
)
os.environ["PROBE_LOG"] = "docs/rendering-evidence/optics"
os.environ.setdefault("SAMPLES", "96")
exec(compile(prefix, str(base), "exec"))
assert len(model["hiddenMeshes"]) == 5 and len(dynamic) == 11
assert not any(o.visible_camera for o in scene.objects if o.type == "LIGHT")
plane = -0.004


def split(name):
    """Copy disjoint triangles by world X with original loop normals and UVs."""
    original = mesh[name]
    src = original.data
    assert len(src.materials) == 1
    xyz = np.array([v.co[:] for v in src.vertices], dtype="f")
    x = np.array([(original.matrix_world @ v.co).x for v in src.vertices])
    faces = np.array([p.vertices[:] for p in src.polygons])
    left = (x[faces] < plane).all(axis=1)
    right = (x[faces] > plane).all(axis=1)
    assert np.all(left ^ right) and left.sum() == right.sum()
    normals = np.array([v.vector[:] for v in src.corner_normals])
    halves = {}
    for id, mask in (("L", left), ("R", right)):
        subset = name + "_" + id
        used, inverse = np.unique(faces[mask].reshape(-1), return_inverse=True)
        geo = bpy.data.meshes.new(subset)
        geo.from_pydata(
            xyz[used].tolist(), [], inverse.reshape(-1, 3).tolist(), shade_flat=False
        )
        geo.update()
        geo.materials.append(src.materials[0])
        loops = np.repeat(mask, 3)
        geo.normals_split_custom_set(normals[loops].tolist())
        for uv in src.uv_layers:
            tex = geo.uv_layers.new(name=uv.name, do_init=False)
            arr = np.array([v.uv[:] for v in uv.data], dtype="f")[loops]
            tex.data.foreach_set("uv", arr.ravel())
            tex.active_render = uv.active_render
        obj = bpy.data.objects.new(subset, geo)
        scene.collection.objects.link(obj)
        obj.matrix_world = original.matrix_world.copy()
        obj.hide_render = True
        halves[id] = obj
    return halves


pieces = {name: split(name) for name in ("coil_bobbin_left", "coil_flanges")}
# Y-up mm from the actual C GLB. For a flange, use the centre between the
# paired end plates, just above its winding OD. At shaft height the camera
# would be trapped inside the opaque copper envelope.
specs = {
    "coilL": ([-24, 27, 12.5], "coil_bobbin_left", ["u_core"], "R"),
    "coilR": ([16, 27, 12.5], "coil_bobbin_left", ["u_core"], "L"),
    "flangeL": ([-24, 39.8, 12.5], "coil_flanges", [], "R"),
    "flangeR": ([16, 39.8, 12.5], "coil_flanges", [], "L"),
    "core": ([-4, 27, 46], "u_core", [], None),
    "strap": ([-4, 34.1, 54], "core_strap", [], None),
    "spring": ([-20.5, 27, -21.5], "spring_strip", [], None),
    "rod": ([36.6, 27, -21.115], "hammer_rod", [], None),
    "armature": ([-4, 27, -17.75], "armature_bar", [], None),
    "cap": ([79, 45.7, 14.1], "bell_cap_nut", [], None),
}
# The outer faces see a different hemisphere from the upper rims. Capture
# 0.25 mm beyond each end plate. The shaft crossing the origin is excluded.
faces = {
    "flangeLF": ([-24, 27, 31.45], "coil_flanges", ["u_core"], "R"),
    "flangeRF": ([16, 27, 31.45], "coil_flanges", ["u_core"], "L"),
    "flangeLB": ([-24, 27, -6.45], "coil_flanges", ["u_core"], "R"),
    "flangeRB": ([16, 27, -6.45], "coil_flanges", ["u_core"], "L"),
}

cam = configure_camera()
reused = {}
if os.getenv("ADD_FLANGE_FACES") == "1":
    previous = json.loads((evidence / "probes.json").read_text())
    reused = {p["id"]: p for p in previous["captures"] if p["id"] in specs}
    assert reused.keys() == specs.keys() and previous["width"] == size
    check = previous["calibration"]
    assert digest(directory / check["file"]) == check["sha256"]
else:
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
    "cameraVisibleLights": [],
    "motionExclusion": sorted(dynamic),
    "splitWorldX": plane,
    "splitTriangles": {
        o.name: len(o.data.polygons) for part in pieces.values() for o in part.values()
    },
    "calibration": check,
    "captures": [],
}
if reused:
    for key, value in log.items():
        if key != "captures":
            assert previous[key] == value, key
preview = bytearray()
for id, (mm, receiver, extra, retained) in {**specs, **faces}.items():
    position = [c / 1000 for c in mm]
    excluded = dynamic.union([receiver], extra)
    assert excluded <= visible
    included = visible - excluded
    for name, obj in mesh.items():
        obj.hide_render = name in excluded
    for name, halves in pieces.items():
        for side, obj in halves.items():
            obj.hide_render = not (name == receiver and retained == side)
            if not obj.hide_render:
                included.add(obj.name)
    rendered = {
        webname(o) for o in scene.objects if o.type == "MESH" and not o.hide_render
    }
    assert not rendered.intersection(dynamic.union(model["hiddenMeshes"], excluded))
    assert rendered == included.union({"Plane"}), rendered.symmetric_difference(
        included
    )
    item = {
        "id": id,
        "position": position,
        "file": f"probe-{id}.exr",
        "receivers": [receiver],
        "exclude": sorted(excluded),
    }
    if id in reused:
        stats = reused[id]
        assert all(stats[k] == v for k, v in item.items())
        assert stats["includedMeshes"] == sorted(included)
        assert digest(directory / item["file"]) == stats["sha256"]
    else:
        cam.location = bvec(position)
        stats = capture(item["file"], size, samples)
        stats["device"] = scene.cycles.device
        print("PROBE", id, stats["seconds"], stats["peak"], stats["mean"], flush=True)
    manifest["probes"].append(item)
    log["captures"].append({**item, **stats, "includedMeshes": sorted(included)})
    im = bpy.data.images.load(str(directory / stats["file"]), check_existing=False)
    pixels = np.empty(size * (size // 2) * 4, dtype="f")
    im.pixels.foreach_get(pixels)
    bpy.data.images.remove(im)
    rgb = np.maximum(pixels.reshape(size // 2, size, 4)[::-1, :, :3], 0)
    preview.extend(np.rint(255 * (rgb / (1 + rgb)) ** (1 / 2.2)).astype("u1").tobytes())

(directory / "probes.json").write_text(json.dumps(manifest, indent=2) + "\n")
(evidence / "probes.json").write_text(json.dumps({**log, **manifest}, indent=2) + "\n")
subprocess.run(
    [
        os.getenv("TERM_PYTHON", str(BUILD / "venv/bin/python")),
        __file__,
        "--sheet",
        str(evidence),
    ],
    input=preview,
    check=True,
)
