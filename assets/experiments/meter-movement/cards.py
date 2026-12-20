"""Pack both scales in one atlas. The lower half is selected for voltage."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import subprocess
import sys

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parents[1] / 'shared'))
from label_utils import make_nameplate

dest = Path(sys.argv[1])
make_nameplate(str(dest), '磁电式表头')
subprocess.run([sys.executable, str(here.parent / 'ohm' / 'cards.py'), str(dest)], check=True)

# 2.5:1 scale from the original 69×48 card, with the central mechanism exposed.
dial = Image.new('RGB', (1035, 804), '#faf8ed')
ports = Image.new('RGB', (590, 680), '#34745e')
font = next(p for p in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf',
                        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
                        'C:/Windows/Fonts/arialbd.ttf') if Path(p).is_file())
for row, (name, labels) in enumerate([('current', ('−', '0.6 A', '3 A')), ('voltage', ('−','3 V','15 V'))]):
    im = Image.open(dest / (name + '_card.png'))
    # Original card top y=70.5 mm, new bottom y=3.5 mm.
    dial.paste(im.crop((0,0,1035,402)), (0,row*402))
    draw = ImageDraw.Draw(ports)
    for x, text in zip((95,295,495), labels):
        y = row*340
        draw.ellipse((x-72,y+68,x+72,y+212), outline='#e7f0d8', width=3)
        draw.text((x,y+266), text, fill='#f8f6e8', anchor='mm', font=ImageFont.truetype(font,54))
dial.save(dest / 'dial.png')
ports.save(dest / 'terminal_card.png')
