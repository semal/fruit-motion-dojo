# 体感切水果 · 经典木板道场（架构与迭代路线图）

本文档说明 `fruit-motion-game` 的模块化产品架构、视觉识别调优机制以及面向持续发布迭代的扩展指南。

---

## 一、 模块分层架构

```text
src/
├── config/
│   └── gameConfig.ts        # 单一配置中心：版本号、模式参数、刀光皮肤、灵敏度/画质档位、成就定义
├── vision/
│   ├── oneEuroFilter.ts       # 1€ 自适应低延迟滤波器（静止抑抖 + 高速低拖影）
│   ├── projection.ts          # 纯函数几何层：cover 像素对齐投影、省力映射、逐指弯曲握拳算法
│   ├── workerProtocol.ts      # Web Worker 消息协议与 OffscreenCanvas + ImageBitmap 能力探测
│   ├── handWorker.ts          # 独立 ES Module Worker 离屏推理线程（MediaPipe HandLandmarker）
│   ├── adaptivePerformance.ts # 自适应性能降级状态机（>28ms 或 <22 FPS 持续 2s 自动降采样/跳帧）
│   ├── handMotion.ts          # 双手槽位近邻分配、1€ 滤波与 95ms 运动模糊惯性预测补帧
│   ├── calibration.ts         # 3 秒交互式手势校准引导状态机（出刀 -> 握拳护盾 -> 光线站位绿灯）
│   ├── handTracker.ts         # Worker/主线程双模调度、零拷贝帧传输、弱算力模拟与诊断统计
│   └── __tests__/             # 投影、滤波、自适应降级、补帧边界与校准单元测试
├── game/
│   ├── types.ts             # 全局领域模型
│   ├── storage.ts           # 版本化本地存档（Settings + PlayerProfile + 成就评估 + 段位计算）
│   ├── fruits.ts            # 10 种水果/特殊道具/炸弹矢量绘制与精确切割角度半瓣渲染
│   ├── blade.ts             # 多路刀光状态、灵敏度阈值、线段-圆碰撞、双刀交叉检测
│   ├── spawner.ts           # 难度曲线波次生成与侧向狂热喷泉
│   ├── renderer.ts          # 离屏木板纹理缓存、镜像视频融合、无接缝渐细刀光丝带、骨骼调试层
│   ├── engine.ts            # 60 FPS 主循环与状态机（menu/playing/paused/gameover）
│   └── __tests__/           # 碰撞几何与成长成就单元测试
├── audio/
│   └── soundEngine.ts       # Web Audio API 过程化音效合成（带主音量节点）
├── share/
│   ├── playUrl.ts           # 在线试玩链接解析（localhost → GitHub Pages）
│   ├── qrcode.ts            # 无依赖 QR（字节模式 / ECC M）矩阵与 Canvas 绘制
│   ├── poster.ts            # 1080×1920 战绩海报离屏渲染、下载/复制/系统分享
│   └── __tests__/           # 隐私过滤、二维码与海报导出单测
└── main.ts                  # UI 壳层、设置抽屉、战绩成就弹窗、海报分享、实时诊断面板与快捷键
```

---

## 二、 体感识别准确率优化设计

| 实际痛点 | 本项目解决方案 | 核心代码位置 |
| --- | --- | --- |
| 4:3 摄像头在 16:9 屏幕上画面裁切导致手指和刀光错位 | 渲染与追踪共用 `computeVideoCoverRect` 做像素级投影对齐 | `src/vision/projection.ts` |
| 高速挥手产生摄像头运动模糊，MediaPipe 丢 1~3 帧导致断刀 | 95ms 短时运动学速度外推补帧（阻尼衰减 `0.78`） | `src/vision/handTracker.ts` |
| 握拳时手腕倾斜导致单点距离比误判 | 4 指独立弯曲判定（指尖-腕 vs PIP-腕）+ 迟滞状态机 | `src/vision/projection.ts` |
| 双手交叉时左右手 ID 互换产生跨屏假刀光 | 帧间总距离最小化的空间近邻槽位分配 | `src/vision/handTracker.ts` |
| 坐得离电脑近，挥手摸不到画面四角 | 提供「省力宽域 1.24×」映射模式开关 | `src/vision/projection.ts` |
| 房间光线暗或离镜头太远导致漏识别 | 1.2s 定时低成本 `32×24` 亮度采样 + 手掌比例距离提示 | `src/vision/handTracker.ts` |

---

## 三、 持续迭代扩展指南

### 1. 新增刀光皮肤或成就
只需在 `src/config/gameConfig.ts` 的 `BLADE_SKINS` 或 `ACHIEVEMENTS` 中追加配置，并在 `src/game/storage.ts` 补一条解锁条件，无需修改渲染主循环。

### 2. 新增游戏模式或特殊水果
- 在 `MODE_META` 添加模式配置，在 `engine.ts` 的 `setupMenuTargets` 暴露入口。
- 在 `fruits.ts` 的 `FRUIT_SPECS` 与 `drawFruitArt` 注册新水果，在 `engine.ts` 处理特殊命中效果。

### 3. 部署发布（静态站点）
项目已配置 `base: './'` 与 PWA `manifest.webmanifest`，`npm run build` 产出的 `dist/` 可直接零配置部署到：
- **Vercel / Netlify / Cloudflare Pages**（自动启用 HTTPS，满足浏览器摄像头安全上下文要求）
- **GitHub Pages**（子路径部署同样兼容）

### 4. 后续版本规划建议
- **v1.1**（已完成）：模型离线缓存（Service Worker + Cache Storage + `npm run fetch-models` 本地自托管回退 + 真实进度条与重试），弱网与离线秒开（详见 `docs/offline-and-model-hosting.md`）。
- **v1.2**：Web Worker 离屏推理（OffscreenCanvas + `ImageBitmap`），彻底解放低配笔记本主线程。
- **v1.3**：双人同屏合作 / 分屏 PK 模式（利用已有的双槽位追踪扩展为左右半屏独立计分）。
- **v1.4**：战绩分享海报与精彩高光定格（HALL-13，离屏 1080p Canvas + 默认隐私保护；云端排行榜仍待后续）。
- **v1.5**：轻量云端排行榜与跨设备战绩同步。
