# InteractiveLab — 中学物理 3D 虚拟演示实验室

[查看最新四台仪器的器材复用、22 组同机位对照及实机验收](docs/instruments/README.md)。

直流电铃、电磁继电器、通电导体棒和通电线圈共用 WebGL 2 课堂渲染管线。直接运行 `npm run dev`，从左上角切换实验。参阅[同机位对照、实机数据和新实验接入方法](docs/classroom/README.md)。

## 核心亮点

- **科学严谨的统一电路拓扑**：两节 1.5 V 干电池反向串联（3.0 V DC）、竖直平面上下合分闸刀开关 S、严格遵循安培右手螺旋定则的 U 形电磁铁（左极 N / 右极 S，磁动势叠加）、含线圈自感衰减与固连铆接接触片机制的物理状态机。
- **AAA 做旧工业材质与浅色实木底板**：基于 **Sculta 参数化 CAD → Blender Cycles 烘焙 → glTF Transform（Meshopt + WebP）** 管线，浅色天然木纹底板搭配氧化拉丝黄铜、机加工钢材、做旧电木与 34 匝实体起伏绕组；内置流线型电流方向脉冲、按需渲染零空转与动态 DPR 稳帧。
- **极简 Apple 工业风教学交互**：实物 / 透视 / 3D 原理平滑切换、双向联动 2D 电路原理图（快捷键 `D`）、点击任意 3D 零件自动聚焦、基于物理事件的 5 阶段单步演示、6 种典型故障探究模式与 16:9 课堂投影演示模式（`P`）。

---

## 学校服务器 Docker 一键部署

本仓库已配置 GitHub Actions（`.github/workflows/docker-publish.yml`），每次推送至 `main` 会自动构建多架构镜像（`linux/amd64` + `linux/arm64`）并推送到 Docker Hub：**`frayscc/interactivelab:latest`**。

### 方式一：配合 Nginx Proxy Manager (NPM) 外部网络部署（推荐）

直接使用仓库中的 [docker-compose.yml](docker-compose.yml)（无需拉取源码，单独保存该文件即可部署）：

```bash
docker compose pull
docker compose up -d
```

- 默认接入外部网络 `npm`（如服务器 NPM 网络名为 `npm_default` 等，执行 `NPM_NETWORK=npm_default docker compose up -d`）。
- 在 Nginx Proxy Manager 后台新增 **Proxy Host**：
  - **Scheme**：`http`
  - **Forward Hostname / IP**：`interactivelab`
  - **Forward Port**：`80`
- 当前版本为纯静态前端 WebGL 应用（无后端/无数据库），**无需挂载 `./data`** 即可运行。

### 方式二：单条 `docker run` 命令（直接暴露端口）

```bash
docker pull frayscc/interactivelab:latest
docker run -d --name interactivelab -p 8080:80 --restart unless-stopped frayscc/interactivelab:latest
```

部署完成后，教室电脑或局域网设备访问 `http://<学校服务器IP>:8080/` 即可使用。

### 本地源码构建镜像

```bash
docker build -t frayscc/interactivelab:local .
docker run -d --name interactivelab -p 8080:80 frayscc/interactivelab:local
```

---

## 本地开发与多实验资产构建

```bash
npm install
npm run dev                                  # 本地开发（加 -- --host 0.0.0.0 可供局域网手机访问）
npm run build                                # TypeScript 类型检查 + Vite 生产打包
npm run assets:all -- --exp electric-bell    # 重建指定实验 3D 资产：Sculta -> Blender -> Meshopt+WebP GLB
```

## 规范与文档

- **开发与验收总规范（人 & AI 必读）**：[AGENTS.md](AGENTS.md)
- 多实验平台架构与路线图：[docs/multi-experiment-roadmap.md](docs/multi-experiment-roadmap.md)
- 科学准确性与验收报告：[docs/v4-verification-report.md](docs/v4-verification-report.md)
- 三维资产生产管线规范：[docs/asset-pipeline.md](docs/asset-pipeline.md)
- UI/UX 设计规范：[docs/design-spec.md](docs/design-spec.md)
