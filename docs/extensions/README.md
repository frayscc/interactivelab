# 电路、静电、热机与分子热运动的 12 个实验

从左上角选择实验。按空格播放或暂停，按 S 单步，按 R 复位。要让学生预测变化，可以先暂停，遮住读数，再单步推进。可从「显示与故障」切换标注、放大镜或相关对照条件。

[实测性能](performance.md) · [模型检查](../classroom/asset-checks.json) · [浏览器状态和帧间隔](webgl.json) · [投影布局](projectors.json) · [循环切换](switching.json)

![12 个实验的 Chrome 实物与剖面截图](preview.webp)

## 课堂操作

表中实验名称链接到实物全景，右栏为同一版本的关键动作截图。启动预览服务后可在网址后加 `?exp=实验编号` 直达对应实验。

| 实验与编号 | 操作 | 对照观察 |
| --- | --- | --- |
| [电位器](potentiometer-bench.webp) · `potentiometer` | 播放音乐，直接拖动旋钮。切换「单看电位器」「三脚接线」 | [滑片](potentiometer-wiper.webp)在两端间移动，比较[输出端与公共端](potentiometer-action.webp)之间的信号幅度 |
| [电阻箱](resistance-box-bench.webp) · `resistance-box` | 先在「读数」视角读四个倍率，再开盖，把千位从 2 改成 4 | [2093 Ω](resistance-box-dials.webp) 变为 [4093 Ω](resistance-box-action.webp)，[串联电阻段](resistance-box-diagram.webp)同步变化 |
| [油量表](fuel-gauge-bench.webp) · `fuel-gauge` | 闭合开关，拖动浮子或加油、放油。追踪滑片到固定下端的有效电阻 | 本接线中液位从[低](fuel-gauge-low.webp)到[高](fuel-gauge-action.webp)，接入电阻变小，指针示数变大 |
| [发光二极管](led-polarity-bench.webp) · `led-polarity` | 合闸，放大 PN 结，再反接电池 | 对比[正向](led-polarity-forward.webp)和[反向](led-polarity-action.webp)的耗尽层宽度、电子和空穴运动及发光 |
| [验电器](electroscope-bench.webp) · `electroscope` | 用 0.2× 观察靠近、接触和移走，再选「连通两球」。换正电体或用绝缘棒重做 | [左侧带电](electroscope-charged.webp) → [两球连通](electroscope-bridge.webp) → [移开导体](electroscope-action.webp)。比较两对箔片的最终张角 |
| [摩擦起电](static-electricity-bench.webp) · `static-electricity` | 切换两根橡胶棒、橡胶和玻璃、两根玻璃棒，单步观察电子转移与释放 | [摩擦](static-electricity-rub.webp)后，[同号相斥](static-electricity-pair.webp)、[异号相吸](static-electricity-action.webp)。正号标出缺少电子的位置 |
| [四冲程汽油机](four-stroke-engine-bench.webp) · `four-stroke-engine` | 播放[整车导览](../engine-tour/README.md)观察四缸联动，或选「直接看单缸」。拖动曲轴角度，选「气门」查看压缩末期，切换外力带转比较停油前后 | [吸气](four-stroke-engine-intake.webp) → [压缩](four-stroke-engine-compression.webp) → [点火](four-stroke-engine-spark.webp) → [做功](four-stroke-engine-power.webp) → [排气](four-stroke-engine-exhaust.webp) |
| [汽油机与柴油机](engine-comparison-bench.webp) · `engine-comparison` | 先比较吸入的物质，再选「点火对比」，拖到 355°，最后看两缸做功 | 左侧[火花塞放电](engine-comparison-action.webp)，右侧喷入柴油并压燃。对照[两缸原理图](engine-comparison-diagram.webp) |
| [扩散现象](diffusion-bench.webp) · `diffusion` | 移开集气瓶间的隔板，比较金片和铅片、硫酸铜溶液和水、气体三组的界面 | [微观放大](diffusion-micro.webp)观察混合，三组使用不同时间尺度 |
| [比较比热容](specific-heat-bench.webp) · `specific-heat` | 先记录初温，每按一次单步前进到下一个 30 s 刻度。每次记录，最后画 T–t 图 | 对照[平视读数](specific-heat-action.webp)和[数据表与曲线](specific-heat-record.webp)。删除表中一行，两个对应点一起消失 |
| [铅柱间的作用力](lead-cohesion-bench.webp) · `lead-cohesion` | 单步完成打磨、压紧和挂重，再设置「未打磨」重做 | [打磨](lead-cohesion-first.webp) → [接触面](lead-cohesion-micro.webp) → [撤去支撑，砝码悬挂](lead-cohesion-action.webp) |
| [玻璃板与水面](water-adhesion-bench.webp) · `water-adhesion` | 先读自重，水平接触水面，缓慢上提。用空盘重做 | [液桥拉伸](water-adhesion-micro.webp)时拉力增大，[断膜](water-adhesion-action.webp)后指针振荡回落 |

### 用记录表检验猜想

先请学生预测同一时间哪一杯升温更多。用「数据与作图」记录初温和七次加热后的读数，再比较两条线的斜率。图只使用已记录的数据，漏记一个时刻不会自动补点。仪器复位会保留本次页面中的记录，可用表格中的删除按钮清理。

![两杯液体在相同加热时间下的记录表、温度曲线和温度计读数](specific-heat-record.webp)

## 读数与模型边界

- **电路**　电位器沿用扬声器实验的随身听、音乐和接线部件。10 kΩ 线性分压器忽略负载影响。百分比表示信号电压幅度，听感不随之线性变化。[Web Audio 实测](audio.json)记录旋钮拖动、五个音量档及滑片断路时的输入与输出。0% 和断路时，输入仍有信号，输出为零。浏览器的有声播放受用户手势策略约束。[电路接线与参考资料](../../src/experiments/instruments/README.md)
- **电荷**　LED 取正向压降 1.8 V，3 V 电源串联 120 Ω，正向约 10 mA。反向未击穿时忽略漏电流。双验电器采用相同电容、对称环境，忽略连接棒带走的电荷。靠近时发生电荷分离，接触时才有净电荷转移。张角和粒子数量作定性演示。[载流子、静电感应与材料组合](../../src/experiments/charge/README.md)
- **热机**　曲轴转两周为一个循环，课堂速度下历时 8 秒。用 18 mm 曲柄、54 mm 连杆和同一曲轴角求解两缸。单步停在 90°、270°、355°、450°、630°，其中 355° 单独展示压缩末期。几何压缩比分别取 10∶1 和 17∶1。采用理想配气时序和外力匀速带转，颜色、喷雾和闪光用于区分阶段，未计算实际缸压、功率或燃烧流场。参阅[美国能源部内燃机原理](https://www.energy.gov/cmei/vehicles/articles/internal-combustion-engine-basics)与[柴油机手册](https://www.energy.gov/sites/default/files/2026-04/DOE-HDBK-1018-93_VOL1.pdf#page=48)。
- **比热容**　水和食用油各 0.100 kg，初温 20 ℃，每路 60 W。取水和食用油的比热容分别为 4200 和 2000 J/(kg·K)。忽略散热和容器吸热，按 ΔT = Pt/(mc) 计算。到 210 s 每杯吸热 12600 J，分别为 50 ℃ 和 83 ℃。食用油用代表值，实际数值随油种和温度而变。[水和植物油实验参考](https://physicsexperiments.eu/1770/comparing-specific-heat-of-water-and-vegetable-oil)
- **分子**　扩散动画放大了固体界面的渗入深度。铅柱悬挂 250 g 是虚拟载荷，不能推算真实抗拉强度。玻璃板及悬挂件重 0.40 N，液桥断裂前示例为 0.56 N。润湿、表面张力和压差等均会影响拉脱力，粒子图只解释作用方向。[模型细节与对照组](../../assets/experiments/matter/README.md)

## 验收与复现

12 个实验采用同一套按需渲染和动态像素比，首次进入时按需加载各自模块。控制台、慢放、复位、原理图、放大镜和故障对照由 Chrome 脚本检查。性能采样使用 Apple M4 上 Chrome 的 WebGL 2 和 ANGLE Metal 后端，视口 1920 × 1080。电阻箱连续来回转动千位，电荷和分子类短动画适当慢放，LED 打开 PN 结，三项分子实验打开微观图。GPU 指标来自同一时段的整机计数器，不能归因到单个标签页。Windows 教室核显和公网冷启动未在本轮测量。

[分项数据](performance.md)中，12 组采样的渲染帧率均约为 30 FPS，P95 帧间隔为 33.4 ms。每组复位并静置后，700 ms 观察期内均无新增帧。电阻箱、油量表和比热容三组使用最后一次补测数据，覆盖旋钮点击、浮子拖动和烧杯边缘反光修复。

- [资产报告](../classroom/asset-checks.json)中，新增部分共 614 个封闭零件，460 项间隙与预期接触检查。每个模型 1.48–3.30 MB，计入实例后 31,350–65,140 个三角面，glTF 校验均为 0 错误、0 警告。GLB 大小不含独立光照、底板阴影、公共环境及脚本。每次重建生成 4–5 张 Cycles 检查图，位于对应实验的 `build/blender/renders` 目录。
- 物理测试覆盖 7200 个曲轴角度。直接解码 GLB 后，分别核对两套发动机各 1440 个姿态、两根温度计 8 个读数时刻、扩散容器开合、铅柱升降支架和弹簧测力计的运动。比热容作图和原有 I–U、I–R 实验共用记录面板，记录按实验隔离。
- 课堂投影检查 1366 × 768、1280 × 720 和 1024 × 768 的控件边界及碰撞。切换测试在同一标签连续进入 28 个实验四轮，预热后比较 WebGL 几何和纹理对象数量。

在根目录安装依赖。浏览器测试还需要本机 Chrome 以及 `scripts/rendering-spike` 的测试依赖。重做模型时需要项目所用的 Sculta、Blender 和字体环境。

```sh
npm ci
npm ci --prefix scripts/rendering-spike
# 可选，按实验编号逐个重建
npm run assets:all -- --exp four-stroke-engine
npm run assets:check
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 5197 --strictPort
```

在另一个终端运行这些检查。完整性能采样期间请避免同时运行重负载程序。

```sh
export LAB_OUTPUT=docs/extensions
export LAB_URL=http://127.0.0.1:5197/
npm run test:extensions:audio
npm run test:extensions:web -- --projector
npm run test:extensions:web
LAB_OUTPUT=docs/extensions/ LAB_URL=http://127.0.0.1:5197 node scripts/rendering-spike/check-classroom-production.mjs --cycle --all
node scripts/rendering-spike/extension-gallery.mjs
```

只验某一项可运行 `npm run test:extensions:web -- --quick --exp=electroscope`。汇总图默认用苹方，其他平台可以通过 `LAB_FONT` 指定已安装的中文字体。
