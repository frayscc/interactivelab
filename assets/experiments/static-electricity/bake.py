from pathlib import Path
import sys
folder = Path(__file__).resolve().parent
sys.path.insert(0, str(folder.parents[1] / "shared"))
from classroom_bake import bake
bake(folder, [
    ("01-hero.png", (0.09,-0.46,0.205),(0,0,0.081),46),
    ("02-pads.png", (-0.107,-0.134,0.108),(-0.06,0.012,0.076),43),
    ("03-pivots.png", (0.042,-0.125,0.208),(0,0.012,0.15),47),
    ("04-insulators.png", (-0.051,-0.148,0.096),(0,0.012,0.082),48),
])
