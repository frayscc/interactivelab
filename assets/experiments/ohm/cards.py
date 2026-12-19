"""Silkscreen artwork, measured in mm from each plate's centre (y points up)."""
from pathlib import Path
import math
import sys
from PIL import Image, ImageDraw, ImageFont

INK = '#152634'
NAVY = '#264c70'
PAPER = '#faf8ed'
DEST = Path(sys.argv[1])
PX = 30
FONT = next(path for path in (
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
) if Path(path).is_file())


def plate(width, height, colour):
    global image, draw, midx, midy
    image = Image.new('RGB', (width*PX, height*PX), colour)
    draw = ImageDraw.Draw(image)
    midx, midy = width*0.5, height*0.5


def coord(x, y):
    return round((midx+x)*PX), round((midy-y)*PX)


def line(a, b, w, ink=INK):
    draw.line([coord(*a), coord(*b)], fill=ink, width=round(PX*w))


def text(x, y, msg, size, ink=INK):
    font = ImageFont.truetype(FONT, round(PX*size))
    draw.text(coord(x, y), msg, anchor='mm', font=font, fill=ink)


def save(name):
    image.resize((image.width//2, image.height//2), Image.Resampling.LANCZOS).save(DEST / (name+'.png'))


def radial(i, radius):
    t = math.radians(-46+92*i/30)
    return math.sin(t)*radius, math.cos(t)*radius-17


for meter, symbol, low, high, ports in (
    ('current', 'A', ('0', '0.2', '0.4', '0.6'), ('0', '1', '2', '3'), ('−', '0.6', '3')),
    ('voltage', 'V', ('0', '1', '2', '3'), ('0', '5', '10', '15'), ('−', '3', '15'))
):
    plate(69, 48, PAPER)
    for i in range(30):
        line(radial(i, 35), radial(i+1, 35), 0.22)
        line(radial(i, 30.8), radial(i+1, 30.8), 0.19)
    for i in range(31):
        major = i % 10 == 0
        half = i % 5 == 0
        line(radial(i, 29 if major else 29.9 if half else 30.8),
             radial(i, 36 if major else 35.6 if half else 35),
             0.57 if major else 0.45 if half else 0.29)
        if major:
            text(*radial(i, 38.5), high[i//10], 3.75, NAVY)
            text(*radial(i, 25.9), low[i//10], 4.10)
    text(0, -4.3, symbol, 9)
    line((-2,-9.1),(2,-9.1),0.35)
    for x in [-2, -0.35, 1.3]:
        line((x,-10.1),(x+0.75,-10.1),0.28)
    text(23, -16.6, '2.5', 3.0, NAVY)
    text(-23, -16.6, 'DC', 3.0, NAVY)
    save(meter+'_card')
    plate(72,22,'#34745e')
    for i,label in enumerate(ports):
        x = -24+24*i
        draw.ellipse([coord(x-5.8,7.8),coord(x+5.8,-3.8)],outline=PAPER,width=6)
        text(x+6.9,-6.4,label,4.7,PAPER)
    save(meter+'_strip')

# atlas UV selects the plug-in coil label. Blank gutters prevent mip bleed.
plate(26, 40, PAPER)
for i in range(5):
    text(0,16-i*8,str(5*(i+1))+' Ω',5.3)
save('load_value')
