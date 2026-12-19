# 四台教学仪器的器材复用与验收

[拖动查看 22 组对照](index.html) · [四组全景](overview.webp) · [优化前机位](before.json) · [优化后机位](after.json)

旧版 `f2650ca` 已共用摄影棚，但电池盒仍有三套建模来源。现在四台仪器从同一套电池、接线柱、紧固件和闸刀部件生成模型。电池在导体棒和线圈上使用带独立接线柱的托座，电铃和继电器保留紧凑安装。相同零件共用几何与材质，安装位置和周围物体决定其实际反光。每台仪器独立打包，打开线圈无需下载电铃整机。

## 装配与表面

下图左侧为旧版，右侧为当前生产构建。自上而下为线圈接头、导体棒电池、线圈磁极与继电器。图像来自 Chrome 的 1920 × 1080 WebGL 画面。脚本在浏览器测试中固定机位和复位姿态，隐藏辅助标注及箭头，待停绘后导出 1440 × 810 WebP。铭牌拼图只截取铭牌区域，完整画面见对照页。

![四处改动前后](details.webp)

- **线圈**改用分离的出线、绝缘套和压接端，软线随轴转动。扫描 −22° 至 202°，每度一组，共 225 组。线长最大变化 0.00174 mm，两条护套采样最小间隙 1.31 mm。补齐轴承支承与磁极固定件。
- **导体棒**的两节电池反向串联，弹簧、后端串联片和输出片接到独立端子。导线落在接线柱，导体棒落在导轨。修正滑动变阻器接线、磁铁翻转及原理图极性。另测 37 项装配关系、10 条线缆曲线和 18 组电流路径姿态。
- **电磁继电器**将控制线移到固定端，校正铜绕组、灯座、开关和紧固件，灯泡与周围反光随工作电路切换。
- **磁铁和五金**在倒角、易磕碰的漆面边缘及手持区增加细小划痕、磨亮和少量露底，保留大面完整漆层。电铃原有金属、胶木、绕组等材质作为基准。三台仪器分别核对 22、21、20 组材质及 58、53、53 张贴图，顺序为继电器、导体棒、线圈。

![电池与接线，左上电铃、右上继电器、左下导体棒、右下线圈](batteries.webp)

四块底板铭牌都只读取实验名称。电芯自身的规格、正负极标记和磁极标记保留。

![单行实验名称铭牌](plates.webp)

## 渲染与动作验证

延用 E 组 WebGL 2 按需渲染、摄影灯、色彩管理和动态分辨率。电铃保留 D+ 光照与 7 个探针。其余三台各自按最终解码的三角形展开 UV，用同一摄影环境烘焙 1536²、128 采样、6 次反弹的静态间接光及环境遮蔽。每台单独布置电池、开关、主体三处局部反射探针。运动件、原理件和可变发光件排除在静态烘焙外，运行时更新直接光阴影和反射。查看各自的接收和排除清单 [继电器](electromagnetic-relay-light.json)、[导体棒](ampere-force-light.json)、[线圈](coil-in-magnetic-field-light.json)。

[动作往返](returns.json)在相同机位隐藏辅助层，对比原始画布 RGB。三台仪器的 13 组开合、换向、转动与模式切换均有中间变化，回稳后差异为 0 像素。另测[电铃状态和资源回退](bell-parity.json)与[反复切换实验](switching.json)。这些结果覆盖记录中的姿态，不能排除任意中间角度下的瞬时瑕疵。

| 生产界面 | 通电 | 控制开关断开 | 面板 | 3D 原理 |
|---|---|---|---|---|
| 直流电铃 | [实物](electric-bell-ui-active.webp) | [回稳](electric-bell-ui-open.webp) | [面板](electric-bell-ui-panel.webp) | [原理](electric-bell-ui-schematic.webp) |
| 电磁继电器 | [实物](electromagnetic-relay-ui-active.webp) | [绿灯](electromagnetic-relay-ui-open.webp) | [面板](electromagnetic-relay-ui-panel.webp) | [原理](electromagnetic-relay-ui-schematic.webp) |
| 通电导体棒 | [实物](ampere-force-ui-active.webp) | [断开](ampere-force-ui-open.webp) | [面板](ampere-force-ui-panel.webp) | [原理](ampere-force-ui-schematic.webp) |
| 通电线圈 | [实物](coil-in-magnetic-field-ui-active.webp) | [断开](coil-in-magnetic-field-ui-open.webp) | [面板](coil-in-magnetic-field-ui-panel.webp) | [原理](coil-in-magnetic-field-ui-schematic.webp) |

## 实机与资产

[生产构建记录](production.json)使用 Apple M4、Chrome 159、ANGLE Metal、1920 × 1080、DPR 1。每台预热后连续测量约 6 秒。GPU 忙碌度为整机 GPU 计数，包含合成器和其他进程。功率取 IOReport 的 GPU 能耗差，受频率和后台负载影响，不能代表整机功耗。Windows 教室核显和本轮公网冷加载尚未实测。

| 实验 | GLB MB | 三角面 | 新增光照文件 MB | FPS | P95 毫秒 | GPU 忙碌度 | GPU 功率估计 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 直流电铃 | 2.905 首屏 | 79,156 | 沿用渐进增强包 | 30.00 | 33.4 | 73.7% | 2.04 W |
| 电磁继电器 | 3.471 | 68,452 | 1.232 | 30.00 | 33.4 | 52.8% | 0.62 W |
| 通电导体棒 | 3.031 | 47,946 | 1.002 | 30.00 | 33.4 | 39.4% | 0.18 W |
| 通电线圈 | 2.971 | 45,178 | 0.976 | 30.00 | 33.4 | 47.9% | 0.32 W |

GLB 列只统计模型文件，另有环境、地面及增强资源。电铃回退 GLB 3.323 MB。与[上一轮](../classroom/README.md)相比，三台新增反射与光照的仪器增加了下载量和 GPU 工作量。静止后连续 1.8 秒四台都没有新增绘制。继电器断开控制电路时绿灯回路仍通电，此项停绘测试隐藏了仍在流动的电流箭头。

[资产检查](asset-checks.json)通过 Sculta strict 的 247 个水密部件和 91 项显式间隙或接触检查。5 个 GLB 均为 0 错误、0 警告。检查过本地 Cycles 核验图和浏览器实物、原理、面板与动作截图，浏览器测试无报错。物理回归覆盖电铃故障、继电器电路、导体棒换向、线圈力矩及单步、复位和调帧。未调整物理积分器和教学界面。

## 复现

从仓库根目录用 `npm ci` 及 `npm ci --prefix scripts/rendering-spike` 安装依赖。常规预览使用现成资产，无需 Blender。重新制作时安装 Blender 5.3、Python 3、Pillow、中文字体，令 `TERM_PYTHON` 指向安装了 `numpy==2.0.2` 和 `xatlas==0.0.11` 的 Python。按实验顺序逐台烘焙以控制峰值内存。

```sh
npm run assets:all -- --exp ampere-force
npm run assets:all -- --exp coil-in-magnetic-field
npm run assets:all -- --exp electromagnetic-relay
node assets/pipeline/refresh-bell-plate.mjs
npm run assets:check
node scripts/verify-electric-bell.mjs
node scripts/verify-classroom-experiments.mjs
node scripts/verify-classroom-pacing.mjs
npm run build
npm run preview -- --port 5183 --strictPort
```

[共用部件](../../assets/shared/sculta/)通过 `# @use` 在构建时展开到每台仪器的 `build/sculta/assembled.sculta`，再执行严格校验。材质匹配由 [apply-hardware](../../assets/pipeline/apply-hardware.mjs) 完成。仅更新电铃名称时刷新铭牌即可。若改变电铃三角形或顶点顺序，需要重新制作 D+ 增强包。

在另一终端运行下列命令。基线图来自单独启动的 `f2650ca` 生产构建，更新基线时将 `LAB_URL` 临时指向该服务并给 `instrument-review.mjs` 加 `--before`。

```sh
export LAB_OUTPUT=docs/instruments/ LAB_URL=http://localhost:5183
node scripts/validate-classroom-assets.mjs --write
s=scripts/rendering-spike
node "$s/check-classroom-production.mjs"
node "$s/check-classroom-production.mjs" --cycle
node "$s/classroom-returns.mjs"
node "$s/check-platform-bell.mjs"
node "$s/instrument-review.mjs"
node "$s/instrument-sheets.mjs"
python3 -m http.server 5194 --bind 127.0.0.1 --directory docs/instruments
```
