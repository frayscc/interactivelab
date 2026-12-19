"""Print the two-sided manometer ruler and the socket ratings, 10 px/mm."""
from pathlib import Path
import sys
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "shared"))
from label_utils import load_cjk_font


def tag(out, name, resistance):
    w, h = 512, 200
    card = Image.new("RGB", (w, h), "#f7f2dd")
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle((10, 10, w - 11, h - 11), 8, outline="#354151", width=4)
    draw.text((w / 2, h / 2), f"{resistance} Ω", font=load_cjk_font(125), anchor="mm", fill="#172536")
    card.save(out / f"{name}.png")


def ruler(out):
    paper = Image.new("RGB", (690, 980), "#faf7eb")
    draw = ImageDraw.Draw(paper)
    ink, zero = "#243647", "#c22b18"
    # CAD face spans (-34.5, 28) .. (34.5, 126). Meniscus starts at 78 mm.
    for centre in (145, 545):
        for delta in range(-33, 34):
            y = 480 - delta * 10
            length = 33 if delta % 5 == 0 else 18
            for sign in [-1, 1]:
                x = centre + sign * 72
                draw.line((x, y, x - sign * length, y), fill=zero if not delta else ink, width=5 if delta % 5 == 0 else 3)
            if delta % 10 == 0:
                draw.text((centre, y), str(abs(delta)), font=load_cjk_font(40), anchor="mm", fill=zero if not delta else ink)
        draw.line((centre - 130, 480, centre - 26, 480), fill=zero, width=6)
        draw.line((centre + 26, 480, centre + 130, 480), fill=zero, width=6)
        draw.text((centre, 85), "mm", font=load_cjk_font(37), anchor="mm", fill=ink)
    draw.line((345, 56, 345, 925), fill="#cfc4ae", width=3)
    paper.save(out / "scale_card.png")


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    parallel = sys.argv[2] == "joule-current"
    ruler(directory)
    tag(directory, "jar_tag_l", 5)
    tag(directory, "jar_tag_r", 5 if parallel else 10)
    if parallel:
        tag(directory, "shunt_tag", 5)
