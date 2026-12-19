from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.042, -0.344, 0.290), (-0.002, 0.002, 0.034), 45),
    ("02-gap.png", (-0.020, -0.118, 0.102), (-0.054, 0.008, 0.044), 50),
    ("03-meter.png", (0.062, -0.095, 0.162), (0.062, 0.020, 0.052), 47),
    ("04-switch.png", (0.090, -0.136, 0.089), (0.052, -0.056, 0.027), 48),
    ("05-wiring.png", (0.019, -0.243, 0.185), (0.001, -0.018, 0.036), 40),
])
