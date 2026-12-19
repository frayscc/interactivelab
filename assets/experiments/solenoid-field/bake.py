from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.05, -0.30, 0.357), (0, 0, 0.034), 48),
    ("02-needles.png", (-0.166, -0.058, 0.177), (-0.087, 0.036, 0.054), 53),
    ("03-winding.png", (0.133, -0.17, 0.105), (0.012, 0.015, 0.057), 55),
    ("04-switch.png", (0.114, -0.156, 0.094), (0.080, -0.064, 0.024), 56),
    ("05-supply.png", (-0.114, -0.138, 0.107), (-0.080, -0.051, 0.022), 56),
])
