export const MEDIAPIPE_VISION_VERSION = '0.10.35';
export const MODEL_CACHE_NAME = 'fruit-dojo-models-v1';
export const MODEL_ASSET_FILENAME = 'hand_landmarker.task';

export type ModelSourceMode = 'auto' | 'local-only' | 'cdn-first';
export type WasmVariant = 'module' | 'simd' | 'nosimd';
export type VisionAssetKind = 'wasm-loader' | 'wasm-binary' | 'model';

export interface AssetSourceCandidate {
  id: string;
  label: string;
  url: string;
  timeoutMs: number;
  isLocal: boolean;
}

export interface ModelLoaderConfig {
  sourceMode: ModelSourceMode;
  localBaseUrl: string;
  wasmMirrors: string[];
  modelMirrors: string[];
  cdnTimeoutMs: number;
  localTimeoutMs: number;
  stallTimeoutMs: number;
  /** 仅用于测试/演示失败重试界面（?simulateModelFail=1） */
  simulateFailure?: boolean;
}

export interface VisionAssetDescriptor {
  kind: VisionAssetKind;
  assetKey: string;
  fileName: string;
  label: string;
  mimeType: string;
  estimatedBytes: number;
}

export const DEFAULT_LOCAL_MODEL_BASE_URL = './models';
export const DEFAULT_CDN_TIMEOUT_MS = 15_000;
export const DEFAULT_LOCAL_TIMEOUT_MS = 6_000;
export const DEFAULT_STALL_TIMEOUT_MS = 10_000;

export const DEFAULT_WASM_MIRRORS: ReadonlyArray<{ id: string; label: string; baseUrl: string }> = [
  {
    id: 'npmmirror',
    label: 'npmmirror 国内镜像',
    baseUrl: `https://registry.npmmirror.com/@mediapipe/tasks-vision/${MEDIAPIPE_VISION_VERSION}/files/wasm`,
  },
  {
    id: 'jsdelivr-fastly',
    label: 'jsDelivr Fastly 镜像',
    baseUrl: `https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm`,
  },
  {
    id: 'jsdelivr',
    label: 'jsDelivr CDN',
    baseUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm`,
  },
  {
    id: 'unpkg',
    label: 'unpkg CDN',
    baseUrl: `https://unpkg.com/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm`,
  },
];

export const DEFAULT_MODEL_MIRRORS: ReadonlyArray<{ id: string; label: string; url: string }> = [
  {
    id: 'googleapis',
    label: 'Google MediaPipe 官方源',
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  },
];

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function parseCsvEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function normalizeSourceMode(raw: string | undefined | null): ModelSourceMode {
  if (raw === 'local-only' || raw === 'local') return 'local-only';
  if (raw === 'cdn-first' || raw === 'cdn') return 'cdn-first';
  return 'auto';
}

export function getVariantAssetDescriptors(variant: WasmVariant): VisionAssetDescriptor[] {
  const baseName =
    variant === 'module'
      ? 'vision_wasm_module_internal'
      : variant === 'nosimd'
        ? 'vision_wasm_nosimd_internal'
        : 'vision_wasm_internal';

  return [
    {
      kind: 'wasm-loader',
      assetKey: `v${MEDIAPIPE_VISION_VERSION}/${baseName}.js`,
      fileName: `${baseName}.js`,
      label: 'WASM 引导脚本',
      mimeType: 'text/javascript',
      estimatedBytes: 325_000,
    },
    {
      kind: 'wasm-binary',
      assetKey: `v${MEDIAPIPE_VISION_VERSION}/${baseName}.wasm`,
      fileName: `${baseName}.wasm`,
      label: 'MediaPipe WASM 运行时',
      mimeType: 'application/wasm',
      estimatedBytes: variant === 'nosimd' ? 10_600_000 : 11_400_000,
    },
    {
      kind: 'model',
      assetKey: `v${MEDIAPIPE_VISION_VERSION}/${MODEL_ASSET_FILENAME}`,
      fileName: MODEL_ASSET_FILENAME,
      label: '手势识别模型 (hand_landmarker.task)',
      mimeType: 'application/octet-stream',
      estimatedBytes: 7_820_000,
    },
  ];
}

export interface ResolveConfigEnv {
  VITE_MODEL_SOURCE_MODE?: string;
  VITE_MODEL_BASE_URL?: string;
  VITE_WASM_MIRROR_URLS?: string;
  VITE_MODEL_MIRROR_URLS?: string;
  VITE_MODEL_TIMEOUT_MS?: string;
}

/**
 * 合并构建期环境变量、运行时用户设置与 URL 调试参数，生成模型加载配置。
 * 优先级：URL 参数 > 用户运行期设置（非默认时） > 构建期 env > 默认值
 */
export function resolveModelLoaderConfig(options?: {
  env?: ResolveConfigEnv;
  userSourceMode?: ModelSourceMode;
  search?: string;
}): ModelLoaderConfig {
  const metaEnv =
    options?.env ??
    ((import.meta as unknown as { env?: ResolveConfigEnv }).env ?? {});
  const search =
    options?.search ??
    (typeof window !== 'undefined' && window.location ? window.location.search : '');
  const params = new URLSearchParams(search);

  const envMode = metaEnv.VITE_MODEL_SOURCE_MODE
    ? normalizeSourceMode(metaEnv.VITE_MODEL_SOURCE_MODE)
    : undefined;
  const queryModeRaw = params.get('modelSource');
  const queryMode = queryModeRaw ? normalizeSourceMode(queryModeRaw) : undefined;

  const sourceMode: ModelSourceMode =
    queryMode ??
    (options?.userSourceMode && options.userSourceMode !== 'auto'
      ? options.userSourceMode
      : envMode ?? options?.userSourceMode ?? 'auto');

  const queryBase = params.get('modelBase')?.trim();
  const localBaseUrl = trimTrailingSlash(
    queryBase || metaEnv.VITE_MODEL_BASE_URL?.trim() || DEFAULT_LOCAL_MODEL_BASE_URL,
  );

  const parsedTimeout = Number(metaEnv.VITE_MODEL_TIMEOUT_MS);
  const cdnTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 2000
      ? Math.round(parsedTimeout)
      : DEFAULT_CDN_TIMEOUT_MS;

  return {
    sourceMode,
    localBaseUrl,
    wasmMirrors: parseCsvEnv(metaEnv.VITE_WASM_MIRROR_URLS),
    modelMirrors: parseCsvEnv(metaEnv.VITE_MODEL_MIRROR_URLS),
    cdnTimeoutMs,
    localTimeoutMs: Math.min(DEFAULT_LOCAL_TIMEOUT_MS, cdnTimeoutMs),
    stallTimeoutMs: DEFAULT_STALL_TIMEOUT_MS,
    simulateFailure: params.get('simulateModelFail') === '1',
  };
}

function buildUrlLabel(url: string, fallback: string): string {
  try {
    const host = new URL(url, 'https://local.invalid').hostname;
    if (host && host !== 'local.invalid') return `${fallback} (${host})`;
  } catch {
    // ignore URL parse error
  }
  return fallback;
}

/**
 * 为单个资源生成按优先级排列的候选下载源列表（支持本地自托管优先、仅本地、CDN 优先）。
 */
export function resolveAssetCandidates(
  descriptor: VisionAssetDescriptor,
  config: ModelLoaderConfig,
): AssetSourceCandidate[] {
  const base = trimTrailingSlash(config.localBaseUrl || DEFAULT_LOCAL_MODEL_BASE_URL);
  const localCandidate: AssetSourceCandidate =
    descriptor.kind === 'model'
      ? {
          id: 'local',
          label: '本地自托管',
          url: `${base}/${descriptor.fileName}`,
          timeoutMs: config.localTimeoutMs,
          isLocal: true,
        }
      : {
          id: 'local',
          label: '本地自托管',
          url: `${base}/wasm/${descriptor.fileName}`,
          timeoutMs: config.localTimeoutMs,
          isLocal: true,
        };

  if (config.sourceMode === 'local-only') {
    return [localCandidate];
  }

  const remoteCandidates: AssetSourceCandidate[] = [];
  if (descriptor.kind === 'model') {
    config.modelMirrors.forEach((rawUrl, index) => {
      const normalized = rawUrl.endsWith('.task')
        ? rawUrl
        : `${trimTrailingSlash(rawUrl)}/${descriptor.fileName}`;
      remoteCandidates.push({
        id: `custom-model-${index}`,
        label: buildUrlLabel(normalized, `自定义模型源 #${index + 1}`),
        url: normalized,
        timeoutMs: config.cdnTimeoutMs,
        isLocal: false,
      });
    });

    for (const mirror of DEFAULT_MODEL_MIRRORS) {
      remoteCandidates.push({
        id: mirror.id,
        label: mirror.label,
        url: mirror.url,
        timeoutMs: config.cdnTimeoutMs,
        isLocal: false,
      });
    }
  } else {
    config.wasmMirrors.forEach((rawBase, index) => {
      const url = `${trimTrailingSlash(rawBase)}/${descriptor.fileName}`;
      remoteCandidates.push({
        id: `custom-wasm-${index}`,
        label: buildUrlLabel(url, `自定义 WASM 源 #${index + 1}`),
        url,
        timeoutMs: config.cdnTimeoutMs,
        isLocal: false,
      });
    });

    for (const mirror of DEFAULT_WASM_MIRRORS) {
      remoteCandidates.push({
        id: mirror.id,
        label: mirror.label,
        url: `${trimTrailingSlash(mirror.baseUrl)}/${descriptor.fileName}`,
        timeoutMs: config.cdnTimeoutMs,
        isLocal: false,
      });
    }
  }

  if (config.sourceMode === 'cdn-first') {
    return [...remoteCandidates, localCandidate];
  }

  // 'auto' 默认：优先探测本地自托管（若未部署则在毫秒级 404/HTML 校验后无缝回退 CDN 镜像链）
  return [localCandidate, ...remoteCandidates];
}

export interface PayloadValidationOptions {
  minModelBytes?: number;
  minWasmBytes?: number;
  minJsBytes?: number;
}

function startsWithHtmlTag(bytes: Uint8Array): boolean {
  let i = 0;
  while (i < bytes.length && i < 32 && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0xef || bytes[i] === 0xbb || bytes[i] === 0xbf)) {
    i++;
  }
  if (i >= bytes.length || bytes[i] !== 0x3c) return false; // '<'
  const snippet = String.fromCharCode(...bytes.slice(i, Math.min(bytes.length, i + 16))).toLowerCase();
  return snippet.startsWith('<!doctype') || snippet.startsWith('<html') || snippet.startsWith('<head') || snippet.startsWith('<!--');
}

function hasZipSignature(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 16);
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      return true;
    }
  }
  return false;
}

function hasTfliteSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return bytes[4] === 0x54 && bytes[5] === 0x46 && bytes[6] === 0x4c && bytes[7] === 0x33; // 'TFL3'
}

/**
 * 校验下载到的模型与 WASM 二进制内容合法性，防止 Vite / SPA 静态托管把 404 回退成 index.html 污染缓存。
 */
export function validateAssetPayload(
  kind: VisionAssetKind,
  buffer: ArrayBuffer,
  contentType?: string | null,
  options?: PayloadValidationOptions,
): { ok: boolean; reason?: string } {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) {
    return { ok: false, reason: `响应类型为 HTML (${ct})，非有效模型/WASM 资源` };
  }

  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    return { ok: false, reason: '响应内容为空' };
  }

  if (startsWithHtmlTag(bytes)) {
    return { ok: false, reason: '响应体疑似 HTML 回退页（资源不存在）' };
  }

  if (kind === 'wasm-binary') {
    const minBytes = options?.minWasmBytes ?? 64;
    if (bytes.byteLength < minBytes) {
      return { ok: false, reason: `WASM 文件体积异常 (${bytes.byteLength} B)` };
    }
    if (bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
      return { ok: false, reason: '缺少合法 WebAssembly 魔数 (\\0asm)' };
    }
    return { ok: true };
  }

  if (kind === 'wasm-loader') {
    const minBytes = options?.minJsBytes ?? 128;
    if (bytes.byteLength < minBytes) {
      return { ok: false, reason: `WASM 引导脚本体积异常 (${bytes.byteLength} B)` };
    }
    return { ok: true };
  }

  // kind === 'model'
  const minBytes = options?.minModelBytes ?? 100_000;
  if (bytes.byteLength < minBytes) {
    return { ok: false, reason: `模型文件体积异常 (${bytes.byteLength} B)` };
  }
  if (!hasZipSignature(bytes) && !hasTfliteSignature(bytes)) {
    return { ok: false, reason: '模型文件缺少合法 .task (ZIP/TFL3) 文件头' };
  }
  return { ok: true };
}
