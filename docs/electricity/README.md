# 七项课堂实验 · 电流、磁场与电热

在实验室左上角选择实验，或在地址后加 `?exp=` 和下表中的编号。「单步演示」适合先让学生预测下一步，再观察结果。所有图片来自运行中的 WebGL 页面。

| 实验 | 编号 | 实物 | 关键读数或动作 | 3D 原理 | 交互面板 |
|---|---|---|---|---|---|
| 奥斯特实验 | oersted | [全景](oersted-bench.webp) | [合闸](oersted-running.webp) · [反接](oersted-detail.webp) | [原理](oersted-principle.webp) | [故障](oersted-panel.webp) |
| 通电螺线管外部磁场 | solenoid-field | [全景](solenoid-field-bench.webp) | [通电](solenoid-field-running.webp) · [反接俯视](solenoid-field-detail.webp) | [原理](solenoid-field-principle.webp) | [故障](solenoid-field-panel.webp) |
| 安培定则 | ampere-rule | [全景](ampere-rule-bench.webp) | [伸手](ampere-rule-reach.webp) · [弯曲四指](ampere-rule-curl.webp) · [正面](ampere-rule-front.jpg) · [反面](ampere-rule-detail.webp) | [原理](ampere-rule-principle.webp) | [故障](ampere-rule-panel.webp) |
| 电热与电阻 | joule-resistance | [全景](joule-resistance-bench.webp) | [读数](joule-resistance-scale.webp) · [电阻丝](joule-resistance-detail.webp) | [原理](joule-resistance-principle.webp) | [故障](joule-resistance-panel.webp) |
| 电热与电流 | joule-current | [全景](joule-current-bench.webp) | [读数](joule-current-scale.webp) · [分流](joule-current-detail.webp) | [原理](joule-current-principle.webp) | [故障](joule-current-panel.webp) |
| 电流与电压 | current-voltage | [全景](current-voltage-bench.webp) | [双表](current-voltage-meters.webp) · [I–U 图](current-voltage-plot.webp) | [原理](current-voltage-principle.webp) | [故障](current-voltage-panel.webp) |
| 电流与电阻 | current-resistance | [全景](current-resistance-bench.webp) | [电阻圈](current-resistance-detail.webp) · [I–R 图](current-resistance-plot.webp) | [原理](current-resistance-principle.webp) | [故障](current-resistance-panel.webp) |

## 从一根直导线到一只右手

奥斯特实验中，导线位于磁针上方。先让磁针在地磁场中静止，再合闸。直导线中的电流由南向北时，下方磁场指向西，磁针红端向西偏转。反接后再观察，断电后磁针在阻尼下回到南北方向。

通电螺线管旁的十枚小磁针显示螺线管外场与地磁场的合成方向。用「俯视磁场」看两端和中间的不同指向，再改变绕法或电源方向。外场采用一对等效磁极近似。偏角、场线和运动速度供课堂观察，不用于测定真实仪器的磁感应强度。

安培定则中，先看绕线，再沿**靠近自己的一侧**追踪黄色电流箭头。「单步演示」依次展示伸手、屈指和握持。握住后显示 N、S。用「隐藏手」查看被遮住的电流。改变绕法、反接电源时右手都会重新演示。下表左右以实验台铭牌朝向观察者为准，转到反面时屏幕左右也会交换。

| 绕法 | 电流从哪端流入 | 正面铜线中的电流 | 右手拇指指向 | 截图 |
|---|---|---|---|---|
| 一 | 左 | 向下 | 右端 N | [第一种](ampere-rule-case-1.webp) |
| 一 | 右 | 向上 | 左端 N | [第二种](ampere-rule-case-2.webp) |
| 二 | 右 | 向下 | 右端 N | [第三种](ampere-rule-case-3.webp) |
| 二 | 左 | 向上 | 左端 N | [第四种](ampere-rule-case-4.webp) |

右手基于 MakeHuman 的 CC0 网格，用掌指关节和指间关节驱动十个动作姿态。只旋转右手，不镜像。手部与绕组分开加载，避开静态烘焙。对最终压缩模型在两种方向共抽查 120 个姿态，手部顶点离线圈外包络的最小间隙约 0.52 mm，离端子约 6.86 mm。[建模、抽样边界与重建步骤](../../assets/experiments/ampere-rule/grip/SOURCE.md)

## 焦耳定律的两次比较

两台都可以连续运行，或单步比较 5 s、10 s 和 20 s。20 s 后自动分闸。比较每支 U 形管**两臂的高度差**。气体受热膨胀时，与密封罐相通一侧液面降低，另一侧升高。试着设置「右罐漏气」，再判断液面静止能否说明电阻丝没有发热。

| 对照条件 | 左罐 | 右罐 | 20 s 后的结果 |
|---|---|---|---|
| 串联，同电流 | 5 Ω，0.20 A | 10 Ω，0.20 A | [左 4 J，右 8 J](joule-resistance-comparison.webp) |
| 等电阻，右罐另有并联支路 | 5 Ω，0.40 A | 5 Ω，0.20 A | [左 16 J，右 4 J](joule-current-comparison.webp) |

第二个实验中，外接的 5 Ω 电阻另产生 4 J，这部分热量留在罐外。热量按 Q = I²Rt 计算，短时忽略散热。压差由理想气体状态方程和液柱静压共同确定。热容和管径为教学参数，液面高度差只能比较发热效果，不能直接当作焦耳数。

## 从真实操作到两张图

[电表与电阻的实物资料和建模说明](../../assets/experiments/ohm/README.md)列出参考仪器与来源。两节 1.5 V 电池、导线、接线柱、闸刀、变阻器沿用共用资产。电流表串联，电压表并联在定值电阻两端，均接小量程。读内圈时，电流表每格 0.02 A，电压表每格 0.1 V。指针带独立惯性和阻尼。

1. 打开「数据与作图」。闭合闸刀，在实物上拖动滑片或用底部滑条调节。读数稳定后点击「记录读数」。实验采用理想电表，数据表显示电路计算值，显示的小数位不代表真实仪表的精度。
2. 探究电压时保持 10 Ω。向右推滑片，接入电阻减小。记录多组电压与电流。[720p 投影示例](current-voltage-projector-plot.webp)
3. 探究电阻时换接 5、10、15、20、25 Ω。换接会先断开闸刀并把变阻器拨回最大值。重新合闸后调回 1.50 V，可用「调至 1.5 V」辅助操作。记录电流依次为 0.300、0.150、0.100、0.075、0.060 A。[720p 投影示例](current-resistance-projector-plot.webp)
4. 表格中的每组数据对应图中一个点。记录满三组后，用表中实际数值对 I = bU 或 I = b/R 做最小二乘拟合。图表中的拟合参数没有读取预设的电压或电阻值。移到点上或表格行上可联动查看，删除记录会重算。记录按实验分开保存在当前页面内，复位仪器保留数据，刷新页面会清空。

## 生产版实测

设备为 Apple M4，Chrome 159，ANGLE Metal，WebGL 2。窗口 1920 × 1080，DPR 1，默认箭头与标注，帧率上限 30 FPS。各实验预热 2 s，统计随后的 6 s 实际提交帧。GPU 忙碌率和功率来自整机计数器，含桌面及其他进程。普通 Windows 教室核显尚未实测。

| 实验 | GLB / MB | 三角面 | FPS | P95 帧间隔 / ms | GPU 忙碌率 | GPU 功率 / W |
|---|---:|---:|---:|---:|---:|---:|
| 奥斯特 | 2.89 | 41,020 | 30.0 | 33.4 | 44.52% | 0.83 |
| 螺线管 | 3.17 | 51,220 | 30.0 | 33.4 | 54.09% | 1.43 |
| 安培定则 | 3.40 | 55,328 | 30.0 | 33.4 | 36.01% | 0.36 |
| 电热与电阻 | 2.98 | 58,500 | 30.0 | 33.4 | 82.59% | 2.11 |
| 电热与电流 | 3.14 | 65,688 | 30.0 | 33.4 | 64.18% | 2.97 |
| 电流与电压 | 3.31 | 71,208 | 30.0 | 33.4 | 71.18% | 3.14 |
| 电流与电阻 | 3.31 | 71,208 | 30.0 | 33.4 | 67.92% | 1.92 |

复位并静止后再观察 600 ms，各实验都没有新增提交帧。另测 1366 × 768、1280 × 720、1024 × 768，未检测到按钮重叠或超出屏幕。十六个实验轮换四轮，再返回电铃，共挂载 65 次。预热后同一实验的几何体、纹理计数保持稳定。七台测试和轮换均未记录浏览器错误。两台电表的读数、图像与帧率采用滑片路径优化后的复测结果。

GLB 以十进制 MB 计，包含独立右手，未计共享环境和各实验的光照文件。三角面按包含实例的模型总数计。[资产检查记录](../classroom/asset-checks.json) · [七台生产运行与读数](webgl.json) · [三种投影尺寸](projectors.json) · [十六台连续轮换](switching.json)

## 复现

```bash
npm ci
npm --prefix scripts/rendering-spike ci
npm test
npm run assets:check
npm run build
npm run preview -- --host 127.0.0.1 --port 5197 --strictPort
```

另开终端，安装本机 Chrome 后运行。缺少 Apple 功耗计数权限时可设置 `FPS_ONLY=1`。最后一条还需要 FFmpeg。

```bash
npm run test:electricity:web
npm run test:electricity:web -- --projector
node scripts/rendering-spike/check-ohm-drag.mjs
LAB_URL=http://127.0.0.1:5197 LAB_OUTPUT=docs/electricity/ node scripts/rendering-spike/check-classroom-production.mjs --cycle --all
node scripts/rendering-spike/record-grip.mjs
```

重建单个实验可运行 `npm run assets:all -- --exp ampere-rule`，按需替换编号。Metal 资源不足时可设置 `LAB_CPU_BAKE=1` 进行 CPU 分块烘焙。核验图输出到各自的 `build/blender/renders`，右手录屏在 `assets/experiments/ampere-rule/build/grip/ampere-rule.mp4`。
