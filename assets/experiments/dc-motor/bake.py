from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.042, -0.344, 0.290), (-0.002, 0.002, 0.034), 45),
    ("02-collector.png", (-0.022, -0.111, 0.085), (-0.042, -0.0365, 0.054), 52),
    ("03-rotor.png", (-0.023, -0.087, 0.181), (-0.042, 0.010, 0.054), 50),
    ("04-switch.png", (0.105, -0.105, 0.088), (0.074, -0.034, 0.026), 50),
    ("05-supply.png", (0.124, -0.078, 0.118), (0.076, 0.027, 0.024), 50),
], rotary=True)
