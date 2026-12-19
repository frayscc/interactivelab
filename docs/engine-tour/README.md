# 四冲程汽油机 · 从整车找到一个气缸

进入「四冲程汽油机」后先停在整车。点「开始」或按空格，约 15 秒后自动进入原单缸剖面，接着用约 8 秒演示一轮吸气、压缩、做功和排气。进入剖面后循环播放四冲程。只讲工作循环时可点「直接看单缸」。

![浏览器实拍的整车、透视车身、发动机、透视机体、四缸、单缸、移开半片缸壁与点火](overview.webp)

## 教学停靠点

| 时间 | 镜头 | 课堂观察 |
| --- | --- | --- |
| 0 s | [整车](01-car.webp) | 发动机可能装在哪里？ |
| 2.5 s | [车身透视](02-hood.webp) | 两个前轮之间能看到横置发动机。 |
| 5.3 s | [发动机](03-engine.webp) | 观察机体和四根排气支管。 |
| 7.5 s | [机体透视](04-block.webp) | 找到连接活塞和曲轴的连杆。 |
| 10 s | [直列四缸](05-four.webp) | 1、4 号活塞同向，2、3 号反向。位置相同的两缸不一定处在同一冲程。 |
| 13 s | [聚焦 1 号缸](06-one.webp) | 从曲轴端面看，前半片缸壁[向外移开](transition-914.webp)。 |
| 15 s | [原单缸教具](07-section.webp) | 从上止点开始吸气。可将曲轴拖到 [355°](08-spark.webp)，观察压缩末期点火。 |

导览中可点镜头名或按 1–7 跳转并停住，按 S 前进一段。拖进度条可以倒回观察，拖动画面可暂停并旋转视角。R 在导览中回到整车，在单缸模式下复位工作循环。「整车导览」会重置曲轴和供油，回到初始全景。

## 模型和运动

- 车身和发动机均为原创教学模型，采用前置横向直列四缸布局，简化了座舱、辅助系统和配气机构。外观结构参考[丰田动力总成介绍](https://global.toyota/en/mobility/tnga/powertrain2018/engine/)。尺寸为教学设定，未引入车厂素材。
- 四缸展示曲柄连杆的几何运动。1、4 缸与 2、3 缸之间相差 180° 曲轴转角。没有针对四缸逐缸求解燃烧、点火次序或整车动力学。
- 1 号缸在两转后停在上止点。前半片缸壁沿剖面法向移动 63 mm，超过气缸套外半径 46 mm 后再侧移。移开缸壁是剖视演示动作。曲柄半径与连杆长度从 45/135 mm 按 0.4 比例对齐到原教具的 18/54 mm，再切换到原教具的气门、气流和点火演示。
- 导览模型独立加载，仅供四冲程汽油机使用。单缸教具的原始 GLB 与烘焙贴图不变。导览时隐藏底板并关闭其地面 AO，半透明零件淡出后停止投影和深度写入。若缺少导览文件则回到单缸教具。
- [导览建模源码](../../assets/experiments/four-stroke-engine/tour/)包含 218 个封闭零件、110 项间隙检查。导览 GLB 为 877,236 字节、41,806 个三角面，与单缸 GLB 合计 2,751,784 字节、76,408 个三角面。两份 glTF 校验均为 0 错误、0 警告。
- [物理回归](../../scripts/test-engine-tour.mjs)直接解码两个发布模型，在 1,441 个姿态检查曲柄销和活塞销的位置、两组活塞的相位、剖面交接、暂停、复位、重播和停靠点。覆盖 4 种刷新率和 5 档速度。

## 浏览器验证

Apple M4，Chrome 159.0.8154.58，ANGLE Metal，1920 × 1080，DPR 1。以下数据基于从整车到切入单缸时的 WebGL 提交时间，测量中不截图。使用项目默认 30 FPS 节拍。首次进入前已加载资源、检查停靠画面，数据不含首次下载，未测 Windows 教室核显。

| 实测 | 整段时长 | 平均 FPS | P95 帧间隔 | 最长帧间隔 |
| --- | ---: | ---: | ---: | ---: |
| [首次记录](initial-run.json) | 16.70 s | 26.94 | 33.4 ms | 未记录 |
| [连续复测 1](check.json) | 15.05 s | 29.90 | 33.4 ms | 83.3 ms |
| 连续复测 2 | 15.02 s | 30.00 | 33.4 ms | 33.5 ms |
| 连续复测 3 | 15.02 s | 30.00 | 33.4 ms | 33.4 ms |

首次记录的额外延迟原因尚未确定。复测新增最大帧间隔和超过 50 ms 的帧数统计。停稳后 600 ms 内新增绘制 0 帧。浏览器测试覆盖单步、暂停旋转、恢复、拖动、重播、从 3D 原理图返回导览、放大镜恢复、压缩末期点火和切换到汽柴油机对比再返回，未记录控制台错误或资源失败。[投影布局检查](projectors.json)覆盖 1366 × 768、[1280 × 720](projector.webp)、1024 × 768。

## 复现

从仓库根目录执行。使用现有项目的 Blender、Node、Playwright、Chrome 环境，录制还需要 FFmpeg。仅在修改车身参数时先执行 `python3 assets/experiments/four-stroke-engine/tour/car.py` 生成车身 CAD。

```sh
# 单独重建导览模型和四张 Cycles 验收图
node assets/experiments/four-stroke-engine/tour/build.mjs
# 如需重建整个实验，使用 npm run assets:all -- --exp four-stroke-engine
npm run assets:check
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 5197
```

另开终端。结束后查看本目录的 WebP、check.json 和模型构建目录下的视频。视频为 1600 × 900、30 帧每秒、23 秒的无声预览，逐帧驱动浏览器渲染，帧率由录制脚本指定。性能数据由单独的实时测试采集。

```sh
npm run test:engine-tour:web -- --repeat
LAB_URL=http://127.0.0.1:5197/ LAB_OUTPUT=/tmp/engine-check npm run test:extensions:web -- --quick --exp=four-stroke-engine --exp=engine-comparison
LAB_URL=http://127.0.0.1:5197/ LAB_OUTPUT=/tmp/engine-layout npm run test:extensions:web -- --projector --exp=four-stroke-engine --exp=engine-comparison
node scripts/rendering-spike/record-engine-tour.mjs
```
