# InteractiveLab — 中学物理 3D 虚拟演示实验室

运行 `npm run dev` 打开 [C 版课堂目录](docs/classroom/classroom-c.md)，可搜索 38 项实验，按学科主题和教材章节筛选。Windows 离线版完整解压后双击 `InteractiveLab.exe`。

[C/D 性能对照](docs/classroom/performance-cd.md)保留三个试点实验的三档自动测试、性能读数和 CSV 导出说明。

- [九年级首批电路实验](docs/grade-9-circuits.md)包含 10 个新实验、两种电表的内部结构与读数练习，还有比热容、冷热水扩散和手摇发电机的补充演示。

- [电位器、静电、内燃机与分子热运动等 12 个实验](docs/extensions/README.md)提供课堂操作、实机截图、测量记录与模型适用范围。
- [磁场、右手握持、焦耳定律和欧姆定律](docs/electricity/README.md)提供七个实验的课堂步骤、实物截图、数据表和拟合图。
- [电动机、扬声器、感应电流、交流发电机和动圈式麦克风](docs/electromagnetism/README.md)包含声画同步、手动操作和方向验证。

38 个实验沿用同一套 WebGL 2 课堂渲染管线，按实验加载代码和器材。参阅[首批四台仪器的器材复用与 28 组同机位对照](docs/instruments/README.md)和[渲染性能与新实验接入方法](docs/classroom/README.md)。

直流电铃默认使用流畅模式，目标为 60 FPS。在底栏「显示设置 → 画质」中可查看实际帧率和渲染分辨率，或切回高画质模式。其他实验维持原有节奏。参阅[电铃实测方法](docs/classroom/bell60.md)。

## 核心亮点

- **联动演示**。每台实验的物理状态同时驱动机械运动、方向箭头、原理图和阶段字幕。可对照观察电动机的两个半环和发电机的两个完整滑环。
- **器材复用**。共用电池、接线柱、导线和底板等资产，通过 Sculta、Blender Cycles 和 glTF Transform 制作轻量模型。按需渲染配合动态分辨率控制，画面静止后停止提交帧。
- **课堂操作**。切换实物和 3D 原理，打开原理图或设置典型故障。空格播放或暂停，`S` 单步，`R` 复位，`P` 切换课堂演示，数字键选择对应的预设视角。

---

## Cloudflare Workers 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/frayscc/interactivelab)

上方按钮供其他学校基于公开仓库建立副本。维护者可按[配置说明](docs/cloudflare-workers.md)设置两个 GitHub Secrets，然后在 **Actions → Deploy to Cloudflare Workers → Run workflow** 手动发布 `main`。本地运行 `npm run check:workers` 只做预演和资源校验。原有 Docker 自动发布仍独立运行。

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
npm test                                     # 物理、方向和渲染节奏回归
npm run assets:check                         # 模型、器材复用和导线间隙校验
npm run build                                # TypeScript 类型检查 + Vite 生产打包
npm run assets:all -- --exp electric-bell    # 重建指定实验 3D 资产：Sculta -> Blender -> Meshopt+WebP GLB
```

## 规范与文档

- **开发与验收总规范（人 & AI 必读）**：[AGENTS.md](AGENTS.md)
- 多实验平台架构与路线图：[docs/multi-experiment-roadmap.md](docs/multi-experiment-roadmap.md)
- 科学准确性与验收报告：[docs/v4-verification-report.md](docs/v4-verification-report.md)
- 三维资产生产管线规范：[docs/asset-pipeline.md](docs/asset-pipeline.md)
- UI/UX 设计规范：[docs/design-spec.md](docs/design-spec.md)
