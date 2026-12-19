"""Instrument markings, aligned with the physical 1 mm per degree scale."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'shared'))
from label_utils import load_cjk_font

out = Path(sys.argv[1])
ink = '#192a38'
for item, text, w, h in [
    ('water_tag', '水   100 g', 720, 220), ('oil_tag', '食用油   100 g', 720, 220),
    ('power_fascia', '双路恒功率    60 W × 2', 1320, 240),
]:
    card = Image.new('RGB', (w,h), '#fff8e6')
    pen = ImageDraw.Draw(card)
    pen.rounded_rectangle((14,14,w-15,h-15),9,outline='#635541',width=4)
    pen.text((w/2,h/2), text, font=load_cjk_font(94), anchor='mm', fill=ink)
    card.save(out / (item + '.png'))
ruler = Image.new('RGB', (360,1920), '#faf6e9')
pen = ImageDraw.Draw(ruler)
for tick in range(91):
    y = (140-44-tick)*20
    if tick == 0:
        continue
    pen.line((135,y,224 if tick%10==0 else 198 if tick%5==0 else 172,y), fill=ink, width=6 if tick%5==0 else 3)
    if tick%10==0:
        pen.text((285,y),str(tick),font=load_cjk_font(85),anchor='mm',fill=ink)
pen.text((278,44),'℃',font=load_cjk_font(62),anchor='mm',fill=ink)
ruler.save(out / 'therm.png')
