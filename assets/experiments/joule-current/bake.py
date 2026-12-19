from pathlib import Path
import runpy

folder = Path(__file__).resolve().parent
runpy.run_path(str(folder.parent / "joule-resistance" / "bake.py"))["bake"](folder)
