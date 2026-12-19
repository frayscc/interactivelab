from pathlib import Path
import runpy
folder = Path(__file__).resolve().parent
runpy.run_path(str(folder.parent / "electroscope" / "bake.py"))["bake"](folder, [
    ("01-hero.png", (0.13,-0.42,0.31),(0,0,0.043),47),
    ("02-die.png", (0.027,-0.084,0.127),(0,0.018,0.081),48),
    ("03-limiter.png", (-0.11,-0.061,0.079),(-0.079,0.018,0.024),44),
    ("04-polarity.png", (-0.088,-0.143,0.127),(-0.08,-0.051,0.027),49),
], [("lens",(0.9,0.012,0.043),0.39)])
