# 体感切水果 · 测试方案（Test Plan）

适用版本：v1.0.0 + HALL-11（Worker 离屏推理 / 自适应降级 / 3 秒校准） · 维护人：测试专家 · 最近更新：2026-12-09

## 1. 目标与范围

本方案用于保障「体感切水果 · 经典木板道场」在持续迭代中不出现交互、状态机、渲染入口、本地存档与识别算法回归。

**覆盖范围**

- 主菜单与三种模式（经典 3 命 / 60 秒街机 / 90 秒禅意）的开局、暂停、结算、重开与返回闭环。
- 鼠标兜底交互：挥砍判定、得分、连击、炸弹惩罚、握拳护盾（引擎规则层）。
- 设置面板：刀光皮肤、灵敏度、映射模式、采样画质、音量/静音、骨骼与诊断开关、画面融合模式。
- 本地存档：`localStorage` 设置与玩家档案、成就解锁、最高分、损坏存档回退。
- 摄像头异常降级：权限拒绝、无 `mediaDevices`、无设备；保证零未捕获异常且鼠标可玩。
- 识别算法边界：高速丢帧补帧、95ms 桥接窗口、双手交叉 ID 分配、弱光诊断阈值、多分辨率/多画幅投影、握拳迟滞、1€ 滤波。
- 纯逻辑：刀光碰撞几何、双刀交叉、波次生成、重力与难度曲线。

**不在本方案内**

- 真实摄像头 + MediaPipe 模型的识别准确率与帧率（需人工/真机回归，见 §8）。
- 音频实际听感、视觉美术效果的主观验收。
- 服务端/账号/云排行榜（当前版本无后端）。

## 2. 测试分层与准出

| 层级 | 工具 | 覆盖对象 | 命令 | 准出标准 |
| --- | --- | --- | --- | --- |
| 单元/集成（Node） | Vitest 2.1 | 纯函数、状态机、存储、生成器、HandMotionTracker 槽位/预测、HandTracker 主线程集成与光照诊断、自适应降档、校准流程 | `npm test` | 全部通过；新增/修改逻辑必须有对应用例 |
| 浏览器 E2E | Playwright 1.65（Chromium） | 真实 DOM、Canvas 指针输入、键盘、localStorage、刷新持久化、摄像头 mock | `npm run test:e2e` | P0/P1 全绿；任何 `console.error` / `pageerror` 视为失败 |
| 类型/构建 | `tsc` + Vite | 应用与 E2E 测试代码 | `npm run typecheck` / `npm run typecheck:e2e` / `npm run build` | 零类型错误，生产构建成功 |
| 人工回归 | 真机摄像头 | MediaPipe 识别链路、光线/距离提示、双手/握拳体感 | 见 `docs/regression-checklist.md` | 发布前人工勾选 |

**一键全量回归**：`npm run test:all`（Vitest + Playwright）。

## 3. 环境与测试数据

- **Node**：CI 使用 Node 20；本地开发使用 Node 23.7 验证。
- **浏览器**：Playwright 自带 Chromium，默认视口 `1280×720`，`deviceScaleFactor=1`，串行 1 worker。
- **服务**：Playwright `webServer` 自动启动 `vite --port 4173 --strictPort`；本地可用 `reuseExistingServer` 复用。
- **首次准备**：`npm ci && npx playwright install chromium`。
- **测试桥**：E2E 页面使用 `/?e2e=1`。仅在 `import.meta.env.DEV && location.search` 含 `e2e` 时动态加载 `src/game/testBridge.ts`：
  - 只读快照：状态、分数、生命、倒计时、连击、切果/弹飞数、水果坐标、菜单目标坐标、设置、档案统计。
  - 受控注入：指定模式开局、清空/投放水果、冻结重力与刷怪、模拟握拳护盾、结束对局。
  - 生产构建中该入口被 tree-shake 删除（已验证 `dist/` 不含 `__fruitDojo`），不改变线上行为。
- **数据隔离**：每个 Playwright 用例使用独立浏览器上下文，`localStorage` 互不影响；E2E 关键 key：
  - 设置：`fruit_dojo_settings_v1`
  - 档案：`fruit_dojo_profile_v1`
  - 旧版最高分迁移：`fruit_dojo_best_classic` / `fruit_dojo_best_zen`
- **摄像头 mock**：通过 `page.addInitScript` 覆写 `navigator.mediaDevices.getUserMedia`，分别构造 `NotAllowedError`、`NotFoundError` 与 `mediaDevices === undefined`。
- **HALL-11 新增测试资产**：`handMotion.test.ts`（纯补帧/槽位管线）、`adaptivePerformance.test.ts`（自适应降档、跳帧、Worker 能力检测）、`calibration.test.ts`（3 秒校准三阶段）。原 `handTracker.test.ts` 已适配新契约：主线程模式集成走 `inferenceMode='main'`，槽位与预测边界直接针对 `HandMotionTracker`，弱光/距离诊断仍走 `HandTracker`。

## 4. 优先级定义

- **P0 · 阻塞**：直接阻断核心玩法、结算或开局；失败则不允许发布。
- **P1 · 核心**：主要功能与持久化闭环；失败需修复或给出明确放行结论。
- **P2 · 边界与异常**：异常输入、极端分辨率、损坏数据、低概率边界；失败可评估风险后放行。

## 5. 用例矩阵

> 「自动化位置」中的文件均位于仓库内。E2E 用例标题包含 `P0/P1` 分组，便于 `npx playwright test -g "P0"` 筛选。

### 5.1 启动与主菜单（SMK）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| SMK-01 | P0 | dev server 启动 | 打开 `/?e2e=1` | 标题正确；Canvas 可见；状态栏为「鼠标模式」；三个模式入口齐全且坐标在视口内 | `e2e/smoke.spec.ts` |
| SMK-02 | P1 | 同上 | 点击「先用鼠标玩」 | 引导横幅隐藏；状态栏仍为鼠标模式 | `e2e/smoke.spec.ts` |
| SMK-03 | P2 | 同上 | 检查版本标签 | 显示当前 `APP_VERSION`（v1.0.0） | 人工/后续补充 |

### 5.2 三模式与结算状态机（MODE）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| MODE-01 | P0 | 主菜单 | 点击「经典模式」水果 | 进入 playing；徽标「经典模式」；生命 3 颗；无倒计时；暂停按钮可见 | `e2e/modes.spec.ts` |
| MODE-02 | P0 | 主菜单 | 点击「60秒街机」 | 进入 playing；徽标「60秒街机」；倒计时 ≤60s 且 >55s；生命条隐藏 | 同上 |
| MODE-03 | P0 | 主菜单 | 点击「90秒禅意」 | 进入 playing；徽标「90秒禅意」；倒计时 ≤90s 且 >85s；生命条隐藏 | 同上 |
| MODE-04 | P0 | 经典模式对局 | 切一颗草莓后进入结算，点「再来一局」 | 同模式重开；分数归零；生命恢复 3；HUD 同步 | 同上 |
| MODE-05 | P0 | 结算页 | 点「切换模式」 | 返回主菜单；三模式入口重新出现 | 同上 |
| MODE-06 | P1 | 街机对局 | 将剩余时间置为 0.15s | 自动进入 gameover；时间归零 | `e2e/modes.spec.ts` |
| MODE-07 | P1 | 已结算一局 | 再次开局 | 分数/切果/连击/生命全部重置 | `e2e/gameplay.spec.ts` |

### 5.3 暂停与自动暂停（PAUSE）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| PAUSE-01 | P0 | 经典对局中 | 按 `Space` 两次 | 第一次 paused、按钮变 ▶️；第二次恢复 playing | `e2e/modes.spec.ts` |
| PAUSE-02 | P0 | 经典对局中 | 按 `Esc` 两次（无弹窗） | 同上 | 同上 |
| PAUSE-03 | P0 | 经典对局中 | 点击右上角暂停按钮两次 | 同上 | 同上 |
| PAUSE-04 | P1 | 主菜单 | 按 `Space` | 状态保持 menu，不误开局/暂停 | 同上 |
| PAUSE-05 | P1 | 对局中打开设置/战绩/技巧 | 关闭弹窗后观察 | 打开弹窗自动 paused；`Esc` 仅关闭弹窗且保持 paused，避免突然恢复漏切 | 同上 |
| PAUSE-06 | P0 | 街机对局中 | 模拟 `document.hidden=true` + `visibilitychange` | 自动 paused；暂停期间倒计时不推进；恢复可见后仍暂停，需显式继续 | 同上 |

### 5.4 切割、得分、炸弹与特殊水果（PLAY）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| PLAY-01 | P0 | 经典对局 | 投放草莓于 (640,400)，鼠标横向挥砍 | 得分 +2；HUD=2；slicedCount=1；水果消失；仍 playing | `e2e/gameplay.spec.ts` |
| PLAY-02 | P0 | 街机对局 | 并排投放 3 个西瓜，一刀扫过 | 基础 3 分 + 3 连击奖励 = 6；maxCombo=3 | 同上 |
| PLAY-03 | P0 | 禅意对局 | 鼠标按下后单帧跳跃 1120px（>屏宽 48%） | 触发防穿模重置，不误切远处水果；得分 0 | 同上 |
| PLAY-04 | P1 | 经典对局 | 投放炸弹并挥砍 | 立即 gameover；不扣生命；slicedCount=0 | 同上 |
| PLAY-05 | P1 | 街机对局，先置 10 分 | 投放炸弹并挥砍 | 扣 5 分至 5；不结束对局 | 同上 |
| PLAY-06 | P1 | 经典对局 | 炸弹旁模拟握拳护盾 | 弹飞炸弹；+2 分；deflectedCount=1；对局继续 | 同上 |
| PLAY-07 | P1 | 禅意对局 | 石榴悬浮后连续挥砍 3 刀，等待 1.65s | 连斩数 ≥3；爆裂后 slicedCount=1；额外按连斩数加分（总分 ≥9） | 同上 |
| PLAY-08 | P2 | 任意模式 | 长按鼠标但不移动 | 不产生刀光、不得分 | 单元 `BladeManager` 覆盖 |

> 说明：PLAY-06 通过测试桥直接调用引擎的握拳护盾判定，验证「规则与计分」；真实手势→护盾链路属于人工回归项（§8）。

### 5.5 设置与持久化（SET）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| SET-01 | P0 | 主菜单 | 依次切换灵敏度=极速、映射=省力宽域、画质=高清、皮肤=紫电；刷新页面 | `localStorage` 字段正确；刷新后分段控件保持选中；引擎快照同步 | `e2e/settings.spec.ts` |
| SET-02 | P0 | 同上 | 勾选骨骼与诊断面板；刷新 | 两项持久化为 true；诊断面板刷新后可见 | 同上 |
| SET-03 | P1 | 主菜单 | 连点画面融合按钮 4 次并刷新 | 混合→木板→实景→混合循环；刷新后保留最后一次 | 同上 |
| SET-04 | P1 | 设置面板 | 静音，再把音量拉到 0；刷新 | `muted=true`；标签「已静音」；刷新后仍静音 | 同上 |
| SET-05 | P2 | 预置损坏设置 JSON | 加载页面 | 回退默认设置；无未捕获异常；控件显示默认选中 | 同上 |
| SET-06 | P2 | 预置损坏档案 JSON / 非法成就类型 | 加载页面 | 回退默认档案；成就不显示；不崩溃 | 单元 `storage.test.ts` |
| SET-07 | P2 | 旧版最高分 key | 首次加载 | 旧 classic/zen 分数迁移到新档案 | 单元 `storage.test.ts` |

### 5.6 战绩、成就与存档（PROF）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| PROF-01 | P0 | 新档案 | 经典局切一颗草莓后结算 | 档案 `totalGames=1`、`totalSliced=1`、`bestScores.classic=2`、解锁 `first_blood`；飘窗出现；战绩弹窗 1/8 | `e2e/profile.spec.ts` |
| PROF-02 | P0 | 已解锁 `first_blood` | 刷新页面 | 最高分 HUD=2；战绩仍 1/8；档案仍在 | 同上 |
| PROF-03 | P1 | 已解锁 `first_blood` | 再完成一局并结算 | 同成就不得重复解锁；`totalGames/totalSliced` 累加；无重复飘窗 | 同上 |
| PROF-04 | P1 | 街机对局 | 置分数 86 后结算 | 解锁 `score_80`；街机最高分 86；战绩 2/8 | 同上 |
| PROF-05 | P2 | 边界分数 | 80/79/45/44/20/19 等 | 段位 S/A/B/C 边界严格符合配置 | 单元 `storage.test.ts` |

### 5.7 摄像头异常降级（CAM）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| CAM-01 | P0 | mock `getUserMedia` 拒绝 `NotAllowedError` | 点击「开启摄像头体感」 | 状态文案「摄像头权限被拒绝，已保持鼠标模式」；按钮变「重试体感」；零未捕获异常；随后鼠标切果得分正常 | `e2e/camera-fallback.spec.ts` |
| CAM-02 | P1 | mock `navigator.mediaDevices=undefined` | 点击开启摄像头 | 提示浏览器不支持摄像头；不崩溃；仍停留主菜单 | 同上 |
| CAM-03 | P2 | mock `NotFoundError` | 点击开启摄像头 | 通用错误兜底「体感启动失败（可继续鼠标畅玩）」；仍可鼠标玩 | 同上 |
| CAM-04 | P2 | 摄像头已就绪，切换采样画质时 `getUserMedia` 失败 | 切换画质 | **已知问题**：`setQuality` 拒绝未被捕获，status 仍为 ready、stream 为空；详见测试报告问题清单 P2 | 暂未自动化（待修复后补回归） |
| CAM-05 | P0 | 真实摄像头 + 网络可用 | 开启摄像头，挥手/握拳 | MediaPipe 加载成功；状态栏显示 Worker 离屏/主线程模式；3 秒校准可完成或跳过；刀光跟手；握拳弹飞炸弹；无控制台错误 | 人工回归 |
| CAM-06 | P1 | 真实摄像头 + 弱算力/勾选「弱算力模拟」 | 观察自适应降级与诊断面板 | 连续高负载 2s 后降档提示；档位/跳帧/采样尺寸与诊断面板同步；恢复后温和回升 | 人工回归（控制器单测见 VIS-18） |

### 5.8 识别算法边界（VIS，Vitest）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| VIS-01 | P0 | HandTracker 主线程模式（`inferenceMode='main'`），手高速移动 | 连续两帧检测后丢 1 帧（16ms） | 输出 predicted=true 的补帧，方向与速度一致；诊断 predictedHands=1 | `src/vision/__tests__/handTracker.test.ts` |
| VIS-02 | P0 | `HandMotionTracker`，同灵敏度配置 | 丢帧 95ms / 96ms | 95ms 仍补帧；96ms 停止补帧 | 同上 |
| VIS-03 | P1 | 手掌静止 | 丢帧 | 不补帧（速度阈值 260px/s 未达到） | 同上 |
| VIS-04 | P1 | tracker 状态 idle | 调用 detect | 返回空数组 | 同上 |
| VIS-05 | P0 | 双手相向移动，检测数组顺序互换 | 两帧检测 | hand-0/hand-1 跟随空间近邻，不因数组顺序跳变 | 同上 |
| VIS-06 | P2 | 双手单帧完全交叉 | 两帧检测 | 输出仍为两个唯一 ID 的一一映射（不复制、不丢失） | 同上 |
| VIS-07 | P1 | 单手中断 | 450ms 内 / 超时 | 吸附最近活跃槽位 / 回落到 hand-0 | 同上 |
| VIS-08 | P0 | 亮度采样画布可控 | 30/60/150/240 灰度 | 依次判定 dark / dim / good / overexposed；luma 数值取整正确 | 同上 |
| VIS-09 | P1 | 手掌比例可控 | 极小/极大 palmScale | too_far / too_close；无手时 none | 同上 |
| VIS-18 | P1 | `AdaptivePerformanceController` | 连续 2s 推理 >28ms / FPS<22；短尖峰；持续重载；恢复 8s | 平滑降档至 ultra_safe 不越界；短尖峰不降档；跳帧节奏 1×/1/2/1/3 精确；健康后回升；采样尺寸偶数且有下限 | `src/vision/__tests__/adaptivePerformance.test.ts` |
| VIS-19 | P1 | 3 秒校准引导 | 完成挥手→握拳 0.5s→环境绿灯；弱光场景；任意阶段跳过 | 三阶段顺序推进并完成；弱光不卡死用户；一键跳过立即结束 | `src/vision/__tests__/calibration.test.ts` |
| VIS-20 | P1 | Worker 能力检测 | 分别缺失 Worker / OffscreenCanvas / createImageBitmap | 仅三者齐备时返回 true，否则安全回退主线程 | `src/vision/__tests__/adaptivePerformance.test.ts` |
| VIS-21 | P2 | 主线程模式接线 | fake `HandLandmarker` 返回关键点 | `detect()` 正确委托 `HandMotionTracker` 并返回补帧结果 | `src/vision/__tests__/handTracker.test.ts` |
| VIS-10 | P0 | 多种视频/视口比例 | 计算 cover 矩形 | 16:9、4:3、竖屏、超宽、方形均与 `object-fit: cover` 一致（含负偏移） | `src/vision/__tests__/projection.edge.test.ts` |
| VIS-11 | P1 | 多分辨率组合 | 映射中心点与镜像 | 中心始终映射视口中心；x(p)+x(1-p)=视口宽 | 同上 |
| VIS-12 | P1 | 4:3 视频 + 16:9 视口 | 映射 y=0/0.125/0.875/1 | 有效范围 0.125~0.875；越界钳制 0/720 | 同上 |
| VIS-13 | P1 | 省力宽域模式 | 与 exact 对比、四角输入 | 偏移按 1.24× 放大且不越界 | 同上 |
| VIS-14 | P1 | 3/2/1 指弯曲 | 传入上一手势 | 3 指→fist；2 指在 fist 下保持（迟滞）；1 指→blade | 同上 |
| VIS-15 | P2 | 开掌/握拳 | 检查锚点 | 握拳取中指近节；刃模式取食指尖 78% + 远节 22% | 同上 |
| VIS-16 | P1 | 1€ 滤波器 | 静止抖动、单帧 800px 跳变、reset、相同时间戳 | 抖动 <2.5px；跳变快速跟随且不超调；reset 直通；无 NaN | 同上 |
| VIS-17 | P2 | Point2DFilter | 双向滤波 / reset | x/y 独立、值域正确、reset 直通 | 同上 |

### 5.9 碰撞、生成器与存档（DATA，Vitest）

| ID | 优先级 | 前置条件 | 操作步骤 | 预期结果 | 自动化位置 |
| --- | --- | --- | --- | --- | --- |
| DATA-01 | P0 | 线段-圆 | 穿过/相切/偏离/退化点 | 穿越不隧穿；相切命中；40.001px 不命中；点退化按点距判定 | `src/game/__tests__/blade.test.ts` |
| DATA-02 | P1 | 线段-线段 | 交叉/端点/平行/共线 | 交点精确；平行与共线返回 null | 同上 |
| DATA-03 | P0 | BladeManager | 手部 310 阈值 / 鼠标 220 阈值 | 低于阈值无效；鼠标在 244px/s 可出刀、手部不可 | 同上 |
| DATA-04 | P1 | BladeManager | 单帧 >48% 屏宽、>155ms 空洞、长时间 prune | 重置轨迹；陈旧点清理；闲置轨道删除；轨迹点 ≤28 | 同上 |
| DATA-05 | P0 | 双手刀光 | 交叉/平行/超时/低速 | 交叉返回交点；其余不误报 | 同上 |
| DATA-06 | P0 | WaveSpawner | 禅意模拟 120s | 绝不生成炸弹；持续生成水果 | `src/game/__tests__/spawner.test.ts` |
| DATA-07 | P0 | WaveSpawner | 经典/街机 12s | 3.5s 保护期后出现炸弹 | 同上 |
| DATA-08 | P1 | WaveSpawner | 开局 vs 80s 难度 | 后期单波数量显著增加且 ≤6 | 同上 |
| DATA-09 | P1 | 底部抛射 | 检查出生点/速度 | y>720、vy<0、x 在屏内 | 同上 |
| DATA-10 | P1 | 石榴悬浮 | 更新生成器 | 暂停刷怪，返回空 | 同上 |
| DATA-11 | P1 | 狂热喷泉 | 左右两侧 | 从屏外喷入、无炸弹、vy<0 | 同上 |
| DATA-12 | P2 | 重力/reset | 不同高度 | ≥760；720→828；reset 恢复冷却 0.7/7.5 | 同上 |
| DATA-13 | P0 | 设置存储 | 默认/往返/部分/损坏/配额异常 | 合并默认值；损坏回退；写入异常不抛出 | `src/game/__tests__/storage.test.ts` |
| DATA-14 | P0 | 档案存储 | 默认/损坏/缺字段/迁移/往返 | 结构完整；非法成就类型回退数组；迁移正确 | 同上 |
| DATA-15 | P0 | 段位 | 各模式阈值上下界 | S/A/B/C 严格按配置 | 同上 |
| DATA-16 | P0 | 成就 | 首局/低分/重复达标/累计类 | 只解锁一次；累计统计正确；`parry_master`/`century_slice` 跨局触发 | 同上 |

## 6. 测试隔离与可重复性约定

1. E2E 不使用固定 `sleep` 等待业务状态，统一用 `waitForFunction` / `expect.poll` 等待快照或 DOM 状态；`swipeHorizontal` 的逐帧等待用于**输入节奏**而非等待结果。
2. 测试桥在 `startGame` 后冻结刷怪与重力，投放水果固定坐标，避免 CI 低帧率下位置漂移导致偶发失败。
3. 每个用例独立浏览器上下文；设置/档案测试显式断言 `localStorage` 内容。
4. 摄像头相关用例全部 mock，不依赖真实硬件/网络；真实链路留给人工回归。
5. 任一用例出现 `pageerror` 或 `console.error` 即失败（`e2e/support/fixtures.ts` 自动夹具）。

## 7. 准入 / 准出标准

**准入**

- 依赖安装完成，Chromium 可用；`npm test` 基线通过。
- 被测分支可 `npm run build`。

**准出（发布门禁）**

- `npm test`：0 failed，0 skipped（新增用例必须真实执行）。
- `npm run test:e2e`：P0/P1 全绿，0 console error / pageerror。
- `npm run typecheck` / `typecheck:e2e` / `npm run build` 通过。
- 人工回归清单（`docs/regression-checklist.md`）中发布前必测项全部勾选。
- 已知 P2 问题有明确放行结论与回归计划。

## 8. 未覆盖项与人工验证

- **真实摄像头识别链路**：MediaPipe 模型 CDN 加载、GPU/CPU delegate、Web Worker 离屏推理成功路径与运行时回退、实际挥砍手感、弱光/远距离提示、21 点骨骼叠加层视觉效果。
- **3 秒校准真机交互**：引导浮层动画、挥手/握拳实际识别、Esc 跳过、设置中重测与 `calibrationCompleted` 持久化。
- **自适应降级真机表现**：弱算力模拟下的实际帧率/清晰度变化与恢复回升。
- **跨浏览器**：Firefox / Safari（`getUserMedia`、AudioContext、Canvas 行为差异）；当前仅 Chromium。
- **移动端触控**：Canvas pointer 事件在 iOS Safari 的兼容性、竖屏布局。
- **音频**：实际音量/音色/静音行为（无自动化听觉断言）。
- **性能**：长时间 60FPS 稳定性、低配设备掉帧、内存/GPU 占用。
- **PWA/离线**：manifest、Service Worker（v1.1 规划中）。
- **摄像头画质切换失败路径**：见 CAM-04 已知问题，修复后补回归。

## 9. 维护约定

- 新增业务逻辑：在 `src/**/__tests__/` 增加单元用例；优先覆盖边界与异常。
- 新增 UI/交互：在 `e2e/` 增加对应用例，标题带 `P0/P1/P2` 分组与模块前缀。
- 修改测试桥：必须保持「仅开发模式 + `?e2e=1`」加载；新增能力需在本文档 §3 登记。
- 每次发布：按 `docs/regression-checklist.md` 执行并更新 `docs/test-report.md`。
