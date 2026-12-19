# 电与磁 · 五台课堂演示仪

[![浏览器实测画面，依次为电动机、扬声器、感应电流、交流发电机、动圈式麦克风和修正后的通电线圈](overview.jpg)](overview.jpg)

运行 `npm run dev`，从左上角切换实验。每台都能切换实物、透视和 3D 原理，打开「原理图」可同步观察 2D 示意。单步会停在物理事件或指定相位。暂停可保留瞬时读数，松开手柄或让导体棒停下可观察实际停止后的变化。「显示与故障」可开关电流、磁场、标注、音效和局部放大镜，并选择故障。

## 1　电动机为什么能持续转动

先在「通电线圈在磁场中转动」选择甲，合闸。从接线柱一侧看，右侧 N、左侧 S，电流沿 d → c → b → a，cd 边受力向上，ab 边向下。线圈越过竖直位置后，线圈中的电流方向不变，力矩反向，线圈最终停在平衡位置。[查看修正后的受力与转角](coil-in-magnetic-field-direction.webp)。

切换至「直流电动机与换向器」，选择「换向器」视角，打开「原理图」，点「看换向」再单步两次。换向器的套筒、铜半环和刷架采用不同的透明度。盯住固定的电刷 B，观察它从 F 换接到 E。换向后两条有效边也交换了位置，驱动力矩保持原方向。

| 80°　电刷 B 接 F | 90°　绝缘缝对准电刷 | 100°　电刷 B 接 E |
|---|---|---|
| [![换向前](dc-motor-detail.webp)](dc-motor-detail.webp) | [![越过绝缘缝](dc-motor-step.webp)](dc-motor-step.webp) | [![换向后](dc-motor-reversed.webp)](dc-motor-reversed.webp) |

再点「停在平衡位」，合闸后观察能否自行启动，随后轻推转子。单线圈、双半环模型保留了绝缘缝断流区，力矩和反电动势采用相对值。实际多绕组电机可以有不同的起动特性。

## 2　扬声器和麦克风怎样互相对照

| 扬声器 · 电流驱动纸盆 | 动圈式麦克风 · 振动产生电压 |
|---|---|
| [![扬声器](loudspeaker-running.webp)](loudspeaker-running.webp) | [![麦克风](dynamic-microphone-running.webp)](dynamic-microphone-running.webp) |
| [![音圈受力](loudspeaker-detail.webp)](loudspeaker-detail.webp) | [![线圈切割磁感线](dynamic-microphone-detail.webp)](dynamic-microphone-detail.webp) |

| 磁带随身听 | 独立小音箱 |
|---|---|
| [![磁带窗与播放键](loudspeaker-source.webp)](loudspeaker-source.webp) | [![小音箱对准麦克风](dynamic-microphone-source.webp)](dynamic-microphone-source.webp) |
| [![功放监测屏](loudspeaker-scope.webp)](loudspeaker-scope.webp) | [![感应电压监测屏](dynamic-microphone-scope.webp)](dynamic-microphone-scope.webp) |

- **扬声器**。点击随身听的红色播放键。透明窗内两只卷轴的转速由走带速度和各自半径决定。黑色音频线把信号送到前方小功放，红黑线把电流送到音圈。选择「音圈剖面」，暂停或单步观察电流反向时音圈受力也反向。切到功放直流驱动，纸盆维持偏移，稳态不再发声。
- **麦克风**。点小音箱顶部的播放键。小音箱与麦克风之间通过空气传声，红黑线只连接麦克风和测量端。单步观察膜片速度接近零时的输出，再试试断开引线或卡住膜片。即便麦克风失效，独立的小音箱仍会播放。
- **对照**。两台默认播放同一段原创四小节音乐，8 秒循环，含键盘、低音和钟声。按「音乐」依次切换到 220 Hz、440 Hz 纯音和音乐。点击机身音量旋钮或底部强弱按钮比较振幅。「波形」观察位移与电信号。纯音单步前进四分之一周期，音乐单步寻找下一个有效极值或过零点。

### 声画同步与模型边界

同一份 24 kHz PCM 生成音频、位移和轨迹。正常播放根据 Web Audio 输出时钟估算当前采样位置，静音或设备拒绝播放时仍按模拟时钟演示。切换速度同时改变音频播放速率和画面时间轴。麦克风使用模拟入射声，无需录音权限。投影画面每秒上限 30 帧，无法逐周期展示数百赫兹的运动。连续播放时使用稳定的交变提示，暂停和单步时显示瞬时方向。波纹只提示传播方向与强弱。

扬声器采用顺性主导的教学近似，位移跟随电流。麦克风的红端相对黑端电压与线圈速度成正比。纸盆、麦克风膜片和小音箱纸盆的示意峰值行程分别为 0.72、0.36、0.40 mm。模型省略声场传播延迟、共振及惯性相位滞后。这些读数适合比较方向与相对变化。浏览器检查对照实际缓冲采样、模型坐标和音源节点的波形，未测量物理扬声器到屏幕的端到端延迟。详见[音频与运动记录](sound-sources.json)。

## 3　什么条件下能测到感应电流

| 左右切割 | 中心零位电流计 |
|---|---|
| [![切割磁感线](electromagnetic-induction-running.webp)](electromagnetic-induction-running.webp) | [![表针和电路](electromagnetic-induction-detail.webp)](electromagnetic-induction-detail.webp) |

默认闭合回路，导体静止。按住导体棒 a 端，在磁极间自由拖动。下栏「左右」「上下」分别锁定一个方向，「自由」恢复平面拖动。点击「开始」可自动往复，直接抓住导体可接管运动。观察时一次只改变一个条件。

| 操作 | 应观察到的结果 |
|---|---|
| 导体静止，换不同强度的磁体 | 稳定后均为零 |
| 沿磁场运动 | 不切割磁感线，表针不偏转 |
| 闭合回路，横向切割 | 往返时表针向两侧偏转 |
| 斜向移动 | 只有垂直磁场的水平分速度影响读数 |
| 松开导体 | 棒停下后电流为零，表针受惯性影响继续运动，随后回零 |
| 保持运动方向，只对调磁极 | 电流反向 |
| 断开回路，仍横向切割 | 棒两端有感应电动势，回路电流为零 |
| 切割时选择表针卡住 | 对比电流箭头，说明表针不动也可能是仪表故障 |

模型采用稳恒匀强磁场、32 mm 有效长度和 40 Ω 总电阻。顶部读数是瞬时电流。电流计量程为 ±15 μA，指针按二阶阻尼方程以 1/1600 秒步长更新，固有角频率 16 rad/s、阻尼比 0.74。更换磁极期间暂停读数，未计入更换磁体过程中磁通变化造成的感应。结论针对这一运动导体装置。

## 4　为什么发电机输出交流电

| 手柄与负载 | 两个互相绝缘的完整滑环 |
|---|---|
| [![发电机](ac-generator-running.webp)](ac-generator-running.webp) | [![滑环](ac-generator-detail.webp)](ac-generator-detail.webp) |

在全景或[手柄视角](ac-generator-crank.webp)按住红色握把绕轴转圈，顺逆方向都可以。停手或松开后电动势回零。按住时用空格暂停，保留当前读数。点击「自动摇动」可连续演示。切换到「滑环」，透过半透明电刷观察两个接触点。打开原理图，每次单步观察四分之一周。两个滑环各自始终连接同一线圈端，外电路每半周换向。反转手柄比较同一转角处的极性，加快转速比较频率与峰值。断开负载时仍可转动，并可观察到感应电动势。

单匝外观代表绕组。手动模式按指针轨迹计算角度和角速度，原理图按瞬时角速度示意一周的电动势。自动模式采用规定角速度。灯泡亮度与相对电流平方相关。灯泡不模拟热惯性，亮度不能用来反推真实低速单匝线圈输出功率。

参阅[手摇、斜拖、指针回零与原变阻器回归记录](direct-controls.json)。

## 5　实机记录

Apple M4，Chrome 159.0.8154.58，ANGLE Metal，WebGL 2。1920 × 1080，DPR 1，正常运行，开启默认箭头与标注，未开局部放大镜。每台预热 2 秒，取 6 秒实际 WebGL 提交时间。GPU 占用与功率来自整机 AGX 和 IOReport 计数，包含桌面与其他进程。帧率上限为 30 FPS。

| 实验 | GLB / MB | 三角面 | 额外光照和桌面贴图 / MB | FPS | P95 / ms | GPU 占用 | GPU 功率 / W |
|---|---:|---:|---:|---:|---:|---:|---:|
| 电动机 | 2.98 | 46,280 | 1.04 | 30.0 | 33.4 | 57.90% | 1.90 |
| 扬声器 | 3.04 | 52,944 | 0.91 | 30.0 | 33.4 | 40.18% | 0.78 |
| 感应电流 | 2.35 | 35,334 | 0.84 | 30.0 | 33.4 | 41.30% | 0.51 |
| 发电机 | 2.62 | 49,086 | 1.01 | 30.0 | 33.4 | 53.62% | 0.98 |
| 麦克风 | 3.14 | 61,768 | 1.07 | 30.0 | 33.4 | 46.82% | 0.27 |

容量使用十进制 MB，另有共用的运行库和摄影环境。新实验按切换加载各自的模型与光照。五台在静止后各观察 700 ms，均未再提交帧。检测的导体仍在往复运动或发电机仍在转动时，断路并不意味着画面静止。普通 Windows 教室核显帧率和功耗待实机验证。投影尺寸检查只验证界面布局。

九台实验循环加载四轮，再返回电铃，共 37 次挂载。预热后，同一台实验的几何体与纹理计数保持稳定，未记录到浏览器错误。

[WebGL 记录、逐帧间隔和功耗](webgl.json) · [投影窗口检查](projectors.json) · [九台轮换记录](switching.json) · [资产清单](../classroom/asset-checks.json) · [静态地面遮蔽](../classroom/ground-ao.json)

| 实验 | 断开或关闭信号 | 3D 原理 | 交互面板 |
|---|---|---|---|
| 电动机 | [闸刀](dc-motor-off.webp) | [原理](dc-motor-principle.webp) | [面板](dc-motor-panel.webp) |
| 扬声器 | [关闭](loudspeaker-off.webp) | [原理](loudspeaker-principle.webp) | [面板](loudspeaker-panel.webp) |
| 感应电流 | [闸刀](electromagnetic-induction-off.webp) | [原理](electromagnetic-induction-principle.webp) | [面板](electromagnetic-induction-panel.webp) |
| 发电机 | [负载开关](ac-generator-off.webp) | [原理](ac-generator-principle.webp) | [面板](ac-generator-panel.webp) |
| 麦克风 | [关闭](dynamic-microphone-off.webp) | [原理](dynamic-microphone-principle.webp) | [面板](dynamic-microphone-panel.webp) |

## 6　复现

```bash
npm ci
npm test
npm run assets:check
npm run build
npm run preview -- --host 127.0.0.1 --port 5197 --strictPort
```

另开终端，安装测试子项目依赖并使用本机 Chrome。非 Apple Silicon 平台跳过功耗采样。没有 AGX 计数权限时可设 `FPS_ONLY=1`。

```bash
npm --prefix scripts/rendering-spike ci
npm run test:electromagnetism:controls
npm run test:electromagnetism:web
npm run test:electromagnetism:web -- --projector
LAB_URL=http://127.0.0.1:5197 LAB_OUTPUT=docs/electromagnetism/ node scripts/rendering-spike/check-classroom-production.mjs --cycle --em
```

重建单台模型的方法见[共用管线](../instruments/README.md)。例如 `npm run assets:all -- --exp dc-motor`。两台声学仪器各生成 6 张 Cycles 核验图，其他三台各生成 5 张，位于对应的 `build/blender/renders`。运行时仪表波形与箭头只在浏览器绘制。静态光照按最终网格生成，所有运动组、原理图、发光件、透明轴承均从烘焙中排除。换模型后需同步更新同名的光照与地面文件再打包。运行 `node scripts/validate-classroom-assets.mjs --write` 刷新记录。
