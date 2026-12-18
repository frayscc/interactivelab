# InteractiveLab 多实验平台架构与演进路线图

> 本文档记录 `interactivelab` 多实验平台已落地的插件化架构与后续初中/高中物理实验扩展计划。完整开发与验收铁律请见根目录 [AGENTS.md](../AGENTS.md)。

---

## 一、已落地的多实验平台架构（V2.1 / 电铃 V6）

1. **统一三维资产生产管线（`assets/`）**：
   - `assets/shared/`：跨实验共享 CC0 PBR 贴图、`blender_materials.py`（浅色实木底板 + 做旧金属/电木 PBR 材质库 + 静态 AO 烘焙）、`label_utils.py`（做旧中文黄铜铭牌与干电池贴图生成器）。
   - `assets/pipeline/`：支持 `--exp <id>` 参数化的通用构建流水线（Sculta `--strict` → Blender Headless Cycles → glTF Transform Meshopt + WebP + `gltf-validator`）。
   - `assets/experiments/<id>/`：一实验一目录（`model.sculta`、`bake.py`、`preserve-nodes.json`），最终产物输出至 `public/models/<id>.glb`。

2. **跨实验共享前端引擎与外壳（`src/core/` + `src/shell/`）**：
   - `StageHost`：统一 WebGLRenderer、AAA 三点布光、HDRI、接地工作台、按需零空转渲染、动态 DPR 稳帧器、实物↔原理渐变通道与 PIP 局部放大镜。
   - `CameraRig`：通用 OrbitControls、平滑机位飞越、语义部件拾取与开关点击。
   - `OverlayPrimitives`：零 GC `InstancedMesh` 流线型 V 形箭头（Chevron）与火花原语。
   - `LabelProjector` & `AudioSynthBase`：零重排 3D 标签投影与 Web Audio 慢放变调基类。
   - `LabShell` & `ExperimentRegistry`：统一 Apple 工业风外框、左上角无干扰实验切换菜单、URL 路由（`?exp=<id>` / `/exp/<id>`）与资源彻底释放机制（`dispose()`）。

3. **插件化实验目录（`src/experiments/<id>/`）**：
   - 新增实验只需实现 `src/core/types.ts` 的 `ExperimentModule` 接口并在 `src/core/ExperimentRegistry.ts` 注册，无需修改宿主引擎、外壳 UI 或 Docker 部署流程。

---

## 二、分阶段规划

| 阶段 | 状态 | 核心内容 |
|---|---|---|
| **阶段 1（标杆落地）** | ✅ 已完成 | 直流电铃（V6）：浅色实木底板、竖直闸刀开关 S、固连铆接接触片、AAA 做旧 PBR、Docker + NPM 一键部署 |
| **阶段 2（多实验底座）** | ✅ 已完成 | 根目录 `AGENTS.md` 开发规范、`assets/shared` + `assets/pipeline` 参数化管线、`src/core` + `src/shell` + `ExperimentRegistry` 架构抽离 |
| **阶段 3（电与磁专题扩展）** | 🔜 规划中 | 电磁继电器、奥斯特电流磁效应实验、直流电动机（含换向器慢放）、电磁铁磁性强弱探究 |
| **阶段 4（电路与光学扩展）** | 🔜 规划中 | 串并联电路规律、欧姆定律（含滑线变阻器）、凸透镜成像规律、杠杆平衡条件 |
