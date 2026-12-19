# V3 真实扫描 PBR 材质与棚拍 HDRI 授权清单

本项目中用于 V3 三维资产写实升级的所有外部扫描 PBR 贴图与棚拍环境贴图均来自合法开源材质库 **Poly Haven**，全部采用 **CC0 1.0 Universal (Public Domain)** 协议，可免费用于商业与教育项目。

| 资产 ID | 类别 | 用途 | 许可证 | 来源链接 |
|---|---|---|---|---|
| `studio_small_09` | HDRI (1K .hdr) | 棚拍 HDRI 环境光（Blender Cycles 与 Three.js WebGL2 统一光源） | **CC0 1.0 Universal (Poly Haven)** | https://polyhaven.com/a/studio_small_09 |
| `american_walnut_veneer` | PBR 贴图集 (1K) | 实木核桃木底座（真实木纹漫反射、微观木孔法线与粗糙度变化） | **CC0 1.0 Universal (Poly Haven)** | https://polyhaven.com/a/american_walnut_veneer |
| `metal_plate` | PBR 贴图集 (1K) | 冷轧钢 / 软铁衔铁 / U形铁芯 / 黄铜微划痕与真实机加工粗糙度调制 | **CC0 1.0 Universal (Poly Haven)** | https://polyhaven.com/a/metal_plate |
| `metal_plate_02` | PBR 贴图集 (1K) | 拉丝黄铜铃碗 / 弹簧钢 / 接触螺钉轻微使用痕迹与局部氧化粗糙度变化 | **CC0 1.0 Universal (Poly Haven)** | https://polyhaven.com/a/metal_plate_02 |
| `rubber_tiles` | PBR 贴图集 (1K) | 橡胶底座脚垫、绝缘电木与导线外皮微观颗粒法线/粗糙度细节 | **CC0 1.0 Universal (Poly Haven)** | https://polyhaven.com/a/rubber_tiles |

所有贴图均由自动化脚本 `assets/scripts/fetch-pbr-assets.mjs` 下载并缓存于 `assets/source/pbr/`，并在 Blender Headless 中经过色彩空间校准、法线烘焙与 ORM 通道打包后导出至生产 GLB。

## 安培定则的右手

使用 MakeHuman 项目发布的 [基础网格](https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/3dobjs/base.obj)、[骨架](https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/rigs/default.mhskel)和[权重](https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/rigs/default_weights.mhw)。三个文件自身均标注 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。原始作者为 Data Collection AB、Joel Palmius 与 Jonas Hauquier。仅保留右手至腕部的四边面、关节和局部权重。握姿、运指、袖口、肤色和导出脚本由本项目制作。重建步骤和下载校验值见[右手资产说明](../assets/experiments/ampere-rule/grip/SOURCE.md)。
