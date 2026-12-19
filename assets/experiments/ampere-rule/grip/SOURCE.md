# 安培定则的右手资产

见[授权与来源](../../../../docs/asset-licenses.md)。仓库已包含所需的 CC0 局部网格。重建手部时，直接从项目根目录执行 `node assets/pipeline/build-right-hand.mjs`。设置环境变量 `GRIP_PROOF=1` 可额外输出五个角度与动作的 Cycles 核验图。重建整台仪器时，`npm run assets:all -- --exp ampere-rule` 也会构建这一独立运动件。

若需追溯提取过程，从 MakeHuman 资产目录取以下文件。将它们依次另存为 `base.obj`、`skeleton.json`、`weights.json`，运行 `python3 assets/experiments/ampere-rule/grip/extract.py <目录>`。依赖 NumPy。

| 原始文件 | SHA-256 |
|---|---|
| 3dobjs/base.obj | 8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c |
| rigs/default.mhskel | 99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24 |
| rigs/default_weights.mhw | 0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625 |

右手以腕关节为局部原点。提取时用掌指关节求出掌面坐标系，食指侧为正 X。动作从掌心接近开始，四指分节屈曲，拇指外展，最后略微抬起。各指的骨节长度、弯曲角度与接触时刻各不相同。软组织的接触约束按铜线最外缘半径 22 mm 处理。绕组中心在实验台坐标 (0, 0, 130) mm。若改动螺线管或端子，请同步核对姿态文件和 `scripts/test-grip-notebook.mjs` 中的包络。

Blender 对十个姿态和基准姿态进行相同细分。Three.js 在压缩后的位置、法线形态键之间插值。磁极反转仅对整只手绕竖直轴旋转 180°。验证脚本读取最终交付的 GLB，在两种朝向各抽样 60 次，核对右手性和各顶点对线圈、端子、支架及底板包络的间隙。这项抽样没有穷尽相邻帧及全部三角面接触。
