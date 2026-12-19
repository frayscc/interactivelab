# 四个演示共用的课堂渲染管线

本文记录 `f2650ca` 首次接入时的状态。后续已统一器材、修改接线并重烘光照，当前资产、截图、性能和构建说明见[四台仪器验收](../instruments/README.md)。

**默认使用 E 组课堂节能策略。** 运行 `npm run dev`，从原来的实验菜单进入。没有画质选择面板，也无需附加实验性 URL 参数。保留 Three.js WebGL 2、Sculta 建模和 Blender Cycles 离线制作，目标是原生 1080p 下稳定 30 FPS。用户界面、实验拓扑和物理积分逻辑保持原样。

## 同机位实拍

左为 `403fdbc` 的原应用画面，右为接入后的常规入口。由上至下分别为直流电铃、电磁继电器、通电导体棒、通电线圈。各用相同预设机位和视场角，复位后在物理时钟继续推进前暂停，隐藏标签、电流和磁场。原图 1920 × 1080，合成图等比缩放。[原页面记录](before.json)和[新页面记录](after.json)包含各机位的渲染统计。

![四台仪器的全景](overview.webp)

![四台仪器的特写](details.webp)

| 实机交互截图 | 通电 | 断开控制开关 | 面板与放大镜 | 3D 原理 |
|---|---|---|---|---|
| 直流电铃 | [全景](electric-bell-ui-active.webp) | [回稳](electric-bell-ui-open.webp) | [面板](electric-bell-ui-panel.webp) | [原理](electric-bell-ui-schematic.webp) |
| 电磁继电器 | [全景](electromagnetic-relay-ui-active.webp) | [绿灯](electromagnetic-relay-ui-open.webp) | [面板](electromagnetic-relay-ui-panel.webp) | [原理](electromagnetic-relay-ui-schematic.webp) |
| 通电导体棒 | [全景](ampere-force-ui-active.webp) | [断开](ampere-force-ui-open.webp) | [面板](ampere-force-ui-panel.webp) | [原理](ampere-force-ui-schematic.webp) |
| 通电线圈 | [全景](coil-in-magnetic-field-ui-active.webp) | [断开](coil-in-magnetic-field-ui-open.webp) | [面板](coil-in-magnetic-field-ui-panel.webp) | [原理](coil-in-magnetic-field-ui-schematic.webp) |

## 实测和适用范围

[生产构建逐帧与硬件采样](production.json)来自 Mac mini M4、16 GB、Chrome 159、ANGLE Metal。单页保留课堂 UI 和教学叠加。各实验通电预热后，固定全景取 6 秒。计数只覆盖实际提交绘制的帧。导体棒可能已经到达限位、线圈可能已经进入平衡，仍有电流等可见动画。该窗口不代表每一帧都有机械位移，也不覆盖整堂课、长时间运镜或公网冷启动。

| 实验 | FPS | P95 帧间隔 | GPU 平均占用 | GPU 平均功率 | 静止新增帧 |
|---|---:|---:|---:|---:|---:|
| 直流电铃 | 30.00 | 33.4 ms | 70.4% | 2.08 W | 0 |
| 电磁继电器 | 30.00 | 33.4 ms | 20.1% | 0.68 W | 0 |
| 通电导体棒 | 30.00 | 33.4 ms | 20.8% | 0.46 W | 0 |
| 通电线圈 | 30.00 | 33.4 ms | 24.0% | 0.74 W | 0 |

占用取系统 Apple GPU 的 Device Utilization 时长加权均值，功率为 IOReport GPU 能量模型估值，包含桌面合成及其他进程。显示器最终出帧延迟、整机插座功耗、普通 Windows 教室核显均未验证。原生通过条件沿用电铃实验的 29.5 FPS、P95 不超过 35 ms 和全程 DPR 1。静止观察 1.8 秒，实际提交帧数不变。继电器断开控制开关后，绿灯工作支路仍有电流，电流箭头会继续流动。隐藏该叠加后再检查停绘。

- [电铃一致性测试](bell-parity.json)验证断闸回稳和原理图往返。正式入口与实验 E 的原始 RGB 一致。损坏的高清包留在渐进首屏，首屏缺失可加载旧 GLB。升级中切换实验、重新进入也已测试。
- [其他三例的 13 次姿态往返](returns.json)读取 WebGL 绘图缓冲，关闭教学叠加后核对同一姿态。机械动作、电池和磁极翻转、线圈预设和运动中断、透视及原理图往返的差异像素均为 0。覆盖这些路径，不外推到所有动作组合。
- [17 次挂载](switching.json)复核快速切换后的几何与纹理计数。修正线圈磁感线释放和阴影深度材质重新绑定旧贴图的问题后，相同实验各轮计数稳定。此项只检查 Three.js 计数，不等同于测量显存峰值。
- [资产校验](asset-checks.json)涵盖 226 个水密零件、50 个显式间隙检查和 5 个 GLB，含旧电铃回退文件。GLB 均为 0 错误、0 警告。两处预期接触及 Sculta 的一般提示不代表已穷举全部间隙。线圈模型为 22,448 个三角形，低于指导区间，保留原几何。
- 继电器旧版线圈烘焙在运动件和原理件可见时会改变 124,719 个 AO 纹素。[复烘对照](relay-coil-ao.json)确认两次相同输入结果一致。修复后仅铜线圈两张贴图发生变化。[桌面遮蔽](ground-ao.json)只包含静态底板与底脚，按三台教具的真实尺寸分别烘焙。

## 哪些部分可以直接复用

1. [StageHost](../../src/core/StageHost.ts) 统一调度，在相机、物理和 UI 更新之后决定是否绘制。连续运动时按 30 FPS 调度，回稳约 150 ms 后补一张完整采样画面并停绘。持续低于 27.5 FPS 时先减采样，再允许降到 0.85、0.72 倍内部分辨率。降分辨率的结果不算通过 1080p 测试。
2. [共享摄影棚](../../src/core/ClassroomStudio.ts) 使用同一组摄影灯、HDR 环境、纸面、AgX 色彩变换、主辅阴影和接触软影。运行期直接光从运动时 5 个采样恢复至静止的 16 个。模型保留各自的 PBR 材质和 Cycles 静态 AO。
3. 电铃保留独立的 D+ 间接光图集、预计算反射场和 7 个实时反射探针。渐进首屏 GLB 为 2.90 MB，电铃增强目录约 11.70 MB，另有共享环境。其余三例直接加载约 1.30–2.11 MB 的 GLB，随后应用共享环境和各自的静态遮蔽。关键金属组件各用一处随姿态刷新的 128 像素立方体探针。其他三例没有复用电铃的光照场，也未单独制作全场景间接光图集。
4. 尚待单独核查的既有边界情况为导体棒多次单步反向时，位置可能短暂超出限位约 0.000061 mm。本轮未改物理求解器。构建仍有 Three.js 分包超过 500 kB 的提示。

## 下一台仪器如何接入

- 按仓库规范制作和校验 GLB。烘焙时排除运动、原理和发光状态可变的节点。更新 [桌面 AO 脚本](../../assets/pipeline/bake-classroom-ground.py) 的实验列表及对应的静态接收关系，生成 `public/models/<id>-ground.png`。
- 在模块内完成 `ctx.registerFadeBuckets` 后调用 `ctx.useClassroomStudio(model, dynamicRoots, receivers)`。第二个参数包含运动组、柔性线、可变光源。第三个参数使用实际模型中的金属网格名称，第一个是反射探针中心，其余为附近共享接收面。参见[导体棒模块](../../src/experiments/ampere-force/index.ts)。
- 在 `syncVisuals` 中报告本帧的可见变化。在几何、可见度或光源状态改变时调用 `ctx.invalidateShadows()`，覆盖最后一次回稳。在 `dispose` 中调用 `ctx.disposeGltf(model)` 并清理叠加、音频等模块资源。
- 注册实验，补齐预设、物理断言和运动往返测试。复用现有课堂控件，无需复制电铃着色器或重新实现帧率控制。

## 复验与回退

从仓库根目录执行。浏览器脚本另外需要在 `scripts/rendering-spike` 安装锁文件中已有的依赖，并能启动桌面 Chrome。硬件采样仅在 Apple Silicon 上使用。设置 `FPS_ONLY=1` 可跳过 GPU 硬件计数。硬件测量时请单独运行。

```bash
npm run build
node scripts/verify-electric-bell.mjs
node scripts/verify-classroom-experiments.mjs
node scripts/verify-classroom-pacing.mjs
node scripts/validate-classroom-assets.mjs
npm run preview -- --port 5183 --strictPort
```

另开终端执行。复测会改写同名记录。

```bash
export LAB_URL=http://localhost:5183
s=scripts/rendering-spike
node "$s/check-classroom-production.mjs"
node "$s/check-classroom-production.mjs" --cycle
node "$s/classroom-returns.mjs"
node "$s/check-platform-bell.mjs"
node "$s/classroom-comparison.mjs"
```

对比旧版时，用独立工作树构建 `403fdbc` 的常规应用，在 5182 提供旧版页面，执行 `LAB_URL=http://localhost:5182 node scripts/rendering-spike/classroom-comparison.mjs --before`。旧实验 E 的参考页使用 5180，按[原验证报告](../rendering-technology-evaluation.md)第 15 节复现，可追加 `--reference` 运行电铃测试。保留该实验分支作为回退点。

运行时无需安装 Blender。只有重新打包电铃时才需要原报告第 14 节的中间文件和 `node assets/pipeline/package-bell-classroom.mjs`。重新制作三例桌面贴图时执行 `blender -b --factory-startup --python-exit-code 1 --python assets/pipeline/bake-classroom-ground.py`。环境贴图与材质的既有来源见[资产许可记录](../asset-licenses.md)。
