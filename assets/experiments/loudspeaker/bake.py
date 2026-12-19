from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (0.225, -0.375, 0.29), (0, 0, 0.042), 43),
    ("02-instrument.png", (0.104, -0.160, 0.205), (0.065, -0.052, 0.025), 51),
    ("03-leads.png", (0.010, -0.173, 0.123), (0.005, -0.031, 0.026), 48),
    ("04-driver.png", (0.170, -0.084, 0.175), (-0.059, 0.013, 0.078), 42),
    ("05-basket.png", (-0.237, 0.128, 0.150), (-0.071, 0.013, 0.078), 39),
    ("06-source.png", (0.098, -0.061, 0.216), (0.069, 0.024, 0.032), 51),
])
