from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path[:0] = [str(EXP.parents[1] / 'shared'), str(EXP.parent / 'ohm')]
from bake_meters import bake

bake(EXP)
