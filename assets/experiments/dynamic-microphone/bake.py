from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
from classroom_bake import bake

bake(EXP, [
    ("01-hero.png", (-0.225, -0.375, 0.267), (0, 0, 0.046), 43),
    ("02-instrument.png", (0.104, -0.160, 0.205), (0.065, -0.052, 0.025), 51),
    ("03-leads.png", (0.010, -0.173, 0.123), (0.005, -0.031, 0.026), 48),
    ("04-grille.png", (0.061, -0.089, 0.123), (-0.012, 0.013, 0.078), 46),
    ("05-microphone.png", (-0.106, -0.230, 0.162), (-0.054, 0.013, 0.078), 48),
    ("06-source.png", (-0.084, -0.132, 0.160), (0.080, 0.012, 0.068), 51),
])
