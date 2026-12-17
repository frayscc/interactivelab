# InteractiveLab 多实验平台扩展架构与开发计划书

> 本文档规划 `interactivelab` 从首个标杆实验（**直流电铃与滑线变阻器**）演进为**可扩展的初中/高中物理三维虚拟演示实验平台**的技术接口、目录规范与分阶段路线图。

---

## 一、平台演进目标

1. **统一三维舞台与 AAA 渲染底座**：所有物理演示实验复用同一套高真实感棚拍光影、HDRI 反射、做旧 PBR 材质规范、按需零空转渲染循环与动态 DPR 稳帧器，确保教室集成显卡稳定流畅运行。
2. **插件化实验模块接入**：新增一个演示实验只需在 `src/experiments/<experiment-id>/` 下实现标准 `ExperimentModule` 接口并注册到 `EXPERIMENT_REGISTRY`，无需修改宿主框架或 Docker 部署流程。
3. **单一路由与教学嵌入友好**：支持 `/exp/<id>` 独立直达链接（如 `/exp/electric-bell`、`/exp/dc-motor`），方便教师在 PPT / 希沃白板 / 校园网教学平台上直接嵌入单个实验。
4. **统一容器化交付**：单镜像 `frayscc/interactivelab:latest` 承载全部实验，学校内网服务器仅需一次 `docker pull && docker compose up -d` 即可全校零延迟访问。

---

## 二、预留扩展架构与核心接口设计

### 1. 推荐目录演进结构

```text
src/
├── core/                         # 跨实验共享内核（从当前 V5 提取）
│   ├── StageHost.ts              # 统一 WebGLRenderer、AAA 三点布光、HDRI、按需渲染与动态 DPR
│   ├── CameraRig.ts              # 通用 OrbitControls + 平滑机位飞越 + 语义部件拾取
│   ├── OverlayPrimitives.ts      # 流线方向箭头、磁感线、火花、声波等零 GC InstancedMesh 原语
│   ├── CircuitGraph.ts           # 通用串并联电路拓扑求值与故障注入引擎
│   ├── LabelProjector.ts         # 零重排 3D 投影标签与磁极徽章
│   ├── AudioSynth.ts             # Web Audio 物理拟真音效基类（支持慢放变调）
│   └── ExperimentRegistry.ts     # 实验注册表与 URL 路由调度
├── ui/                           # 统一 Apple 工业风教学外壳
│   ├── LabShell.ts               # 顶部实验切换器、通用课堂演示模式 (16:9)、慢放与单步框架
│   └── SchematicHost.ts          # 同步 2D SVG 原理图容器与双向高亮协议
└── experiments/                  # 插件化实验目录（一实验一模块）
    ├── electric-bell/            # 实验 01：直流电铃与滑线变阻器（已落地 V5）
    ├── electromagnet-strength/   # 实验 02（规划）：探究影响电磁铁磁性强弱的因素
    ├── electromagnetic-relay/    # 实验 03（规划）：电磁继电器自动控制电路
    ├── oersted-experiment/       # 实验 04（规划）：奥斯特电流磁效应实验
    └── dc-motor/                 # 实验 05（规划）：直流电动机换向器工作原理
```

### 2. 标准实验插件接口草案（`ExperimentModule`）

```ts
export interface ExperimentMeta {
  id: string;                     // 如 'electric-bell'
  title: string;                  // 如 '直流电铃与滑线变阻器'
  grade: '初中物理' | '高中物理';
  chapter: string;                // 如 '电与磁'
  modelUrl: string;               // Meshopt + WebP 优化 GLB 路径
  cameraPresets: Record<string, { label: string; pos: [number, number, number]; target: [number, number, number] }>;
}

export interface ExperimentModule<TSnapshot = unknown> {
  readonly meta: ExperimentMeta;

  /** 加载实验专属 GLB 模型、绑定运动节点与语义拾取映射 */
  mount(host: StageHostContext): Promise<void>;

  /** 固定时间步长物理更新，返回本帧是否发生状态/几何变化（支持零空转按需渲染） */
  stepPhysics(dtRealSec: number): boolean;

  /** 将物理快照同步到三维运动节点、物理叠加层与同步原理图 */
  syncVisuals(dtRealSec: number, snapshot: TSnapshot): void;

  /** 获取当前物理状态快照供顶部状态胶囊、5 阶段条与原理图消费 */
  getSnapshot(): TSnapshot;

  /** 实验专属参数面板（如滑线变阻器、接触螺钉、故障探究等） */
  renderControls(container: HTMLElement): void;

  /** 渲染与 3D 双向联动的 2D 原理图 SVG */
  renderSchematic(container: HTMLElement): void;

  /** 释放几何体、材质、纹理与事件监听，保证切换实验零显存泄漏 */
  dispose(): void;
}
```

---

## 三、三维资产生产管线标准化约定（跨实验通用）

每个新实验严格复用当前验证成熟的工业级管线：
1. **CAD 源建模（Sculta `--strict`）**：毫米制 Z-up，所有运动件固化旋转/平移 `pivot`，零件按 `realistic_<part>` / `shared_<part>` / `schematic_*` 语义分组，导出前通过 `clearance(...)` 机械间隙硬校验杜绝穿模。
2. **AAA 做旧材质与 Cycles 烘焙（Blender Headless）**：使用无缝多尺度做旧 PBR 材质库（老核桃木、做旧黄铜、冷轧钢、vintage 电木、漆包铜/康铜绕组），静态底板隐藏所有运动与原理图节点烘焙纯净静态 AO。
3. **Web 压缩与校验（glTF Transform + Meshopt + WebP + `gltf-validator`）**：单实验 GLB 控制在 `1.5–3.5 MB`、`3万–8万` 三角面、`0 Errors / 0 Warnings`。

---

## 四、分阶段开发路线图

| 阶段 | 核心内容 | 交付目标 |
|---|---|---|
| **阶段 1（已完成 · V5）** | 直流电铃与滑线变阻器标杆实验、AAA 做旧材质与布光、Docker 多架构镜像与 GitHub Actions 自动推送 | 课堂立即可用，支持学校服务器一键 Docker 部署 |
| **阶段 2（架构抽象）** | 将当前 `BellSceneEngine` / `BellPhysics` / `AppController` 中通用能力抽离至 `src/core/`，实现 `ExperimentModule` 注册表与顶部实验切换抽屉 | 零破坏迁移直流电铃至 `src/experiments/electric-bell/` |
| **阶段 3（电磁学专题扩展）** | 依次接入：电磁铁磁性强弱探究、电磁继电器、直流电动机（带换向器慢放）、奥斯特实验 | 形成完整的初中“电与磁”整章 3D 虚拟实验体系 |
| **阶段 4（教学增强）** | 教师自定义预设 URL 参数（如 `?exp=electric-bell&fault=cell_reversed&present=1`）、课堂一键截图/录屏、离线 PWA 缓存 | 适配无外网或弱网教室多媒体一体机 |
