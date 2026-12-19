"""Closed, stationary Cycles holdout for the reverse camera.

blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/optics-angle.py
"""

import os
from pathlib import Path
import sys

source = Path(__file__).with_name("wear-cycles.py")
head, sep, body = source.read_text().partition("for name in RENDER:")
if not sep or "--" in sys.argv:
    raise RuntimeError("Run standalone with wear-cycles.py in place")
os.environ.update(SAMPLES="128", SCALE="100")
exec(compile(head, str(source), "exec"))
OUT = EVIDENCE / "optics"
OUT.mkdir(exist_ok=True)
PREFIX = "E"
assert MATERIAL == "C" and (metrics["width"], metrics["height"]) == (1440, 900)

# match_model checks each visible mesh's transform against scene.json. Keep
# this original closed pose unchanged, including all eleven moving meshes.
rest = {
    "switchClosed": True,
    "mechanicalContactClosed": True,
    "circuitClosed": True,
    "playing": False,
    "switchAngle": 0,
    "theta": 0,
    "screwOffsetMm": 0,
    "bellVib": 0,
    "faultMode": "none",
}
assert all(SNAP["physics"][k] == v for k, v in rest.items())
assert model["matchedMeshes"] == 45 and model["maxMatrixError"] < 1e-7
metrics["physics"] = rest
metrics["sceneSHA256"] = digest(EVIDENCE / "scene.json")
VIEWS["reverse"] = {"pos": [0.06, 0.081, -0.087], "target": [0.066, 0.032, 0]}
RENDER = ["reverse"]
exec(compile(sep + body, str(source), "exec"))
