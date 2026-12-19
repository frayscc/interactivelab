"""Sample Blender's actual AgX / None display transform with a log-spaced RGB test chart."""

from pathlib import Path
import json
import hashlib
import tempfile
import bpy
import numpy as np

out = Path("assets/experiments/electric-bell/build/rendering-spike/hybrid")
out.mkdir(exist_ok=True, parents=True)
size = 65
scene = bpy.context.scene
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "None"
scene.view_settings.exposure = 0
scene.view_settings.gamma = 1
scene.render.dither_intensity = 0
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "16"
img = bpy.data.images.new(
    "test chart", size * size, size, alpha=False, float_buffer=True
)
# Flatten B,G,R in C order so that adjacent X samples change red in WebGL.
b, g, r = np.indices((size, size, size), dtype=np.float32)
rgb = np.stack([r, g, b], axis=-1)
rgba = np.ones((*r.shape, 4), dtype=np.float32)
rgba[..., :3] = (2 ** (rgb * 20 / (size - 1)) - 1) / 4096
img.pixels.foreach_set(rgba.reshape(-1))
with tempfile.TemporaryDirectory() as folder:
    filename = folder + "/agx.png"
    img.save_render(filename, scene=scene)
    display = bpy.data.images.load(filename)
    display.colorspace_settings.name = "Non-Color"
    display.pixels.foreach_get(rgba.reshape(-1))
assert np.max(np.abs(rgba[32, 32, 32, :3] - 0.5)) < 0.12
assert rgba[0, 0, 38, 0] > rgba[0, 0, 38, 2]
path = out / "agx.bin"
# Store the sRGB code values. The shader converts these back to linear output.
rgba.astype("<f2").tofile(path)
result = dict(
    blender=bpy.app.version_string,
    transform=scene.view_settings.view_transform,
    look=scene.view_settings.look,
    display=scene.display_settings.display_device,
    precision=scene.render.image_settings.color_depth,
    grid=size,
    gray=rgba[32, 32, 32, :3].tolist(),
    sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
)
Path("docs/rendering-evidence/hybrid/color.json").write_text(
    json.dumps(result, indent=2) + "\n"
)
print(result)
