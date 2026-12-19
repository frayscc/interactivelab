# 直流电铃 3D 虚拟实验室 V2 — 三维资产生产规范与构建流程

本文保留电铃旧版制作过程。当前四台仪器的共享 CAD、单行铭牌、光照和验证命令见[器材构建与验收](instruments/README.md)。

本规范确立了初中物理实验器材（以 J2415 型直流电铃为首个落地样板）的标准化工业级 Web 3D 资产生产管线：**Sculta 参数化 CAD 建模 → Blender Headless 精修与 Cycles 烘焙 → glTF Transform 压缩与验证 → Three.js 运行时渲染**。

---

## 1. 工具链与自动化命令

| 阶段 | 工具 | 源文件 / 脚本 | 输出产物 |
|---|---|---|---|
| **1. 参数化建模** | `sculta-3d` (v0.4.7) | `assets/source/sculta/electric-bell.sculta`<br>`assets/scripts/build-sculta.mjs` | `electric-bell-sculta.glb` (1297.5 KB, 50 零件水密)<br>`preview-{quad,iso,top}.png`<br>`blueprint.svg`、`lint-report.json` |
| **2. 真实扫描材质获取** | Poly Haven API (CC0) | `assets/scripts/fetch-pbr-assets.mjs` | `assets/source/pbr/{walnut,metal_plate,metal_plate_02,rubber}`<br>`public/env/studio.hdr`、`docs/asset-licenses.md` |
| **3. 离线精修与烘焙** | Blender 5.3 Headless (`bpy`) | `assets/scripts/blender_refine_bake.py`<br>`assets/scripts/run-blender.mjs` | `electric-bell-refined.blend`<br>`electric-bell-baked.glb` (11.37 MB)<br>`textures/*.png`、`renders/01..06-*.png` |
| **4. Web 资产优化与验证** | `@gltf-transform/core`<br>`meshoptimizer`、`ffmpeg/libwebp`<br>`gltf-validator` | `assets/scripts/optimize-glb.mjs` | `public/models/electric-bell-v2.glb` (**2,095.9 KB**)<br>`optimization-report.json` |

一键完整构建命令：

```bash
npm run assets:all
# 或分步执行：
npm run assets:sculta
npm run assets:blender
npm run assets:optimize
```

---

## 2. 坐标系统、单位与节点规范

1. **建模单位与真实尺度**：
   - Sculta 内部使用 `units("mm")`、右手 Z-up 坐标系，按真实初中物理教学电铃尺寸（底座 `248 × 158 × 12 mm`，黄铜铃碗直径 `58 mm`）建模。
   - 导出 `.glb` 时自动转换为 glTF 2.0 标准 **Y-up 米制 (`1000 mm = 1.0 m`)**：
     - `Sculta +X` → `glTF +X`（向右）
     - `Sculta +Z` → `glTF +Y`（竖直向上离桌面）
     - `Sculta +Y` → `glTF -Z`（桌面后方 / 对应 `电铃.svg` 图面上方）
2. **独立命名运动节点与精确旋转轴心**：
   - 所有需实时动画的部件均在 Sculta 中通过 `group("...", pivot=...)` 固化世界轴心，并在 Blender (`export_apply=False`) 与 glTF Transform 中强制保留：
     - `moving_armature`：轴心 `(-68, 24, 26) mm`（弹性片固定夹紧端，绕 glTF `Y` 轴旋转 `0 ~ -0.068 rad`）。包含 `spring_strip`、`contact_pad`、`armature_bar`、`armature_rivets`、`hammer_rod`、`hammer_ball`。
     - `switch_lever`：轴心 `(-92, 6, 26) mm`（闸刀铰链中心，绕 glTF `Y` 轴旋转 `0 ~ +0.74 rad`）。包含 `switch_blade`、`switch_handle`。
     - `bell_gong`：轴心 `(79, -14.1, 26) mm`（铃碗几何中心，受击时产生径向高频微振）。
   - 模式切换分组：
     - `realistic_only`：核桃木底板、橡胶脚垫、黄铜铭牌、电磁铁卡箍、线圈骨架、干电池盒、闸刀底座、实验室接线柱（切换至 3D 原理图时平滑淡出）。
     - `schematic_only` & `schematic_coils`：三维电池正负极板、原理图开关触点球、裸露 3D 螺旋铜线圈与跨接线（切换至 3D 原理图时平滑浮现）。
     - `shared_static`：U 形硅钢铁芯、弹性片金属固定座、带真实螺旋螺纹的接触螺钉与六角锁紧螺母、正交 3D 电路导线。
3. **严格水密性约束**：
   - Sculta 必须以 `--strict` 模式执行，所有 41 个导出零件均满足 `WT=ok, NM=0, B=0`（无非流形边、无开放边界）。

---

## 3. 高低模结合与 Blender 烘焙准则

1. **高模烘低模（铜线圈绕组）**：
   - 严禁在运行时使用数万面实体细铜丝模拟电磁铁绕组。
   - 在 `blender_refine_bake.py` 中，脚本自动围绕低模线圈骨架生成临时 **42 匝高模漆包铜线几何体**，利用 Cycles `selected_to_active=True` 烘焙 **1024×1024 切线空间法线贴图** 与 **线缝空腔 AO/粗糙度贴图**，随后删除高模，左右两只线圈共享同一套材质与低模网格。
2. **动态阴影隔离原则（静态 AO 烘焙）**：
   - 烘焙核桃木底板与静态支架的局部 AO 时，脚本强制隐藏所有运动节点与原理图节点（`hide_render = True`），严禁将衔铁、小锤、闸刀或铃碗的动态阴影永久烘焙到底板上。
3. **无视角相关高光污染**：
   - BaseColor 贴图仅通过 Cycles `DIFFUSE` 纯色通道（`use_pass_direct=False, use_pass_indirect=False, use_pass_color=True`）烘焙，所有金属反光与菲涅尔高光均由运行时 PBR + 棚拍 IBL 环境贴图实时计算。
4. **物理校准材质库（Linear PBR）**：
   - 核桃木底板：`metallic=0.0`，粗糙度 `0.30–0.44`（1K 纹理 + 静态 AO + 木纹法线）。
   - 黄铜铃碗：`metallic=0.96`，粗糙度 `0.13–0.21`（1K 同心车削微纹法线 + ORM）。
   - 硅钢 U 形铁芯 / 软铁衔铁 / 发蓝弹簧钢 / 抛光镀铬：`metallic=0.88–0.98`，粗糙度 `0.09–0.36`，共享 512×512 机加工拉丝法线。
   - 绝缘电木 / 红色胶木手柄 / 哑光橡胶脚垫：`metallic=0.0`，粗糙度 `0.22–0.85`。

---

## 4. Web 资产压缩与验证结果

- **几何压缩**：`EXT_meshopt_compression` + `KHR_mesh_quantization`（通过 `meshoptimizer` 解码，加载解码耗时极低，适配普通集成显卡）。
- **纹理压缩**：使用 `ffmpeg/libwebp` 将 9 张 1K PBR 贴图压缩为 `EXT_texture_webp`（法线与 ORM 质量 `92`，基础色质量 `86`），纹理体积缩减 **2,908.4 KB**。
  - *注：当前环境未安装 Khronos `toktx` 原生工具，故采用浏览器原生解码、全平台兼容的 WebP 方案；后续接入 CI 环境安装 `KTX-Software` 后，可无缝切换为 KTX2 / Basis Universal（UASTC 用于法线/ORM，ETC1S 用于 BaseColor）以进一步降低显存占用。*
- **静态网格合并**：经 `dedup` + `weld` + `join` + `prune`，网格数由 `49` 降至 `30`（主视口活跃 Draw Calls 仅 `34` 次，3D 原理模式仅 `25` 次）。
- **体积与合规性**：
  - 原始烘焙 GLB：`11,371.2 KB` → 优化后生产 GLB：**`2,095.9 KB`（2.05 MB，缩减 81.6%）**。
  - 三角面总数：**`57,100` 三角面**（位于 3 万–8 万 AAA 预算区间内）。
  - Khronos `gltf-validator` 验证：**`0 Errors, 0 Warnings`**。
