"""Unwrap static bell primitives in one atlas; never rewrite the GLB.

Called by hybrid-bake.py using an isolated Python with xatlas and numpy.
The output is per-corner UVs in original glTF index order, bottom-up for
Three's EXRLoader with flipY=false.
"""

import json
import sys
from pathlib import Path
import numpy as np
import xatlas

directory = Path(sys.argv[1])
size = int(sys.argv[2])
source = np.load(directory / "triangles.npz")
charts = xatlas.ChartOptions()
options = xatlas.PackOptions()
options.resolution = size
options.padding = max(5, round(size / 256))
options.bilinear = True
atlas = xatlas.Atlas()
for name in source["names"]:
    atlas.add_mesh(source[name + "-position"], source[name + "-index"])

atlas.generate(charts, options)
assert atlas.atlas_count == 1, "Static primitives must fit into one atlas"
scale = max(atlas.width, atlas.height)
margin = max(1, int(options.padding * size / scale * 0.44))
uvs = {}
stats = {}
for i, name in enumerate(source["names"]):
    mapping, indices, texcoords = atlas[i]
    original = source[name + "-index"]
    if not np.array_equal(mapping[indices], original):
        raise RuntimeError(f"Input index order changed on {name}")
    # xatlas estimates its image size. Preserve chart aspect ratio and add
    # a safe margin at the texture border for bilinear interpolation.
    uv = texcoords[indices].astype("f")
    dims = np.array([atlas.width, atlas.height], dtype="f")
    uv = 0.5 + (uv - 0.5) * dims / scale * (1 - 2 * (margin + 1) / size)
    if not (np.isfinite(uv).all() and np.min(uv) > 0 and np.max(uv) < 1):
        raise RuntimeError(f"UVs outside the atlas for {name}")
    a, b = (uv[:, 1] - uv[:, 0]), (uv[:, 2] - uv[:, 0])
    area = np.abs(a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]) * 0.5
    original_tri = source[name + "-position"][original]
    raw = np.cross(
        original_tri[:, 1] - original_tri[:, 0], original_tri[:, 2] - original_tri[:, 0]
    )
    if not np.array_equal(area == 0, np.all(raw == 0, axis=1)):
        raise ValueError(f"A nondegenerate source face was lost in {name}")
    stats[name] = {
        "triangles": int(len(uv)),
        "islands": atlas.get_mesh_chart_count(i),
        "uvArea": float(np.sum(area)),
        "collapsed": int((area == 0).sum()),
    }
    uvs[name] = np.round(uv.flatten().astype("d"), 8).tolist()
(directory / "uv.json").write_text(json.dumps(uvs, separators=(",", ":")))
result = {
    "xatlas": xatlas.__version__,
    "rawSize": [atlas.width, atlas.height],
    "size": size,
    "padding": options.padding,
    "bakeMargin": margin,
    "charts": atlas.chart_count,
    "coveredFraction": sum(v["uvArea"] for v in stats.values()),
    "collapsed": sum(v["collapsed"] for v in stats.values()),
    "meshes": stats,
}
(directory / "layout.json").write_text(json.dumps(result, indent=2))
print(
    "PACKED",
    atlas.width,
    atlas.height,
    result["charts"],
    result["coveredFraction"],
    result["collapsed"],
    flush=True,
)
