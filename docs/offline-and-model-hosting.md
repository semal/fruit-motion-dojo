# 模型离线缓存、国内弱网加载优化与自托管指南

本文档说明 `fruit-motion-dojo` 的 MediaPipe 模型持久化缓存架构、多源镜像自动回退策略、`npm run fetch-models` 离线自托管部署步骤以及 PWA 离线运行机制。

---

## 一、 核心架构与秒开原理

### 1. 浏览器持久化缓存（Cache Storage）
- 首次开启摄像头体感时，`src/vision/modelLoader.ts` 会统一拉取当前运行模式所需的 3 个资源：
  - WASM 引导脚本（Worker 模式：`vision_wasm_module_internal.js`；主线程模式：`vision_wasm_internal.js` / `vision_wasm_nosimd_internal.js`）
  - WASM 二进制（约 11 MB）
  - 手势识别模型 `hand_landmarker.task`（约 7.8 MB）
- 下载过程中通过 `ReadableStreamDefaultReader` 计算真实字节进度（0% ~ 100% + MB 进度），并校验 WASM `\0asm` 魔数与 `.task` 文件头，防止 SPA 静态托管将 404 回退为 `index.html` 污染缓存。
- 校验通过后，资源以统一的逻辑键写入浏览器持久化 `Cache Storage`（`fruit-dojo-models-v1`）。
- **二次刷新启动**：再次开启体感时直接命中本地 `Cache Storage`，零网络请求，并以零拷贝 `ArrayBuffer` 转移至 `handWorker.ts` 通过 `application/wasm` Blob 流式编译初始化，可将模型初始化耗时压低至 **1.5s 以内**。

### 2. PWA 应用壳离线能力
- `vite.config.ts` 内置 `pwaSwPrecachePlugin()`，在 `npm run build` 完成后自动扫描 `dist/` 中的 HTML / JS / CSS / Web Worker / Manifest / 图标，并将精确文件列表与内容哈希注入 `dist/sw.js`。
- `public/sw.js` 采用：
  - 页面导航：**Network-First + 离线回退 `index.html`**（兼顾发版更新与断网可打开）。
  - 静态构建产物（`assets/*`、`icons/*`）：**Cache-First**。
  - 模型缓存隔离：应用发版清理旧版 `fruit-dojo-shell-*` 缓存时**不会删除** `fruit-dojo-models-v1`，避免玩家重复下载 19 MB 模型。
- 首次访问完成 SW 激活后，断网仍可完整打开应用、使用鼠标畅玩；若此前已开启过一次体感，断网状态下同样可直接开启摄像头体感。

---

## 二、 多源回退策略与开关配置

### 1. 构建期环境变量开关（`.env.local` 或 CI 环境变量）

参考仓库根目录的 `.env.example`：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_MODEL_SOURCE_MODE` | `auto` | 加载优先级模式：`auto`（本地自托管优先，缺失自动回退 CDN 镜像链）/ `cdn-first`（CDN 优先，失败回退本地）/ `local-only`（仅本地自托管，不访问外网 CDN） |
| `VITE_MODEL_BASE_URL` | `./models` | 自托管模型与 WASM 根目录，可指向相对路径 `./models` 或企业自建对象存储/CDN（如 `https://assets.example.com/mediapipe`） |
| `VITE_WASM_MIRROR_URLS` | 空 | 可选自定义 WASM 镜像列表（逗号分隔），优先级高于内置公共镜像 |
| `VITE_MODEL_MIRROR_URLS` | 空 | 可选自定义 `hand_landmarker.task` 镜像列表（逗号分隔），优先级高于 Google 官方源 |
| `VITE_MODEL_TIMEOUT_MS` | `15000` | 单源连接超时（毫秒），超时或下载停滞（10s 无新字节）时自动切换下一镜像 |

内置 WASM 镜像回退顺序（`auto` 模式下跟在本地 `./models/wasm/` 之后）：
1. `registry.npmmirror.com`（国内加速镜像）
2. `fastly.jsdelivr.net`
3. `cdn.jsdelivr.net`
4. `unpkg.com`

### 2. 运行期 UI 与 URL 参数开关
- **设置面板**：点击右下角「⚙️ 设置」→「模型加载策略与离线自托管回退」，可随时在 **自动（本地优先+镜像） / CDN 镜像优先 / 仅本地自托管** 之间切换，并查看当前持久化缓存体积、PWA 离线状态或一键 **「🗑️ 清理模型缓存」**。
- **诊断面板**：开启「📡 显示实时识别诊断面板」可查看 `模型来源` 与实际初始化耗时（例如 `本地缓存 (0.42s)`）。
- **URL 调试参数**（优先级最高，便于 QA/联调验证）：
  - `?modelSource=local-only` / `?modelSource=cdn-first` / `?modelSource=auto`
  - `?modelBase=https://your-cdn.example.com/models`
  - `?simulateModelFail=1`（强制模拟所有模型源不可用，用于验收失败提示与重试按钮）

---

## 三、 完全离线自托管部署（`npm run fetch-models`）

适用于国内弱网、内网活动展示或无外网环境：

```bash
# 1. 同步 MediaPipe WASM（直接从 node_modules 复制）与 hand_landmarker.task 至 public/models/
npm run fetch-models

# 若需强制覆盖重下或指定自定义模型镜像：
# npm run fetch-models -- --force --model-url https://your-mirror.example.com/hand_landmarker.task

# 2. （可选）强制仅本地加载，禁止任何外网 CDN 请求
VITE_MODEL_SOURCE_MODE=local-only npm run build

# 3. 本地验证离线自托管生产包
npm run preview
```

> 说明：`public/models/*` 默认已加入 `.gitignore`（保留 `.gitkeep`），避免将约 40 MB 的二进制模型与 WASM 文件误提交至 Git 仓库；`npm run build` 会自动将 `public/models/` 打包输出到 `dist/models/`。
