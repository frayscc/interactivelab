"""Product labels, scoped to the measuring instruments and sample stands."""
from pathlib import Path
import sys
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'shared'))
from label_utils import load_cjk_font


def card(filename, text, size=(768, 148)):
    w, h = size
    image = Image.new("RGB", size, "#fff8e5")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((8, 8, w-9, h-9), 8, outline="#4f545b", width=4)
    draw.text((w/2, h/2), text, font=load_cjk_font(round(h*.58)), anchor="mm", fill="#15243a")
    image.save(out / f'{filename}.png')


out = Path(sys.argv[1])
exp = sys.argv[2]
if exp == 'diffusion':
    card('hot_plate', '热水 60 ℃', (550,125))
    card('cold_plate', '冷水 20 ℃', (550,125))
    card('solid_plate', '金 / 铅')
    card('liquid_plate', '水 / 硫酸铜溶液')
    card('gas_plate', '空气 / 二氧化氮')
elif exp == 'lead-cohesion':
    card('mass_plate', '250 g', (440, 165))
elif exp == 'water-adhesion':
    # Printed scale faces the class. The 19 x 79 mm card runs from z=99 to z=178.
    scale = Image.new("RGB", (380, 1580), "#fff8e5")
    ink = "#1b2c3d"
    draw = ImageDraw.Draw(scale)
    draw.text((185, 121), "N", font=load_cjk_font(110), anchor='mm', fill=ink)
    for i in range(51):
        y = 20 * 14 + 24 * i
        long = i % 5 == 0
        color = "#ba392c" if not i else ink
        draw.line((181 if long else 264, y, 375, y), fill=color, width=8 if long else 5)
        if long:
            draw.text((88, y), f'{i/50:.1f}', font=load_cjk_font(75), anchor='mm', fill=color)
    scale.save(out / 'dial_card.png')
