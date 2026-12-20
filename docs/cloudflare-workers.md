# 将 InteractiveLab 部署到 Cloudflare Workers

InteractiveLab 是纯前端应用。Workers 只托管 Vite 构建出的静态页面、脚本和三维资产，浏览器负责 WebGL 渲染。现有 [Docker 发布工作流](../.github/workflows/docker-publish.yml)、[Dockerfile](../Dockerfile)、[Compose](../docker-compose.yml) 和 [Nginx](../nginx.conf) 继续用于学校服务器。两条发布流程可以分别使用。

## 从自己的 GitHub 仓库发布

推荐给维护者使用。首次设置后，从 GitHub Actions 手动点一次即可发布当前 `main`。推送代码不会触发这条 Workers 工作流。

1. 将包含本批资产、源码、[配置](../wrangler.jsonc)、[构建检查](../scripts/prepare-workers.mjs)和[工作流](../.github/workflows/cloudflare-workers.yml)的版本合入默认分支。GitHub 只会列出默认分支上已经存在的[手动工作流](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。本项目另外限制为仅允许从 `main` 发布。
2. 在 Cloudflare 账号中确认已经启用 Workers 子域名，确认 `interactivelab` 这个 Worker 名称未被无关项目占用。需要时先修改 `wrangler.jsonc` 中的 `name`。发布到同名 Worker 会更新该服务。
3. 按 [Cloudflare 的 GitHub Actions 指南](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)创建限定目标账号的 **Edit Cloudflare Workers** API 令牌。在仓库 **Settings → Secrets and variables → Actions** 添加 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 两个 Repository secrets。凭据只供最后的发布步骤使用。不要写入仓库。
4. 在 [Actions → Deploy to Cloudflare Workers](https://github.com/frayscc/interactivelab/actions/workflows/cloudflare-workers.yml) 选择 **Run workflow → main → Run workflow**。任务会干净安装依赖、构建、启动临时本地 Workers 服务并检查文件和路由。全部通过才执行发布。使用任务输出的站点地址进行验收。

发布后可在站点打开 `/?exp=ammeter`，合闸后点「内部结构」，再试 `/exp/lamp-power` 和 `/healthz`。若需回退，在 Cloudflare 控制台选择该 Worker 的既有部署版本回滚，或在 Git 中恢复对应版本，审阅合入后重新运行工作流。

## 供其他学校复制部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/frayscc/interactivelab)

这个[官方按钮](https://developers.cloudflare.com/workers/platform/deploy-buttons/)从公开仓库创建副本，并引导使用者选择自己的账号、仓库、Worker 名称与构建选项。需要公开仓库的默认分支已经包含配置。请确认构建命令为 `npm run build`，发布命令为 `npx wrangler deploy`。复制部署的后续自动发布由该副本的 Workers Builds 设置决定。维护原仓库时建议采用上方手动工作流，避免再为同一 Worker 重复开启自动部署。

## 在本机验证或发布

建议使用 [Node 24](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)。依赖由根目录的锁文件固定，无需在构建服务安装 Blender 或重新烘焙。

```sh
npm ci
npm run check:workers
npm run preview:workers
```

检查命令包含打包、Wrangler 的 `deploy --dry-run` 与本地服务测试，不会发布。预览默认在 `http://127.0.0.1:8787/` 启动。若端口已占用，按终端输出调整地址。可另开终端，以本机 Chrome 验证原始电铃材质、安培定则手部、动圈表头和小灯泡。

```sh
LAB_URL=http://127.0.0.1:8787/ node scripts/rendering-spike/check-static-host.mjs --workers
```

若选择从本机正式发布，先用 `npx wrangler login` 登录，核对目标账号和 Worker 名称后执行 `npm run deploy:workers`。这条命令会构建并发布当前工作区，包括尚未提交的实验代码。GitHub 工作流则只读取仓库版本。

## 路由、缓存与复测范围

- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) 使用单独域名的根目录。Wrangler 构建钩子在 Vite 打包后给 `dist/` 增加 `_headers`、`_redirects` 和 `healthz`。Docker 在自己的构建阶段只执行原来的 `npm run build`。
- [短路径重定向](https://developers.cloudflare.com/workers/static-assets/redirects/)将 `/exp/ammeter` 和 `/exp/ammeter/` 指向 `/?exp=ammeter`，使相对路径从根目录解析。没有全局 SPA 回退。缺失模型、HDR 和光照二进制文件应返回 404。
- [缓存规则](https://developers.cloudflare.com/workers/static-assets/headers/)给带指纹的 `/assets/` 一年不可变缓存。入口、同名模型与环境贴图保持 ETag 复验。新版本更换同名模型时，旧浏览器缓存可以及时发现变更。
- 本批 Vite 包共 185 个文件，125,835,254 字节，约 120.01 MiB。最大文件为电铃的 `materials.bin`，5,467,170 字节，约 5.21 MiB。低于 [Workers Free 的静态文件限制](https://developers.cloudflare.com/workers/platform/limits/)所列的 20,000 个文件和单文件 25 MiB。当前资产可直接部署。页面按实验加载，不会在首屏请求完整站点。
- 已在本机检查首页、184 项资源内容、重定向、健康检查、缺失文件和 ETag 304。域名、凭据、线上构建及实际公网延迟需在首次真实发布后验证。没有向 Cloudflare 或 Docker Hub 上传文件。
