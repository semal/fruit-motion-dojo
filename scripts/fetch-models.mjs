#!/usr/bin/env node
/**
 * 构建期可选模型与 WASM 同步脚本（npm run fetch-models）
 * 将 MediaPipe HandLandmarker 模型（hand_landmarker.task）与全套 WASM 运行时
 * 同步至 public/models/，支持国内弱网、内网隔离环境与完全离线自托管部署。
 *
 * 用法：
 *   npm run fetch-models
 *   npm run fetch-models -- --force
 *   npm run fetch-models -- --out public/models --model-url https://your-mirror/hand_landmarker.task
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const MEDIAPIPE_PKG_PATH = path.join(
  PROJECT_ROOT,
  'node_modules',
  '@mediapipe',
  'tasks-vision',
  'package.json',
);
const MEDIAPIPE_WASM_SRC_DIR = path.join(
  PROJECT_ROOT,
  'node_modules',
  '@mediapipe',
  'tasks-vision',
  'wasm',
);

const DEFAULT_MODEL_URLS = [
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
];

const WASM_FILES = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
];

function parseArgs(argv) {
  const opts = {
    force: false,
    outDir: path.join(PROJECT_ROOT, 'public', 'models'),
    modelUrl: process.env.MODEL_DOWNLOAD_URL || '',
    timeoutMs: 60_000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force' || arg === '-f') {
      opts.force = true;
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outDir = path.resolve(PROJECT_ROOT, argv[++i]);
    } else if (arg === '--model-url' && argv[i + 1]) {
      opts.modelUrl = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.log(`用法: node scripts/fetch-models.mjs [--force] [--out <dir>] [--model-url <url>]`);
      process.exit(0);
    }
  }
  return opts;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function hasValidTaskHeader(buf) {
  if (buf.byteLength < 100_000) return false;
  const limit = Math.min(buf.byteLength - 4, 16);
  for (let i = 0; i <= limit; i++) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x03 && buf[i + 3] === 0x04) {
      return true;
    }
  }
  return buf[4] === 0x54 && buf[5] === 0x46 && buf[6] === 0x4c && buf[7] === 0x33;
}

async function downloadFile(urls, destPath, timeoutMs, validateFn) {
  const tmpPath = `${destPath}.tmp`;
  let lastError;

  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      console.log(`  ↓ 正在下载: ${url}`);
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const total = Number(res.headers.get('content-length') || '0');
      const chunks = [];
      let received = 0;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        let lastLog = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(Buffer.from(value));
          received += value.byteLength;
          const now = Date.now();
          if (total > 0 && (now - lastLog > 400 || received >= total)) {
            lastLog = now;
            const pct = Math.min(100, Math.round((received / total) * 100));
            process.stdout.write(`\r    进度: ${pct}% (${formatMB(received)} / ${formatMB(total)})`);
          }
        }
        if (total > 0) process.stdout.write('\n');
      } else {
        const arr = Buffer.from(await res.arrayBuffer());
        chunks.push(arr);
        received = arr.byteLength;
      }

      const fullBuf = Buffer.concat(chunks, received);
      if (validateFn && !validateFn(fullBuf)) {
        throw new Error(`文件校验失败（大小 ${received} B，头部不匹配）`);
      }

      fs.writeFileSync(tmpPath, fullBuf);
      fs.renameSync(tmpPath, destPath);
      console.log(`  ✓ 已写入 ${path.relative(PROJECT_ROOT, destPath)} (${formatMB(received)})`);
      return;
    } catch (err) {
      lastError = err;
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
      console.warn(`  ✗ 下载失败 (${url}): ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('所有下载源均失败');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pkgVersion = fs.existsSync(MEDIAPIPE_PKG_PATH)
    ? JSON.parse(fs.readFileSync(MEDIAPIPE_PKG_PATH, 'utf8')).version
    : '0.10.35';

  const wasmOutDir = path.join(opts.outDir, 'wasm');
  fs.mkdirSync(wasmOutDir, { recursive: true });

  console.log(`📦 开始同步 MediaPipe Vision v${pkgVersion} 模型与 WASM 至 ${path.relative(PROJECT_ROOT, opts.outDir)}/`);

  // 1. 同步 WASM 运行时（优先直接从本地 node_modules 复制，零网络延迟且版本严格一致）
  const wasmCdnBases = [
    `https://registry.npmmirror.com/@mediapipe/tasks-vision/${pkgVersion}/files/wasm`,
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${pkgVersion}/wasm`,
    `https://unpkg.com/@mediapipe/tasks-vision@${pkgVersion}/wasm`,
  ];

  for (const file of WASM_FILES) {
    const dest = path.join(wasmOutDir, file);
    const localSrc = path.join(MEDIAPIPE_WASM_SRC_DIR, file);
    if (!opts.force && fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
      console.log(`  • 跳过已存在: wasm/${file} (${formatMB(fs.statSync(dest).size)})`);
      continue;
    }
    if (fs.existsSync(localSrc)) {
      fs.copyFileSync(localSrc, dest);
      console.log(`  ✓ 从 node_modules 复制: wasm/${file} (${formatMB(fs.statSync(dest).size)})`);
    } else {
      await downloadFile(
        wasmCdnBases.map((base) => `${base}/${file}`),
        dest,
        opts.timeoutMs,
        (buf) => {
          if (file.endsWith('.wasm')) {
            return buf.byteLength > 1024 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;
          }
          return buf.byteLength > 1024;
        },
      );
    }
  }

  // 2. 下载 hand_landmarker.task
  const modelDest = path.join(opts.outDir, 'hand_landmarker.task');
  if (!opts.force && fs.existsSync(modelDest) && hasValidTaskHeader(fs.readFileSync(modelDest))) {
    console.log(`  • 跳过已存在: hand_landmarker.task (${formatMB(fs.statSync(modelDest).size)})`);
  } else {
    const modelUrls = opts.modelUrl ? [opts.modelUrl, ...DEFAULT_MODEL_URLS] : DEFAULT_MODEL_URLS;
    await downloadFile(modelUrls, modelDest, opts.timeoutMs, hasValidTaskHeader);
  }

  // 3. 生成清单文件 manifest.json
  const files = [];
  for (const rel of ['hand_landmarker.task', ...WASM_FILES.map((f) => `wasm/${f}`)]) {
    const full = path.join(opts.outDir, rel);
    const stat = fs.statSync(full);
    files.push({
      path: rel,
      size: stat.size,
      sha256: sha256File(full),
    });
  }

  const manifest = {
    mediapipeVisionVersion: pkgVersion,
    generatedAt: new Date().toISOString(),
    files,
  };
  const manifestPath = path.join(opts.outDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const totalSize = files.reduce((sum, f) => sum + f.size, 0);
  console.log(`\n✅ 离线自托管资源准备完成！共 ${files.length} 个文件，总计 ${formatMB(totalSize)}。`);
  console.log(`   运行 npm run build 即可将 public/models/ 一并打包进 dist/models/。`);
}

main().catch((err) => {
  console.error('\n❌ 模型同步失败:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
