"""Use the classroom dial artwork unchanged, except for the unknown load label."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'shared'))
import label_utils

tex = sys.argv[1]
# The only inscription is the active title, typeset at runtime on this brass plate.
label_utils.make_nameplate(tex, '')
label_utils.make_cell_sleeve(tex, 'battery_left', pos_at_bottom=True)
label_utils.make_cell_sleeve(tex, 'battery_right', pos_at_bottom=False)

art = runpy.run_path(str(HERE.parent / 'ohm' / 'cards.py'))
plate, text, line, save = (art[k] for k in ('plate', 'text', 'line', 'save'))
plate(26, 8, art['PAPER'])
text(-1.35, 0.20, 'R', 5.9)
text(1.99, -1.1, 'x', 3.75)
save('load_value')

# Reference fractions only. No fictional absolute specimen dimensions.
plate(43, 7, art['PAPER'])
for i in range(21):
    x = -19 + i * 1.9
    line((x, 3.4), (x, 0.8 if i % 10 == 0 else 1.3 if i % 5 == 0 else 2.1), 0.23)
for x, title in ((-19, '0'), (0, 'L/2'), (19, 'L')):
    text(x, -1.45, title, 3.4)
save('sample_ruler')
