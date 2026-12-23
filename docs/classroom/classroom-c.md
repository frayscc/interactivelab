# 九年级课堂版 C

首页 `/` 展示 38 项实验。点击卡片进入，左上角「目录」返回。课程链接可直接使用 `/?exp=electric-bell`。普通课堂无需画质参数。旧版回归入口为 `/?lab=legacy&exp=electric-bell`。

底栏上方不放常驻提示。计时随操作显示。只有在视图能补充教学信息时才显示切换按钮。测量和观察记录由学生手动填写，离开实验前请导出要保留的数据。

## 渲染与排查

- 课堂版使用 C 组策略，目标为 1080p、60 FPS。目录仅加载预览图，进入实验后才初始化三维场景。场景静止时停止绘制。
- 固定机位下可以复用静态颜色和深度。转动相机、切换视图或更改布局时需更新缓存。动态光源影响静物时允许重绘，例如交流发电机带动灯泡发光。验收时应同时观察刻度、铭牌、波形和遮挡，不能只看缓存是否命中。
- 从「操作指南」进入[性能对照](performance-cd.md)，或打开 `/?lab=studio&bench=1`。此入口仍只使用电流与电压、通电线圈、直流电铃。诊断结果不代表全部实验或其他电脑的实测性能。

## 验收与 Windows 打包

运行 `npm test`、`npm run assets:check` 和 `npm run build`。用 `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` 提供生产预览，在另一个终端运行以下命令。浏览器检查需本机 Chrome。

```sh
export LAB_URL=http://127.0.0.1:4173/
node scripts/check-classroom.mjs
node scripts/check-student-notebook.mjs
node scripts/check-studio.mjs
node scripts/check-offline.mjs
node scripts/benchmark-studio.mjs adaptive
```

使用 Go 1.24+ 和 Python 3.9+，基于正常构建的 dist 运行 `python3 scripts/offline/package.py releases --classroom`。生成的 `InteractiveLab-classroom-c-win-x64.zip` 与诊断包分开存放。完整解压、保留 www 文件夹，在 Windows 10/11 x64 双击未签名的 `InteractiveLab.exe`。保持控制台运行，退出时关闭窗口。
