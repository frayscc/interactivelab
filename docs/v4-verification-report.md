# 直流电铃 3D 虚拟实验室 V4 — 科学准确性、机械结构与教学交互验收报告

> **验收依据**：严格对照 V4 专项审计要求（P0 科学性与结构纠错 → P1 资产与材质精修 → P2 教学交互升级），所有数据与结论均基于 Sculta CAD 几何查询、3D Biot-Savart 数值验算、Blender 5.3 Cycles 离线渲染、Khronos `gltf-validator` 校验、Vite 自动化物理测试与实时 WebGL 浏览器核验实测采集。

---

## 一、完整电路拓扑图（统一数据源 `src/physics/CircuitTopology.ts`）

全系统（Sculta CAD 导线、Three.js 电流动画与磁极、物理状态机、同步 2D 原理图、故障探究模式）共享唯一电路拓扑定义 [CircuitTopology.ts](file:///Users/fray/vibecoding/interactivelab/src/physics/CircuitTopology.ts)：

```mermaid
flowchart LR
  B2["电池 2 (右, 1.5V)<br/>前端(−) 0V → 后端(+) +1.5V"] -->|"后端黄铜串联连接片"| B1["电池 1 (左, 1.5V)<br/>后端(−) +1.5V → 前端(+) +3.0V"]
  B1 -->|"红线 1-2 · 前左红接线柱"| SW["单刀闸刀开关 S<br/>(闭合导通 / 断开断路)"]
  SW -->|"红线 3-4 · 左上红接线柱"| CS["接触螺钉座与调节螺钉<br/>(黄铜桥块 + 六角锁紧螺母)"]
  CS <-->|"机械触点<br/>(银触点铆钉 ↔ 螺钉平顶)"| CL["磷青铜弹性副触点片<br/>→ 发蓝弹簧钢主片 → 金属固定座"]
  CL -->|"红线 5-6 · 中继红接线柱"| C1["左电磁铁绕组 (6.5 匝)<br/>外左入 → 内右出 ⇒ 左极 N (红)"]
  C1 -->|"裸漆包铜跨接线<br/>(经骨架缺口与绝缘套管)"| C2["右电磁铁绕组 (6.5 匝)<br/>内左入 → 外右出 ⇒ 右极 S (蓝)"]
  C2 -->|"黑线 1-3 · 前右/前中黑接线柱"| B2
```

### 实物接线与原理图对照表（14 段串联导电路径）

| 序号 | 导电段 ID | 物理起点 → 终点 | 实物载体 | 原理图对应 | 科学校验 |
|---|---|---|---|---|---|
| 1 | `battery_series` | 电池 2 `(−)` → 后端串联片 → 电池 1 `(+)` | 反向串联 2×1.5V 干电池 + 黄铜串联片 + 锥形弹簧 + 正极凸点 | 双节串联电池符号（3V） | 0V → +1.5V → +3.0V，中央电木隔板隔离前端正负极 |
| 2 | `seg_bat_pos_to_post` + `seg_pos_to_switch` | 电池前端左 `(+3V)` → 开关 S 铰链端 | 红色 PVC 绝缘导线 + 黄铜压线环 + 底座 U 形出线槽 | 电源正极至开关 S | 无穿壁、无悬空 |
| 3 | `seg_switch_blade` | 开关 S 铰链 → 弹性双瓣夹口 | 真实黄铜闸刀导电结构 | 开关 S 动触刀 | 金属结构导电 |
| 4 | `seg_switch_to_top_post` + `seg_top_post_to_screw` | 开关 S 夹口 → 左上红接线柱 → 接触螺钉座 | 红色 PVC 绝缘导线 + 接线柱双垫片压紧 | 开关至接触螺钉 | 接入螺钉座侧面压线螺钉 |
| 5 | `seg_screw_to_spring` | 接触螺钉 → 银触点铆钉 → 副接触片 → 主弹性片 → 固定座 | 真实黄铜/银/磷青铜/弹簧钢/钢块导电 | 接触螺钉 ↔ 弹性片 | 吸合初期副片弹性保持贴合，达阈值干脆断开 |
| 6 | `seg_mount_to_post` + `seg_post_to_left_coil` | 固定座 → 中继红接线柱 → 左线圈外侧引线槽 | 红色 PVC 绝缘导线 + 骨架绝缘套管 | 弹性片至左绕组 | 经挡板模制线槽进入，无穿板 |
| 7 | `seg_coil_left` | 左线圈 `(+3 mm)` → `(-28 mm)` | 34 匝起伏漆包铜线圈（原理图 6.5 匝裸铜螺旋） | 左绕组 | Biot-Savart 验算：$B_z < 0$，**左极面 = N 极（红）** |
| 8 | `seg_coil_jumper` | 左线圈内右 `(-14.8, -28)` → 右线圈内左 `(+6.8, -28)` | 独立材质 `real_coil_jumper` 拱形漆包铜线 | 两绕组串联跨线 | 架空于 U 形铁芯上方，零穿模 |
| 9 | `seg_coil_right` | 右线圈 `(-28 mm)` → `(+3 mm)` | 34 匝起伏漆包铜线圈（原理图 6.5 匝裸铜螺旋） | 右绕组 | Biot-Savart 验算：$B_z > 0$，**右极面 = S 极（蓝）**，磁动势与左绕组叠加 |
| 10 | `seg_right_coil_to_post` ~ `seg_post_to_bat_neg` | 右线圈外右 → 右下黑接线柱 → 电池负极黑接线柱 → 电池 2 `(−)` 弹簧 | 黑色 PVC 绝缘回流导线 + 双垫片压线环 | 右绕组回电源负极 | 经电池盒前右 U 形线槽接负极弹簧 |

---

## 二、P0 专项问题根治与机械/物理数值校验

### 1. 导线实体缺失但阴影可见的根因与修复
- **V3 根因**：`BellSceneEngine.ts` 未隔离 `realistic_only` 与 `schematic_only`/`schematic_coils` 之间的共享材质（`insulated_wire.002` 与 `copper_wire.002`），`setMorph(0)` 时被 `schematicFadeMats` 覆写为 `opacity = 0`，但网格仍开启 `castShadow` 且底板已烘焙静态 AO。
- **V4 根治**：
  1. Sculta 与 Blender 为实物红线（`wire_insulation_red`）、实物黑线（`wire_insulation_black`）、实物跨接线（`real_coil_jumper`）与原理导线（`schematic_wire`、`schematic_copper`）分配完全独立材质；
  2. [BellSceneEngine.ts](file:///Users/fray/vibecoding/interactivelab/src/rendering/BellSceneEngine.ts#L280-L330) 实现严格的**分桶材质克隆隔离**，从机制上杜绝不同模式间互相覆写透明度。

### 2. 机械结构与运动学实测（Sculta `--strict` 58 零件全部 `WT=ok, NM=0, B=0`）

| 检验项目 | V3 问题 | V4 实测结果 | 判定 |
|---|---|---|---|
| **接触螺钉与滚花手轮** | 螺纹终 `57.2` 与手轮 `57.4` 悬空断裂 0.2 mm | 连续单一水密实体（`Y=32.00..62.80 mm`），分离独立 `contact_locknut` 节点 | 通过 |
| **静止初始触点接触** | 尖锥刺入 0.15 mm，断开角 0.013 rad 时已悬空 1.07 mm 仍判通路 | `clearance(contact_screw, contact_pad) = 0.0000 mm`（精准贴合）；新增独立 `contact_leaf` 弹性副片在 `0..0.011 rad` 保持贴合后干脆分离 | 通过 |
| **衔铁与磁极气隙** | 初始 6.30 mm，吸合时防粘销刺入右极面 0.09 mm | 静止气隙 `4.30 mm`（防粘销 `3.80 mm`）；满行程 `0.044 rad` 时右极余隙 `0.83 mm`（防粘销余隙 `0.33 mm`，零穿模） | 通过 |
| **小锤与铃碗碰撞** | 存在 0.27 mm 轻微穿插 | 静止间距 `6.12 mm`；敲击角 `0.044 rad (2.52°)` 时球面距碗沿 **`0.01 mm`** 精准轻击 | 通过 |
| **铃碗空腔与固定柱** | `bell_pillar` 顶 `30.5 mm` 与铃碗内顶 `41.0 mm` 悬空 10.5 mm | 薄壁空腔（~1.8 mm 壁厚），`bell_pillar` 贯通至 `43.80 mm` 经中心孔由独立 `bell_cap_nut` 紧固；铃碗振颤不挤压螺母 | 通过 |

### 3. 物理状态机与 6 种故障模式自动化实测（`BellPhysics.ts`）
- **状态严格解耦**：实测断开开关 S 时 `switchClosed=false, mechanicalContactClosed=true, circuitClosed=false, stage=-1`。
- **完整工作循环（1.0× 实时，1.0 s）**：敲击 `12 Hz`，触点断开 `12` 次、重闭 `12` 次，完整经历 `[0, 1, 2, 3, 4]` 全部 5 阶段，且在断路后观测到真实线圈自感/涡流磁场衰减尾（`!circuitClosed && currentLevel < 0.05 && magnetism > 0.15`）。
- **单步演示**：依次无瞬移命中 `Stage 0 → 1 → 2 → 3 → 4`，结束后自动暂停，且 100% 保留用户原有 `simSpeed` 滑块设定。
- **故障探究实测**：
  - `cell_reversed`：`0 V`，`0` 次敲击，`rest`；
  - `weak_battery`：`0.9 V`，`0` 次敲击（磁吸力不足）；
  - `wire_broken`：`3 V`，回流断路，`0` 次敲击；
  - `contact_oxidized`：`3 V`，触点氧化阻断，`0` 次敲击；
  - `screw_too_loose`：`3 V`，静止触点即分离，`0` 次敲击；
  - `screw_too_tight`：`3 V`，敲击后磁性锁死不连续打铃。

---

## 三、P1 资产精修、视觉特写与优化后 GLB 节点清单

### 1. Cycles 离线特写验证图（`assets/source/blender/renders/`）
- 全局产品图：[01-hero-product.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/01-hero-product.png)（无缝核桃木、无摩尔纹黄铜铃碗、高清中文铭牌、完整红/黑导线）
- 串联电池盒特写：[02-macro-battery.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/02-macro-battery.png)（两节反向 1.5V 干电池、后端黄铜串联片、正负极弹簧与隔板、双红黑接线柱）
- 绕组与跨接线特写：[03-macro-coils-jumper.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/03-macro-coils-jumper.png)（模制引线槽口、绝缘套管、架空铜跨接线、无缝电木挡板）
- 触点与调节螺钉特写：[04-macro-contact.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/04-macro-contact.png)（连续滚花螺钉、六角锁紧螺母、磷青铜弹性副触点片与银触点）
- 导线连接与压线特写：[05-macro-wiring-posts.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/05-macro-wiring-posts.png)（双黄铜垫片压紧与自然弯曲走线）
- 铃碗与中文铭牌特写：[06-macro-bell-plate.png](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/renders/06-macro-bell-plate.png)（`J2415 型直流电铃 / 额定电压：DC 3V (1.5V×2 串联)`）

### 2. 优化后生产 GLB 资产统计与核心节点清单（[optimization-report.json](file:///Users/fray/vibecoding/interactivelab/assets/source/blender/optimization-report.json)）
- **文件体积**：`11,306.7 KB` → **`1,713.4 KB`（1.67 MB，压缩率 84.8%，比 V3 的 2.05 MB 更轻！）**
- **几何与纹理**：`49` 合并网格、`64,022` 三角面、`26` 材质、`29` WebP 压缩 PBR 贴图（节省 7.62 MB）、`69` 节点。
- **Khronos `gltf-validator`**：**`0 Errors, 0 Warnings`**。
- **保留的 20 个语义与运动父节点**（兼顾低 Draw Calls 与 P2 逐零件拾取/高亮）：
  - 运动节点：`moving_armature` → 子节点 `contact_leaf`、`switch_lever`、`bell_gong`、`contact_screw`、`contact_locknut`
  - 语义实物节点：`realistic_baseboard`、`realistic_battery`、`realistic_switch`、`realistic_electromagnet`、`realistic_spring_mount`、`realistic_contact_post`、`realistic_bell_mount`、`realistic_wiring`
  - 共享静态节点：`shared_electromagnet`、`shared_spring_mount`、`shared_contact_post`、`shared_bell_mount`
  - 3D 原理图节点：`schematic_only`、`schematic_coils`

---

## 四、P2 教学交互验收汇总
1. **实物与原理图双向联动**：点击右上角 `原理图`（或快捷键 `D`）打开同步 2D SVG 电路原理图，与 3D 场景实时同步开关闭合、触点分离、电流流动、左 N 右 S 磁极、故障标记，且悬停/点击任意元件双向高亮并自动聚焦。
2. **点击 3D 零件自动聚焦**：点击电池组、接触螺钉、弹性片、电磁铁、衔铁、铃碗、导线均自动平滑切换至最佳观察视角（点击闸刀开关直接控电）。
3. **真实导电路径电流 & 正确磁极磁场**：实物模式沿真实弯曲红/黑导线与 6.5 匝绕组流动，3D 原理模式切换至正交总线；左极 N（红）→ 外部磁感线 → 右极 S（蓝）严格符合安培右手螺旋定则。
4. **机械微调实验**：`实验与显示` 面板支持实时调节 `接触螺钉位置 (-1.6 ~ +1.8 mm)`（同步平移旋转 3D 螺钉）与 `衔铁初始气隙 (3.3 ~ 6.3 mm)`。
5. **故障探究模式**：内置 6 种典型初中物理教学故障并附现象/原因解析。
6. **16:9 课堂演示模式（`P`）**：放大标题、状态胶囊、5 阶段流程、3D 标注与同步原理图，保持克制纯净的 Apple 工业风界面。
7. **实时 WebGL 浏览器验收**：`0` 控制台报错，全部红/黑导线与铜跨接线实体可见，触点闭合/断开与小锤击碗严格同步，暂停态进入按需渲染零空转。
