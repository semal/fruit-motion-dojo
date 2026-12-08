# 体感切水果 · 经典木板道场 (Fruit Motion Dojo)

基于 **Web 前端 + 普通电脑摄像头 + MediaPipe HandLandmarker (CDN)** 打造的零外设体感切水果产品（v1.0.0）。

## 核心特性

- **生产级摄像头识别优化**：
  - 与 `object-fit: cover` 镜像画面**像素级对齐**（修复 4:3 摄像头在宽屏上的偏移），并提供「精准贴手 / 省力宽域 1.24×」两种映射。
  - **95ms 运动模糊惯性预测补帧**：高速挥手丢帧时自动平滑桥接，刀光不断裂。
  - **逐指弯曲度 + 迟滞握拳判定**：准确区分出刀与握拳护盾。
  - **环境光线与距离自检**：实时提示光线偏暗或手部偏远，并内置可选 **21 点骨骼叠加层** 与 **FPS/推理延迟诊断面板**。
- **丰富体感玩法**：
  - **✊ 握拳弹反护盾**：握紧拳头弹出金色道场护盾，将炸弹安全弹飞并获 `+2` 分。
  - **⚔️ 双刀合斩 / 十字暴击**：双手刀光交叉或同步命中触发 `+5` 分剑气暴击。
  - **💥 狂暴石榴连斩**：进入 1.65 秒极慢动作，疯狂连挥叠加高额爆裂分。
  - **❄️ 冰霜香蕉 & ⭐ 黄金杨桃**：慢动作子弹时间 + 零炸弹双倍水果喷泉。
- **三模式 + 成长系统**：经典 3 命 / 60 秒街机 / 90 秒禅意，支持 4 款刀光皮肤、8 项道场成就、S/A/B/C 评级、自动暂停与鼠标/触控兜底。

## 开发与验证命令

```bash
cd fruit-motion-game
npm install
npm run dev              # 本地开发调试 (http://localhost:5173)
npm test                 # Vitest 单元测试（识别几何 / 滤波 / 存储 / 生成器 / 刀光）
npm run test:e2e         # Playwright E2E（主菜单 / 三模式 / 暂停 / 设置持久化 / 摄像头降级）
npm run test:all         # 单元测试 + E2E 全量回归
npm run typecheck        # TypeScript 严格类型检查（应用代码）
npm run typecheck:e2e    # TypeScript 类型检查（E2E 测试与配置）
npm run build            # TypeScript 严格检查 + 生产构建 (输出 dist/)

# 首次运行 E2E 前安装浏览器（CI 已自动执行）
npx playwright install chromium
```

> 详细模块架构、识别优化原理与后续发布/迭代指南见 [`docs/architecture-and-roadmap.md`](./docs/architecture-and-roadmap.md)。
> 测试策略与 P0/P1/P2 用例矩阵见 [`docs/test-plan.md`](./docs/test-plan.md)，最近一次测试与验收报告见 [`docs/test-report.md`](./docs/test-report.md)，发布回归检查清单见 [`docs/regression-checklist.md`](./docs/regression-checklist.md)。
