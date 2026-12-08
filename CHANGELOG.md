# Changelog

## Unreleased

### 战绩分享海报与精彩高光定格（HALL-13）
- **一键生成 1080×1920 道场战绩海报**：结算页新增「生成战绩海报」入口，离屏 Canvas 渲染评级印章、得分、最高连击、弹飞炸弹、新解锁成就与在线试玩链接/二维码；支持下载 PNG、复制到剪贴板与系统分享。
- **高光瞬间抓拍 + 默认隐私保护**：触发「双刀十字合斩」或「石榴 10 连斩」时自动定格；默认强制纯木板背景（不含摄像头人脸），结算预览提供显式「实景同框」开关（写入 `posterIncludeCamera` 设置）。
- **单测覆盖**：新增 `src/share/`（`playUrl` / `qrcode` / `poster`）与隐私过滤、海报导出尺寸相关 Vitest 用例。

### 道场内容扩展包（HALL-14）
- **每日道场挑战**：按本地日期生成确定性 Mulberry32 种子，同日所有玩家波次完全一致；记录当日最佳与连胜打卡天数，跨天自动刷新。
- **特色水果**：磁力菠萝（短暂吸引附近水果聚拢）与回血金桃（经典/每日/合作模式恢复 1 命）。
- **道场底板主题**：新增「樱花庭院」「竹林夜月」，与摄像头融合模式独立，设置面板可切换。
- **自适应过程化 BGM**：Web Audio 合成轻快节拍，BGM 与音效独立静音/音量；狂热喷泉与石榴连斩时自动加速升调。
- **单测**：`dailyChallenge.test.ts` 覆盖 PRNG 确定性、跨天种子差异与连胜打卡逻辑。

### 双人同屏体感模式（HALL-15）

- **分屏 60 秒 PK**：主菜单新增「双人分屏 PK」，中央竹木分界线，左半屏 P1 冷钢青锋 / 右半屏 P2 绯红烈焰，对称水果波次、独立计分与连击，60 秒结算胜负与 MVP。
- **双人合作守护**：共享 5 条生命，协同切果与弹飞炸弹；两人刀光跨界交汇触发强化「双人合璧暴击」(+12)。
- **识别层按需 4 手**：双人模式动态切换 `numHands: 4` 并按 X 半区归属 P1/P2；单人模式保持 `numHands: 2` 零额外算力。
- **单测**：新增 `src/game/__tests__/dualPlay.test.ts` 覆盖半区归属、对称波次与 PK 结算。

### 模型离线缓存、国内弱网优化与 PWA 离线畅玩（HALL-10）
- **持久化浏览器缓存（Cache Storage）**：新增 `src/vision/modelCache.ts`、`src/vision/modelConfig.ts` 与 `src/vision/modelLoader.ts`，统一缓存 MediaPipe WASM 引导脚本、WASM 二进制与 `hand_landmarker.task` 至 `fruit-dojo-models-v1`，二次刷新直接零拷贝转移至 Worker/主线程秒级初始化（< 1.5s）。
- **真实字节下载进度与多源回退**：采用 `ReadableStream` 统计真实下载百分比与 MB 进度，展示独立下载进度浮层与失败重试面板（支持重试、一键切换加载源、随时取消回退鼠标模式）；单源超时、停滞或遇到 SPA HTML 200 回退页时自动切换本地自托管 / `npmmirror` / `jsDelivr` / `unpkg` 镜像链。
- **构建期离线自托管脚本与配置**：新增 `scripts/fetch-models.mjs`（`npm run fetch-models`）同步全套 WASM 与 `hand_landmarker.task` 至 `public/models/` 并生成 SHA-256 `manifest.json`；提供 `.env.example` 与文档 `docs/offline-and-model-hosting.md` 说明环境变量与运行期开关，并在设置弹窗新增加载策略切换与一键清理缓存。
- **完善 PWA 离线能力**：新增 `public/sw.js`、`src/pwa/registerSw.ts`、矢量 PWA 图标及 `vite.config.ts` 自动预缓存注入插件，离线仍可完整打开应用、鼠标试玩或利用本地模型缓存直接体感游玩。
- **画质切换取流容错修复（P2-01）**：在 `src/vision/handTracker.ts` 的 `setQuality` 中对重新取流 `getUserMedia` 增加 `try/catch` 容错，失败时优雅降级为 `error` 状态并提示可继续鼠标畅玩，消除未捕获 Promise rejection 与状态栏失真，补充回归单测 `src/vision/__tests__/handTrackerQuality.test.ts`。

### 视觉识别进阶调优（HALL-11）
- **Web Worker 离屏推理**：新增 `src/vision/handWorker.ts` 与 `src/vision/workerProtocol.ts`，在支持 `OffscreenCanvas` + `ImageBitmap` 的 Chrome / Edge 桌面浏览器中自动将 `HandLandmarker` 移至独立 ES Module Worker 运行（零拷贝转移 `ImageBitmap`），渲染主线程稳守 60 FPS；不支持或异常时自动无感回退主线程模式。
- **自适应性能降级**：新增 `src/vision/adaptivePerformance.ts`，当连续 2 秒推理耗时 > 28ms 或视觉 FPS < 22 时自动提示并平滑降档采样分辨率（100% → 75% → 60% → 50%）与跳帧步长（1× / 1/2 / 1/3），算力恢复后支持温和回升；诊断面板新增线程模式、渲染帧率、性能档位、采样尺寸与「弱算力模拟」测试按钮。
- **3 秒交互式手势校准引导**：新增 `src/vision/calibration.ts` 及引导浮层，首次开启摄像头自动依次完成 ① 挥手划过测试靶验证出刀速度 ② 握拳 0.5 秒点亮护盾验证弹反手势 ③ 自动给出站位与光线绿灯，全程支持一键跳过（及 Esc 快捷键），并可在设置中随时重测。
- **纯函数运动补帧管线与扩展单测**：提取 `src/vision/handMotion.ts` 统一主/Worker 双模式追踪，新增 `adaptivePerformance.test.ts`、`handMotion.test.ts`、`calibration.test.ts`，覆盖自适应降档、95ms 补帧边界与 3 秒校准全流程（累计 27 项 Vitest 单测全通过）。

## v1.0.0 - 2026-12-08

### 视觉识别与手感重大升级
- **像素级坐标对齐**：新增 `src/vision/projection.ts`，使 MediaPipe 识别关键点与 Canvas `object-fit: cover` 镜像画面完全重合，彻底消除 4:3 摄像头在 16:9 宽屏上的纵向漂移。
- **运动模糊惯性预测补帧**：在 `HandTracker` 中引入 95ms 短时运动学速度外推（带阻尼衰减），高速挥手因摄像头拖影丢帧 1~3 帧时刀光不断裂。
- **逐指弯曲度握拳判定**：升级为 4 指独立弯曲检测 + 迟滞状态机 + 食指尖/远节加权锚点，抗手掌侧倾与远近距离变化。
- **环境光线与距离自检**：每 1.2s 采样环境亮度并在状态栏/诊断面板提示过暗或手部偏远；新增可选 **21 点手部骨骼调试叠加层** 与 **实时识别诊断面板（FPS / 推理耗时 / 后端 / 亮度）**。
- **个性化识别调优**：支持持久化配置挥刀灵敏度（沉稳 / 均衡 / 极速）、映射模式（精准贴手 / 省力宽域 1.24×）、摄像头采样画质（480p / 640p / 960p）。

### 产品玩法与架构完善
- **新增「狂暴石榴」多段连切机制**：切中后进入 1.65s 极慢动作悬浮，疯狂来回挥砍叠加连斩暴击，倒计时结束爆裂结算额外暴击分。
- **三模式道场**：经典 3 命模式 / 60 秒街机模式 / 90 秒零炸弹禅意模式。
- **道场成长与成就系统**：新增版本化 `localStorage` 玩家档案（`src/game/storage.ts`）、8 项道场成就、实时解锁飘窗、结算 S/A/B/C 评级印章与 `NEW BEST` 提示。
- **4 套道场刀光皮肤 & 主音量控制**：经典冷钢 / 绯红烈焰 / 翠竹青锋 / 紫电雷鸣；支持滑块调音与静音。
- **完整暂停与切屏保护**：支持右上角暂停、空格/Esc 快捷键及浏览器切换标签页自动暂停。
- **可发布工程化**：接入 Vitest 核心单元测试、PWA `manifest.webmanifest`、相对路径静态部署配置（`base: './'`）。

## v0.1.0 - 2026-12-08

- 完成首版经典木板道场体感切水果 MVP 原型（MediaPipe CDN、1€ Filter、双手刀光、握拳弹飞炸弹、冰霜香蕉、黄金杨桃、Web Audio 音效）。
