# InteractiveLab 开发与验收总规范（AGENTS.md）

> 本规范面向**所有开发者与 AI Agent**，用于确保 `interactivelab` 平台后续新增的每一个初中/高中物理 3D 虚拟演示实验，都能稳定复现“直流电铃（V6）”级别的**科学严谨性、工业写实画质、流畅性能与克制课堂交互**。

---

## 一、核心技术栈与四段式生产管线

每个新实验必须严格遵循以下标准流水线，**禁止用 Three.js 手写原始圆柱/方块拼凑最终展示模型**：

1. **参数化 CAD 源建模（Sculta `--strict`）**
   - 位置：`assets/experiments/<exp-id>/model.sculta`
   - 单位：统一采用 **毫米（mm）、Z-up** 坐标系（运行时通过 `s2t(x, y, z)` 精确转换为 Three.js 米制 Y-up）。
   - 语义分组约定：
     - `realistic_<part>`：仅在实物模式显示（如底板、电木壳、导线、铭牌）
     - `shared_<part>`：实物与 3D 原理图共享的结构件
     - `schematic_only` / `schematic_*`：仅在 3D 原理模式显示的规范符号与连线
     - 运动件：必须直接定义真实物理旋转/平移 `pivot`（如 `moving_armature`、`switch_lever`），严禁运行时靠偏移凑动画。
   - **硬性校验**：文件末尾必须包含关键零件与导线的 `clearance(a, b)` 校验，确保所有零件严格 watertight manifold、**零导线穿模、零结构悬空**。

2. **AAA 做旧 PBR 材质与 Cycles 离线烘焙（Blender Headless）**
   - 位置：`assets/experiments/<exp-id>/bake.py`（必须复用 `assets/shared/blender_materials.py` 与 `assets/shared/label_utils.py`）。
   - 材质红线：
     - **底板统一使用浅色天然实木（浅榉木/浅橡木）**，确保红/黑导线、电木底座、铜绕组与金属零件在教室投影幕布上拥有最高对比度。
     - 所有金属/电木/绕组采用 `assets/shared/blender_materials.py` 提供的**适度做旧 PBR 材质库**（多尺度氧化、微划痕、粗糙度变化），禁止无纹理纯色塑料 CG 感。
     - 铭牌使用纯中文实验名称与额定参数，**禁止编造不存在的仪器型号**。
   - **静态 AO 铁律**：烘焙底板/静物 AO 前，必须隐藏所有运动节点与原理图节点，防止在底板上烤出“鬼影”。
   - 每次烘焙自动渲染 4–6 张 Cycles 写实特写图供视觉核验。

3. **Web 压缩与标准校验（glTF Transform + Meshopt + WebP）**
   - 脚本：`npm run assets:all -- --exp <exp-id>`（统一调用 `assets/pipeline/`）
   - 产物：`public/models/<exp-id>.glb`
   - 性能预算：单实验 GLB 控制在 **`1.0 – 3.5 MB`**、三角面 `30k – 80k`、`gltf-validator` 严格 **`0 Errors / 0 Warnings`**。

4. **单一事实源物理与实时渲染（Three.js + TypeScript）**
   - 位置：`src/experiments/<exp-id>/`（实现 `src/core/types.ts` 中的 `ExperimentModule` 接口，并在 `src/core/ExperimentRegistry.ts` 注册）。
   - **单一事实源（Single Source of Truth）**：一份电路/物理拓扑数据结构同时驱动 3D 运动节点、2D 联动原理图、3D 叠加层（电流/磁场/受力）与教学状态条，禁止多套独立状态互相矛盾。
   - **物理可视化规范**：电流与磁通方向箭头必须使用 `src/core/OverlayPrimitives.ts` 提供的**流线型 V 形箭头（Chevron）**与 `InstancedMesh`（零逐帧 GC），**禁止使用笨重圆锥体**。
   - **性能红线**：必须接入 `src/core/StageHost.ts` 的**按需渲染（静止零空转）+ 动态 DPR 稳帧器**，确保普通教室核显稳定流畅。

---

## 二、科学准确性与机械运动红线

1. **真实机械运动**：
   - 闸刀开关刀片必须绕水平铰链销在**竖直平面内上下合闸/分闸**（禁止水平横扫）。
   - 铆接或紧固在一起的零件（如接触片与衔铁）必须整体刚性运动，禁止底部脱节乱晃。
   - 干电池串联电池盒采用真实反向排列 + 后端金属串联片，且 3D 原理图必须清晰区分长红 `+` 极与短蓝 `−` 极，回流导线严禁短接。
2. **禁止脑补结构**：遇到不确定的真实教学仪器结构，必须先核实标准中学物理教学仪器构造再建模。
3. **固定时间步长求解**：物理积分使用固定小步长（如 `1/1600s`），确保实时、慢放（`0.2×/0.1×/0.05×`）、单步、暂停、复位之间零状态冲突。

---

## 三、UI / UX 教学克制原则

1. 课堂版使用浅蓝背景、深色文字和青绿色强调色，核心操作收在底部，保留器材主体的完整视野。原版保留自己的配色和布局用于对照。
   - **视图标准**。只提供实物和适用的 3D 原理两种稳定状态。禁止新增通用「透视」按钮、快捷键或停留在半透明混合状态的预设。过渡动画可连续混合。二维原理图、局部放大和真实剖面按教学需要独立提供。
   - **课堂性能验收**。在 1080p 同设备同操作下分别记录静止、转动视角和运行的实际绘制 FPS、帧间隔均值与 P95、缓冲区尺寸和可用的系统 GPU 负载。缺测值留空，不能用帧率推算 GPU 占用。
2. **禁止堆砌非核心微调滑块**：不要为追求“功能多”加入对课堂核心原理无帮助的机械/阻值微调控件；界面只保留高频核心教学工具：
   - 顶栏：实验切换、核心状态胶囊、`实物 | 3D 原理`、精选视角快捷按钮、`原理图`、`课堂演示 (16:9)`。
   - 底栏：工作循环阶段条 + 实时因果字幕、电源/核心开关、开始/暂停、单步演示、复位、慢放速度、`显示与故障`。
   - 辅助浮层：显示开关（电流/磁场/标注/音效/放大镜）+ 典型故障探究下拉框。

---

## 四、新增一个物理实验的标准流程

```bash
# 1. 新建实验目录与 CAD / 烘焙脚本
mkdir -p assets/experiments/<exp-id> src/experiments/<exp-id>

# 2. 构建并优化三维资产（Sculta -> Blender Cycles -> Meshopt+WebP GLB）
npm run assets:all -- --exp <exp-id>

# 3. 在 src/experiments/<exp-id>/index.ts 实现 ExperimentModule 并在 src/core/ExperimentRegistry.ts 注册

# 4. 运行 TypeScript 检查与生产打包
npm run build
```

---

## 五、交付前必须通过的三道验收门禁

任何功能改动或新实验提交至 GitHub 前，**必须全部通过以下三项检查**：

1. **资产门禁**：Sculta `--strict` 通过 + `clearance()` 无穿模 + `gltf-validator` 为 `0 Errors / 0 Warnings` + 人工/AI 核查 Cycles 渲染图。
2. **物理单测门禁**：使用 Node + Vite `ssrLoadModule` 验证核心物理指标（正常循环、单步阶段、开关通断、全部故障模式）。
3. **实机 WebGL 门禁**：在本地 `vite` 服务中打开真实浏览器，截取并人工/AI 肉眼检查「实物全景、关键动作状态（如开关断开）、3D 原理图、交互面板」，确认**控制台 0 报错**。

---

## 六、Git 与容器部署规范

- **Git 轻量原则**：不向 Git 提交动辄数十 MB 的 Blender `.blend`、未压缩 `baked.glb` 和临时烘焙贴图（已在 `.gitignore` 忽略）；Git 仅保留 `.sculta` 源码、脚本、共享 PBR 基础贴图与最终压缩后的 `public/models/<exp-id>.glb`。
- **自动交付**：推送至 `main` 后，GitHub Actions（`.github/workflows/docker-publish.yml`）自动构建 `linux/amd64` + `linux/arm64` 双架构镜像并推送至 Docker Hub `frayscc/interactivelab:latest`。
- **学校服务器部署**：使用根目录 [docker-compose.yml](docker-compose.yml) 直接接入 Nginx Proxy Manager（NPM）外部网络反向代理。
