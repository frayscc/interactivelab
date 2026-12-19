"""Each digit is upright when rotated to the index at six o'clock."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

out = Path(sys.argv[1])
font_path = next(p for p in (
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
) if Path(p).is_file())

wheel = Image.new('RGB', (1680,1680), '#22242A')
ink = '#FFFAE8'
font = ImageFont.truetype(font_path, 215)
for i in range(10):
    layer = Image.new('RGBA', wheel.size)
    d = ImageDraw.Draw(layer)
    d.text((840,1474), str(i), font=font, fill=ink, anchor='mm')
    d.line((840,1598,840,1661), fill=ink, width=24)
    layer = layer.rotate(-36*i, resample=Image.Resampling.BICUBIC)
    wheel.paste(layer, mask=layer)
for part,mult in [('kilo',1000),('hundred',100),('ten',10),('unit',1)]:
    wheel.resize((768,768), Image.Resampling.LANCZOS).save(out / (part+'_legend.png'))
    scale = Image.new('RGB', (920,288), '#262A30')
    d = ImageDraw.Draw(scale)
    d.rounded_rectangle((8,8,911,279), radius=22, outline='#B8A68E', width=9)
    d.text((460,130),'× '+str(mult), font=ImageFont.truetype(font_path,191), fill=ink, anchor='mm')
    scale.resize((384,120), Image.Resampling.LANCZOS).save(out / (part+'_mark.png'))
