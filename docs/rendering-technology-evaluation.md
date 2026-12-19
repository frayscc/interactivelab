# InteractiveLab 照片级拟真渲染技术验证

当前四台仪器已使用共用器材与分场景烘焙。详见[同机位对照与最新验收结果](instruments/README.md)。

**后续决策已收敛到 E 组。** 四个演示的常规入口已接入课堂渲染管线，详见[实机结果、效果图与实现范围](classroom/README.md)。未推送或发布。

以下为历史技术验证报告。要复现各轮独立实验，请在原实验分支的 `403fdbc` 工作树中运行对应脚本。旧脚本依赖当时的源码结构和本机生成的烘焙中间件。

基线 `f107ff5`（V8），实验分支 `experiment/rendering-fidelity-spike`，验证日期 2026-12-18 至 12-19。范围为直流电铃。现有产品源代码、UI/UX、物理状态机、其他实验与生产 GLB 均沿用基线。

**最新结果见第 15 节。** [E 组课堂节能交互](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=E) · [五组同机位](http://localhost:5180/docs/rendering-evidence/classroom/#all,hero,motion) · [黄铜放大对照](http://localhost:5180/docs/rendering-evidence/classroom/#A,E,brass,motion) · [1080p 自测](http://localhost:5180/docs/rendering-evidence/classroom/test.html)。M4 上断闸回稳后停止绘制，普通 Windows 教室核显尚未实测。

**资源压缩与渐进交付见第 14 节。** [紧凑交互](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact) · [模拟公网冷启动](http://localhost:5179/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact) · [保真交互](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=quality) · [压缩前后三列对比](http://localhost:5178/docs/rendering-evidence/delivery/#all,hero) · [离线审阅](rendering-evidence/delivery/index.html)。建议优先看紧凑渐进版的首屏与高清切换。

**上一轮金属反射实验见第 13 节。** [D、D+、Cycles 三列对照](http://localhost:5176/docs/rendering-evidence/optics/#all,hero) · [最高画质交互](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D&optics=1) · [16 点交互](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun) · [离线审阅](rendering-evidence/optics/index.html)。建议以 D+ 的近场反射作为下一步候选。最高画质不适合当前公网首屏，原因和实测数据见 13.5、13.6。

**上一轮五组烘焙实验见第 12 节。** [直接操控 D 组电铃](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D) · [五组实渲拖动对照](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,hero) · [离线审阅页](rendering-evidence/hybrid/index.html) · [运动历史差异](rendering-evidence/hybrid/motion-refresh.webp)。保留现有 Three.js，建议优先审阅 Cycles 静态烘焙与实时反射、阴影结合的 D 组。

**上一轮材质与布光见第 11 节。** 以一至两个学期的轻度使用为目标，建议采用 C 材质与 D 摄影环境。通过 [八机位拖动对照](rendering-evidence/term/index.html) 或 [本地服务预览](http://localhost:5176/docs/rendering-evidence/term/) 检查实际结果。第 1 至 10 节保留首轮实验的编号及结论。

## 1. 决策摘要

**确认采用 Three.js WebGL 2 与 Cycles 静态遮蔽烘焙的组合。** 首轮电铃独立预览 F 是第 11 节的对照基准。课堂交互继续使用现有光栅渲染、实时阴影和原物理状态机。离线 Cycles 用于高质量静帧、材质校准和小型静态遮蔽贴图。保留 WebGPU/TSL 的升级选项，并把浏览器路径追踪作为未来暂停后静态特写的独立候选。现有证据不足以启动引擎迁移。

- 黄铜铃罩宽而不自然的条形高光，首要可控因素是运行时各向异性方向与强度及摄影棚反射。在固定几何、同机位、同纹理下，仅关闭 `anisotropy=0.19` 就能显著收敛该高光。关闭 normal map 或局部探针的影响小得多。曲面数值检查通过，但原方向图与实际切线基底不匹配。根据 CAD 旋转轴投影圆周方向后，外壁顶点轴向误差中位数从 45.15° 降至 0.023°。在修正后的方向场上进一步降低强度，减少了残留的环形高光。
- Cycles B 在相同 GLB 上显示真实的线圈铜色反射、螺母与碗沿的遮挡、板面接触阴影与局部反射视差。WebGL 的局部探针能近似邻近环境，却无法逐像素计算随视点及运动而改变的互反射。
- 优化后的 Cycles C 软箱光照改善阴影过渡、物件色彩和金属明暗层次。扫描粗糙度的对照显示通用钢板扫描直接用于旋压黄铜过于斑驳。现有程序化工艺纹理为可用基础，需要实物校准和特定工艺的扫描数据。
- Apple M4 上生产 WebGL 2 及各向异性消融保持约 60 FPS。WebGPU r187 的基础光栅渲染同样达到 60 FPS，且复现宽高光。全分辨率 GTAO 和半分辨率 SSR 的成本明显增加。路径追踪支持几何解码后的静态高品质反射，动态刷新时累计采样会被清零，旧版清漆材质存在兼容缺陷。

### 1.1 建议审阅的效果

启动第 10 节的 5176 服务后，可直接打开 [电铃增强预览 F](http://localhost:5176/?exp=electric-bell&look=fidelity) 和 [生产基线 A](http://localhost:5176/?exp=electric-bell)。两者使用同一套课堂界面、交互、物理求解器和生产 GLB。关闭预览仅需移除 URL 中的 `look=fidelity`。审阅页也可离线阅读下列截图。

**M4 上全景敲击与相机旋转均约 60 FPS。** 最终 F 敲击时 GPU 均值为 5.05 ms，对应基线为 4.25 ms。5 秒内都完成 42 次敲击。新增一张 42,882 B 的静态桌面 AO，模型加该图共 3,362,990 B。主渲染仍是 WebGL 2，未启用全屏 GTAO、SSR 或路径追踪。

三列从左至右为生产基线 A、最终实时预览 F 和离线柔光棚 C-opt。

![同一模型五个机位，从左至右为原版 WebGL、增强预览 F、离线 Cycles C](rendering-evidence/fidelity-comparison.jpg)

| 实时 F 五个机位 | 重点观察 | 尚存差距 |
|---|---|---|
| [实物全景](rendering-evidence/fidelity-overview.webp) | 底板投影边缘柔化，木板正面与夹层更易区分，铭牌对比提高 | 板侧缺少离线渲染的多次反弹，部分位置仍偏暗 |
| [黄铜与小锤](rendering-evidence/fidelity-hammer.webp) | 车削纹和圆周方向一致，左侧出现铜线反射，锤球下方反射金色铃罩 | 螺帽和下沿的环境反射依然简化，局部探针不能恢复逐像素多次反射 |
| [绕组与铁芯](rendering-evidence/fidelity-magnet.webp) | 清漆高光沿线匝变化，保留暗铁表面微孔，支脚与板面间有明暗过渡 | 近景匝线轮廓仍取决于现有低模包络 |
| [触点及螺钉](rendering-evidence/fidelity-contact.webp) | 顶面反光收敛，弹簧与触点保持可辨识 | 金属侧壁仍显均匀，接触区缺少精确遮挡反射 |
| [电池与底板](rendering-evidence/fidelity-battery.webp) | 木纹和电池文字在斜视下更清楚，导线投影随距离变化 | 端帽与电池盒的相互反射弱于 Cycles |

另有 [2880×1800 Cycles 离线精修静帧](rendering-evidence/C-print-overview.webp)。保持 C-opt 同一模型、全景机位和扫描混合，条光及补光调整到 2.05 W、1.05 W，曝光 −0.79 EV。最高 256 samples、自适应阈值 0.008，M4 Metal 用时 82.80 s。[渲染记录](rendering-evidence/C-print-metrics.json) 供查验。这张图用于静态展示，排除在 1440×900 统一比较之外。

## 2. 可复现的统一条件

| 项目 | 实测条件 |
|---|---|
| 设备 | Mac mini Apple M4，10 核 GPU / 10 核 CPU，16 GB 统一内存，60 Hz 显示刷新 |
| 浏览器 | Chrome 159.0.8154.58，Playwright 独立会话，真实 ANGLE Metal / 原生 WebGPU 后端，DPR 1 |
| 离线 | Blender 5.3.1，Cycles Metal GPU 10 核，128 samples，降噪，12 总反弹、6 diffuse、8 glossy |
| 输入 | `public/models/electric-bell.glb`，3,320,108 B，79,156 三角面，37 张纹理，45 个实物可见网格，72,224 可见三角面（另有桌面） |
| 哈希 | `0d9887b6be9c0d581f635e63cd28eac6e3db2b92a9f44caba878ef07120448b5` |
| 机位 | 直接复用 `ElectricBellExperiment.meta.cameraPresets` 五个生产机位（全景 / 敲击 / 电磁铁 / 触点 / 电池），1440×900，垂直 FOV 34°，Blender 24 mm 垂直感光面对应 39.250 mm 焦距 |
| 物理 | 闭合开关、静止衔铁 θ=0，暂停且叠加层/标注不参与 A/B/C 光学截图。性能测试采用正常 1× 运行或相机旋转，机械动作使用原 `BellPhysics` |
| 时间 | 5 s rAF 采样，预先挂载、预热并独立串行测量，Windows 普通教学电脑未验证 |

A 组使用真实 `StageHost` + `ElectricBellExperiment.mount/syncVisuals` + `createBellStudio/upgradeBellMaterials`，隔离页面仅移除教学 UI 干扰以便逐像素比对，额外用实际产品页面验证 UI。曝光 1.10，AgX/sRGB，主光/补光 2.35/0.36，半球 0.12，环境强度 1.05。256² HDR PMREM 以及铃罩/锤球静态局部探针为原有配置，2048² PCF 阴影和浏览器标准 MSAA 保留。

B 组从最终 Web GLB 直接解出 Meshopt、将 WebP 无损解码为 PNG，保留 UV、法线、金属度、粗糙度与所有几何属性。共匹配 45 个可见网格。重建 V8 摄影棚四块有限角度 HDR 发光面为 1024×512 线性 RGBE 环境，使用同方向同 RGB 的太阳光、同一桌面几何与曝光倍数 `log2(1.10)=0.1375 EV`。导入运行时清漆、IOR、粗糙度、法线比例，铃罩使用相同 0.19 各向异性及由 UV 导出的切向旋转近似。Cycles 求解真实遮挡/互反射。glTF AO 由路径追踪的遮挡替代，半球光 0.12 与桌面环境强度 0.62 没有逐项等价实现。太阳光角直径 0.004 rad 与 WebGL shadow-map PCF 并不数值等价。AgX 同名色调映射存在实现差异，UV 各向异性权重边沿渐变、导入采样和纹理过滤亦存在差异。因此 A/B 是匹配条件的实用比较，仍包含材质模型与渲染器实现差异。

C 组保留 B 的模型与机位。初版 `C-<机位>` 使用项目已有 Poly Haven 1K 实拍环境、矩形区域光和四类材质的扫描粗糙度混合（0.22/0.35）。`C-light-*` 保持初版 C 光照与曝光，仅去掉扫描层用于独立验证。最终优化 `C-opt-*` 将实拍环境强度降至 0.22，区域光主光/条光/填光 12/2.5/1.3 W，曝光 −0.42 EV，铜线/黄铜粗糙度扫描混合分别降到 0.06/0.08，铁芯 0.22、木板 0.15，避免通用扫描破坏旋压与漆包线的工艺纹理。所有版本使用同一输入几何。

[相机、照明、可见网格与材质快照](rendering-evidence/scene.json) · [源资产哈希及验证器](rendering-evidence/asset.json) · [B 渲染记录](rendering-evidence/B-metrics.json) · [C 最终渲染记录](rendering-evidence/C-opt-metrics.json)

## 3. A / B / C 渲染对照

各行依次为生产 A、受控 Cycles B、最终 C（C-opt）。点击表格中的链接可查看全分辨率 1440×900 的实际渲染图。下表与总览图均源自渲染输出，未使用生成式参考图。

![五个同机位的 A/B/C 对照](rendering-evidence/ABC-comparison.jpg)

| 机位 | A WebGL 2 | B Cycles 受控 | C Cycles 优质布光与材质 |
|---|---|---|---|
| 全景 | [A](rendering-evidence/production-overview.webp) | [B](rendering-evidence/B-overview.webp) | [C](rendering-evidence/C-opt-overview.webp) |
| 黄铜铃罩 / 锤球 | [A](rendering-evidence/production-hammer.webp) | [B](rendering-evidence/B-hammer.webp) | [C](rendering-evidence/C-opt-hammer.webp) |
| 漆包线 / 铁芯 | [A](rendering-evidence/production-magnet.webp) | [B](rendering-evidence/B-magnet.webp) | [C](rendering-evidence/C-opt-magnet.webp) |
| 接线柱及触点 | [A](rendering-evidence/production-contact.webp) | [B](rendering-evidence/B-contact.webp) | [C](rendering-evidence/C-opt-contact.webp) |
| 电池及底板 | [A](rendering-evidence/production-battery.webp) | [B](rendering-evidence/B-battery.webp) | [C](rendering-evidence/C-opt-battery.webp) |

实际图像观察如下。

| 视觉指标 | A | B | C 最终 |
|---|---|---|---|
| 金属反射 | 铃罩宽条高光、橙色下沿较均匀。镜球反射偏灰 | 高光更集中，左侧有铜线真实反射，锤球可见铃罩 | 面积光方向明确，条光轮廓和侧缘黄色更自然，仍需依据真实黄铜照片校色 |
| 间接光照/接触阴影 | 局部 AO 与 PCF，软阴影有些平 | 线圈下方、触点底座、支脚、铃罩更可信。太阳光影较硬 | 大面积光使接触处保留遮挡并形成连续柔和半影 |
| 微观加工 | 车削、匝纹、木纹可辨，镜面光带干扰观察 | 相同纹理在正确的金属互反射下更有层次 | 适度扫描变化丰富表面，通用粗糙图仍可能过度做旧 |
| 边缘及近景 | 紧固件与匝纹具备可信轮廓，局部反射夸张 | 同轮廓、纹理可读取，接触处更有厚度 | 同轮廓，柔光减少反差，极近处仍可辨识低模和重复纹理 |
| 旋转一致性 | 宏观稳定，静态探针有视差近似 | 逐像素真实反射，单图离线 | 逐像素真实反射，单图离线 |

仓库与本任务输入中没有指定的商业摄影参考原图，无法进行实物照片的色彩/高光尺寸标定及接近程度评分。B/C 可作为同模型内部比较基准。视觉排序为本机人工/AI 逐图观察，未进行多人盲评、相机光度计实测或主观分数编造。

## 4. 黄铜铃罩异常高光定位

![铃罩逐因素消融](rendering-evidence/brass-ablation.jpg)

使用生产 `MeshPhysicalMaterial`，在基线基础上分别调整表中参数。实拍 HDRI 组还需移除局部探针以显示新的全局环境，另用无探针组作为其对照。固定铃罩区域椭圆 ROI 排除中心螺母，记录 853,821 个 RGB 通道样本的平均绝对差（MAE，量程 0–255）。差值描述改变程度，真实感排序仍依据实际高光形状与 B/C 图像。

| 单因素 | MAE | 肉眼观察 / 归因 |
|---|---:|---|
| 移除铃罩局部探针（保留全局 PMREM） | 1.69 | 异常条状高光仍在。当前探针中心采样与全局环境在此角度相近 |
| 关闭各向异性 0.19 → 0 | 21.08 | 明显收敛为较连续的高光，接近 B 的反射形态。强度与切向贴图/BRDF 需共同校准 |
| 移除 normal map（原比例 0.72） | 1.15 | 微车削纹消失，主要高光带仍保留 |
| 仅用均一 roughness 0.34 | 12.26 | 光带扩散及亮度变化较大，ORM 空间变化具有影响 |
| 换成实拍 studio_small_09（铃罩使用全局 HDRI） | 36.77 | 高光方向、面积及邻近材质亮度变化突出。包含光源与局部探针选择两项差异 |
| AgX → Neutral | 23.53 | 色彩更饱和、黄色更重。宽光带仍然存在 |
| B Cycles | 27.20 | 真实近邻反射和更加集中高光，同时含跨实现差异 |

网格细查（[原始统计](rendering-evidence/dome-geometry.json)）中，铃罩含 3,738 顶点、5,952 三角面，退化面 0、反向面顶点法线 0、UV 退化面 0、非法切线手性 0。法线单位长度最大误差 0.00146，切线 0.00139，最大 |N·T|=0.00236，符合压缩量化的小误差量级。该检查排除明显数值/拓扑异常，但无法证明所有曲率和 UV 导数在可见高光区都完美，切向方向场的物理校准仍需要实拍参考。V8 历史测试中 256²→512² PMREM 的三机位平均像素差 <0.02/255，见 [既有验证](visual-benchmark.md)。

### 4.1 旋压方向的补充验证

检查法线长度和切线的正负号只能排查数值异常。原 GLB 铃罩的 UV0 不含旋转和缩放变换，局部 Y 轴穿过中心，静止时为正向均匀缩放。5,952 面的 UV 有向面积符号与三个角点的 `tangent.w` 均相反。单看这一现象无法判断 GLB 是否错误，因此保留原法线贴图和全部几何属性，直接测量方向图在模型表面实际指向何处。

设真实圆周方向为 `Q = normalize((-z, 0, x))`，副切向为 `B = normalize(N × T) × w`。用方向图 RG 在 T、B 上重建轴线，对照 Q，误差取方向相反时等价的锐角。新着色器直接使用 `(Q·T, Q·B)`，保留 B 通道的边缘衰减。下表是静止模型顶点处的估算，原方向图按 128² 第零级双线性采样。结果不包含透视插值、缩小采样、凹凸法线和振动，角度不能换算为拟真度。

| 方向算法 | 外壁 2,208 顶点中位 / P95 | 肩部及边缘 960 顶点中位 / P95 |
|---|---:|---:|
| 原方向图 | 45.15° / 85.37° | 45.18° / 85.59° |
| 仅反转 R | 2.66° / 31.69° | 18.68° / 33.91° |
| 几何圆周投影 | 0.023° / 0.057° | 0.019° / 0.052° |

![生产方向图、反转通道、几何投影及低强度的同角度对照](rendering-evidence/brass-direction.jpg)

同光照、同纹理、同曝光的浏览器截图对照中，原 A、[仅反转 R](rendering-evidence/axis-flip-hammer.webp)、[圆周投影且强度 0.19](rendering-evidence/axis-project-hammer.webp)、[圆周投影且强度 0.045](rendering-evidence/axis-low-hammer.webp)、完全关闭各向异性与 B 的同一区域 MAE 依次为 **27.20、20.39、20.34、11.50、9.24**。强度 0.19 的修正版仍出现环形高光。关闭各向异性最接近 B 的这个局部图像，低值 0.045 用于验证保留旋压方向的折中效果，两者均有价值。尚无实物测量证明 0.045 是准确的材料常数。用全局反射的两张图单独比较 HDRI，MAE 为 38.07。可见光场也有显著影响。

[方向与网格检查](rendering-evidence/dome-geometry.json) · [方向对照原始数据](rendering-evidence/axis-comparison.json) · [方向投影代码](../scripts/rendering-spike/spun-brass.ts)

[关闭各向异性特写](rendering-evidence/no-anisotropy-hammer.webp) · [去局部探针](rendering-evidence/no-probe-hammer.webp) · [去法线图](rendering-evidence/no-normal-hammer.webp) · [均一粗糙度](rendering-evidence/flat-roughness-hammer.webp) · [Neutral](rendering-evidence/neutral-hammer.webp)

**结论优先级**

1. 各向异性 BRDF/方向场、反射光源形状与粗糙度分布，是铃罩异常宏观高光的主要可控因素。实测 WebGL 即可改变，渲染器更换缺少必要性证据。
2. 实时光栅的局部遮挡、近邻反射与真实多次反弹不足，解释 A/B 的全局真实感差距。仅提高 PMREM 分辨率带来的收益有限。
3. 色调映射显著改变色相及对比，保留 AgX 作为可复现的课堂基准。法线纹理和现有几何在常用机位保留，后续重点检查极近景磨损、纹理重复和形状准确性。

[数值消融原始数据](rendering-evidence/brass-diff.json) · [全景各向异性关闭](rendering-evidence/no-anisotropy-overview.webp) · [固定旋转机位对照 A](rendering-evidence/production-orbit.webp) / [关闭各向异性](rendering-evidence/no-anisotropy-orbit.webp)

## 5. 现有技术路线实际验证

![实时候选路线与路径追踪](rendering-evidence/realtime-comparison.jpg)

### 5.1 Three.js WebGL 2 增强

- 实拍 HDRI（已有 1K HDR 浮点源，不进行新增下载）使金属光带更复杂，摄影棚亮度分布仍须针对仪器校准。较低粗糙度的集中反射更受光源形状影响。生产 V8 256² 半浮点 PMREM 与局部 256² CubeCamera 反射已经较成熟。现有探针的反射视差与动态对象排除是它的边界。[全景](rendering-evidence/studio-hdri-overview.webp) · [特写](rendering-evidence/studio-hdri-hammer.webp)
- 试验 `anisotropy=0` 保留法线图、粗糙图和局部反射，实际全景及旋转仍保持原始模型工艺，得到更集中的宽光带。已进一步验证几何圆周投影与低强度组合，见 4.1。[全景](rendering-evidence/no-anisotropy-overview.webp) · [旋转](rendering-evidence/no-anisotropy-orbit.webp)
- 运行 WebGL `GTAOPass` + `EffectComposer` + `OutputPass`，12 mm 半径、16 samples、0.65 混合。增强底板、支柱及铁芯周边的接触暗部，效果克制，无法生成铜色的真实互反射。未配置 MSAA 的 composer 边缘有明显锯齿。实测 4× MSAA 解决大部分，成本见性能表。[GTAO](rendering-evidence/gtao-overview.webp) · [GTAO + 4×MSAA](rendering-evidence/gtao-msaa-overview.webp)
- 保留已烘焙 AO、高质量 PBR 与交互时现有阴影失效机制。高模到低模已有车削和绕组高分辨率高度场烘焙成果。避免为每匝漆包线替换成复杂实体而突破三角面预算。光照烘焙另见 5.3。真实扫描的效果见第 6 节。

### 5.2 Three.js WebGPU + TSL

用同一个 Meshopt/WebP GLB、相同相机和原 `BellPhysics` 测试 WebGPU 实例。保留 runtime material upgrades、方向光与 2048² 阴影。环境为 B 组重建的 HDR equirect，WebGPU 基础版使用全局反射，局部探针移植待做，故与 A 存在此差异。后处理以 TSL MRT 提供 color/normal/depth/metalness/roughness，GTAO 12 mm、16 samples、SSR 半分辨率、0.15 m 最大距离、0.003 m 厚度，SSR 强度 0.65。SSR 的混合为本轮试验，尚未做基于 BRDF 能量的完整 specular 替换与历史稳定化。

| 验证 | 结果 |
|---|---|
| r170 初试 | 真实 WebGPUBackend，压缩 GLB 上出现重复 AO/铭牌/UV 采样痕迹，GTAO MRT pipeline 验证告警与无效输出。直接升级后端的兼容风险有实图，具体内部成因待进一步追踪。[r170 纹理异常](rendering-evidence/gpu-r170-base-overview.webp) · [GTAO 失败图](rendering-evidence/gpu-r170-gtao-overview.webp) · [原始日志](rendering-evidence/gpu-r170-metrics.json) |
| r187 独立新版 | 正确加载同一 GLB 纹理和几何，运行 switch/armature/gong 的原物理逻辑，基本反射和 A 相近。各向异性宽高光仍存在。新版本身不会自动改变 BRDF 的参数问题。[全景](rendering-evidence/gpu-base-overview.webp) · [特写](rendering-evidence/gpu-base-hammer.webp) · [开关断开](rendering-evidence/gpu-open.webp) |
| GTAO | 支脚暗部与轮廓对比改善轻微，仍无法替代真实全局间接光。[全景](rendering-evidence/gpu-gtao-overview.webp) |
| GTAO + SSR | 个别可见边缘的反射增强。屏幕外板面/对象与遮挡的真实反射仍不完整，近景无法稳定复现 B 的完整环境。额外开销明显且有随相机变化的帧时间波动。[全景](rendering-evidence/gpu-ssr-overview.webp) · [特写](rendering-evidence/gpu-ssr-hammer.webp) · [旋转机位](rendering-evidence/gpu-ssr-orbit.webp) |

本轮 WebGPU 仅验证物理求解与关键运动件、glTF PBR 与 TSL 后处理。完整产品 `StageHost` 的 PIP、发光叠层、可逆 StudioProfile、按需渲染与动态 DPR 尚未移植。新版日志无 WebGPU 验证错误，独立 Vite 测试入口出现重复 Three.js 实例的警告（见原始 JSON），需在任何正式升级中消除重复依赖。Three.js 官方说明 WebGPU 提供节点材质、MRT 和后端回退，WebGL 仍适用于纯 WebGL2 应用。[WebGPURenderer 文档](https://threejs.org/manual/pages/webgpurenderer) · [后处理文档](https://threejs.org/manual/pages/webgpu-postprocessing.html)

### 5.3 Cycles 静态烘焙 + 实时渲染混合

实测使用原底板 UV，将 Cycles 的 `DIFFUSE/INDIRECT`（关闭 Color、Direct）烘焙到线性 EXR。场景仅保留静态装配，隐藏运动衔铁、接触螺钉、触点片、弹簧、锤杆锤球、闸刀、铃罩振动体等 11 个运动网格及所有原理图网格。运行时底板使用 `lightMap`（UV0，0.7 强度），原实时阴影/反射和纹理均保留。测试采用 Blender UV/Three EXR 扫描线转换。未修改生产 GLB。

| 输出 | 尺寸 / 时间 / 资源 |
|---|---|
| 1024² float EXR | 64 samples，4.36 s，12,599,710 B，超过课堂资源预算 |
| 512² half-float ZIP EXR | 64 samples，2.82 s，1,041,107 B，约 1.04 MB。生产 GLB 仍为原 3.32 MB，合计约 4.36 MB 资源，因此正式接入需要压缩及预算分配 |

板面柔和光照变化可见、收益小于 B 的真正动态互反射。开关抬起及敲击阶段 θ=0.044 rad 的实际截图没有明显静态错误的开关或锤杆阴影残影。现有动态节点实时更新阴影。仍应在正式接入前对多角度、全部运动阶段和不同曝光下的间接光图进行校准，扣除环境漫反射的重复贡献，保证 LUT/图集线性范围准确。

[512² 全景](rendering-evidence/hybrid-small-overview.webp) · [断开](rendering-evidence/hybrid-small-open.webp) · [生产敲击](rendering-evidence/production-strike.webp) / [混合敲击](rendering-evidence/hybrid-small-strike.webp) · [512² 烘焙记录](rendering-evidence/hybrid-bake-small.json) · [1024² 烘焙记录](rendering-evidence/hybrid-bake.json)

Cycles 可烘焙纹理、AO 和间接光。生产 V8 既有 AO 与法线高度场沿用。局部反射环境预计算已经通过 A 现有 CubeCamera 探针实现，它必须避免运动件进入静态捕捉。后续预览 F 在现有探针上尝试了针对绕组所在平面的局部视差修正。后续可把静态部件的漫反射与近邻静态反射按需求预计算，并让开关、锤球、衔铁、振动铃罩维持实时解算。参考 [Blender Cycles Baking](https://docs.blender.org/manual/en/5.0/render/cycles/baking.html)。

### 5.4 浏览器路径追踪

使用与 Three.js r170 兼容的 `three-gpu-pathtracer 0.0.23` / `three-mesh-bvh 0.8.3`，同 GLB、相机、重建 HDRI、Runtime PBR。跨反射使用 6 bounces，1440×900，2×2 tiles，1024² 内部纹理阵列。逐项兼容性验证结果如下。

1. 原始量化 GLB 在旧版 BVH 合并路径中导致错误几何（黑色轮廓），将可见网格的 173 个 attribute 以原 normalized 值转换为浮点，位置、拓扑和纹理不变，轮廓恢复。该问题与合并世界矩阵后维持整数存储相符。[量化输入失败图](rendering-evidence/path-quantized-overview-32.webp) · [日志](rendering-evidence/path-quantized-metrics.json)
2. 原版清漆在此组合使 14 个有清漆材料的网格显示为黑色。关闭其 coat 与 coat normal（保留其他全部图和因子）恢复板面、线圈、电池、绝缘件。本轮路径追踪图属于兼容性消融，不能当作完全一致 BRDF 的 B 替代。详见 [清漆失败图](rendering-evidence/path-float-coat-overview-32.webp) 和 [保留清漆失败记录](rendering-evidence/path-float-coat-metrics.json)。铃罩各向异性在此旧实现未得到验证。
3. 静止后，原始路径追踪产生类似 B 的真实近邻反射和接触遮挡，128 samples 仍可见噪声。相机旋转时每帧调用 `updateCamera` 清零样本。2×2 tile 的一次交互帧仅累计 0.25 sample，画面回退至栅格预览。打开闸刀重建 scene/BVH 后必须重新收敛，原物理状态正常。

| 机位 | 1 spp | 8 spp | 32 spp | 128 spp（逐级实测累计时间） |
|---|---:|---:|---:|---:|
| 全景 | 0.63 s | +0.75 s | +2.99 s | +12.25 s，合计约 16.62 s |
| 铃罩 | 0.06 s | +0.96 s | +3.54 s | +15.04 s，合计约 19.60 s |

| 交互 | 测量 |
|---|---|
| 场景初次 BVH/材质构建 CPU | 202 ms（不含生产 GLB mount、渲染编译） |
| 旋转相机持续 2.52 s | 82 次提交，约 32.6 次/s，每次重置至 0.25 spp，期间主要栅格预览 |
| 断开开关 | `setScene` + GL finish 16.90 ms。重采样到 16 spp 2.00 s，θ=0，电路断开 |

![路径追踪全景 128 spp](rendering-evidence/path-overview-128.webp)

[1 spp](rendering-evidence/path-overview-1.webp) · [8 spp](rendering-evidence/path-overview-8.webp) · [32 spp](rendering-evidence/path-overview-32.webp) · [黄铜特写 128 spp](rendering-evidence/path-hammer-128.webp) · [旋转时](rendering-evidence/path-orbit.webp) · [断开开关重采样](rendering-evidence/path-open.webp) · [原始计时](rendering-evidence/path-metrics.json)

维护者已将 WebGL path tracer 旧实现置于 legacy 路径，当前主线是 WebGPU 版本，接口支持变换、相机和环境更新。新版 WebGPU path tracer 本轮未实测，不能假设相同清漆缺陷或性能。[项目仓库及维护状态](https://github.com/gkjohnson/three-gpu-pathtracer) · [WebGPU API](https://github.com/gkjohnson/three-gpu-pathtracer/blob/main/src/webgpu/API.md)。适用方向为暂停时用户主动触发的高画质静态模式，需要现代版本的材质兼容及降噪验证后才能发布。持续动态课堂主路径需稳定栅格渲染。

### 5.5 最终预览 F 的实现与取舍

1. **灯光和表面材质**。基于生产的线性 HDR 捕获与 256² PMREM，调整五块主光、条光和反光板。主投影光位置为 (−0.27, 0.60, −0.12) m，强度 2.30，补光 0.39、半球光 0.066，AgX 曝光 1.42。相对[较低主光的第一版](rendering-evidence/fidelity-first-overview.webp)，底板前方的投影变短。铃罩粗糙度乘 0.94，圆周方向投影并采用各向异性 0.045。漆包线的清漆强度为 0.48，清漆粗糙度取原 ORM 绿通道的 0.8 倍。木板清漆强度 0.14，粗糙度 0.42，沿用原 AO。电池、铭牌和木纹的彩色纹理采取最高 8× 各向异性过滤，独立于金属 BRDF 参数。[预览光照与材质](../scripts/rendering-spike/fidelity.ts)
2. **固定物的烘焙遮蔽**。用原始 34 个静态网格对桌面烘焙 512²、跨度 380 mm、半径 50 mm 的线性可见度图，排除 11 个运动网格与 5 个原理网格。M4 用时 2.46 s，灰度 PNG 42,882 B。侧边向外 0 / 10 / 30 mm 的环境可见度约 0.50 / 0.76 / 0.95。[烘焙记录及排除列表](rendering-evidence/ground-ao.json) · [重建脚本](../scripts/rendering-spike/ground-ao.py) · [独立纹理](../scripts/rendering-spike/ground-ao.png)。本方案舍弃附加 1.04 MB 的底板间接光图，避免超出资源预算或重复累加漫反射。
3. **实时投影**。仅在木板、桌面两个大接收面上使用正交光源的接触硬化软阴影，16 次寻找遮挡深度，最多 48 次滤波。根据遮挡距离调整半影，并保留实时阴影失效机制。其他零件继续用原 PCF。依据铃罩实时包围盒计算开口圆盘遮挡近似，补足铃罩下方的间接光暗部，不在木板上烘焙运动件。[软阴影](../scripts/rendering-spike/soft-shadow.ts)
4. **邻近反射**。铃罩对线圈方向应用局部平面视差修正。锤球处新增 192² 半浮点投影纹理，使用原 GLB 铃罩与螺帽几何，按两件实际世界矩阵重绘受影响的反射区域。运动时增加两次物体绘制，相机单独旋转时复用原捕获。该辅助通道采用无各向异性的简化 BRDF，省略二次投影，反射边界和极近视差仍有近似。螺帽和锤杆分别复用相邻局部探针。尝试把相同探针用于较远的触点及铁芯时，出现不自然的棕色，已撤回。[反射与遮蔽代码](../scripts/rendering-spike/local-light.ts)

![恢复硬阴影、取消桌面遮蔽、取消局部增强与运动姿态的实际结果](rendering-evidence/fidelity-variants.jpg)

[原 PCF](rendering-evidence/fidelity-hard-overview.webp) · [去桌面 AO](rendering-evidence/fidelity-noGround-overview.webp) · [去局部增强](rendering-evidence/fidelity-noLocal-hammer.webp) · [去线圈视差](rendering-evidence/fidelity-noParallax-magnet.webp) · [开关断开](rendering-evidence/fidelity-open.webp) · [敲击 θ=0.044 rad](rendering-evidence/fidelity-strike.webp) · [固定旋转位置](rendering-evidence/fidelity-orbit.webp)

检查原始 PNG 时，复测基线全景与第一天 A 的 SHA-256 完全一致。为避免只选对 F 有利的部位，下面同时列出两个离线参考与所有取样矩形的平均绝对 RGB 差值。矩形坐标见[取样脚本](../scripts/rendering-spike/fidelity-diff.mjs)及[原始数据](rendering-evidence/fidelity-diff.json)。本表矩形与第 4 节单因素椭圆不同，数值不可直接混用。

| 区域 | A 对 B | F 对 B | A 对 C-opt | 第一版 F 对 C-opt | 最终 F 对 C-opt |
|---|---:|---:|---:|---:|---:|
| 全景主体 | 18.60 | 29.13 | 33.51 | 28.42 | 22.58 |
| 铃罩 | 27.32 | 50.41 | 60.68 | 49.67 | 41.62 |
| 锤球 | 15.89 | 30.75 | 37.81 | 29.18 | 25.82 |
| 绕组 | 25.50 | 40.17 | 41.96 | 35.54 | 32.26 |
| 触点 | 23.62 | 30.62 | 32.85 | 29.60 | 27.28 |
| 电池 | 23.72 | 33.95 | 35.84 | 30.38 | 25.40 |
| 底板下沿及桌面 | 25.95 | 36.53 | 38.88 | 40.41 | 25.27 |

最终 F 在七个取样区域都比 A 更接近优质布光 C-opt，同时距离沿用旧布光的 B 更远。亮度和色彩也会推动该指标，不能将差值下降换算为真实感提升百分比。去掉桌面 AO，桌面矩形差值为 8.39。关闭局部增强时锤球矩形差值为 5.92。仅去掉线圈视差时，铃罩中央矩形差值仅 0.034，变化集中在侧缘。视差修正的优先级低于方向修正、软阴影和动态反射。[初版取样](rendering-evidence/fidelity-first-diff.json)

## 6. 材质资产管线选择

![相同 C 光照下有无扫描粗糙图及最终 C](rendering-evidence/scan-material-comparison.jpg)

使用 C-light 与初版 C 相同的光源和曝光，独立比较新扫描层。查看 [黄铜 C-light](rendering-evidence/C-light-hammer.webp) / [C-scan](rendering-evidence/C-hammer.webp)。[电磁铁 C-light](rendering-evidence/C-light-magnet.webp) / [C-scan](rendering-evidence/C-magnet.webp)。[木板 C-light](rendering-evidence/C-light-battery.webp) / [C-scan](rendering-evidence/C-battery.webp)。

| 目标材质 | 现有资产观察 / 扫描试验 | 下一次材质制作校准 |
|---|---|---|
| 黄铜铃罩 | 原程序化车削纹在 B、C-light 中连续可见。混合 35% 通用机加工钢板粗糙图产生不合工艺的交错粗划痕。C-opt 8% 混合使变化弱化 | 取实际旋压黄铜样件，多角度光源分离 base color/roughness/normal/anisotropy，匹配圆周细纹和氧化尺度 |
| 铸铁 U 形芯 | 原点蚀与粗糙度已有凹凸，扫描层增强了不规则性但在强填光下饱和/灰度改变明显 | 吸收适合喷砂铸铁的真实微孔扫描，保持暗铁色与哑光而且横截面边缘符合实物 |
| 漆包铜线 | 原低模包络 + 44 匝高分辨率高度场反射在 B 中比 A 更有光泽和深度。通用金属扫描不适合大幅覆盖连续漆层 | 获取实际漆包线粗糙度及清漆 IOR。保持匝间遮挡、圆截面法线，优先改善反射光场和 coat 参数 |
| 木板 | 原 2K 木纹已经混用真实木纹和程序化胶合层。扫描层改变较温和，间接阴影差异更明显 | 匹配浅橡/榉木实拍，区分板正面、层压胶线、端面和轻度清漆。试验优先保持真实纤维连续性 |

程序化材质目前是局部真实磨损与 BRDF 校准的限制之一，当前 A/B 对照、黄铜消融以及 C-light/C 的差异证明光照与反射求解同样重要。现有对照支持优先校准材质、光场和遮蔽。

| 工具/方法 | 评估及证据级别 |
|---|---|
| Blender 程序化 + 烘焙 | **已实测**，已有共享老化材质库、物理加工纹理和高模细节代理，自动化/AI 编写脚本/维护成本低。C 模式直接验证可控混合与同资产不同光源。 |
| 专业扫描 PBR | **已实测**项目现有授权扫描 roughness 与 HDRI。优先工艺相符的真实扫描、少量混合、可追溯光学参数，禁止把通用磨划痕覆盖整件仪器。 |
| Substance 3D Painter | **官方能力核实，未实机使用**。高低模 normal/AO/curvature、Texture Set、cage 与智能材质适合少量复杂专用教具的手工加工，软件订阅与 .spp 管理会增加交付成本。 [Adobe 烘焙工具](https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/baking/how-to-bake-mesh-maps) |
| Material Maker | **官方能力核实，未实机使用**。节点式 PBR 图、可导出纹理、开放 MIT 代码。适合可重用的材料生成与 GLTF 管线衔接，AI/批量脚本化效率需试用。社区图源各自核验许可。 [官网](https://www.materialmaker.org/) · [项目许可](https://github.com/RodZill4/material-maker) |
| 实物照片材质重建 | **未实测**缺少实际电铃样件照片。可用交叉偏振及不同方向光，避免将高光阴影烘进 base color。Substance Sampler Image to Material 可从照片推断多通道，仍须标定高反射金属参数及使用授权。 [Adobe Sampler](https://experienceleague.adobe.com/en/docs/substance-3d-sampler/using/filters/tools/image-to-material) |
| 高模到低模 | **已有实证** V8 车削、绕组高分辨率法线及 AO。本次 A/B/C 复用，无需重新建模。真正改变轮廓的螺钉、弹簧及接触间隙仍用 CAD 实体。 |
| HDRI 采集 | **使用并验证已有 HDRI。未自行采集**。若获取真实摄影棚，可按曝光包围拼接线性 HDR（校准白平衡和曝光），记录相机、方位及光源尺寸并与实验世界尺度匹配。 |

外部资产均为仓库原有的 CC0 Poly Haven `studio_small_09`、`american_walnut_veneer`、`metal_plate`、`metal_plate_02`。扫描源具体图均在 `assets/shared/pbr/`，各版本图像为本次渲染生成。无新增未知授权下载，无使用第三方产品照片作为贴图。许可和原始来源见 [现有资产授权清单](asset-licenses.md) · [Poly Haven CC0 许可](https://polyhaven.com/en/license)。

## 7. 性能与资源评测

每个实时组均针对 M4 的真实 Metal 后端及 1440×900、DPR 1。WebGL 实验调用生产 StageHost 每帧采样，使用 `EXT_disjoint_timer_query_webgl2` GPU elapsed query，采集 CPU 渲染与物理提交耗时。WebGPU r187 另以 `queue.onSubmittedWorkDone()` 限制提交积压的 rAF 采样，并在另一轮 30 帧逐帧 resolve WebGPU timestamp（多 render pass 的总耗时），避免把异步提交速度直接视为显示完成速度。WebGPU 的多 pass 时间可能计入不同渲染上下文与 GPU 等待，特别是 SSR 的 timestamp 波动较大，应结合帧间隔观察，不能将二者直接互推。初轮未加队列栅栏的结果独立保留。以下 WebGPU FPS 采用加栅栏结果，WebGL 的 FPS 是 rAF 提交频率。两者的提交方式不同，未测显示器端到端延迟。

### 7.1 用于决策的统一全景复测

各组从相同全景开始，运行及旋转分别为 5 秒。每个 WebGPU 管线额外做 2 秒运行预热和独立查询，WebGL 已经完成所有机位、敲击和断开截图。测量过程恢复闭合并复位，独立入口不绘制教学 UI。GPU 查询值均另列方法局限。

| 方案 | 运行 / 旋转 FPS | 帧间隔 P95 运行 / 旋转 ms | 运行 CPU 均值 / P95 ms | 运行 GPU 均值 / P95 ms | 5 秒敲击 |
|---|---:|---:|---:|---:|---:|
| A WebGL 2 | 60.00 / 60.00 | 16.70 / 16.70 | 0.76 / 2.10 | 4.25 / 7.53 | 42 |
| **F WebGL 2 增强** | **60.00 / 60.00** | **16.70 / 16.80** | 0.90 / 2.20 | 5.05 / 5.65 | 42 |
| r187 WebGPU 基础 | 60.00 / 60.00 | 16.70 / 16.80 | 0.77 / 2.20 | 2.64 / 3.72 | 42 |
| r187 GTAO | 59.80 / 59.40 | 16.80 / 16.80 | 1.59 / 2.80 | 4.39 / 21.25¹ | 42 |
| r187 GTAO + SSR | 51.60 / 53.20 | 33.40 / 33.40 | 0.88 / 1.50 | 24.78 / 106.68¹ | 42 |

¹ WebGPU 多通道时间戳与栅栏帧间隔不一致，保留异常值便于追查，仅用帧间隔判断其短时稳定性。F 旋转时 GPU 均值 / P95 为 4.00 / 4.46 ms，A 为 3.05 / 3.66 ms。F 运行时动态反射更新 303 次（含测量后复位），仅旋转时为 0 次。主场景仍有 46 次绘制和 72,226 个三角面，额外的反射通道单独渲染，未包含在末次主场景计数内。纹理对象由 44 个增至 46 个。两次本地挂载分别为 232.4 / 218.8 ms，F 的 AO 预载另计 1.4 ms，不能由此推断冷加载速度提升。

[最终同机位测量](rendering-evidence/fidelity-metrics.json) · [第一版同机位测量](rendering-evidence/fidelity-first-metrics.json)。第一版全景 A/F 运行 GPU 均值为 3.59 / 4.69 ms，同样达到 60 FPS。前一轮切换到 WebGPU GTAO/SSR 后直接采样，仅 38.80 / 29.80 FPS，5 秒内 28 / 25 次敲击。重测增加预热后恢复到 42 次。测量器把单帧传入物理求解器的时间限制在 50 ms，长帧可能损失模拟时间。两轮结果提示缓存、首次管线建立和 GPU 排队对短测有影响，当前无法分离各因素。本机能以接近 60 FPS 的速度运行预热后的 WebGPU GTAO，但它没有修正各向异性方向，SSR 的 P95 仍较高。

### 7.2 各项消融和早期筛选

下表来自较早的独立测试。A 的运行采样从电池机位开始，其他表中方案从电磁铁机位开始。初轮 WebGL 旋转为 5 秒，WebGPU 旋转为 3 秒。该表用于记录变化范围，跨路线决策优先使用 7.1 同机位数据。

| 方案（正常 1×） | FPS | rAF P95 (ms) | CPU 均值 / P95 (ms) | GPU 均值 / P95 (ms) | 5 s 敲击数 |
|---|---:|---:|---:|---:|---:|
| A 生产 WebGL 2 | 60.00 | 16.80 | 1.72 / 2.40 | 3.31 / 3.70 | 42 |
| WebGL 2 各向异性关闭 | 60.00 | 16.70 | 1.55 / 2.30 | 3.31 / 4.16 | 42 |
| WebGL 2 实拍 HDRI | 60.00 | 16.70 | 1.85 / 2.60 | 3.57 / 4.14 | 42 |
| WebGL 2 GTAO | 60.00 | 16.70 | 2.04 / 3.00 | 11.12 / 12.83 | 42 |
| WebGL 2 GTAO + 4× MSAA | 60.00 | 16.80 | 1.49 / 2.80 | 11.31 / 14.10 | 42 |
| WebGL 2 混合 512² | 60.00 | 16.70 | 1.76 / 2.60 | 4.70 / 7.66 | 42 |
| WebGL 2 混合 1024² | 60.00 | 16.80 | 1.91 / 2.90 | 4.70 / 7.18 | 42 |
| WebGPU r187 base | 60.00 | 16.70 | 2.11 / 3.30 | 3.11 / 3.44 | 42 |
| WebGPU r187 GTAO | 33.09 | 33.40 | 2.57 / 3.50 | 8.44 / 28.19 | 42 |
| WebGPU r187 GTAO+SSR | 30.00 | 33.40 | 2.77 / 3.70 | 120.14 / 159.44 | 42 |

相机旋转的独立采样，A WebGL 60.00 FPS，rAF P95 16.70 ms，GPU 2.69/3.01 ms。WebGPU base 60.00 FPS、P95 16.70 ms。GTAO+SSR 53.00 FPS、P95 33.30 ms。路径追踪在旋转时主要回退栅格预览，静态收敛时间见 5.4。离线渲染每个机位 B 11.31–13.86 s，最终 C 约 11.7–14.5 s，不能用于实时机械循环。

| 资源 / 加载 | 实测结果 |
|---|---|
| 原 GLB | 3.32 MB，79,156 triangles。Vite 本地获取 25.5 ms（包含服务端响应与本机文件缓存，不能外推学校网络） |
| 基线 A 首次模型挂载 | 250.3 ms（独立入口、未计整站 shell/Vite 依赖下载） |
| WebGPU r187 初始化 + GLB/HDR + 首次 draw + 设备队列完成 | 初轮约 4,103.2 ms。缓存/预热轮约 195.9 ms，同机重复加载与着色器缓存有明显区别 |
| A WebGL 资源 | 运行时 `renderer.info.memory` 报告几何/纹理对象数 46/44。WebGL 无可用的精确总 GPU 字节 API。生产 V8 先前估算两个 256² PMREM 约新增 12 MiB，实际进程 GPU 内存未验证 |
| WebGPU r187 memory estimate（renderer.info.memory.total） | base 270.4 MB、GTAO 297.8 MB、GTAO+SSR 354.7 MB（顺序试验已分配资源估计，包括先前未全部释放的测试资源，并非系统真实独占 VRAM） |
| 独立入口JS 打包（min+gzip） | WebGL reference 817,710 B / 223,670 B，F 829,351 B / 228,214 B，新增 gzip 4,544 B。WebGPU r187 1,041,790 B / 291,887 B，path-tracer 1,018,380 B / 281,214 B。对应本轮验证页面。不含 GLB/HDR/EXR 以及真实产品内容 |
| 原产品 `npm run build` | JS 317.69 KB + Three chunk 545.84 KB，gzip 95.00 KB + 139.33 KB。Vite 原有 >500 KB chunk 提示 |
| 混合附加资源 | 512² 线性 half ZIP EXR 约 1.04 MB。1024² float EXR 约 12.60 MB。512² lightmap 在解码后至少占用约 2 MiB RGBA half-float 基础层，mip 与附加资源视 WebGL 实现而异，未直接测量字节 |
| 路径追踪额外资源 | 1024² 纹理数组及累积 target + BVH，GPU 内存未直接测量，首帧编译和 BVH 时间见 5.4 |

各项实测在同一 M4 上进行，数值受浏览器刷新率、采样、着色器缓存以及测试页面负载影响。GPU 与 rAF 时间口径如上。普通 Windows 教学电脑、低内存机器、Safari/Edge/Firefox 的定量性能与 GPU 内存均 **未验证**。新方案完整的跨实验切换释放、动态 DPR、长期循环及首次网络冷启动仍待测。已有生产 V8 真实浏览器测试及按需渲染记录见 [visual-benchmark](visual-benchmark.md)。

[WebGL 原始采样](rendering-evidence/webgl-metrics.json) · [额外消融和 MSAA](rendering-evidence/extra-metrics.json) · [EXR 混合采样](rendering-evidence/final-capture-metrics.json) · [WebGPU r187 同步采样](rendering-evidence/gpu-metrics.json) · [WebGPU 早期异步提交采样](rendering-evidence/gpu-submission-metrics.json) · [JS 包大小](rendering-evidence/bundle-sizes.json)

## 8. 技术路线对比及替代引擎预评估

| 路线 | 画质 / 光照及交互潜力 | M4 实测与浏览器兼容 | 资源 / 部署 | 迁移及维护 | 决策 |
|---|---|---|---|---|---|
| WebGL 2 + 精确 PBR | 各向异性/光场可校准、传统 IBL 与 AO、动态影子稳定。多次反弹及近邻视差受限 | 实测 60 FPS，MSAA/GTAO 可选择 | 现有 3.32 MB GLB 与静态容器部署 | 极低，复用全部 Sculta/Cycles、TypeScript、AI 自动化与实验模板 | **首选课堂主路径** |
| WebGPU + TSL | 现代节点材质、计算/TSL/MRT、GTAO/SSR。同模型高光仍需材质修正 | r187 基础 60 FPS，预热后全景 GTAO 59.80、加 SSR 51.60 FPS。r170 有实际兼容缺陷，其他浏览器未测 | 验证 JS gzip 增约 68 KB，GPU 估计分配更高。仍可以静态部署 | 中高，升级 Three 并重新验证 StageHost、节点材质与所有实验 | 保留下一阶段可选研究 |
| Cycles + WebGL 混合 | F 组合采用静态桌面 AO、实时软阴影、动态锤球反射。另有间接光 EXR 消融 | 512² 60 FPS，5 s 42 次敲击，实际断开/敲击图 | F 仅新增 42,882 B 贴图，间接光 EXR 另需约 1.04 MB | 低至中，增加自动化 bake/metadata/光图接入，资源预算及色彩回归 | **选择 F 的轻量 AO 路线** |
| 独立路径追踪 | 静态互反射、GI、可选高画质，动态重置采样 | 128 spp 约 17–20 s。旧版 coat 缺陷，未验 Windows | 验证 JS gzip 约 281 KB，阵列纹理及 BVH 内存待测。可本机静态部署 | 中高，浮点几何派生、兼容性、worker、降噪/暂停切换与释放 | 仅静态高画质研发候选 |
| 迁移其他引擎 | 官方支持多种 PBR/光照及浏览器渲染，未获得同模型优于 Three 的证据 | 未实测 | 未实测 | 高，重写共享舞台和全部实验渲染层，AI 开发流程再验证 | 当前暂缓 |

阶段三的完整同 GLB 替代引擎最小场景以 Three.js 存在明确无法合理克服的画质瓶颈为触发条件。本轮已找到 WebGL 可修复的铃罩问题，且静态混合渲染有可用路径，因此条件暂未满足。以下是基于截至 2026-12-18 官方能力与源码许可的预评估，表中性能、加载时间、实际反射质量和 Windows 兼容均未实测。只有当后续量化验收仍无法达标时才需要在同 GLB 上运行候选引擎的最小场景。

| 候选 | 浏览器与 PBR/反射/动态机械 | 许可、部署和迁移量评估 |
|---|---|---|
| Babylon.js + WebGPU | WebGL/WebGPU 后端，glTF PBR，SSR 可用，节点渲染图与标准化引擎功能丰富。动态轴心与动画可映射原状态机，GI/SSR 的场景特定质量必须独立验证。 | Apache-2.0 开源，许可可商用并保留通知。JavaScript/TS 和浏览器部署路径接近当前项目，AI 辅助较容易接入，仍须重写场景、材质、叠加层和 picking、PIP 等引擎接口。若触发迁移条件，应优先试验。[规格](https://www.babylonjs.com/specifications/) · [SSR](https://doc.babylonjs.com/typedoc/classes/BABYLON.SSRRenderingPipeline) · [许可](https://github.com/BabylonJS/Babylon.js/blob/master/license.md) |
| PlayCanvas | WebGL 2/WebGPU 回退，metallic/roughness PBR，可通过 npm 直接编写 TS/JS 场景。引擎/编辑器生态具备快速资产迭代潜质。小型动态教具的反射质量、Meshopt/WebP glTF 扩展细节、SSR/光照成本需证据。 | MIT 引擎，常规浏览器静态部署。可以选择引擎代码优先的 AI 工作流，现有 Three 模型/交互接口需要适配。官方编辑器/托管服务另有产品条件，未纳入预算。[图形能力](https://developer.playcanvas.com/en/user-manual/graphics/) · [引擎](https://developer.playcanvas.com/user-manual/engine/) · [许可](https://github.com/playcanvas/engine/blob/main/LICENSE) |
| Unity Web | Unity 6 当前官方文档提供 WebGPU 配置及 WebGL2 回退。可用 PBR、烘焙和动态 Transform。实际 Web 平台渲染管线/GI、复杂后处理、内存、WASM 体积与低配加载必须实测，glTF 导入工具链转换待验。 | 商业专有引擎，需按适用订阅及许可核对项目用途。C#、编辑器工程、WASM 构建与现有 TS/Sculta/Blender 自动化有较大衔接成本，AI 辅助流程及多实验交付成本需重新评估。[WebGPU 设置](https://docs.unity.com/en-us/engine/6000.6/manual/platform-specific/webgl/develop/graphics/web-gpu/enable) · [Unity 计划](https://unity.com/pricing) |
| Unreal Engine + Pixel Streaming | 服务器运行高品质引擎，端侧 WebRTC 解码，能支持互动但引入网络延迟、视频压缩及并发 GPU 需求。与本地浏览器模型交付的性能口径不同。 | 教育及商业授权有用途与收入条件，需核对适用 Epic EULA。服务器 GPU、信令/TURN、并发会话、带宽、运维成本高。现有 Docker 静态部署无法直接获得流式渲染。需整体重构资产和交互，不适合作为当前课堂交付投资。[Pixel Streaming](https://dev.epicgames.com/documentation/en-us/unreal-engine/getting-started-with-pixel-streaming-in-unreal-engine) · [硬件要求](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-pixel-streaming-reference) · [授权](https://www.unrealengine.com/license) |

其他照片级方法如 3D Gaussian Splatting/NeRF 可以表示拍摄环境，其直接采集的辐射场无法自然承担透明/原理模式、可拆分机械运动及准确电路结构的统一事实源。对于研究项目需要先确认可编辑的装置表示和物理/教学可视化融合能力。本轮未获取扫描场景，也未进行此类实测。

## 9. 人工审阅后的实施路径及迁移范围

| 步骤 | 实施范围（预估） | 验收与技术风险 |
|---|---|---|
| 1. 将 F 的圆周投影、PBR 与摄影棚参数移入电铃独立材质配置 | `electric-bell/studio.ts` 和 `assets/experiments/electric-bell/bake.py` 的局部材质/环境参数。用五个生产机位比较 | 以实拍黄铜样件校准各向异性方向场/强度，固定曝光与色调，在 0 和 0.045 之间依据实拍样件选择。纹理保留细车削层与漆包线清漆。确保近景和旋转稳定、GLB ≤3.5 MB，CPU/GPU预算与 V8 持平或在可接受范围 |
| 2. 混合光照最小产品验证 | 资产烘焙脚本及电铃独立可逆 StudioProfile。附加静态遮蔽图的缓存和释放 | 优先使用已经验证的 512² 桌面 AO，暂缓额外 EXR。隐藏所有 motion/schematic，重复测静止、开关抬起、Step/满行程、暂停及原理模式，校准漫反射叠加，消灭所有预烘焙动态残影 |
| 3. 条件式实时增强 | 优先验证 F 现有的两个接收面的软阴影和按姿态更新的锤球反射，暂缓默认全屏 GTAO。需适配按需渲染/DPR 和 PIP | WebGL GTAO+MSAA 约 3.4× 基线 GPU 均值，必须用 Windows 教室 GPU 验证 FPS/P95 与画质收益，默认由实际设备自适应。次级效果可在性能预算不足时关闭。 |
| 4. WebGPU 下一轮候选 | 独立升级 Three 依赖与单实验渲染适配层，必要时改核心 StageHost、材质切换/PMREM、节点叠加、PIP、动态 DPR、Picking | r170 实际失败，r187 base 实际成功。TSL 及 WebGPU 后端回退需验证全部原有工作流、浏览器支持与 GLB 兼容。禁止为了新 API 牺牲可辨识性或普通 Windows 上的 60 Hz。GPU timestamp 需 DevTools/系统追踪复核。 |
| 5. 可选高画质暂停模式 | 隔离 path tracer 和 BVH 工作线程，转换量化 attrs 后保持原物理模型。暂停及静态相机时累计、移动立即恢复稳定栅格 | 旧版 coat 不兼容、新版 WebGPU path tracer 与 OIDN/时域降噪未测。验证静态等待时间与像素稳定性，评估生命周期内存、回退和清理。本轮暂不发布。 |
| 6. 替代引擎触发条件 | 若上述改善对实拍参考仍达不到经认可的指标，则 Babylon.js / PlayCanvas 各构造一个仅含同一 GLB 的最小场景，再决策 | 复用 `BellPhysics` 与 GLB，不迁移整个产品。按同机位、相同 BRDF、共同设备和 全部视觉与性能指标重复 A/B，预先记录资源、许可、开发及维护成本。 |

F 的投影校正与软阴影通过 Three r170 的着色器片段插入，Vite 仅对实验预览做局部注入。升级 Three 时需复核片段名称、法线约定与阴影相机范围。生产接入应改成有类型的电铃专属材质与渲染钩子，移除开发服务器注入，并补齐材质释放、切换与放大镜回归。正式迁移仅在人工审阅通过后进行。以当前实现估计，方案 1 的源代码改动集中在电铃材质、灯光和资产脚本，方案 2 额外涉及桌面遮蔽图加载、释放和烘焙元数据。WebGPU 或替代引擎将影响共享 `StageHost` 与全部实验渲染适配器，属于涉及核心架构的改动。物理拓扑与固定步长求解可复用。人天、外部软件订阅与部署费用尚未报价或实测，以具体技术方案另行估算。

## 10. 验收、未解决问题与复现

- 资产验证重新执行 Sculta strict，58 个 WT=ok/NM=0/B=0。12 项 clearance 为 11 CLEAR + 1 预期触点 CONTACT。导线至底板 0.12 mm，静止锤球至铃罩 6.2144 mm，满行程击锤 0.0109 mm。通用 critique 145 条启发式 WARN，与历史数量相符。最终 GLB validator 0 Errors / 0 Warnings。[Sculta 校验记录](rendering-evidence/sculta-gate.json)
- `node scripts/verify-electric-bell.mjs` 通过完整循环、单步五阶段、通断、慢放 0.2×/0.1×/0.05× 与六种故障。`npm run build` 通过。产品实际页面 [实物](rendering-evidence/ui-overview.webp)、[开关断开](rendering-evidence/ui-open.webp)、[3D 原理](rendering-evidence/ui-schematic.webp)、[显示面板](rendering-evidence/ui-controls.webp) 已截图核验，控制台 0 errors。原始日志 [UI smoke test](rendering-evidence/ui-metrics.json)。
- 在 F 的实际产品界面复测 [全景](rendering-evidence/fidelity-ui-overview.webp)、[断开](rendering-evidence/fidelity-ui-open.webp)、[原理模式](rendering-evidence/fidelity-ui-schematic.webp)、[交互面板](rendering-evidence/fidelity-ui-controls.webp) 与 [暂停复位](rendering-evidence/fidelity-ui-reset.webp)，浏览器控制台 0 errors。[界面总览](rendering-evidence/fidelity-ui.jpg)
- **按需渲染复测**。基线全新页面暂停复位可以空闲，[12 次采样](rendering-evidence/idle-check.json) 中后 11 次为 true。经过实物 → 原理 → 实物 → 暂停复位时，基线在 0.003254 附近停住，连续 6 秒仍未进入空闲。原因是 60 Hz 插值单步约 0.000434，小于 `StageHost` 忽略变化的 0.0005，但总残差仍大于界面结束条件 0.002。仅在预览 F 持有舞台时，实验 Vite 配置将舍弃阈值降至 1e−7，保留完整过渡。复测到达 1 和 0，复位后约 1 秒起连续 11 次空闲。生产代码的原问题仍存在，待单独审阅。[基线记录](rendering-evidence/ui-metrics.json) · [预览修正前](rendering-evidence/fidelity-ui-before-idle-fix.json) · [预览修正后](rendering-evidence/fidelity-ui-metrics.json)
- 未解决问题包括商业摄影目标原图的实物标定、旋压材质的实际方向依赖 BRDF、局部探针真实反射视差、光图的生产纹理压缩和资源预算、路径追踪材料兼容和收敛/降噪、WebGPU 各后处理查询的开销波动、Windows 教室设备与浏览器兼容、完整产品真实网络冷加载、长时间运行及生命周期 GPU 内存。所有未测项均没有填写推测数值。
- 本机首次 UI 切换原始采样另见 [UI 初始日志](rendering-evidence/ui-initial-metrics.json)。生产版本保留在原分支 `feature/electric-bell-visual-benchmark`（`f107ff5`）。所有 spike 文件在 `scripts/rendering-spike/`、本报告及 `docs/rendering-evidence/`。生产源文件、生产依赖和 GLB 未改动。完整分辨率 PNG 由脚本生成并本机保留，审阅用 WebP quality 96 与 JPEG 联系表纳入分支以减轻 Git 体积。几何、性能和像素差原始 JSON 纳入分支。仅保留报告引用的审阅图和原始日志。离线 GLB 解码件、HDR、EXR 中间文件在已忽略的 `assets/experiments/electric-bell/build/rendering-spike/`。

只看增强预览时，在仓库根目录安装下列两套依赖，启动 5176 即可。预览需要的生产 GLB 和静态 AO 已随分支提供。重做各条路线时，按以下顺序执行完整流程。本机 Node 24.16.0，几何检查直接加载 TypeScript 源文件，需要支持类型剥离的 Node，推荐 22.18 或更高。为避免 GPU 竞争，在各个渲染和计时任务间串行执行。

```bash
npm ci
npm ci --prefix scripts/rendering-spike
npm run assets:sculta -- --exp electric-bell
node scripts/rendering-spike/prepare.mjs
node scripts/rendering-spike/geometry-check.mjs
blender -b -t 4 --python-exit-code 1 --python scripts/rendering-spike/studio-hdr.py
# 开终端一（WebGL 和 path）
npx vite --config scripts/rendering-spike/vite.config.mjs --port 5176
# 开终端二（WebGPU r187）
npx vite --config scripts/rendering-spike/vite-gpu.config.mjs --port 5177
```

另开终端进行浏览器截图、离线渲染和测量。默认 Playwright 使用已安装 Chrome，`--use-angle=metal` 为本机 M4 测试参数。

```bash
node scripts/rendering-spike/capture.mjs --baseline-only
blender -b -t 4 --python-exit-code 1 --python scripts/rendering-spike/ground-ao.py
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- B
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- C
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- C-light hammer magnet battery
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- C-opt
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- C-print overview
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- BAKE
blender -b -t 6 --python-exit-code 1 --python scripts/rendering-spike/cycles.py -- BAKE-small
node scripts/rendering-spike/capture.mjs
node scripts/rendering-spike/extra-capture.mjs
node scripts/rendering-spike/gpu-capture.mjs
node scripts/rendering-spike/path-capture.mjs --quantized --coat
node scripts/rendering-spike/path-capture.mjs --coat
node scripts/rendering-spike/path-capture.mjs
node scripts/rendering-spike/final-capture.mjs
node scripts/rendering-spike/ui-capture.mjs
node scripts/rendering-spike/ui-capture.mjs --preview
node scripts/rendering-spike/idle-check.mjs
node scripts/rendering-spike/image-diff.mjs
node scripts/rendering-spike/axis-capture.mjs
node scripts/rendering-spike/fidelity-capture.mjs
node scripts/rendering-spike/fidelity-diff.mjs
node scripts/rendering-spike/contact-sheet.mjs
node scripts/rendering-spike/publish-evidence.mjs
node scripts/rendering-spike/bundle-size.mjs
node scripts/verify-electric-bell.mjs
npm run build
```

r170 失败原型源代码为 `gpu-r170.ts`，如需复现旧版对应的纹理错误，可停止 r187 的 5177 服务，再用 `vite-gpu-r170.config.mjs` 启动 5177 并打开 `/scripts/rendering-spike/gpu-r170.html`。各试验页面互相隔离且没有生产入口链接。实验专用 Vite 配置仅在本地测试进程中注入预览。关闭该服务或移除 `look=fidelity` 即恢复原场景。由本轮的视觉和性能证据进行人工审阅后，再决定是否开启下一阶段生产改动。

## 11. 使用一至两个学期的电铃 · 四组材质和三端实测

2026-12-19 在 Apple M4 上复测。此次将画面品质放在资源预算之前。**材质选 C，摄影环境选 D。** 教学交互审阅使用 [WebGL 2 实验版](http://localhost:5176/?exp=electric-bell&wear=D)，画质上限看 [Cycles 高清静帧](rendering-evidence/term/cycles-print-hero.webp)。WebGPU 可用 [原生基础版](http://localhost:5177/scripts/rendering-spike/gpu.html?wear=D&view=hero) 和 [GTAO 版](http://localhost:5177/scripts/rendering-spike/gpu.html?wear=D&view=hero&post=gtao) 对照。正式迁移继续暂停。

**先看 [拖动对照页](rendering-evidence/term/index.html)**。可直接用浏览器打开文件，或打开 [本地服务](http://localhost:5176/docs/rendering-evidence/term/)。左右版本均可选择。建议先在「黄铜铃罩」切换 B/C 看磨损，再切换 C/D 看反射，最后在「铜线与铁芯」比较实时渲染和离线渲染。比较页独立于课堂界面。

### 11.1 做旧的尺度

本节单独使用 A–D 编号。第一轮第 3 节的 A/B/C 对应不同渲染管线。本节四组全部由 Chrome 的同一 WebGL 2 管线渲染，电铃闭合、静止，沿用上一轮 F 的课堂物理与材质升级参数。A 至 C 固定环境光、灯光、曝光、桌面和相机。D 复用 C 的同一个二进制文件，只改变摄影条件。

| 组别 | 变量与实际结果 | 原尺寸 |
|---|---|---|
| A 增强版基准 | 上轮 F 的原有纹理和摄影棚。外壁已经有旋纹，正面强光区域较均一 | [全景](rendering-evidence/term/A-hero.webp) · [铃罩](rendering-evidence/term/A-brass.webp) |
| B 制造纹理 | 同心进刀纹和局部抛光、漆包线逐匝变化、铸铁细孔、木纤维和胶合板切面。斜光下铃罩和板边更有层次 | [全景](rendering-evidence/term/B-hero.webp) · [铃罩](rendering-evidence/term/B-brass.webp) |
| C 轻度使用 | 保留 B 的同一组制造纹理，增加擦亮、断续发丝划痕、局部失光和少量沉积。近景可见痕迹，全景仍整洁 | [全景](rendering-evidence/term/C-hero.webp) · [铃罩](rendering-evidence/term/C-brass.webp) |
| D 摄影环境 | 在 C 上换实拍 HDRI、左后主光、右前补光和渐变灰纸，AgX 曝光参数 1.42 → 1.45。轮廓与多块反射更分明，部分铜面相比 C 偏亮 | [全景](rendering-evidence/term/D-hero.webp) · [铃罩](rendering-evidence/term/D-brass.webp) |

![每列从左至右为 A、B、C、D。各行依次为斜侧全景、铃罩、线圈和开关](rendering-evidence/term/material-study.jpg)

**选择 C 的依据。** B 能看见车制方向，但磨损分布仍显均匀。C 保留较大的连续反光区，垫圈周围失光，弧面出现方向不一的短擦痕。首稿氧化面积过大，近景像清漆剥落，定稿降低大块斑驳和金属度损失。没有把整面黄铜染绿，也没有用积灰覆盖文字。采用轻度版本的依据是使用方式和渲染观感，使用年限是美术目标，尚无同龄实物的定量标定。[同光 A/C 铃罩](rendering-evidence/term/brass.jpg) · [闸刀](rendering-evidence/term/C-lever.webp) · [线圈](rendering-evidence/term/C-magnet.webp) · [电池](rendering-evidence/term/C-battery.webp)

- 旋压外壳依据 CAD 的 29.2 mm 最大半径和 28.4 mm 高度反算 UV，按 5.7 mm 垫圈、距底面约 27 mm 的击锤中心位置分配氧化和局部磨亮。肩部只有部分油膜纹路，以粗糙度变化为主。背面击点很小，正面视角不容易辨认。[反向锤球近景](rendering-evidence/term/lens-stud.webp)
- 线圈按现有贴图的 44 匝螺旋相位分配色差，沉积集中在上侧沟槽和端部。两卷线圈共享图集，无法逐卷分配独立磕碰。铁芯增加细小砂眼和局部偏暖的失光。没有改变几何绕组和物理匝数。
- 底板按 256 × 164 mm 尺寸及 CAD 孔位生成边缘磨亮、微小压痕和静态紧固件周围的沉积。层板侧面按交叉纹理打散规则条带。铭牌、电池极性与文字区域有保护遮罩。五金按闸刀、紧固件、手握件区分强度。重复铺贴的 UV 仍会造成个别拉伸，螺丝刀槽和闸刀接触面无法逐处精确定位。
- 生成器只改基础色、粗糙度、金属度与切线法线，保留 ORM 红通道的原始遮蔽。新增的使用痕迹跟随零件运动。底板上没有写入开关、衔铁、击锤或振动铃罩的姿态。原静态桌面 AO 与实时运动反射继续有效。[合闸与分闸](rendering-evidence/term/motion.jpg) · [单步敲击](rendering-evidence/term/D-strike.webp) · [界面与复位](rendering-evidence/term/ui.jpg)

### 11.2 共用成品材质的三端对照

[完整参数](../scripts/rendering-spike/term.json) · [模型哈希与校验](rendering-evidence/term/assets.json) · [WebGL 记录](rendering-evidence/term/D.json) · [WebGPU 记录](rendering-evidence/term/gpu.json) · [GTAO 记录](rendering-evidence/term/gtao.json) · [Cycles 记录](rendering-evidence/term/cycles-hero.json)

三端收到的 C 资产 SHA-256 均为 `829f69e0c0dc05e2b566cc1ec5d925ecc340aae368ae4993de77feeff9a38e52`。45 个可见网格，72,224 个可见三角面，隐藏 5 个原理图网格。WebGL 2 和 WebGPU 的静止矩阵与上轮快照最大差为 0，Cycles 轴转换后最大分量差为 7.45×10⁻⁹。标准组为 1440×900、竖直视场 34°、8 个机位，另按相同视角原生绘制 2880×1800 的斜侧全景与铃罩。三端均未在标准组添加景深。

| 渲染路径 | 2880×1800 原尺寸 | 观察 |
|---|---|---|
| WebGL 2 r170 | [全景](rendering-evidence/term/D-print-hero.webp) · [铃罩](rendering-evidence/term/D-print-brass.webp) | 旋纹和相邻擦痕保留良好，线圈反射层次与螺帽底部遮挡仍较弱 |
| WebGPU r187 原生 | [全景](rendering-evidence/term/gpu-print-hero.webp) · [铃罩](rendering-evidence/term/gpu-print-brass.webp) | 复现了局部探针、旋压方向与软阴影，整体较接近 WebGL 2，背景和木板亮度略异 |
| WebGPU r187 加 GTAO | [全景](rendering-evidence/term/gtao-print-hero.webp) · [铃罩](rendering-evidence/term/gtao-print-brass.webp) | 接线柱、闸刀底座和电池盒更贴近木板，近看须防止遮蔽叠加过重 |
| Cycles 5.3.1 Metal | [全景](rendering-evidence/term/cycles-print-hero.webp) · [铃罩](rendering-evidence/term/cycles-print-brass.webp) | 铜色回光、弹簧与螺帽互反射、绕组下侧的遮挡最自然。两张高清图分别耗时 65.84 s、76.15 s |

![同一份 C 材质。左起为 WebGL 2、WebGPU、WebGPU 加 GTAO、Cycles。下三行为黄铜、铜线、触点](rendering-evidence/term/engines.jpg)

D 使用项目已有 [Poly Haven Studio Small 09](https://polyhaven.com/a/studio_small_09) 的 1K CC0 文件，强度 0.42。主辅光强度 2.75 和 0.41，渐变纸为单独生成的平面纹理，固定在桌面世界坐标，不随相机移动。早期实拍环境强度 0.68 时，漆包线在斜侧全景中偏粉，因此降低环境光并调整入射方向。所有新增加工痕迹与渐变纸均由本仓库脚本计算，无新增外部素材。[已有许可](asset-licenses.md)

两套浏览器方案各用两处局部反射和接收面软阴影。WebGL 对锤球补绘局部反射，另有线圈视差近似。WebGPU 的锤球探针在姿态变化时重算完整立方图，未采用线圈平面修正。GTAO 使用 16 个样本、半径 12 mm、混合权重 0.65。Cycles 用约 21.52° 的太阳光源夹角近似软阴影，实际追踪遮挡和反射，无重复 AO。标准组采样上限 128，高清组 256，自适应阈值 0.008，固定种子 21。Three.js 与 Blender 的 AgX、金属反射、光源单位、阴影和切线实现存在差异。三端比较涵盖这些管线差异。

**定量交叉检查。** [8 个固定区域的原始差值](rendering-evidence/term/difference.json) 来自无损 PNG 的 8 位 sRGB 逐通道平均绝对差，未做曝光拟合。A → C 在斜侧全景中为 2.55，铃罩为 4.67，锤球机位为 6.20。C → D 分别为 19.92、46.35、28.41。全景变化明显受环境影响，单靠加重划痕很难改善整体照明。环境组同时改变了多个因素，不能给任何一盏灯单独归功。WebGPU 加 GTAO 后，八处相对 Cycles 的差值都比未开 GTAO 小。对比 WebGL 2，只有铃罩区域更接近 Cycles。此数值包含亮度、色温与反射位置的变化，无法换算为拟真度百分比。

### 11.3 摄影样张与限制

下列四幅额外样张使用同一套 C 材质和 D 环境，调整拍摄位置与物理镜头焦点。Cycles 直接计算九片光圈叶片的景深，1800×1125，采样上限 192，未对渲染结果进行局部修补。它们仅用于观察摄影表现，不进入三端差值和实时性能表。

[桌面全景 f/11](rendering-evidence/term/lens-desk.webp) · [铃罩肩部 f/18](rendering-evidence/term/lens-striker.webp) · [击锤侧 f/13](rendering-evidence/term/lens-stud.webp) · [漆包线 f/16](rendering-evidence/term/lens-windings.webp)

![Cycles 拍摄视角，击锤与旋压铃罩](rendering-evidence/term/lens-stud.webp)

### 11.4 实时检查与复现

Apple M4、16 GB、Chrome 159，1440×900、DPR 1。各页先运行 1 秒预热，再依次测量敲击和相机旋转各 5 秒。独立测量期间没有同时渲染 Cycles。此表用于判断动态画面的可用性，材质选择以静帧和近景为依据。

| 使用 C 材质与 D 灯光 | 敲击 FPS | 敲击时帧间隔 P95（ms） | CPU 提交均值（ms） | 5 秒击数 | 旋转 FPS | 旋转帧间隔 P95（ms） |
|---|---:|---:|---:|---:|---:|---:|
| WebGL 2 | 60.0 | 16.7 | 0.74 | 42 | 60.0 | 16.7 |
| WebGPU | 58.8 | 16.8 | 2.12 | 42 | 60.0 | 16.8 |
| WebGPU + GTAO | 30.0 | 33.4 | 2.89 | 42 | 58.4 | 16.8 |

WebGL 2 敲击的 GPU 查询均值 4.04 ms。WebGPU 每帧额外等待队列完成，时间戳查询在动态探针多通道下给出超过实际帧间隔的累加值，未作为单帧时间比较。WebGPU 在纯旋转时可复用探针，运动时重算。版本、探针策略和提交方式均有差异，不能将帧率差归因于单一 API。未单独测量新增组合的冷启动、跨设备长期运行与显存峰值。

资产来自原始 3,320,108 B 生产 GLB。解量化后发现四个零向量切线，分别在底板、角螺丝及电池端盖，未涉及铃罩。在所有试验副本中统一补正这四处正交切线，保留手性。A 与旧 F 全景对照最大差为每通道 1 级，平均约 0.000032。三份副本的顶点属性、三角形索引和变换哈希一致，glTF Validator 均为 0 错误、0 警告。A、B、C 无损副本分别约 22.44、43.81、45.50 MB。D 重用 C，另有约 2.81 MB 灰纸。第二次从解码资产重新生成三个 GLB 和灰纸，四个文件的 SHA-256 均与首轮一致。此次优先验证画质，体积超出交付预算。需另行做压缩与纹理合并，复核细划痕、阅读性和动态反射后才能进入生产。

Sculta strict、物理状态与全部故障单测、生产构建通过。保留既有 Sculta 启发式提示和 Three.js 大分包提示。WebGL 实验文件另经严格类型检查，独立 r187 的 TSL 页面用 Chrome 原生后端验证，项目 r170 类型声明不覆盖这一页。D 的实际课堂模式切换、开关、复位无控制台错误，复位后恢复空闲。[交互日志](rendering-evidence/term/ui-metrics.json) · [WebGL 2 运行](rendering-evidence/term/D-activity.json) · [WebGPU 运行](rendering-evidence/term/gpu-activity.json) · [GTAO 运行](rendering-evidence/term/gtao-activity.json)

复现从仓库根目录开始。用第 10 节命令安装两套 Node 依赖，运行 `prepare.mjs`，开启 5176 与 5177 两个服务。使用 Python 3.9 和 Blender 5.3.1。本次两份 Cycles 进程与浏览器高清抓图并行时曾触发 Metal 内存不足，额外镜头批次串行重跑成功。下列步骤按顺序执行。

```bash
p=assets/experiments/electric-bell/build/rendering-spike
python3 -m venv "$p/venv"
"$p/venv/bin/python" -m pip install numpy==2.0.2 scipy==1.13.1 pillow==11.3.0
node scripts/rendering-spike/term-assets.mjs
node scripts/rendering-spike/term-capture.mjs
SCALE=2 node scripts/rendering-spike/term-capture.mjs D gpu gtao
node scripts/rendering-spike/ui-capture.mjs --term
blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/wear-cycles.py -- C hero brass overview magnet lever hammer contact battery
SCALE=200 SAMPLES=256 PREFIX=cycles-print blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/wear-cycles.py -- C hero brass
SCALE=125 SAMPLES=192 PREFIX=lens blender -b -t 6 --python-exit-code 1 -P scripts/rendering-spike/wear-cycles.py -- C striker windings desk stud
node scripts/rendering-spike/term-report.mjs
MEASURE=1 node scripts/rendering-spike/term-capture.mjs D gpu gtao
```

原始 PNG、GLB 和中间纹理在本机保留，仓库保存生成脚本、WebP 复核图、合成对照和 JSON。去掉 `wear` 参数恢复生产基线，`?exp=electric-bell&look=fidelity` 恢复上轮 F。实验没有生产入口。下一步优先审阅 C 的磨损尺度、D 的布光和 Cycles 中的真实互反射，尤其关注临近金属对线圈和电池盒的影响。尚缺同一实物的受控照片与普通 Windows 设备数据。

## 12. 电铃的 Cycles 烘焙与实时交互

**建议把 D 组作为下一次人工审阅的候选。** 在同一台 Apple M4 上，D 与 Cycles 的八机位平均通道误差为 11.22，上一轮最佳实时版本为 16.07。降幅 30.17%，七个机位更接近离线图。闸刀、绕组和电池改善最明显。击锤静止和碰铃时都还有差距，这两个特写的数值略有退步。暂不改生产入口，不迁移其他实验。

[拖动对照图](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,hero)默认左侧浏览器 D，右侧 Cycles E。可选择五组中的任意两组、同步放大，在八个静止机位和两个动作姿态之间切换。[D 组交互预览](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D)保留课堂界面，拖动旋转，切换「敲击」后尝试单步和 0.05× 慢放，再切换开关。对照页只显示真实渲染截图，交互页实时绘制三维网格。

![同机位，左侧为 D 组 WebGL 2，右侧为 E 组 Cycles](rendering-evidence/hybrid/realtime-cycles.webp)

### 12.1 五组用同一个模型与摄影环境

本节单独编号。五组均采用第 11 节 C 组保养良好的轻度使用材质和 D 组摄影环境。模型为同一份 `wear-C.glb`，45 个可见网格、72,224 个三角面。浏览器实测几何变换与基准相同，Blender 坐标转换最大元素差为 7.46 × 10⁻⁹ 以内。相机垂直视角 34°，固定机位 1440 × 900，另有 2880 × 1800 的斜侧全景与铃罩。沿用 [D 组灯光配置](../scripts/rendering-spike/term.json)，HDR 强度 0.42、主光 2.75、补光 0.41、曝光倍率 1.45。未引入新外部素材，HDRI、木纹等沿用前文的来源与许可。

| 组别 | 实现 | 核验重点 |
|---|---|---|
| [A](rendering-evidence/hybrid/A.json) | 上一轮 D 的 WebGL 2 完整基准 | 8 张静态 PNG 与上一轮逐文件 SHA-256 相同，保留旧缓存缺陷供复现 |
| [B](rendering-evidence/hybrid/B.json) | A 加静态间接光图，保留旧版局部反射 | 天空漫反射近似按 0.9 混合。B 到 D 统一按实际渲染请求刷新阴影并处理透明度切换 |
| [C](rendering-evidence/hybrid/C.json) | B 改用七个 Cycles 静态 HDR 环境，取代旧探针 | 反射方向随相机变化，运动件没有写入离线环境。此组刻意不合成运动件的即时倒影 |
| [D](rendering-evidence/hybrid/D.json) | C 加实时反射、双光源阴影、静态天空遮挡、有限角光源和 Blender 显示变换 | 每个运动姿态按需更新，保留 C 材质贴图，校准金属反射的近场视差与过滤 |
| [E](rendering-evidence/term/cycles-hero.json) | Blender 5.3.1 Cycles Metal 离线参照 | 静态复用第 11 节的原图，128 采样上限，高清 256。另按真实物理矩阵渲染两个新动作帧 |

![从左到右为 A 至 E，分别比较斜侧全景、车削黄铜、绕组、闸刀和电池](rendering-evidence/hybrid/five.webp)

### 12.2 哪些变化让画面更接近 Cycles

下表对未调色的 PNG 沿用第 11 节八个固定矩形，计算各 RGB 通道在 0–255 sRGB 编码值上的平均绝对误差，各机位等权。值越小表示与 E 的对应像素越接近。无重新配准、曝光拟合或后期修图。这个指标受边缘抗锯齿、反射位置和 Cycles 采样噪声影响，无法换算成真实感百分比。[矩形及原始结果](rendering-evidence/hybrid/difference.json)

| 机位 | A → E | B → E | C → E | D → E |
|---|---:|---:|---:|---:|
| [斜侧全景](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,hero) | 14.27 | 12.14 | 12.13 | 10.17 |
| [教学全景](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,overview) | 11.97 | 11.70 | 11.28 | 7.78 |
| [黄铜铃罩](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,brass) | 16.08 | 16.09 | 16.25 | 14.73 |
| [击锤](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,hammer) | 12.67 | 12.57 | 12.85 | 12.82 |
| [闸刀](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,lever) | 23.37 | 23.23 | 14.98 | 12.55 |
| [线圈与铁芯](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,magnet) | 19.30 | 19.27 | 18.75 | 11.76 |
| [接触螺钉](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,contact) | 15.30 | 14.89 | 14.04 | 11.26 |
| [电池与底板](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,battery) | 15.64 | 15.58 | 13.41 | 8.71 |
| **八机位平均** | **16.07** | **15.68** | **14.21** | **11.22** |
| [闸刀抬起](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,open)，另计 | 21.89 | 21.75 | 13.63 | 12.31 |
| [击锤碰铃](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,strike)，另计 | 12.69 | 12.60 | 12.75 | 13.14 |

单独加间接光烘焙的收益有限，主要在木板和整机明暗关系。C 对闸刀附近金属和电池端部的效果明显，铃罩高光仍有偏差。D 的绕组有更深的接触区，金属与黑色电木分离更好。高清图 D 相对 E 的全景和铃罩误差分别为 10.25、14.86，与常规分辨率结论一致。

![真实开关和击锤动作，同一姿态的实时与 Cycles 帧](rendering-evidence/hybrid/motion-cycles.webp)

**同一套 D 管线逐项关闭功能。** 先重新截取完整 D 的八张 PNG，逐一核对 SHA-256，再各关一项重新渲染。下列每行都与完整 D 比较，贡献相互影响，不能相加。[逐项记录与照片哈希](rendering-evidence/hybrid/ablation.json)

| D 的设置 | 八机位平均误差 | 最值得查看的实测差别 |
|---|---:|---|
| 全部开启 | 11.22 | 同一套设置覆盖全部机位 |
| 改回 Three.js 的 AgX 近似 | 13.44 | 线圈从 11.76 增至 16.02，击锤反而从 12.82 降至 11.26 |
| 静态天空光退回全局近似及原 AO | 12.21 | 电池从 8.71 增至 10.88 |
| 两盏灯退回单方向求值 | 11.99 | 铃罩从 14.73 增至 16.93 |
| 铃罩仅用单一预过滤宽度 | 11.68 | 铃罩从 14.73 增至 17.61 |
| 关闭间接光图 | 11.66 | 斜侧全景从 10.17 增至 12.00 |
| 关闭补光阴影 | 11.63 | 线圈从 11.76 增至 13.42 |
| 不合成活动探针 | 11.23 | 击锤从 12.82 增至 13.08，绕组从 11.76 降到 11.47 |

本次处理最有价值的三处是校准色彩转换、恢复静态件对天空光的遮挡、改善近处金属的反射方向与过滤。动态反射仅覆盖有限像素，在静止图平均值上的收益很小。保留它的理由是锤球和铃罩相对运动时，反射能随当前姿态改变。所有机位共用一套显示变换，未针对单张照片切换曲线。

### 12.3 如何分离光照与运动

1. **静态照明。** Blender 按 GLB 节点层级隐藏 11 个运动网格及 5 个原理图网格。34 个静态网格共 47,586 个三角面用 xatlas 生成独立光照 UV，不改原有材质 UV。Cycles 以 2048²、最高 256 采样，分别输出无物体底色的间接漫反射和只开 HDR 天空的直接漫反射，两张图复用同一套 UV。主光和补光仍实时计算。通过水平面校准乘 π 转换辐照度，D 关闭静态漫反射重复 AO。1,843,252 个覆盖纹素中心未发现重叠。50 个零面积三角形已在输入中退化，未丢失有面积的源三角面。[间接光](rendering-evidence/hybrid/bake.json) · [天空光](rendering-evidence/hybrid/sky.json) · [能量校准](rendering-evidence/hybrid/bake-calibration.json) · [间接光回读](rendering-evidence/hybrid/bake-readback.json) · [天空光回读](rendering-evidence/hybrid/sky-readback.json)
2. **静态反射。** 在铃罩、锤球、左右线圈、触点、闸刀、电池处各渲染一张 1024 × 512 半浮点全景，最高 128 采样。隐藏全部活动件、原理图及各探针接收物，直接光源对探针相机不可见。Three.js 用 PMREM 预过滤，按像素反射方向和粗糙度取样。铃罩加近场绕组平面校正和两档过滤。校准全景的方向编码平均误差为 0.001615，无遮挡天空亮度系数读回 0.41845，设定为 0.42。[七张全景](rendering-evidence/hybrid/probes.jpg) · [逐张排除清单](rendering-evidence/hybrid/probes.json) · [方向核验](rendering-evidence/hybrid/probe-check.json)
3. **动态反射。** D 组另外用七个 192² 半浮点立方体贴图，以同一套 GLB 运动件几何和当前世界矩阵绘制可能进入局部反射的零件。只重画姿态变化的区域，每次先清空六个面，再按透明度覆盖静态反射。锤球探针跟随锤球中心，铃罩上的锤球反射按当前距离调整采样。未累积历史帧。原理图与透视模式淡出局部反射，返回实物时重建。所有运动件及它们投到静态件上的主光和补光阴影均实时更新。
4. **直射光与颜色。** 主光 4096²、补光 2048²，两盏灯按半角 arctan(0.19) 各取 16 个方向，近似 Cycles 的有限角光源。软阴影根据遮挡距离调整。浏览器使用 Blender 生成的 65³ 对数间距 RGB 测试色表，近似同一个 AgX、None、sRGB 显示变换。[色表记录](rendering-evidence/hybrid/color.json)

### 12.4 残影判定与边界

在实际浏览器中，A 有 9 个抽查点强制重算后颜色改变，10 个点主光深度改变。单独振铃的例子有 63,201 个不同像素。旧版对部分机械运动没有及时刷新阴影，实物、透视来回切换还可能保留透明材质的着色状态。B 至 D 在每次舞台请求绘制时刷新阴影，材质的透明标记改变时重新选择着色程序。暂停并静止后仍可进入按需渲染的空闲状态。

| 检查 | [A](rendering-evidence/hybrid/motion-A.json) | [B](rendering-evidence/hybrid/motion-B.json) | [C](rendering-evidence/hybrid/motion-C.json) | [D](rendering-evidence/hybrid/motion-D.json) |
|---|---:|---:|---:|---:|
| 48 次同姿态强制重算，画面出现差异的次数 | 9 | 0 | 0 | 0 |
| 主光深度图出现差异的次数 | 10 | 0 | 0 | 0 |
| 20 组不同操作历史回到同一姿态，出现差异的组数 | 8 | 0 | 0 | 0 |
| 补光深度图差异纹素 | 未启用 | 未启用 | 未启用 | 0 |
| 七组实时立方体贴图差异纹素 | 无此层 | 无此层 | 无此层 | 0 |

D 检查了 40 个实物时点，每次直接回读 7 × 6 × 192² 个原始层纹素，合计 61,931,520 个。另有 8 个透视或原理图时点关闭了这层反射。同步核查强制刷新前后的画面、主光、补光以及不同历史的缓存哈希。组合动作时 11 个运动网格均有变化，七个反射区域全部刷新。停住时无探针更新。开关单动刷新闸刀和电池，接触螺钉单动刷新触点，只有铃罩振动时更新锤球和两侧绕组。另核查了所有离线数据排除清单，避免漏掉两帧中都固定存在的旧阴影。

![每行展示正常画面与强制重算的差异掩膜。橙色表示至少一个通道发生了变化，计数使用原始分辨率](rendering-evidence/hybrid/motion-refresh.webp)

**已测状态未检出 D 组残影。** 覆盖真实闸刀、衔铁及随动零件、锤杆与锤球、弹片、触点、调节螺钉、振动铃罩，以及单步、暂停、慢放、故障、视角切换、复位和模式往返。逐像素测试关闭教学叠层，低分辨率 mip 只通过最终画面间接检查。抽样通过仍不能排除其他设备、未采样姿态的误差。局部探针只近似部分可见关系，静态间接光不含活动件带来的二次反弹。它们仍可能产生局部反射缺失、视差和亮度偏差。

[运动与回位](rendering-evidence/hybrid/motion-D.webp) · [抬起后的姿态](rendering-evidence/hybrid/pose-open.json) · [碰铃时的姿态](rendering-evidence/hybrid/pose-strike.json) · [Cycles 抬闸结果](rendering-evidence/hybrid/E-open.json) · [Cycles 碰铃结果](rendering-evidence/hybrid/E-strike.json)

### 12.5 实机与交付成本

Apple M4、Chrome 159、ANGLE Metal、Three.js r170、1440 × 900、DPR 1。独立测量页预热约 1 秒，运行和旋转各测 5 秒。CPU 为同步姿态和提交渲染所用墙钟时间，GPU 来自 WebGL 计时查询，两者有重叠。四组连续通电都敲击 42 次。

| 组别与原始记录 | 运行 FPS | P95 帧间隔 ms | 运行 CPU / GPU 均值 ms | 旋转 FPS | 旋转 GPU 均值 ms |
|---|---:|---:|---:|---:|---:|
| [A](rendering-evidence/hybrid/A-activity.json) | 60.0 | 16.7 | 1.98 / 4.38 | 60.0 | 3.45 |
| [B](rendering-evidence/hybrid/B-activity.json) | 60.0 | 16.8 | 1.49 / 4.78 | 60.0 | 4.57 |
| [C](rendering-evidence/hybrid/C-activity.json) | 60.0 | 16.7 | 0.63 / 4.30 | 60.0 | 4.25 |
| [D](rendering-evidence/hybrid/D-activity.json) | 60.0 | 16.7 | 1.26 / 13.50 | 60.0 | 13.01 |

D 的 GPU 均值已约为 A 的三倍，运行时 GPU P95 为 14.60 ms，单次最大值 59.29 ms。以上帧率受显示刷新节奏限制，高清只做静态对照，未据此推断 2×、长时温升或其他设备的表现。M4 烘焙间接光用时 33.99 秒，天空遮挡图 30.43 秒，七张探针渲染合计 28.92 秒。E 新动作帧分别用时 13.60 秒、11.54 秒。

实验用 C 组 GLB 为 45,498,420 字节，D 额外光图、探针、光照 UV、显示查找表及清单共 35,132,195 字节，未计公共 HDR 和桌纸等。此数值为本地资产字节数，实际网络压缩、GPU 显存、普通 Windows 教学电脑均未验证。单次本机页面访问至 D 初始化和实验就绪标记约 1.67 秒，包含本地开发服务开销，不能外推公网首屏时间。曾在两组浏览器并发读回时遇到进程提前退出，后续独立执行运动验证、高清抓图和计时均通过。

**验收。** 生产构建、实验模块 TypeScript 检查、物理单测通过。Sculta strict 为 58 个 WT=ok、11 CLEAR、1 个预期 CONTACT，保留已有的 145 条启发式警告。生产及 C 组两份 GLB 的 validator 均为 0 错误、0 警告。生产打包仍有既有 Three.js chunk 大于 500 KB 的提示。[课堂界面测试](rendering-evidence/hybrid/ui-metrics.json)切至 3D 原理达到 1，返回实物复位后回到空闲，控制台 0 错误。[对照页测试](rendering-evidence/hybrid/viewer.json)检查 5 个快捷组合 × 10 个画面、高清图、缩放、桌面和窄屏布局，随后加载交互页并在响铃时拖动相机。

[课堂实物](rendering-evidence/hybrid/ui-overview.webp) · [开关断开](rendering-evidence/hybrid/ui-open.webp) · [显示设置](rendering-evidence/hybrid/ui-controls.webp) · [3D 原理](rendering-evidence/hybrid/ui-schematic.webp) · [复位](rendering-evidence/hybrid/ui-reset.webp)

### 12.6 人工审阅与复现

优先审阅[黄铜高光](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,brass)、[锤球与螺帽](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,strike)及[电池接触区](http://localhost:5176/docs/rendering-evidence/hybrid/#D,E,battery)。D 的锤球轮廓附近反射较窄，固定螺帽侧面明暗偏均匀。两侧铜线共用同一个网格，采集任一侧探针时必须一同隐藏，二者间仍缺准确互反射。铃罩侧面近场校正只用一个绕组平面。现有结果不足以证明浏览器已达到完整路径追踪的质量。

若通过人工审阅，建议先针对锤球、螺帽及绕组补足近场遮挡，再评估压缩与分辨率分级。可能涉及电铃的离线资产脚本、材质与摄影棚入口和按需阴影更新。当前采用 r170 着色器片段注入，升级 Three.js 时要重验采样器数量、显示变换和材质编译。已有路线得到显著改善，暂无依据切换核心引擎。**到此暂停正式迁移。**

**本机审阅。** 保持当前工作目录下的构建产物，运行 `npx vite --config scripts/rendering-spike/vite.config.mjs --port 5176`。打开 [D](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D)，把 `hybrid` 改为 A、B 或 C 即可切组。移除 `hybrid` 恢复第 11 节 D，移除 `wear` 和 `hybrid` 回生产基线。离线对照页可直接打开随仓库保留的 WebP，不依赖 Blender。正式产品未引入实验依赖。

**新工作目录复现。** 按第 10、11 节安装依赖、准备 `decoded.glb`、生成 C 组材质和 D 桌纸。使用第 11 节两个 `wear-cycles.py` 命令重建八张静态和两张高清 Cycles PNG。以下命令从仓库根目录逐项串行执行，浏览器部分先启动上面的 5176 服务。需要已安装的 Chrome、Blender、Python 3.9 和 Node 24。实测使用 Blender 5.3.1。生成的大文件留在忽略目录，原始截图和哈希按本次运行配对核验，跨硬件与驱动的浮点结果可能不同。

```bash
p=assets/experiments/electric-bell/build/rendering-spike
"$p/venv/bin/python" -m pip install xatlas==0.0.11
s=scripts/rendering-spike
CALIBRATE=1 SIZE=1024 SAMPLES=4 blender -b -t 3 --python-exit-code 1 -P "$s/hybrid-bake.py" -- C
SIZE=2048 SAMPLES=256 blender -b -t 6 --python-exit-code 1 -P "$s/hybrid-bake.py" -- C
SKY=1 SIZE=2048 SAMPLES=256 blender -b -t 6 --python-exit-code 1 -P "$s/hybrid-bake.py" -- C
node "$s/check-hybrid-bake.mjs"
node "$s/check-hybrid-bake.mjs" --sky
PROBE_WIDTH=1024 SAMPLES=128 blender -b -t 6 --python-exit-code 1 -P "$s/hybrid-probes.py"
node "$s/check-hybrid-probes.mjs"
blender -b -t 3 --python-exit-code 1 -P "$s/hybrid-color.py"
node "$s/hybrid-capture.mjs"
SCALE=2 node "$s/hybrid-capture.mjs" D
blender -b -t 6 --python-exit-code 1 -P "$s/hybrid-reference.py"
node "$s/ui-capture.mjs" --hybrid
node "$s/hybrid-report.mjs"
node "$s/hybrid-ablation.mjs"
node "$s/hybrid-motion.mjs" A
node "$s/hybrid-motion.mjs" B
node "$s/hybrid-motion.mjs" C
node "$s/hybrid-motion.mjs" D
MEASURE=1 node "$s/hybrid-capture.mjs"
node "$s/check-hybrid-viewer.mjs"
```

## 13. D+，金属近场反射与线圈互反射

**建议用 D+ 审阅画质，公网首屏继续使用轻量版。** 从第 12 节 D 出发，保留 C 组轻度使用材质、D 组摄影环境和原来的电铃模型。与 Cycles 的八机位平均绝对误差从 11.22 降至 10.05，降幅 10.45%。最大的可见收益是铃罩亮斑里的车削纹、螺帽边缘的反射和线圈两侧的明暗关系。撞击瞬间的锤球仍有差距。所有改动都在实验入口和证据目录，未迁移正式架构。

[三图并排](http://localhost:5176/docs/rendering-evidence/optics/#all,hero) · [D 和 D+ 分界线](http://localhost:5176/docs/rendering-evidence/optics/#D,Dplus,brass) · [D+ 对 Cycles](http://localhost:5176/docs/rendering-evidence/optics/#Dplus,E,strike) · [可离线打开的审阅页](rendering-evidence/optics/index.html) · [D+ 实时电铃](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D&optics=1) · [原 D](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D)

点击图中的机位按钮切到「击锤碰铃」或「铃罩背面」，双击同步放大。交互预览中可切换「敲击」视角和 0.05× 慢放，抬起闸刀后复位，再从背面观察击锤与铃罩。对照页使用实渲截图，交互预览中所有网格和反射随相机、物理状态实时绘制。

![左列 D，中列 D+，右列 Cycles。依次为全景、车削黄铜、撞击和绕组](rendering-evidence/optics/compare.webp)

### 13.1 三个问题分别改了什么

1. **铃罩高光和周围物体的倒影。** 旧 D 中，法线贴图改变了表面法线，车削切向量仍停留在原来的切平面上。D+ 将切向量投影到扰动后的切平面，重建各向异性基底。两盏有限角光源从每灯 16 点增加到 96 点。铃罩按每像素 96 条可见 GGX 微表面方向计算反射，入射方向分别与绕组和木板相交后再查局部环境。旧版高光里被压平的车削纹重新可见。
2. **球、杆、螺帽和铃罩之间的遮挡。** 锤球和螺帽各用 64 条反射方向，锤杆用 24 条。每次绘制读取当前球心、铃罩振动变换和固定件的世界矩阵。反射光线与球、杆、垫圈、螺帽和钟形曲面近似求交，再估计反射点的照明。球中木板的主光遮挡随球移动。铃罩的实时立方体层排除了已由球面求交处理的锤球，避免出现两份轮廓。主视图继续绘制同一份 GLB 的三角面。解析形状仅用于次级光线。
3. **漆包线、挡板和铁芯的互反射。** 旧 D 隐藏一侧绕组时会同时隐藏另一侧。仅在离线采集副本中按世界 X = −4 mm 拆分左右绕组和法兰，保留原始三角面、角点法线和 UV。采集本侧时保留对侧。实时按片元所在侧校正另一侧绕组的视差，判断绕组反射是否越过法兰看见摄影棚。外侧四个面另采集环境，减少黑色挡板外面的铜色污染。用同一张贴图存放四个预过滤环境，避免超出本次 WebGL 2 的纹理采样器上限。

[离线采集脚本](../scripts/rendering-spike/optics-probes.py)沿用第 12 节的颜色校准和灯光，使用 Blender 5.3.1、Metal、96 采样上限、种子 21。14 张 1024 × 512 的半浮点 EXR 共 24,421,374 字节，渲染用时合计 110.04 秒。其中两张替换旧绕组探针，复用五张旧环境，合计 19 张静态环境。另保留七个随姿态更新的实时反射区域。没有新外部素材。[采集清单与校验值](rendering-evidence/optics/probes.json) · [探针展开图](rendering-evidence/optics/probes.jpg) · [着色器](../scripts/rendering-spike/optics.ts) · [接入点](../scripts/rendering-spike/hybrid.ts)

### 13.2 同机位像素对照

三列使用相同的 C 组 GLB，SHA-256 以 `829f69e0` 开头。浏览器与原记录的 45 个可见网格矩阵最大元素差为 0，三角面数为 72,224。相机垂直视角 34°。沿用第 12 节 D 的原始 PNG 和 Cycles E 的离线图，逐图检查哈希、机位、分辨率、资产、灯光配置与曝光。两个动作帧另核对 11 个运动网格的矩阵。截图没有后期调色或重新对齐。WebP 仅用于审阅。

沿用前两轮固定矩形，统计未压缩 PNG 的 8 位 sRGB 通道平均绝对误差。越小表示越接近同机位 Cycles。降幅不能换算成主观真实感提升百分比。八机位等权，动作、高清图、诊断小区域和新增机位都单列。[D+ 记录](rendering-evidence/optics/Dplus.json) · [高清记录](rendering-evidence/optics/Dplus-print.json) · [矩形与误差](rendering-evidence/optics/difference.json)

| 机位 | D 对 Cycles | D+ 对 Cycles | 误差降幅 |
|---|---:|---:|---:|
| 教学全景 | 7.78 | 7.36 | 5.40% |
| 黄铜铃罩 | 14.73 | 11.67 | 20.78% |
| 击锤静止 | 12.82 | 10.03 | 21.80% |
| 闸刀 | 12.55 | 12.26 | 2.29% |
| 线圈铁芯 | 11.76 | 10.11 | 14.02% |
| 触点 | 11.26 | 11.06 | 1.85% |
| 电池底板 | 8.71 | 8.52 | 2.20% |
| 斜侧全景 | 10.17 | 9.40 | 7.54% |
| **八机位等权** | **11.22** | **10.05** | **10.45%** |
| 闸刀抬起 | 12.31 | 11.94 | 3.05% |
| 击锤碰铃 | 13.14 | 10.15 | 22.75% |
| 高清斜侧全景 | 10.25 | 9.42 | 8.05% |
| 高清铃罩 | 14.86 | 11.41 | 23.27% |

**局部细看。** 以下矩形在观察缺陷后选取，只作诊断。高光区 9.01 → 4.72，螺帽 14.50 → 9.94，绕组 13.33 → 11.54，前挡板 10.38 → 9.10。仅看锤球，静止时 6.69 → 5.87，撞击时 6.85 → 6.73，后者只改善 1.84%。撞击整幅特写的主要收益来自铃罩和螺帽。球面下缘仍偏亮，杆和弹簧的反射缺少细小的自遮挡。受分辨率、降噪与像素边缘影响，极小差异应谨慎解读。

![局部同倍率放大，螺帽与高光、锤球静止、碰铃和铜线](rendering-evidence/optics/details.webp)

**换方向验证。** 增设一个未用于调参的背面机位。三列使用同一相机和闭合静止姿态，比较整张 1440 × 900 图像，误差从 11.38 降到 9.63，降幅 15.43%。铃罩右边缘能看见线圈的铜红倒影，颜色还偏淡。靠近底板的反射和弹簧比 Cycles 亮。单一背面机位不能覆盖所有旋转角度。[D](rendering-evidence/optics/D-reverse.json) · [D+](rendering-evidence/optics/Dplus-reverse.json) · [Cycles](rendering-evidence/optics/E-reverse.json) · [同步查看](http://localhost:5176/docs/rendering-evidence/optics/#all,reverse)

![新增背面机位，同一原始画幅的 D、D+ 和 Cycles](rendering-evidence/optics/reverse.webp)

### 13.3 一次关闭一项来定位收益

每次从完整 D+ 重新加载，仅通过实验开关撤回表中一项，八机位相机、裁切和材质相同。完整组重抓八张原始 PNG 的 SHA-256 与首次采集一致。各项存在相互影响，不能相加。[逐项测试及哈希](rendering-evidence/optics/ablation.json)

| 改动 | 八景均值 | 铃罩 | 击锤 | 线圈 |
|---|---:|---:|---:|---:|
| 完整 D+ | 10.05 | 11.67 | 10.03 | 10.11 |
| 直射光回到 16 点 `oldSun` | 10.22 | 11.86 | 10.31 | 10.20 |
| 沿用扰动前的切线基底 `oldBasis` | 10.21 | 12.71 | 10.25 | 10.11 |
| 恢复 D 的反射积分和球面合成 `oldRays` | 10.54 | 13.47 | 12.06 | 10.11 |
| 仅关闭金属间的解析求交 `noHits` | 10.09 | 11.62 | 10.36 | 10.11 |
| 退回旧的七张环境 `oldProbes` | 10.36 | 11.71 | 10.09 | 11.65 |
| 不判断绕组越过挡板的可见性 `noVisibility` | 10.13 | 11.67 | 10.03 | 10.65 |
| 法兰内外共用环境 `singleFlange` | 10.11 | 11.67 | 10.03 | 10.46 |

铃罩的主要收益来自微表面反射积分和法线基底修正。近场求交对击锤更有效，单独关闭它时铃罩误差反而低了 0.05。应优先改进次级光线看到的螺帽轮廓、垫圈与锤球接触区域。线圈最依赖正确保留邻居的采集方式。这里依然使用预过滤静态环境、有限次求交和近似二次反射，不能得到任意视角的完整多次反弹。

### 13.4 运动残影验收

**在所测范围内未发现残影。** [48 个状态的姿态、帧缓冲和阴影记录](rendering-evidence/optics/motion-D.json)沿用 D 的测试事件和机位，URL 中的 `optics=1` 及 14 项附加环境标识 D+。对照旧 D 验证每个状态的姿态哈希。所有运动件都实际改变了世界变换，组合测试同时改变 11 个网格。覆盖闸刀及把手、衔铁及铆钉、动触片和触点、调节螺钉、弹片、锤杆及弹簧、锤球和振动中的铃罩。轴套和锤杆弹簧已分别合并在铆钉和锤杆网格中。

- 34 个静态网格带有离线光照 UV。11 个运动网格未接入静态光图，离线采集前排除运动件、原理图节点和每个探针自身的接收面。当前帧按世界变换更新受影响的反射区域。所有采样均在当前姿态完成，不做跨帧颜色累积。
- 开关连续抬起、直接跳转、五步循环、慢放、六种故障、单独振铃、暂停、相机转动、透视与 3D 原理切换及复位均纳入对照。正常渲染与强制清空重绘的颜色、4096² 主光阴影、2048² 补光阴影均为 0 差异。
- 40 个反射开启状态，对七个动态立方体的六面共检查 61,931,520 个基础层纹素，差异为 0。另八个显示模式状态按设计关闭动态层。20 对不同运动历史回到同一姿态，颜色、阴影和启用的反射均一致。低分辨率 mip 仅通过最终画面间接核对。此检查覆盖给定的姿态、浏览器和驱动，不能排除未测角度的几何近似误差或屏幕拖影。

![从左到右为起始状态、运动或切换、回位、回位差异放大 16 倍，末列全黑](rendering-evidence/optics/motion-D.webp)

[课堂界面验收](rendering-evidence/optics/ui-metrics.json)与[审阅页验收](rendering-evidence/optics/viewer.json)均通过。前者检查[实物全景](rendering-evidence/optics/ui-overview.webp)、[开关断开](rendering-evidence/optics/ui-open.webp)、[交互面板](rendering-evidence/optics/ui-controls.webp)、[3D 原理](rendering-evidence/optics/ui-schematic.webp)和[复位](rendering-evidence/optics/ui-reset.webp)。一次固定等待 1.2 秒的抓图只到 0.965，已改为等待真实过渡完成，再次记录为 1，复位后进入空闲。后者检查 4 种组合 × 11 个画面，其中 8 组为高清，检查源图链接、同步缩放、平移、窄屏触控模拟，再进入实时预览旋转相机，敲击与反射持续更新。两项 Chrome 控制台均无错误。

生产构建、实验 TypeScript 检查、物理单测通过。Sculta 在隔离目录使用原始源文件执行 strict 构建，六份输出与已有产物逐字节一致。11 项 CLEAR，1 项触点预期 CONTACT，另有 145 条既有启发式警告，无法据此声称全部零件都没有交叠。两份 GLB 经 gltf-validator 检查均为 0 错误和 0 警告，正式版 Three.js 分块仍有超过 500 kB 的构建提示。

### 13.5 网络和本机等待时间

**按当前方式全量加载会显著拖慢公网访问。** 正式版 GLB 未改动。D 与 D+ 共用同一份 45.50 MB 的实验模型，D+ 多出的 20.84 MB 主要是局部反射环境。下表使用十进制 MB，HTTP 总量含响应头，GLB 和其他资产列只算响应正文。其余约 3.04 MB 是本地开发服务的应用模块等。表中的默认页走同一实验服务，不带增强参数。

| 页面与本地原始记录 | 请求数 | GLB | 其他资产 | HTTP 总量 | 本机首次可见 | 20 Mbps 模拟首次可见 |
|---|---:|---:|---:|---:|---:|---:|
| [默认](rendering-evidence/optics/load-baseline.json) | 56 | 3.32 MB | 1.62 MB | 8.00 MB | 0.58 秒 | [3.85 秒](rendering-evidence/optics/load-baseline-20mbps.json) |
| [D](rendering-evidence/optics/load-D.json) | 72 | 45.50 MB | 41.10 MB | 89.67 MB | 1.98 秒 | [38.79 秒](rendering-evidence/optics/load-D-20mbps.json) |
| [D+](rendering-evidence/optics/load-Dplus.json) | 85 | 45.50 MB | 61.94 MB | 110.51 MB | 2.56 秒 | [46.64 秒](rendering-evidence/optics/load-Dplus-20mbps.json) |

Chrome 159，每次新建配置目录，禁用缓存及 Service Worker。本机每组 3 次取中位数。限速用 CDP 设置上下行 20 Mbps，延迟 50 ms，每组一次。以合成帧的电池、轭铁、铃罩三处与稳定画面相关度均达到 0.8、对比度至少达到最终值 10% 为首次可见。采样可能跳帧。D+ 本机挂载、首次可见、接近完整对比度分别为 1.70、2.56、2.81 秒。下载结束后仍有模型解析、环境预过滤、着色器准备和加载层过渡等开销，未将这些开销逐项分离。[冷启动采集方法](../scripts/rendering-spike/optics-load.mjs)

D+ 限速时，19 张反射 EXR 合计 33.16 MB，间接光与天空两张 EXR 合计 17.49 MB。GLB 在导航后 26.81 秒才请求，45.70 秒下载完，46.64 秒看到电铃。即使完全消除串行等待，110.51 MB 在该带宽下仅传输就需要约 44.2 秒。相同 HDRI 还通过两个不同路径各取了一次，合计约 3.23 MB。以上是本机 Vite 的冷启动和限速模拟，未实测公网、校园网、生产压缩、缓存复访或多人同时访问。

**部署建议。** 首屏先给可操作的轻量 GLB，最高画质按需请求，准备完成后在相同物理姿态原子切换。优先拆开模型请求和反射资源请求，去重 HDR，给版本化资产设置长期缓存。下一轮分开评估模型贴图的 KTX2 压缩、光照 UV 二进制化和保持线性动态范围的分辨率分级。用本节同机位和运动测试决定可接受的损失。本轮没有用压缩或降低清晰度换取加载时间，也没有改动生产首屏。

### 13.6 画质优先版和交互开销

Apple M4、Chrome 159、ANGLE Metal，1440 × 900、DPR 1，预热后分别连续敲击和暂停旋转各 5 秒。测帧未插入截图与像素回读。以帧间隔判断可见流畅度。D 来自第 12 节同机测试。

| 实时入口与计时 | 响铃 FPS | 帧间隔 P95 | CPU 均值 | 5 秒敲击 | 旋转 FPS | 旋转 P95 |
|---|---:|---:|---:|---:|---:|---:|
| [原 D](rendering-evidence/hybrid/D-activity.json) | 60.0 | 16.7 ms | 1.26 ms | 42 | 60.0 | 16.7 ms |
| [D+ 96 点](rendering-evidence/optics/Dplus-activity.json) | 18.8 | 66.7 ms | 2.40 ms | 38 | 22.7 | 50.1 ms |
| [D+ 16 点](rendering-evidence/optics/Dplus-oldSun-activity.json) | 60.0 | 16.7 ms | 2.04 ms | 42 | 60.0 | 16.7 ms |

最高采样的 GPU 查询均值为响铃 175.97 ms、旋转 83.24 ms，明显高于观察到的浏览器帧间隔。保留原始异步查询记录，不能直接将其倒数解释为 FPS。GPU 内存、长时温升与 Windows 设备均未验证。现有主循环和测试都将单帧物理推进限制在 50 ms，帧间隔持续超过该值会使模拟落后于墙钟。此次没有更改物理步进或用跳帧补偿。

[最高画质](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D&optics=1)保留每灯 96 点。[交互对照](http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun)只将每灯直射积分恢复到 16 点，维持同一组材质、采集环境和近场反射。其八景误差为 10.22，下载量基本相同。[16 点运动复测](rendering-evidence/optics/oldSun/motion-D.json)也完成了 48 个状态和 20 对不同历史的回读对照，未见残影。16 点响铃时 GPU 查询均值 15.67 ms，旋转为 14.27 ms。推荐用 16 点入口看连续动作，用 96 点入口查看特写。本轮未加入自动切换。

### 13.7 本机复现和回退

分支 `experiment/rendering-fidelity-spike`。旧 D 保留在 `febd5b1`。在第 12 节产物基础上运行下列命令，需有对应的原始 PNG、姿态清单和本地构建资产，另一个终端运行 `npx vite --config scripts/rendering-spike/vite.config.mjs --port 5176`。可直接打开已保存的离线审阅页检查 WebP。完整重建时先按第 12 节生成基准渲染及哈希。

```bash
s=scripts/rendering-spike
SAMPLES=96 blender -b -t 6 --python-exit-code 1 -P "$s/optics-probes.py"
blender -b -t 6 --python-exit-code 1 -P "$s/optics-angle.py"
OPTICS=1 node "$s/check-hybrid-probes.mjs"
OPTICS=1 node "$s/hybrid-capture.mjs"
OPTICS=1 REVERSE=1 node "$s/hybrid-capture.mjs"
OPTICS=1 SCALE=2 node "$s/hybrid-capture.mjs"
OPTICS=1 node "$s/ui-capture.mjs"
OPTICS=1 node "$s/hybrid-report.mjs"
OPTICS=1 node "$s/hybrid-motion.mjs" D
OPTICS=1 MEASURE=1 node "$s/hybrid-capture.mjs"
OPTICS=1 node "$s/check-hybrid-viewer.mjs"
OPTICS=1 node "$s/hybrid-ablation.mjs"
node "$s/optics-load.mjs" baseline D Dplus baseline-20mbps Dplus-20mbps D-20mbps
OPTICS=1 MEASURE=1 OLD_SUN=1 node "$s/hybrid-capture.mjs"
OPTICS=1 OLD_SUN=1 node "$s/hybrid-motion.mjs" D
```

[14 张新环境的 Three.js 回读](rendering-evidence/optics/probe-check.json)检查文件哈希、数值、方向校准和动态件排除记录。大型 EXR、实验 GLB 和 PNG 保留在本地忽略目录。去掉 `optics=1` 和可选的 `oldSun` 即回到 D。去掉全部增强参数回到默认电铃。**等待人工审阅，正式架构迁移和公网部署仍暂停。**

## 14. D+ 流畅版的资源压缩与公网加载实验

**建议把紧凑渐进版作为公网默认候选，保真渐进版留给金属与触点特写。** 在 20 Mbps、50 ms 的模拟条件下，首屏必需传输量从 99.40 MB 变为 4.42 MB，紧凑版在 2.65 秒看到电铃，6.12 秒显示最终画质。保真版同样很快可以开始操作，但放大看铃罩时要等到约 12.50 秒才有完整细节。如果已在局域网或有热缓存，紧凑直载的高清完成时间更短，也避免了从低清到高清的切换。

[打开紧凑交互](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact) · [打开保真交互](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=quality) · [原 D+ 流畅版](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun) · [同步拖动查看差异](http://localhost:5178/docs/rendering-evidence/delivery/#old,compact,hero) · [三列看黄铜](http://localhost:5178/docs/rendering-evidence/delivery/#all,brass) · [离线看图](rendering-evidence/delivery/index.html)。实时预览使用本地 5178 服务，无人为限速。触发开关、单步或旋转都沿用课堂页面原操作。对照页的图像是固定机位浏览器截图。

### 14.1 同一模型，分别减少传输量和等待时间

基线为第 13 节流畅配置 `oldSun`，沿用 C 组做旧、D 组摄影棚、16 点直接光、D+ 近场反射、AgX 和实时双阴影。Apple Mac mini M4、16 GB、Chrome 159.0.8154.58、ANGLE Metal、WebGL 2，1440 × 900、DPR 1。保留 45 个实物网格、72,224 个可见三角形、231 个访问器和全部关节，几何缓冲 4,063,384 字节前后相同。只转换已有电铃资源，来源及许可沿用第 11 至 13 节。

| 文件内容，十进制 MB，未加 HTTP 压缩 | 原 D+ | 保真直载 | 紧凑直载 | 渐进首屏共用 |
| --- | ---: | ---: | ---: | ---: |
| 完整几何及 PBR 材质 GLB | 45.50 | 20.38 | 9.65 | 4.68 |
| 19 张静态反射及 2 张光照贴图 | 50.65 | 6.81 | 1.91 | 0.18 |
| 首屏之后追加的纯材质包 | — | — | — | 保真 16.23，紧凑 5.51 |

- **PBR 纹理**。保真版保留全部分辨率，铃罩、漆包线、铁芯的主法线与金属粗糙度数据逐像素无损，颜色图有损。紧凑版保留铃罩、绕组的 1024² 主纹理，法线、金属粗糙度的单通道误差最多 1 级，主法线平均偏差分别约 0.29°、0.28°。次要零件降采样，铜件、铸铁等辅助贴图的微观细节会减少。[各贴图编码、分辨率及校验](rendering-evidence/delivery/glb.json)
- **光照和反射**。原始 EXR 中的运动件仍全部剔除。对环境辐射亮度用对数编码，对漫反射用平方根编码。保真档用亮度、色差量化后再无损 WebP 封装，紧凑档用 Q92 WebP。两档都在采样前还原成线性半精度纹理，保持原始光照图和探针分辨率，再生成 PMREM。21 张场的最差单张积分能量偏差分别为 0.0304% 和 0.2558%，极小区域的高亮仍会有损。量化后的保真档也有误差。[Chrome 中逐张解码与源 EXR 回读](rendering-evidence/delivery/fields.json)
- **首屏与升级**。首屏传一个有真实物理和动态反射的完整模型，附低分辨率光照图集。UV2 保持 Float32，AgX 半精度表采用可逆差分，桌面纸张转 WebP，HDRI 只取一次。开始显示后再拉取同档的 88 张纹理组成的单个增量包和 21 张高清场，复用原几何、相机和求解器。直载只请求同档完整 GLB 和对应场。首屏文件大小及增量不应与直载 GLB 相加。[增量包与哈希](rendering-evidence/delivery/pack.json)
- **分帧上传**。利用 19 张 PMREM 的准备阶段，按纹理像素数把上传工作分配到 19 帧。准备过程只写临时纹理与离屏目标。提交时一次替换材质来源、光照和静态反射，并用当前姿态更新动态反射和阴影。实际切换没有替换场景或复位实验。该优化用更多瞬时显存换取较短的停顿，显存峰值未实测。

### 14.2 同机位画质

![从左到右为原 D+ 流畅、保真和紧凑。包含全景、黄铜、击锤与铜线实渲](rendering-evidence/delivery/compare.webp)

[放大查看临时首屏到紧凑高清](http://localhost:5178/docs/rendering-evidence/delivery/#preview,compact,brass) · [原版与保真](http://localhost:5178/docs/rendering-evidence/delivery/#old,quality,brass) · [触点](http://localhost:5178/docs/rendering-evidence/delivery/#old,compact,contact) · [背面](http://localhost:5178/docs/rendering-evidence/delivery/#all,reverse)

![同机位首屏与高清的实际变化](rendering-evidence/delivery/progress.webp)

| 对照原 D+ 流畅版 | RGB 平均绝对误差，0–255 | PSNR，dB | 亮度 SSIM | 最大通道差 >5 的像素 | 对第 13 节 Cycles 的 RGB 平均绝对误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原 D+ | 0 | — | 1 | 0 | 10.217 |
| 保真 | 0.415 | 51.30 | 0.9981 | 0.0084% | 10.227 |
| 紧凑 | 0.935 | 44.93 | 0.9892 | 1.556% | 10.264 |
| 临时首屏 | 2.869 | 35.44 | 0.9218 | 20.509% | 10.826 |

测量原始浏览器 PNG，沿用第 13 节八个机位的固定区域，每个机位等权。相机视场角 34°，机位、姿态、直接光和曝光一致。另测开闸、击锤动作及背面留出机位，不计入八图均值。SSIM 使用亮度、11 × 11 高斯窗口、σ 1.5。审阅用的 WebP 只用于展示。两档渐进高清与各自直载的 11 个机位原始 RGB 都逐像素一致。[计算口径和分区域指标](rendering-evidence/delivery/difference.json) · [保真直载验证](rendering-evidence/delivery/quality-direct.json) · [紧凑直载验证](rendering-evidence/delivery/compact-direct.json) · [55 种对照页面组合检查](rendering-evidence/delivery/viewer.json)

全景保住了木板、接触阴影和高光的大体形态。铃罩车纹最容易看到差别，其特写的 SSIM 在临时首屏为 0.7776，紧凑为 0.9873，保真为 0.9979。紧凑档还会轻微软化触点边缘和细碎纹理，背面整帧 SSIM 为 0.9866。建议把首屏仅用于尽早操作。压缩带来的画面变化小于现有 D+ 和 Cycles 之间的距离，不能把 SSIM 直接解释为真实感百分比。

### 14.3 实际传输与模拟公网

**[打开 20 Mbps 限速的紧凑版](http://localhost:5179/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact) · [打开限速保真版](http://localhost:5179/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=quality)**。可在黄铜铃罩清晰前开闸、合闸、转动视角。5179 专用于人工体验，页面每次重新下载，各标签共享约 20 Mbps，每个请求额外等待约 50 ms。请一次只打开一个限速页面。下面的计时使用 Chrome 独立限速访问 5178，避免双重限速。[限速预览操作记录](rendering-evidence/delivery/link.json)

| 版本 | 首屏必需 MB | 合计 MB | 模拟公网冷启动，可见 / 高清 s | 模拟公网缓存重访，可见 / 高清 s | 本机冷启动，可见 / 高清 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| [原 D+ 流畅版](rendering-evidence/delivery/load-old-20mbps.json) | 99.40 | 99.40 | 42.61 / 42.90 | 2.18 / 2.46 | [2.25 / 2.53](rendering-evidence/delivery/load-old.json) |
| [保真直载](rendering-evidence/delivery/load-quality-direct-20mbps.json) | 26.75 | 26.75 | 11.85 / 12.14 | 1.09 / 1.38 | [1.13 / 1.41](rendering-evidence/delivery/load-quality-direct.json) |
| [保真渐进](rendering-evidence/delivery/load-quality-20mbps.json) | 4.42 | 27.46 | 2.67 / 12.50 | 0.86 / 1.39 | [0.90 / 1.51](rendering-evidence/delivery/load-quality.json) |
| [紧凑直载](rendering-evidence/delivery/load-compact-direct-20mbps.json) | 11.08 | 11.08 | 5.44 / 5.72 | 0.96 / 1.24 | [1.00 / 1.29](rendering-evidence/delivery/load-compact-direct.json) |
| [紧凑渐进](rendering-evidence/delivery/load-compact-20mbps.json) | 4.42 | 11.84 | 2.65 / 6.12 | 0.86 / 1.36 | [0.90 / 1.40](rendering-evidence/delivery/load-compact.json) |

这里的 MB 按 1,000,000 字节计。五组在同一独立 Vite 构建上使用相同的 HTTP 服务，按文件择优 Brotli 5，HTML 通过 ETag 重新验证，其他运行资源私有缓存一小时。统计整页含代码、模型和图像的 HTTP 响应传输字节，包括响应头。使用 CDP `loadingFinished.encodedDataLength`，不重复统计内存缓存和 blob。第 13 节 110.51 MB 对应开发服务器，当前以相同构建、压缩和请求口径的 99.40 MB 为参照。磁盘上的烘焙源文件、审阅图和并存的其他实验档位不随页面下载。

- 每方案模拟 20 Mbps 下载、50 ms 延迟，各一次干净配置冷启动和一次同配置新标签重访。本机无网络限速的冷启动为三次中位数。共 25 次。模拟只覆盖客户端带宽、延迟、真实解码和渲染，未覆盖真实公网路由、DNS、TLS、丢包、学校并发、CDN 和 Windows 终端。
- 从导航开始，读取浏览器合成器 480 × 300 帧。在电池、铁芯和铃罩三个区域同时达到相关性 0.8、对比度达到最终图的 10% 时计为可见。高清要求最终资源提交后连续两帧相关性至少 0.95、对比度偏差不超过 5%，电池和铁芯 RGB 平均绝对误差不超过 1 级，振动铃罩不超过 3 级，取第一帧时间。直载两列时间的差距含原界面的淡入。合成器可能跳帧，首次可见也不等同于完整的输入延迟。
- 紧凑渐进版比旧版节省约 88.08% 的总下载量，保真渐进版节省 72.37%。两档首屏必需字节都减少 95.56%。首屏可见时高清请求可能已传来少量数据，原始记录分开保留了两个数值。五次缓存重访都只收到 278 B 的 HTML 校验响应，但仍需要重新解码、初始化 WebGL 和生成反射。
- 与同档直载相比，紧凑与保真渐进版分别多传 0.77 MB 和 0.72 MB，高清分别晚 0.40 秒和 0.37 秒。模拟公网下分别提前 2.79 秒和 9.18 秒看到电铃。网络足够快时可以直接选 [紧凑直载](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&direct) 或 [保真直载](http://localhost:5178/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=quality&direct)。

### 14.4 升级瞬间、动态稳定性与降级行为

1. **从首屏就能操作**。在另一次 20 Mbps 的实物界面测试中，紧凑和保真分别在导航后 2.74 秒和 2.58 秒观察到开关断开，2.87 秒和 2.79 秒刀片已抬起超过 0.9 弧度。重新合闸后，升级完成时的击铃计数分别从 1 到 23、1 到 78。该计时不等于点击本身耗时。还检查了控制面板、原理模式及复位回到静止。[分闸](rendering-evidence/delivery/ui-compact-open.webp) · [响铃](rendering-evidence/delivery/ui-compact-playing.webp) · [控制面板](rendering-evidence/delivery/ui-compact-controls.webp) · [原理模式](rendering-evidence/delivery/ui-compact-schematic.webp) · [复位](rendering-evidence/delivery/ui-compact-reset.webp)
2. **第一张高清帧**。两档分别在开闸、击锤碰铃和连续运行中释放暂扣的高清包。六次均只切换一次，模型与求解器保持同一实例，11 个运动部件的变换连续，7 组动态反射全部更新。首张高清帧与按相同姿态强制重建后的 RGB 完全相同。两个固定动作还与直载结果逐像素一致。[切换与交互记录](rendering-evidence/delivery/transition.json)
3. **运动残影检测**。静态光照图只覆盖 34 个静物。首屏、紧凑、保真各测 48 个状态，含开关、击锤、衔铁、接触片、弹簧、铃罩振动、慢放、单步、故障、模式切换及复位。每档 11 个运动件均实际发生位移，姿态哈希与第 13 节流畅版全部对应。比较当前帧和同姿态强制刷新，画面、4096² 主阴影、2048² 补光阴影差异均为零。40 个启用反射的状态逐面回读 7 组 192² 六面图，每档 61,931,520 个反射纹素差异为零。每档另做 20 对不同运动历史回到同姿态的复验，均无差异。在这些样本中未发现旧姿态残留，未穷尽任意设备与时序。[首屏记录](rendering-evidence/delivery/motion-preview/motion-D.json) · [紧凑记录](rendering-evidence/delivery/motion-compact/motion-D.json) · [保真记录](rendering-evidence/delivery/motion-quality/motion-D.json) · [运动对照图](rendering-evidence/delivery/motion-compact/motion-D.webp)
4. **网络故障**。将紧凑档的材质补丁和保真档的天空光贴图分别截断。两次都记录了解码失败，均未进行部分替换，低清首屏可继续开闸、合闸并至少再敲击五次。首屏本身加载失败、自动重试、不同版本资源混载和显存不足仍待验证。

| M4 完成升级后，实测 5 秒 | 响铃 FPS / P95 帧间隔 ms | 响铃 CPU 提交 / GPU 平均 ms | 旋转 FPS / P95 帧间隔 ms |
| --- | ---: | ---: | ---: |
| 原 D+ | 60.0 / 16.7 | 2.34 / 15.66 | 60.0 / 16.8 |
| 紧凑 | 60.0 / 16.7 | 2.62 / 15.54 | 60.0 / 16.7 |
| 保真 | 60.0 / 16.7 | 2.47 / 15.60 | 60.0 / 16.8 |

相同测试场景预热一秒，响铃各记录 42 次敲击。GPU 使用 WebGL 计时查询，CPU 包含同步与提交，两者可能重叠。在单独的限速响铃实验中，用 `&burst` 一次性上传时，紧凑与保真的最长帧间隔为 50.0 和 116.7 ms。分帧上传后为 33.4 和 33.3 ms，P95 均为 16.8 ms。每种各一次，统计从预览就绪到高清后半秒的浏览器动画回调间隔，仍有偶发跳帧。交互预览默认使用分帧上传。[帧时间、故障和集中上传对照](rendering-evidence/delivery/activity.json)

### 14.5 复现、回退与上线边界

保留原实验分支，上一版为 `c434759`。仅使用独立实验构建和本地预览，未接入正式 UI、其他实验、生产 GLB 或部署流程。去掉 `delivery` 和可选的 `direct`、`burst` 回到原 D+ 流畅版。去掉全部验证参数回到默认电铃。

先按第 11 至 13 节准备 C 组 GLB、摄影棚、光照、反射和 Cycles 对照 PNG。以下命令从仓库根目录执行。大体积 GLB、EXR、增量包、缓存与测量 PNG 留在本地忽略目录，保留脚本、压缩审阅图及数值记录。

```bash
s=scripts/rendering-spike
node "$s/delivery-glb.mjs"
node "$s/delivery-fields.mjs"
node "$s/delivery-pack.mjs"
node "$s/delivery-server.mjs"
```

5178 服务保持运行。需要人工限速预览时，另开终端运行 `node scripts/rendering-spike/delivery-link.mjs`。可在第三个终端依次复验。

```bash
s=scripts/rendering-spike
node "$s/delivery-capture.mjs"
node "$s/delivery-report.mjs"
node "$s/check-delivery-viewer.mjs"
node "$s/delivery-load.mjs" compact quality compact-direct quality-direct old --slow --revisit
node "$s/delivery-load.mjs" compact quality compact-direct quality-direct old --runs=3
node "$s/delivery-activity.mjs"
node "$s/delivery-transition.mjs"
node "$s/delivery-transition.mjs" --link
for tier in compact preview quality; do
  DELIVERY="$tier" node "$s/hybrid-motion.mjs" D
done
node "$s/check-delivery-evidence.mjs"
```

最后一条命令也可单独离线运行，交叉核对已保存的画面哈希、运动历史、升级与网络记录。本轮三份实验 GLB 均通过 glTF 校验，0 错误、0 警告。电铃物理回归、实验 TypeScript 检查和生产构建通过，原有 Three.js 分包超过 500 kB 的构建提示仍在。

**建议先审阅紧凑版的黄铜、触点和铁芯，再决定默认档位。** 正式上线前需要版本化资源清单与一致性检查、可控重试、真实公网和低显存终端的复测。实验 GLB 仍超过常规生产体积预算，显存峰值尚待验收，未推送或发布。正式架构迁移继续暂停。

## 15. D+ 紧凑渐进版在 1080p 下的 GPU 负载和断闸停绘

**建议优先在教室试用 E，保留 D 做近景对照。** M4 上 E 在响铃和连续切换视角时都稳定在 30 FPS，24 秒单项复测的 GPU 平均功率分别为 2.37 W 和 3.90 W。E 仍有可见的金属细节损失，GPU 也仍在工作。普通 Windows 教室核显的帧率、占用和功率均未验证，现阶段只建议试用。没有更换引擎或修改正式课堂页面。

[五组运动采样对照](http://localhost:5180/docs/rendering-evidence/classroom/#all,hero,motion) · [静止画质](http://localhost:5180/docs/rendering-evidence/classroom/#all,hero,rest) · [A/E 击锤回弹](http://localhost:5180/docs/rendering-evidence/classroom/#A,E,rebound,motion) · [离线看图](rendering-evidence/classroom/index.html)

E 组课堂实机截图可查看[持续响铃](rendering-evidence/classroom/ui-E-playing.webp)、[闸刀断开](rendering-evidence/classroom/ui-E-open.webp)、[交互面板](rendering-evidence/classroom/ui-E-controls.webp)与 [3D 原理](rendering-evidence/classroom/ui-E-schematic.webp)。原理模式切回实物并再次合闸后敲击恢复，控制台零错误。

### 15.1 共同条件与五组方案

从 `6d2a1ad` 的紧凑渐进版开始。保留第 14 节同一套电铃模型、45 个实物网格、72,224 个可见三角形、做旧贴图、摄影环境、Cycles 静态间接光、19 个静态反射环境和 11 个实时运动网格。模型和光照资源沿用原包。按钮、物理步长、播放速度和字幕保持原样。下表的字母仅指本节运行配置，点击组名进入原课堂操作界面。

| 实时预览 | 方案 | 两盏灯的阴影边长，px | 运动时直接光 / 铃罩近场采样 | 7 个动态反射探针单面边长，px |
|---|---|---|---|---|
| [A](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=A) | 紧凑基准，修复断闸空转 | 4096 / 2048 | 16 / 96 | 192 |
| [B](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=B) | 简化直接光，关闭额外近场采样和辅光阴影 | 4096 / 关闭 | 1 / 0 | 192 |
| [C](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=C) | 保留 A 的采样，缓存静态阴影，局部重绘 | 4096 / 2048 | 16 / 96 | 192 |
| [D](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=D) | C 加自适应采样和帧率 | 3072 / 1536 | 9 / 32 | 192 |
| [E](http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=E) | C 加 30 FPS 调度、精简采样和较小探针 | 2048 / 1024 | 5 / 16 | 128 |

- **断闸停绘。** 旧版在开关已断开时仍将播放标志和求解器步进当作画面变化。五组均改为跟踪闸刀角度、衔铁位移、铃罩振动、电流、磁性、火花、叠加层消退和几何变化。回弹、余振和最后一帧完整显示后才进入静止。相机和控件可以独立唤醒重绘。保留物理时钟和页面回调。
- **阴影。** C/D/E 在本机 GPU 上预绘制静态深度，预绘制时排除运动件。保留未受影响的区域，清除新旧运动包围盒在光空间的并集，外扩 4 个纹素，在区域内重画所有投影物。相同姿态跳过更新，透视和原理过渡回退全图。静态烘焙中仍排除运动件，实时反射采用当前姿态，不混合上一帧颜色。
- **分辨率。** D/E 仅在真正绘制前限帧。静止约 150 ms 后恢复 DPR 1、16 / 96 采样并补画，阴影和探针仍为各自尺寸。高清升级后的前 600 ms 不参与降档，以约 1.2 秒为窗口。D 低于 48 FPS 后转 30 FPS，刷新页面后可重新评估上限。两组低于 27.5 FPS 逐级保护，二级采用 3 / 8 采样，三级、四级允许 DPR 0.85、0.72，稳定后可逐级恢复。降分辨率的结果不算通过原生 1080p 测试。

### 15.2 同机位画质与残影

![A 至 E 运动档，依次为全景、黄铜、线圈、击锤与闸刀](rendering-evidence/classroom/compare-motion.webp)

[静止档对照大图](rendering-evidence/classroom/compare-rest.webp) · [A/E 无损局部对照](rendering-evidence/classroom/detail.webp) · [全部画质记录](rendering-evidence/classroom/difference.json) · [相机、物理状态与校验值示例](rendering-evidence/classroom/E.json)

五组各截取运动与静止两套画面，每套 12 张，共 120 张。相机、34° 视场、投影矩阵、世界矩阵和机械姿态逐项对齐。用实际求解器定格，手动选择采样档以隔离运动幅度的影响。八个固定观察区沿用第 14 节的位置，按 1080 高度换算。另测断闸、敲击、回弹和预留背面视角。指标取自原始 1920 × 1080 Chrome 截图，拼图供审阅。SSIM 越接近 1 表示与 A 结构越接近，不能表示真实感百分比。

| 组别 | 八区运动 MAE，0–255 | 运动 SSIM | 静止 MAE | 静止 SSIM | 运动时黄铜 SSIM |
|---|---:|---:|---:|---:|---:|
| A | 0 | 1 | 0 | 1 | 1 |
| B | 3.456 | 0.9814 | 3.456 | 0.9814 | 0.9425 |
| C | 0 | 1 | 0 | 1 | 1 |
| D | 1.309 | 0.9863 | 0.556 | 0.9898 | 0.9834 |
| E | 2.038 | 0.9826 | 0.989 | 0.9877 | 0.9715 |

A 与 C 的 24 张图逐像素一致。B 的高光形状变化最明显，适合评估简化着色的收益。D 在运动中更接近 A。E 的线圈、接线柱和全景保留得好，铃罩特写容易看到高光附近的车纹、反射亮度和阴影细节变化。E 敲击区 SSIM 为 0.9732，静止后黄铜回到 0.9884。即使只看 E 的运动档，黄铜区域仍有 46.8% 的像素至少一个通道相差超过 5 级，需结合放大图判断。

**残影检查。** 早期局部阴影方案在透视和原理切换后留下旧裁剪范围。已改为过渡期间清除裁剪、整图更新，返回实物时重新建立静态缓存。五组分别验证了 48 个姿态及 20 对不同历史回到同一姿态的结果。逐次强制重算颜色、主阴影、启用的辅阴影，并在反射开启的 40 个姿态读取 7 个探针的全部六个面。与常规更新比较，差异像素及纹素均为 0，历史配对失败 0。15 次渐进高清替换涵盖断闸、敲击和持续运动。替换前后模型实例、实验和姿态一致，探针全部刷新，第一张高清图与强制重算一致，静止再回运动后也一致。上述检查覆盖了采样状态，不代表穷举所有设备和时刻。

[运动 A](rendering-evidence/classroom/motion-A/motion-D.json) · [B](rendering-evidence/classroom/motion-B/motion-D.json) · [C](rendering-evidence/classroom/motion-C/motion-D.json) · [D](rendering-evidence/classroom/motion-D/motion-D.json) · [E](rendering-evidence/classroom/motion-E/motion-D.json) · [高清切换记录](rendering-evidence/classroom/transition.json) · [144 组审图组合与五个交互入口](rendering-evidence/classroom/viewer.json)

### 15.3 实机数据与取舍

Apple Mac mini M4，16 GB，Chrome 159.0.8154.58 无头模式，WebGL 2，ANGLE Metal。实际课堂交互页面绘图缓冲 1920 × 1080，DPR 1，高清就绪后预热 2.6 秒。每次只运行一个测试页。先响铃 6 秒，再边响铃边每 610 ms 切换击锤、铁芯、电池、触点、全景等视角，待运镜开始后采 6 秒。最后断闸，等待 1.9 秒再采 3 秒。短测在下文的长时调度修正前完成，D/E 另做了修正后的加长复测。

| 组别 | 响铃 FPS / P95 ms | 响铃 GPU 占用 / W | 运镜 FPS / P95 ms | 运镜 GPU 占用 / W | 断闸后 GPU 占用 / W |
|---|---:|---:|---:|---:|---:|
| 旧紧凑版 | — | — | — | — | 96.8% / 18.194 |
| A | 56.66 / 33.2 | 100.0% / 17.739 | 51.00 / 33.4 | 96.5% / 15.593 | 10.7% / 0.136 |
| B | 60.00 / 16.7 | 78.7% / 1.835 | 60.00 / 16.7 | 79.5% / 1.510 | 0.8% / 0.038 |
| C | 60.00 / 16.7 | 98.7% / 17.945 | 53.48 / 33.3 | 94.2% / 14.563 | 0.3% / 0.029 |
| D | 60.00 / 16.8 | 89.0% / 13.289 | 30.00 / 33.4 | 76.2% / 6.818 | 1.8% / 0.050 |
| E | 30.00 / 33.4 | 69.6% / 1.750 | 30.00 / 33.4 | 67.5% / 2.967 | 8.1% / 0.117 |

| 组别 | 首轮响铃 CPU / GPU ms | 首轮运镜 CPU / GPU ms | 反序复测响铃 FPS | 复测 GPU 占用 / W |
|---|---:|---:|---:|---:|
| A | 1.86 / 50.25 | 1.59 / 45.63 | 55.99 | 100.0% / 17.469 |
| B | 1.43 / 11.08 | 1.49 / 11.02 | 60.00 | 78.0% / 1.710 |
| C | 1.82 / 16.82 | 1.61 / 42.25 | 60.00 | 99.1% / 17.659 |
| D | 1.56 / 34.84 | 3.03 / 19.59 | 60.00 | 89.6% / 7.966 |
| E | 3.08 / 15.10 | 2.45 / 15.22 | 30.00 | 69.5% / 1.335 |

[实测与逐帧日志](rendering-evidence/classroom/m4.json) · [反序响铃](rendering-evidence/classroom/m4-reverse.json) · [WebGL 调用计数](rendering-evidence/classroom/idle.json) · [采样脚本](../scripts/rendering-spike/gpu-power.py)

- **断闸。** 独立拦截 WebGL 调用，旧版在约 2.21 秒内仍有 125 个回调发出绘制，合计 17,000 次 draw 和 500 次 clear。A–E 各观察 133 个回调，绘制、清屏和探针更新全部为 0。相机移动、再合闸、单步和故障切换能唤醒，暂停复位可重新静止。功率窗口中各新组也均为 0 帧。旧版无新增帧计数钩子，其 FPS 留空。
- **测量口径。** 用实际提交绘制的 rAF 时间戳计算帧率和 P95 间隔，排除跳过的页面回调。显示器最终出帧和输入延迟未独立测量。CPU 为渲染提交耗时，GPU 为异步 WebGL 计时查询均值。部分查询值超过帧间隔，可能包含排队等开销，不能直接取倒数估算帧率。
- **占用和功率。** 每秒约 4 次读取 AGXAccelerator 的 Device Utilization，按时间加权。IOReport Energy Model 的 GPU 能量差除以实测时间得到平均瓦数，同时以 GPUPH 计时核对采样时长。两项均覆盖系统中整个 GPU，包括桌面合成和其他进程。没有测单页独占功率、整机插座功耗或显存。时钟频率和背景活动会影响读数，尤其不宜按很小的空闲读数排序。
- **决策。** C 做到了像素一致，仍接近满载。B 在运镜中功率最低，但丢掉的金属反射明显。D 更适合看高光细节，帧率和功率随场景浮动。E 用 30 FPS 换取较低负载并保留近场反射。A 对 E 同时改变了帧率和着色成本，不能把全部收益归给其中一个因素。

### 15.4 发现并修正的两处性能问题

**相同帧率下，着色成本可能相差很大。** 早期 E 已达 30 FPS，但运镜功率为 13.21 W，D 运镜只有 29.33 FPS、P95 50 ms。对 E 单独关闭近场、简化直接光、关闭辅光阴影，3.5 秒的运镜功率分别为 10.49、2.10、6.05 W。沿用相同螺旋采样点，把直接光着色器各档循环上限改为编译时常量，E 的 4 秒运镜功率降到 2.80 W。继续削减部分材质的光照得到 2.44 W，本轮保留完整材质覆盖。各项对照为短窗口，具体瓦数会浮动。

[早期主测](rendering-evidence/classroom/m4-uniform.json) · [早期反序复测](rendering-evidence/classroom/m4-uniform-reverse.json) · [分项开关](rendering-evidence/classroom/ablate.json) · [固定循环上限](rendering-evidence/classroom/loops.json)

**平均 30 FPS 也可能出现顿挫。** [离线首测](rendering-evidence/classroom/portable-before.json)连续运镜后段出现 50 / 16.7 ms 交替，P95 升到 50 ms。调度器以固定时间累加截止点，显示时钟微小偏差累积到容差边缘时会漏一拍再追帧。现在离截止点 1 ms 以内按当前回调重新对齐，非整倍刷新率保留分数余量。以九种合成时钟各回放 180 秒检查调度，另在 M4 断网 Chrome [实机复测](rendering-evidence/classroom/portable.json)。响铃、运镜各 10 秒，均为 30.0 FPS、P95 33.4 ms、最长间隔 33.5 ms，各敲击 84 次，断闸回稳后 2.2 秒内零重绘。合成时钟只用于检查算法，75 Hz 等非整倍刷新率仍可能有 40 ms 间隔。

**以修正后的[加长实测](rendering-evidence/classroom/m4-extended.json)作为 D/E 选择依据。** 每段 24 秒，各段都敲击 202 次。实际绘制分辨率全程 1920 × 1080，均没有超过 40 ms 的间隔。E 两段各提交 720 帧，D 运镜中由不限帧切至 30 FPS。短测功率不宜外推到整堂课。

| 组别与负载 | FPS | P95 / 最长间隔，ms | GPU 占用 | GPU 平均功率 |
|---|---:|---:|---:|---:|
| D 响铃 | 60.00 | 16.8 / 16.8 | 86.2% | 12.944 W |
| D 运镜 | 30.25 | 33.4 / 33.5 | 78.1% | 7.102 W |
| E 响铃 | 30.00 | 33.4 / 33.5 | 67.6% | 2.374 W |
| E 运镜 | 30.00 | 33.4 / 33.5 | 71.7% | 3.903 W |

本次断闸后 D/E 也都停止绘制，3 秒窗口内整机 GPU 分别为 8.9% / 0.115 W 和 0.1% / 0.023 W。结合首轮观察，E 回稳后整机 GPU 报告 0.1%–8.1%，功率为 0.023–0.117 W。

### 15.5 教室实测与复现方式

[本机 1080p 自动测试](http://localhost:5180/docs/rendering-evidence/classroom/test.html) · [测试页面源码](rendering-evidence/classroom/test.html) · [单文件打包脚本](../scripts/rendering-spike/classroom-portable.mjs)

普通 Windows 核显暂时没有可用实机。已经生成可随 U 盘复制的 `assets/experiments/electric-bell/build/rendering-spike/classroom/bench-1080p.html`，约 24.68 MB，包含 31 项内置资源和课堂页面，独立于线上下载包。用桌面 Chrome 或 Edge 打开，选“开始测试”并保持前台，完成后可保存 JSON。测试版固定电铃，预览随窗口缩放，实测绘图缓冲独立核对。断网测试已验证不发 HTTP 请求，数据留在本机。Windows 上只记录浏览器可提供的指标，系统 GPU 占用和功率需在目标机器另行采集。

本次采用的筛选标准为两段运动各自平均至少 29.5 FPS、P95 帧间隔 ≤ 35 ms、全程 DPR 1 和 1920 × 1080、两段都实际敲击、断闸回稳后 2.2 秒内不再绘制。它为 30 FPS 目标留出少量计时裕量。建议教室验收时接实际投影仪，记录屏幕刷新率与系统缩放，再检验持续运行与浏览器多任务。现有自测不覆盖整堂课的温度、降频和输入延迟。

**复现。** 使用第 14 节已有输入和相同依赖。先启动独立服务器，另开终端执行后续步骤。计时阶段关闭其他动画或演示页，逐项串行。硬件计数器使用 Apple Silicon 上的 Python 3 脚本，其他设备可用 `FPS_ONLY=1`，结果另起文件名。下列脚本重跑会覆盖同名记录，可在单独工作树中运行。

```bash
node scripts/rendering-spike/delivery-server.mjs --classroom
```

```bash
s=scripts/rendering-spike
node "$s/check-classroom-pacer.mjs"
node "$s/classroom-capture.mjs"
node "$s/classroom-report.mjs"
node "$s/check-classroom-viewer.mjs"
node "$s/check-classroom-shell.mjs"
node "$s/check-classroom-idle.mjs"
for g in A B C D E; do
  CLASSROOM="$g" node "$s/hybrid-motion.mjs" D
done
node "$s/delivery-transition.mjs" --classroom
BENCH_NAME=m4 node "$s/classroom-benchmark.mjs"
RING_ONLY=1 BENCH_NAME=m4-reverse node "$s/classroom-benchmark.mjs" C D B E A
SECS=24 BENCH_NAME=m4-extended node "$s/classroom-benchmark.mjs" E D
node "$s/classroom-portable.mjs"
node "$s/check-classroom-portable.mjs"
node "$s/check-classroom-evidence.mjs" m4 m4-reverse m4-extended
```

早期着色器记录中的 D、E 尚未采用固定循环上限。复测时附上 `uniformLoops`，时钟使用新版。历史失败的离线记录保留供审计。当前包在本地生成，不随 Git 提交。计时回放脚本使用支持直接导入 TypeScript 的 Node 24。

```bash
s=scripts/rendering-spike
BENCH_NAME=uniform-retry node "$s/classroom-benchmark.mjs" old A E+uniformLoops B D+uniformLoops C
SECS=3.5 SKIP_OPEN=1 BENCH_NAME=ablate-retry node "$s/classroom-benchmark.mjs" E+uniformLoops+oldRays E+uniformLoops+point E+uniformLoops+noFillShadow
SECS=4 SKIP_OPEN=1 BENCH_NAME=loops-retry node "$s/classroom-benchmark.mjs" E+fixedLoops E+studioOnly D+fixedLoops
```

**回退与集成边界。** 去掉 `classroom` 参数或使用第 14 节的 5178 预览即可回到原紧凑版。生产构建未启用实验补丁。预览与紧凑 GLB 的 SHA-256 和上轮零错误、零警告的校验记录一致。本轮未重新建模或烘焙。电铃物理回归、实验 TypeScript 检查和生产构建通过，现有 Three.js 分包超过 500 kB 的提示仍在。正式移植前需在真实核显上验证，再把预览构建钩子改为受支持的渲染接口，尤其要覆盖 Three.js 阴影更新流程变更和显卡上下文恢复。暂不迁移、推送或发布。
