"""Render additional Cycles frames with the exact moving matrices captured from the browser."""

from pathlib import Path
import sys

source = Path(__file__).with_name("wear-cycles.py")
head, sep, body = source.read_text().partition("for name in RENDER:")
if not sep or "--" in sys.argv:
    raise RuntimeError("Run standalone with wear-cycles.py in place")
exec(compile(head, str(source), "exec"))
OUT = EVIDENCE / "hybrid"
PREFIX = "E"
assert MATERIAL == "C"
for state, view in [("open", "lever"), ("strike", "hammer")]:
    data = json.loads((OUT / f"pose-{state}.json").read_text())
    matrices = data["matrices"]
    assert len(matrices) == 11
    wanted = {}
    for key, values in matrices.items():
        name = key.replace("contact_screw001", "contact_screw.001")
        obj = scene.objects[name]
        assert obj.type == "MESH" and not obj.hide_render
        m = Matrix([values[i : i + 4] for i in range(0, 16, 4)]).transposed()
        wanted[name] = obj.matrix_world = Y_TO_Z @ m @ Y_TO_Z.transposed()
    bpy.context.view_layer.update()
    residual = max(
        abs(x)
        for name, m in wanted.items()
        for row in (scene.objects[name].matrix_world - m)
        for x in row
    )
    assert residual < 1e-6, residual
    metrics["dynamicMatrixError"] = residual
    metrics["poseSha256"] = digest(OUT / f"pose-{state}.json")
    VIEWS[state] = VIEWS[view]
    RENDER = [state]
    exec(compile(sep + body, str(source), "exec"))
