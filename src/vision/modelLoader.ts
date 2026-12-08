import { defaultModelCacheStore, formatBytes, ModelCacheStore } from './modelCache';
import {
  AssetSourceCandidate,
  getVariantAssetDescriptors,
  ModelLoaderConfig,
  PayloadValidationOptions,
  resolveAssetCandidates,
  resolveModelLoaderConfig,
  validateAssetPayload,
  VisionAssetDescriptor,
  WasmVariant,
} from './modelConfig';

export type ModelLoadPhase =
  | 'cache-check'
  | 'downloading'
  | 'initializing'
  | 'ready'
  | 'error';

export interface ModelLoadProgress {
  phase: ModelLoadPhase;
  percent: number; // 0..100
  loadedBytes: number;
  totalBytes: number;
  currentAssetLabel: string;
  sourceLabel: string;
  fromCache: boolean;
  attemptIndex?: number;
  totalAttempts?: number;
  message: string;
  errorDetail?: string;
}

export interface LoadedVisionAssets {
  variant: WasmVariant;
  wasmLoaderBuffer: ArrayBuffer;
  wasmBinaryBuffer: ArrayBuffer;
  modelBuffer: ArrayBuffer;
  fromCache: boolean;
  sourceLabel: string;
  totalBytes: number;
  loadDurationMs: number;
}

export interface SourceAttemptFailure {
  assetLabel: string;
  sourceLabel: string;
  url: string;
  reason: string;
}

export class ModelLoadError extends Error {
  public readonly failures: SourceAttemptFailure[];

  constructor(message: string, failures: SourceAttemptFailure[]) {
    super(message);
    this.name = 'ModelLoadError';
    this.failures = failures;
  }
}

export interface LoadVisionAssetsOptions {
  variant: WasmVariant;
  config?: ModelLoaderConfig;
  cacheStore?: ModelCacheStore;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  validationOptions?: PayloadValidationOptions;
  onProgress?: (progress: ModelLoadProgress) => void;
}

function concatChunks(chunks: Uint8Array[], totalLength: number): ArrayBuffer {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('用户取消了模型加载');
    err.name = 'AbortError';
    throw err;
  }
}

async function fetchCandidateWithProgress(
  candidate: AssetSourceCandidate,
  descriptor: VisionAssetDescriptor,
  fetchImpl: typeof fetch,
  stallTimeoutMs: number,
  validationOptions: PayloadValidationOptions | undefined,
  onBytes: (loaded: number, total: number) => void,
  externalSignal?: AbortSignal,
): Promise<ArrayBuffer> {
  throwIfAborted(externalSignal);

  const controller = new AbortController();
  let timedOut = false;
  let stalled = false;

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const overallTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, candidate.timeoutMs);

  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, Math.min(stallTimeoutMs, candidate.timeoutMs));
  };

  try {
    resetStallTimer();
    const response = await fetchImpl(candidate.url, {
      mode: candidate.isLocal ? 'same-origin' : 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type');
    const contentLengthHeader = Number(response.headers.get('content-length') ?? '0');
    const expectedTotal =
      Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
        ? contentLengthHeader
        : descriptor.estimatedBytes;

    let buffer: ArrayBuffer;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      while (true) {
        resetStallTimer();
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          onBytes(received, Math.max(expectedTotal, received));
        }
      }
      buffer = concatChunks(chunks, received);
    } else {
      buffer = await response.arrayBuffer();
      onBytes(buffer.byteLength, Math.max(expectedTotal, buffer.byteLength));
    }

    const check = validateAssetPayload(descriptor.kind, buffer, contentType, validationOptions);
    if (!check.ok) {
      throw new Error(check.reason ?? '资源内容校验失败');
    }

    return buffer;
  } catch (err) {
    if (externalSignal?.aborted) {
      const abortErr = new Error('用户取消了模型加载');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (stalled) {
      throw new Error(`下载停滞超过 ${Math.round(Math.min(stallTimeoutMs, candidate.timeoutMs) / 1000)}s`);
    }
    if (timedOut) {
      throw new Error(`连接超时 (${Math.round(candidate.timeoutMs / 1000)}s)`);
    }
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(overallTimer);
    if (stallTimer) clearTimeout(stallTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * 统一加载并持久化缓存 MediaPipe WASM 与 hand_landmarker.task 模型：
 * 1. 优先命中浏览器 Cache Storage（二次访问直接从本地读取，跳过网络请求）
 * 2. 未命中时按配置顺序尝试本地自托管 / 国内镜像 / 国际 CDN，输出真实字节下载进度
 * 3. 单源失败、超时或返回 SPA HTML 回退页时自动切换下一个备用源，并持久化写入缓存
 */
export async function loadVisionAssets(
  options: LoadVisionAssetsOptions,
): Promise<LoadedVisionAssets> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const config = options.config ?? resolveModelLoaderConfig();
  const cacheStore = options.cacheStore ?? defaultModelCacheStore;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const descriptors = getVariantAssetDescriptors(options.variant);

  if (config.simulateFailure) {
    const err = new ModelLoadError('模拟模型源不可用（已开启 ?simulateModelFail=1 演示模式）', [
      {
        assetLabel: descriptors[2].label,
        sourceLabel: '模拟故障源',
        url: 'simulate://model-failure',
        reason: '强制触发失败重试测试',
      },
    ]);
    options.onProgress?.({
      phase: 'error',
      percent: 0,
      loadedBytes: 0,
      totalBytes: descriptors.reduce((acc, d) => acc + d.estimatedBytes, 0),
      currentAssetLabel: descriptors[2].label,
      sourceLabel: '模拟故障源',
      fromCache: false,
      message: err.message,
      errorDetail: err.failures[0].reason,
    });
    throw err;
  }

  const assetLoaded = descriptors.map(() => 0);
  const assetTotal = descriptors.map((d) => d.estimatedBytes);
  let maxEmittedPercent = 0;

  const emitProgress = (partial: Omit<ModelLoadProgress, 'percent' | 'loadedBytes' | 'totalBytes'> & { forcePercent?: number }) => {
    const loadedBytes = assetLoaded.reduce((a, b) => a + b, 0);
    const totalBytes = Math.max(1, assetTotal.reduce((a, b) => a + b, 0));
    const computedPct = partial.forcePercent ?? Math.min(95, Math.round((loadedBytes / totalBytes) * 95));
    const clampedPct = Math.max(0, Math.min(100, computedPct));
    const percent =
      partial.phase === 'error' ? clampedPct : Math.max(maxEmittedPercent, clampedPct);
    if (partial.phase !== 'error') {
      maxEmittedPercent = percent;
    }
    options.onProgress?.({
      ...partial,
      percent,
      loadedBytes,
      totalBytes,
    });
  };

  emitProgress({
    phase: 'cache-check',
    currentAssetLabel: '检查本地持久化缓存',
    sourceLabel: '本地缓存',
    fromCache: false,
    forcePercent: 2,
    message: '正在检查本地离线模型缓存...',
  });

  const buffers: Array<ArrayBuffer | null> = descriptors.map(() => null);
  const sourceLabels = new Set<string>();
  let allFromCache = true;

  // 第一阶段：检查持久化 Cache Storage
  for (let i = 0; i < descriptors.length; i++) {
    throwIfAborted(options.signal);
    const desc = descriptors[i];
    const hit = await cacheStore.get(desc.assetKey);
    if (hit) {
      const check = validateAssetPayload(desc.kind, hit.buffer, hit.mimeType, options.validationOptions);
      if (check.ok) {
        buffers[i] = hit.buffer;
        assetLoaded[i] = hit.buffer.byteLength;
        assetTotal[i] = hit.buffer.byteLength;
        sourceLabels.add('本地缓存');
        continue;
      }
    }
    allFromCache = false;
  }

  if (allFromCache) {
    const endAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const totalBytes = assetLoaded.reduce((a, b) => a + b, 0);
    emitProgress({
      phase: 'initializing',
      currentAssetLabel: '手势识别引擎',
      sourceLabel: '本地缓存',
      fromCache: true,
      forcePercent: 95,
      message: `命中本地缓存 (${formatBytes(totalBytes)})，正在极速初始化引擎...`,
    });
    return {
      variant: options.variant,
      wasmLoaderBuffer: buffers[0]!,
      wasmBinaryBuffer: buffers[1]!,
      modelBuffer: buffers[2]!,
      fromCache: true,
      sourceLabel: '本地缓存',
      totalBytes,
      loadDurationMs: Math.max(0, endAt - startedAt),
    };
  }

  // 第二阶段：逐个下载缺失资源（支持本地回退 + 多镜像自动切换 + 真实字节进度）
  let localOriginUnavailable = false;
  const allFailures: SourceAttemptFailure[] = [];

  for (let i = 0; i < descriptors.length; i++) {
    if (buffers[i]) continue;
    throwIfAborted(options.signal);

    const desc = descriptors[i];
    let candidates = resolveAssetCandidates(desc, config);
    if (localOriginUnavailable && config.sourceMode !== 'local-only') {
      const nonLocal = candidates.filter((c) => !c.isLocal);
      if (nonLocal.length > 0) candidates = nonLocal;
    }

    let lastEmitAt = 0;
    let downloaded: ArrayBuffer | null = null;
    let winner: AssetSourceCandidate | null = null;

    for (let idx = 0; idx < candidates.length; idx++) {
      throwIfAborted(options.signal);
      const candidate = candidates[idx];
      assetLoaded[i] = 0;

      emitProgress({
        phase: 'downloading',
        currentAssetLabel: desc.label,
        sourceLabel: candidate.label,
        fromCache: false,
        attemptIndex: idx + 1,
        totalAttempts: candidates.length,
        message:
          idx === 0
            ? `正在加载 ${desc.label}（${candidate.label}）...`
            : `主源不可用，正在切换备用源 ${idx + 1}/${candidates.length}：${candidate.label}...`,
      });

      try {
        const buf = await fetchCandidateWithProgress(
          candidate,
          desc,
          fetchImpl,
          config.stallTimeoutMs,
          options.validationOptions,
          (loaded, total) => {
            assetLoaded[i] = loaded;
            assetTotal[i] = total;
            const now = Date.now();
            if (now - lastEmitAt >= 65 || loaded >= total) {
              lastEmitAt = now;
              const sumLoaded = assetLoaded.reduce((a, b) => a + b, 0);
              const sumTotal = Math.max(1, assetTotal.reduce((a, b) => a + b, 0));
              const pct = Math.min(96, Math.round((sumLoaded / sumTotal) * 95));
              emitProgress({
                phase: 'downloading',
                currentAssetLabel: desc.label,
                sourceLabel: candidate.label,
                fromCache: false,
                attemptIndex: idx + 1,
                totalAttempts: candidates.length,
                forcePercent: pct,
                message: `正在下载 ${desc.label} (${formatBytes(sumLoaded)} / ${formatBytes(sumTotal)}) · ${candidate.label}`,
              });
            }
          },
          options.signal,
        );

        downloaded = buf;
        winner = candidate;
        assetLoaded[i] = buf.byteLength;
        assetTotal[i] = buf.byteLength;
        break;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw err;
        }
        const reason = err instanceof Error ? err.message : String(err);
        allFailures.push({
          assetLabel: desc.label,
          sourceLabel: candidate.label,
          url: candidate.url,
          reason,
        });
        if (candidate.isLocal) {
          localOriginUnavailable = true;
        }
      }
    }

    if (!downloaded || !winner) {
      const summary = allFailures
        .slice(-3)
        .map((f) => `${f.sourceLabel}: ${f.reason}`)
        .join('；');
      const errorMsg = `无法加载 ${desc.label}，请检查网络或配置本地自托管模型`;
      emitProgress({
        phase: 'error',
        currentAssetLabel: desc.label,
        sourceLabel: '加载失败',
        fromCache: false,
        message: errorMsg,
        errorDetail: summary,
      });
      throw new ModelLoadError(errorMsg, allFailures);
    }

    buffers[i] = downloaded;
    sourceLabels.add(winner.label);

    // 异步持久化写入 Cache Storage，确保二次访问直接秒开
    await cacheStore.put(desc.assetKey, downloaded, {
      mimeType: desc.mimeType,
      sourceLabel: winner.label,
      sourceUrl: winner.url,
    });
  }

  const endAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const totalBytes = assetLoaded.reduce((a, b) => a + b, 0);
  const sourceLabel = Array.from(sourceLabels).join(' + ');

  emitProgress({
    phase: 'initializing',
    currentAssetLabel: '手势识别引擎',
    sourceLabel,
    fromCache: false,
    forcePercent: 96,
    message: `模型下载完成 (${formatBytes(totalBytes)})，正在初始化推理引擎...`,
  });

  return {
    variant: options.variant,
    wasmLoaderBuffer: buffers[0]!,
    wasmBinaryBuffer: buffers[1]!,
    modelBuffer: buffers[2]!,
    fromCache: false,
    sourceLabel,
    totalBytes,
    loadDurationMs: Math.max(0, endAt - startedAt),
  };
}
