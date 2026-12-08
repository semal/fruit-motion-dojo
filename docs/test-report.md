# 体感切水果 · 测试与验收报告

- 报告版本：v1.0（首份完整测试报告）
- 日期：2026-12-08
- 被测版本：v1.0.0（基线提交 `e83c0d9`）
- 交付分支：`agent/agent/9d1b1c6b3736`（测试套件提交 `1c25343`）
- 测试执行人：测试专家（Multica Agent）

## 1. 结论

**有风险可放行（P0/P1 全部通过，附 1 项 P2 已知问题与 1 项流程风险）。**

- 本次新增 86 个单元测试（累计 96 个）与 26 个 Playwright E2E 用例，全部实际执行通过；覆盖三模式开局/结算闭环、暂停与切屏自动暂停、鼠标挥砍/连击/炸弹/护盾/石榴、设置持久化、战绩成就存档、摄像头权限拒绝与无设备降级、识别算法四类边界。
- 所有 E2E 用例启用全局错误夹具，运行期间**零 `pageerror`、零 `console.error`**。
- `typecheck`、`typecheck:e2e`、生产构建全部通过；生产包体与基线一致（203.11 kB，gzip 62.92 kB），测试桥未进入生产产物。
- 遗留 P2：摄像头**已就绪**时切换采样画质，若重新申请视频流失败，`setQuality` 的 Promise rejection 未被捕获，且 tracker 状态停留在 `ready` 而实际无流。属既有边界问题，不影响正常画质切换与本次验收主流程；建议下一迭代修复并补回归（详见 §4）。

## 2. 测试范围与环境

### 2.1 范围

| 维度 | 内容 |
| --- | --- |
| 功能 | 主菜单、经典/街机/禅意三模式、暂停/继续、结算/重开/返回、鼠标切割与计分、连击、炸弹、握拳护盾（规则层）、狂暴石榴、设置面板、战绩与成就、本地存档 |
| 异常 | 摄像头权限拒绝、无 `mediaDevices`、无可用设备、设置/档案 JSON 损坏、localStorage 配额异常、非法成就类型、超大幅单帧跳变 |
| 识别算法 | 95ms 丢帧桥接、高速跳变、双手交叉槽位分配、单手中断重捕获、弱光/距离诊断阈值、多分辨率投影与镜像、握拳迟滞、1€ 滤波 |
| 非功能 | 生产构建不含测试桥；E2E 无未捕获控制台错误 |

### 2.2 环境

| 项 | 值 |
| --- | --- |
| OS | macOS 25.6.0（Darwin arm64） |
| Node | v23.7.0（本地）；CI 配置 Node 20 |
| 包管理 | npm 10.9.2 |
| 单元测试 | Vitest 2.1.9，Node 环境 |
| E2E | Playwright 1.65.2 + Chromium，视口 1280×720，1 worker 串行 |
| 应用服务 | Vite 6.4.6 dev server，`http://127.0.0.1:4173` |
| 摄像头 | 全部 mock（`getUserMedia`），不依赖真实硬件与网络 |

### 2.3 测试资产

| 文件 | 说明 |
| --- | --- |
| `playwright.config.ts` | E2E 配置（web 服务器、视口、失败截图/trace/video、HTML 报告） |
| `e2e/support/game.ts` | 测试桥封装、菜单点击、逐帧鼠标挥砍、存储读取 |
| `e2e/support/fixtures.ts` | 全局未捕获错误夹具（console.error / pageerror 即失败） |
| `e2e/*.spec.ts` | 6 个 E2E 规格文件 |
| `src/**/__tests__/*.test.ts` | 7 个单元测试文件 |
| `src/game/testBridge.ts` | 仅开发模式 + `?e2e=1` 加载的测试桥（生产构建被 tree-shake） |

## 3. 执行记录

### 3.1 命令与结果

| # | 命令 | 结果 | 统计 |
| --- | --- | --- | --- |
| 1 | `npm install` | 成功 | 依赖安装完成 |
| 2 | `npm test` | **通过** | 7 个文件 / **96 tests passed** / 0 failed / 0 skipped，约 0.46s |
| 3 | `npm run test:e2e` | **通过** | 6 个文件 / **26 tests passed** / 0 failed / 0 skipped，约 40.3s |
| 4 | `npm run typecheck` | 通过 | `tsc --noEmit`，0 error |
| 5 | `npm run typecheck:e2e` | 通过 | `tsc -p tsconfig.e2e.json --noEmit`，0 error |
| 6 | `npm run build` | 通过 | `dist/assets/index-dstBTgMA.js` 203.11 kB（gzip 62.92 kB） |
| 7 | `grep -rl "__fruitDojo" dist` | 无命中 | 测试桥未进入生产产物 |

### 3.2 单元测试分布

| 文件 | 用例数 | 覆盖重点 |
| --- | --- | --- |
| `src/vision/__tests__/projection.test.ts` | 6 | 基线投影/握拳/滤波 |
| `src/vision/__tests__/projection.edge.test.ts` | 21 | 多分辨率 cover、镜像、钳制、握拳迟滞、1€ 高速跳变 |
| `src/vision/__tests__/handTracker.test.ts` | 12 | 95ms 补帧、双手交叉槽位、弱光/距离诊断 |
| `src/game/__tests__/gameplay.test.ts` | 4 | 基线碰撞/段位/成就 |
| `src/game/__tests__/storage.test.ts` | 33 | 设置/档案持久化、损坏回退、迁移、段位、成就去重 |
| `src/game/__tests__/blade.test.ts` | 12 | 速度阈值、防穿模、轨迹清理、双刀交叉、几何边界 |
| `src/game/__tests__/spawner.test.ts` | 8 | 三模式炸弹策略、难度曲线、狂热喷泉、石榴暂停刷怪 |

### 3.3 E2E 用例分布

| 文件 | 用例数 | 覆盖重点 |
| --- | --- | --- |
| `e2e/smoke.spec.ts` | 2 | 启动、主菜单、引导横幅 |
| `e2e/modes.spec.ts` | 6 | 三模式 HUD、结算闭环、暂停快捷键、弹窗暂停、切屏自动暂停、倒计时结算 |
| `e2e/gameplay.spec.ts` | 8 | 鼠标挥砍计分、连击、防穿模、炸弹、护盾、石榴、状态重置 |
| `e2e/settings.spec.ts` | 4 | 皮肤/灵敏度/映射/画质、诊断/骨骼、融合模式、静音、损坏存档 |
| `e2e/profile.spec.ts` | 3 | 战绩落盘、成就解锁/去重、加分成就、刷新持久化 |
| `e2e/camera-fallback.spec.ts` | 3 | 权限拒绝、无 mediaDevices、无设备；零异常且鼠标可玩 |

### 3.4 稳定性

- E2E 全量套件连续执行 **2 次**，均为 26/26 通过（首次 25 用例版本 25/25；加入弹窗暂停用例后 26/26）。
- 唯一一次过程性失败：炸弹用例在首轮全量运行时偶发超时。定位为**测试夹具问题**——测试投放的水果在低帧率下受重力下坠，挥砍命中窗口漂移；已在 `testBridge` 中冻结测试场景重力与刷怪后稳定复跑。**非产品缺陷**。
- 用例间无共享状态：每个 E2E 用例独立 context；单元测试的 `localStorage` 使用内存 stub 并逐例恢复。

## 4. 问题清单

### P0（阻塞）

无。

### P1（核心）

无。

### P2（边界/异常）

**P2-01 摄像头就绪时切换采样画质，重启视频流失败会产生未捕获 Promise rejection，且状态残留 `ready`**

- **复现步骤**：
  1. 摄像头已成功开启（`tracker.status === 'ready'`）。
  2. 在设置中切换采样画质（如 `balanced → hd`）。
  3. 令 `navigator.mediaDevices.getUserMedia` 拒绝（模拟权限被撤销/设备被拔出）：
     `new DOMException('Permission denied', 'NotAllowedError')`。
- **实际结果**：`HandTracker.setQuality()` 返回的 Promise reject；`tracker.status` 仍为 `'ready'`，内部 `stream` 为 `null`。`GameEngine.applySettings()` 以 `void this.tracker.setQuality(next.quality)` 调用，未捕获该 rejection，浏览器控制台会出现 `Uncaught (in promise)`；此后 `detect()` 因无流返回空手部，但状态栏仍显示体感就绪。
- **预期结果**：画质切换失败应被捕获，状态降级为 `error`（提示「体感启动失败（可继续鼠标畅玩）」）或自动回退到上一档画质；不产生未捕获异常。
- **定位**：
  - `src/vision/handTracker.ts:147-154`（`setQuality` 未 try/catch，`stopStreamOnly()` 后直接 `await startCameraStream()`）
  - `src/game/engine.ts:150`（`void this.tracker.setQuality(next.quality)`）
- **实际执行证据**：临时 Vitest 复现用例输出 `REPRO rejected= true status= ready stream= null`（已删除临时文件，避免将已知缺陷的当前行为固化为断言）。
- **修复建议**：在 `setQuality` 内捕获 `startCameraStream` 异常并 `setStatus('error', ...)`；或在 `applySettings` 中 `.catch()` 并回退 `quality`。修复后补充回归用例（`setQuality` 失败不抛出、状态为 error、无未捕获 rejection）。
- **影响评估**：仅在摄像头已就绪且重新取流失败的低概率场景触发；正常画质切换与首次开启不受影响。不阻塞本次验收。

### P3（建议/观察）

**P3-01 测试桥的维护风险（非产品缺陷）**

- E2E 依赖 `src/game/testBridge.ts` 访问引擎内部状态。桥本身不影响业务逻辑，且生产构建已验证不包含；但未来重构 `GameEngine` 私有字段时可能导致 E2E 编译/运行失败。
- 建议：重构引擎时同步更新桥的 `EngineInternals` 契约，并在 CI 中保留 `npm run test:e2e` 门禁。

**P3-02 真实摄像头链路未被自动化覆盖**

- 见 §5。属环境限制而非缺陷。

## 5. 未覆盖项与风险提示

| 未覆盖项 | 原因 | 风险 | 建议 |
| --- | --- | --- | --- |
| 真实摄像头 + MediaPipe 模型识别准确率 | CI/本地无稳定摄像头与网络模型环境 | 中：识别回归无法自动发现 | 发布前按 `docs/regression-checklist.md` 人工回归；后续可引入录制的 landmark 回放夹具 |
| Firefox / Safari | 当前仅安装 Chromium | 中：`getUserMedia`/AudioContext 差异 | 下一迭代增加 Playwright `webkit`/`firefox` 项目（模型 CDN 需网络） |
| 移动端触控与竖屏布局 | 未在真机执行 | 中：pointer/touch 兼容性 | 增加移动视口 smoke + 真机手测 |
| 音频实际输出 | 无法自动断言听感 | 低 | 人工听测音量/静音/音效 |
| 长时间 60FPS 稳定性/内存 | 未做压测 | 低-中 | 发布前 10 分钟连续游玩观察 |
| PWA/离线缓存 | 当前版本无 Service Worker | 低 | v1.1 规划中 |
| 摄像头画质切换失败路径 | 见 P2-01 | 低 | 修复后补回归 |
| 视觉美术/刀光观感 | 主观验收 | 低 | 人工走查 |

## 6. 验收对照

| 验收标准 | 结果 | 证据 |
| --- | --- | --- |
| P0/P1 核心 E2E 用例与扩展单元测试可一键运行且全部通过 | **通过** | `npm test` 96/96；`npm run test:e2e` 26/26；`npm run test:all` |
| 覆盖摄像头拒绝权限、页面失焦暂停等关键异常场景，零未捕获 console error | **通过** | `e2e/camera-fallback.spec.ts` 3 例；`e2e/modes.spec.ts` 切屏自动暂停；全局错误夹具 0 命中 |
| 产出结构化测试报告与回归检查清单 | **通过** | 本报告；`docs/test-plan.md`；`docs/regression-checklist.md` |

## 7. 复现命令

```bash
cd fruit-motion-game
npm ci
npx playwright install chromium

npm test                 # 96 个单元测试
npm run test:e2e         # 26 个 E2E 用例
npm run test:all         # 全量
npm run typecheck
npm run typecheck:e2e
npm run build
```

E2E 失败时可在 `playwright-report/index.html` 查看 HTML 报告；失败用例自动保留截图、视频与 trace（`npx playwright show-trace <trace.zip>`）。
