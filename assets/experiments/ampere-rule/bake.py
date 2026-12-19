from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.076, -0.395, 0.211), (0, 0, 0.085), 45),
    ("02-winding.png", (-0.098, -0.145, 0.181), (-0.034, 0, 0.130), 49),
    ("03-cuff.png", (0.160, -0.075, 0.116), (0.075, 0, 0.117), 58),
    ("04-switch.png", (0.114, -0.156, 0.094), (0.080, -0.064, 0.024), 56),
    ("05-supply.png", (-0.114, -0.138, 0.107), (-0.080, -0.051, 0.022), 56),
])
