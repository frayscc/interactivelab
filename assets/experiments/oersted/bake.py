from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.064, -0.31, 0.32), (0, 0, 0.030), 46),
    ("02-compass.png", (0.035, -0.054, 0.163), (0, 0.012, 0.035), 51),
    ("03-conductor.png", (0.066, -0.087, 0.093), (0, -0.024, 0.046), 53),
    ("04-switch.png", (0.114, -0.156, 0.094), (0.080, -0.064, 0.024), 56),
    ("05-supply.png", (-0.114, -0.138, 0.107), (-0.080, -0.042, 0.022), 56),
])
