# 指针电表与电阻圈

- [常州教学仪器选购平台的学生直流电流表](https://jzzxmall.czedu.cn/Product/Detail/11253)列出杭州电表厂 J0407 的 0.6 A、3 A 双量程与 2.5 级精度。
- [教学用 J0408 实物介绍](https://wincom.en.made-in-china.com/product/vCGJKHzVgphf/China-Teaching-Tool-Educational-Voltmeter-J0408.html)与[河南省中学教学仪器采购技术参数](https://zfcg.henan.gov.cn/cmsweb81e27e/qingfeng/rootfiles/2024/10/17/b5de445861e64602af97d9fe0e5ed239.pdf#page=42)用于核对表头、机械调零、双量程和接线柱配色。
- [舞阳县贾湖中学实验室设备参数](https://zfcg.henan.gov.cn/cmsweb81e27e/nas/webfile2024/luohe/rootfiles/2024/07/24/a3c5ce2c1ce84157801945b5695a5516.pdf#page=43)和[教育行业标准 JY/T 0619—2019 表 1](https://jyt.guizhou.gov.cn/ywgz/jcjy/201911/W020191127370785816281.pdf#page=76)给出长方底座、两端接线柱、绕线电阻及 5 Ω、10 Ω、15 Ω 常规组合。演示另配同形 20 Ω 和 25 Ω，便于在固定电压下记录五组数据。

按上述器材类别独立设计，比例按现有实验台调整，采用斜面表盘便于投影。没有在模型中使用厂商照片、商标或下载的第三方器材。刻度由 cards.py 绘制，底板只刻实验名称。表盘的 30 格对应内圈每格 0.02 A 或 0.1 V，外圈每格 0.1 A 或 0.5 V。接线固定使用黑色公共端与中间的红色小量程端。

为便于验证控制变量，计算采用两节理想 1.5 V 电池、理想电表和等温电阻。表盘精度等级是器材外观细节，未引入随机测量误差。表针的惯性和阻尼仅影响到达稳态的过程。更换电阻会断开闸刀并把滑动变阻器调回最大阻值，贴签随之切换。电压表支路断路故障保留主回路电流。

在根目录分别运行 `npm run assets:all -- --exp current-voltage`、`npm run assets:all -- --exp current-resistance`。每套六张 Cycles 图位于对应实验的 `build/blender/renders`。物理回归用 `node scripts/test-ohm.mjs`。

在已安装 `scripts/rendering-spike` 测试依赖、Chrome 和本地预览服务的机器上，可运行以下命令。指定输出目录后会保留换接五只电阻的近照，供核对实物牌与状态栏。脚本实际点击闸刀、拖动滑片并观察电流变化。

```bash
LAB_URL=http://127.0.0.1:5197/ LAB_OUTPUT=/tmp/ohm-gesture node scripts/rendering-spike/check-ohm-drag.mjs
```
