import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { QUALITY_PROFILES } from '../config/gameConfig';
import {
  InferenceThreadMode,
  MappingMode,
  ModelSourceMode,
  QualityPreset,
  SensitivityLevel,
  TrackedHand,
  VisionDiagnostics,
} from '../game/types';
import {
  AdaptiveDecision,
  AdaptivePerformanceController,
  computeScaledDimensions,
} from './adaptivePerformance';
import { HandMotionTracker } from './handMotion';
import { resolveModelLoaderConfig } from './modelConfig';
import {
  LoadedVisionAssets,
  loadVisionAssets,
  ModelLoadError,
  ModelLoadProgress,
} from './modelLoader';
import {
  hasHardwareWebGL2,
  RawHandDetection,
  supportsOffscreenWorkerInference,
  WorkerRequest,
  WorkerResponse,
} from './workerProtocol';

const WORKER_INIT_TIMEOUT_MS = 20_000;
const MAIN_INIT_TIMEOUT_MS = 20_000;
const WORKER_FIRST_FRAME_WATCHDOG_MS = 12_000;
const WORKER_FRAME_WATCHDOG_MS = 3_000;
const SIMULATED_SLOW_DELAY_MS = 34;
const MAX_GPU_INFERENCE_WIDTH = 640;
const MAX_CPU_INFERENCE_WIDTH = 320;
const RUNTIME_SLOW_INFERENCE_MS = 65;
const RUNTIME_SLOW_MIN_FPS = 12;
const RUNTIME_SLOW_SUSTAINED_MS = 2_500;
const RUNTIME_SLOW_MIN_SAMPLES = 6;

export function supportsMainThreadWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return hasHardwareWebGL2(canvas);
  } catch {
    return false;
  }
}

export interface RuntimeBackendTarget {
  mode: 'worker' | 'main';
  delegate: 'GPU' | 'CPU';
}

/**
 * 当当前推理后端在真实运行期持续严重卡顿（如软件/异常驱动 WebGL 导致 >65ms 或 <12 FPS）时，
 * 按收益从高到低挑选下一个未尝试过的后端组合：
 * - worker:GPU 慢 → 优先主线程 GPU（绕过 Worker OffscreenCanvas WebGL 驱动瓶颈），其次 Worker SIMD CPU
 * - main:GPU 慢 → 优先 Worker SIMD CPU（既提速又解放主线程 60 FPS 渲染），其次主线程 CPU
 * - worker:CPU 慢 → 若主线程具备硬件 WebGL2 则尝试主线程 GPU
 */
export function pickNextRuntimeFallback(
  currentMode: InferenceThreadMode,
  currentDelegate: 'GPU' | 'CPU' | 'none',
  attempted: ReadonlySet<string>,
  caps: { mainHardwareWebGL2: boolean; offscreenWorker: boolean },
): RuntimeBackendTarget | null {
  const candidates: RuntimeBackendTarget[] = [];

  if (currentMode === 'worker' && currentDelegate === 'GPU') {
    if (caps.mainHardwareWebGL2) {
      candidates.push({ mode: 'main', delegate: 'GPU' });
    }
    if (caps.offscreenWorker) {
      candidates.push({ mode: 'worker', delegate: 'CPU' });
    }
    candidates.push({ mode: 'main', delegate: 'CPU' });
  } else if (currentMode === 'main' && currentDelegate === 'GPU') {
    if (caps.offscreenWorker) {
      candidates.push({ mode: 'worker', delegate: 'CPU' });
    }
    candidates.push({ mode: 'main', delegate: 'CPU' });
  } else if (currentMode === 'worker' && currentDelegate === 'CPU') {
    if (caps.mainHardwareWebGL2) {
      candidates.push({ mode: 'main', delegate: 'GPU' });
    }
  }

  for (const target of candidates) {
    if (!attempted.has(`${target.mode}:${target.delegate}`)) {
      return target;
    }
  }
  return null;
}

export function computeEffectiveInferenceScale(
  videoWidth: number,
  tierScale: number,
  delegate: 'GPU' | 'CPU' | 'none',
): number {
  const maxWidth = delegate === 'CPU' ? MAX_CPU_INFERENCE_WIDTH : MAX_GPU_INFERENCE_WIDTH;
  const widthCapScale = videoWidth > maxWidth ? maxWidth / videoWidth : 1;
  return Math.min(tierScale, widthCapScale);
}

export type TrackerStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface HandTrackerCallbacks {
  onStatusChange?: (status: TrackerStatus, msg: string) => void;
  onPerformanceChange?: (decision: AdaptiveDecision) => void;
  onModelProgress?: (progress: ModelLoadProgress) => void;
}

/**
 * 生产级浏览器本地双手体感追踪器（MediaPipe HandLandmarker）
 * 1. 模型与 WASM 持久化缓存（Cache Storage）+ 真实字节进度条 + 本地自托管/国内镜像自动回退
 * 2. 支持 OffscreenCanvas + ImageBitmap 的浏览器自动启用 Web Worker 离屏推理，主线程稳守 60 FPS
 * 3. 不支持或 Worker 初始化异常时无感回退主线程模式，零阻断
 * 4. 自适应性能降级：连续 2s 推理 > 28ms 或 FPS < 22 时平滑降档采样分辨率与跳帧步长
 * 5. 像素级 cover 对齐 + 逐指弯曲握拳识别 + 1€ Filter + 95ms 运动模糊惯性预测补帧
 */
export class HandTracker {
  private video: HTMLVideoElement;
  private landmarker: HandLandmarker | null = null;
  private worker: Worker | null = null;
  private workerReady = false;
  private workerInFlight = false;
  private workerFrameSeq = 0;
  private workerFrameSentMs = 0;
  private workerFallbackTriggered = false;
  private runtimeFallbackInProgress = false;
  private runtimeGeneration = 0;
  private attemptedRuntimeBackends = new Set<string>();
  private slowRuntimeStartMs: number | null = null;

  private stream: MediaStream | null = null;
  private status: TrackerStatus = 'idle';
  private statusMessage = '';
  private delegate: 'GPU' | 'CPU' | 'none' = 'none';
  private inferenceMode: InferenceThreadMode = 'none';

  private modelSourceMode: ModelSourceMode = 'auto';
  private modelSourceLabel = '--';
  private modelInitMs = 0;
  private modelFromCache = false;
  private loadAbortController: AbortController | null = null;

  private lastVideoTime = -1;
  private lastMainTimestampMs = 0;
  private lastInferenceResultMs = 0;
  private lastViewWidth = 1280;
  private lastViewHeight = 720;

  private fps = 0;
  private frameCounter = 0;
  private visionSampleCount = 0;
  private lastFpsUpdate = 0;
  private inferenceMs = 0;

  private renderFps = 0;
  private renderFrameCounter = 0;
  private lastRenderFpsUpdate = 0;

  private quality: QualityPreset = 'balanced';
  private simulatedSlowdown = false;
  private effectiveResLabel = '--';
  private numHands: 1 | 2 | 4 = 1;

  private motion = new HandMotionTracker('medium', 'exact');
  private adaptive = new AdaptivePerformanceController();

  // 主线程降采样画布（无需重启摄像头即可平滑降档分辨率）
  private sampleCanvas: HTMLCanvasElement | null;
  private sampleCtx: CanvasRenderingContext2D | null;
  // Worker 离屏降采样画布
  private offscreenSampleCanvas: OffscreenCanvas | null = null;
  private offscreenSampleCtx: OffscreenCanvasRenderingContext2D | null = null;

  // 环境亮度采样小画布
  private lumaCanvas: HTMLCanvasElement | null;
  private lumaCtx: CanvasRenderingContext2D | null;
  private lastLumaCheckMs = 0;
  private lightingLuma = 0;
  private lightingStatus: VisionDiagnostics['lightingStatus'] = 'unknown';

  private onStatusChange?: (status: TrackerStatus, msg: string) => void;
  private onPerformanceChange?: (decision: AdaptiveDecision) => void;
  private onModelProgress?: (progress: ModelLoadProgress) => void;

  constructor(
    video: HTMLVideoElement,
    callbacksOrStatus?: ((status: TrackerStatus, msg: string) => void) | HandTrackerCallbacks,
  ) {
    this.video = video;
    if (typeof callbacksOrStatus === 'function') {
      this.onStatusChange = callbacksOrStatus;
    } else if (callbacksOrStatus) {
      this.onStatusChange = callbacksOrStatus.onStatusChange;
      this.onPerformanceChange = callbacksOrStatus.onPerformanceChange;
      this.onModelProgress = callbacksOrStatus.onModelProgress;
    }

    this.sampleCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.sampleCtx = this.sampleCanvas?.getContext('2d', { willReadFrequently: false }) ?? null;

    this.lumaCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (this.lumaCanvas) {
      this.lumaCanvas.width = 32;
      this.lumaCanvas.height = 24;
    }
    this.lumaCtx = this.lumaCanvas?.getContext('2d', { willReadFrequently: true }) ?? null;
  }

  public getStatus(): TrackerStatus {
    return this.status;
  }

  public getStatusMessage(): string {
    return this.statusMessage;
  }

  public getVideo(): HTMLVideoElement {
    return this.video;
  }

  public getInferenceMode(): InferenceThreadMode {
    return this.inferenceMode;
  }

  public isVideoReady(): boolean {
    return (
      this.stream !== null &&
      this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      this.video.videoWidth > 0
    );
  }

  public setMappingMode(mode: MappingMode): void {
    this.motion.setMappingMode(mode);
  }

  public setIncludeSkeleton(show: boolean): void {
    this.motion.setIncludeSkeleton(show);
  }

  public setSensitivity(level: SensitivityLevel): void {
    this.motion.setSensitivity(level);
  }

  public getNumHands(): 1 | 2 | 4 {
    return this.numHands;
  }

  /**
   * 按需动态切换追踪手数：单人默认单手 1（可切双手 2），双人同屏切到 4。
   * Worker / 主线程均优先走 setOptions；失败时静默保持当前配置不阻断游玩。
   */
  public async setNumHands(count: 1 | 2 | 4): Promise<void> {
    if (count === this.numHands) return;
    this.numHands = count;
    this.motion.setMaxHands(count);

    if (this.status !== 'ready') return;

    try {
      if (this.worker && this.workerReady) {
        this.worker.postMessage({ type: 'setNumHands', numHands: count } satisfies WorkerRequest);
        return;
      }
      if (this.landmarker) {
        await this.landmarker.setOptions({ numHands: count });
      }
    } catch {
      // 切换失败不阻断：仍以 motion 槽位上限过滤输出
    }
  }

  public setModelSourceMode(mode: ModelSourceMode): void {
    this.modelSourceMode = mode;
  }

  public setSimulatedSlowdown(enabled: boolean): void {
    this.simulatedSlowdown = enabled;
    if (!enabled) {
      this.adaptive.reset();
    }
  }

  public isSimulatedSlowdown(): boolean {
    return this.simulatedSlowdown;
  }

  public async setQuality(preset: QualityPreset): Promise<boolean> {
    if (this.quality === preset) return true;
    this.quality = preset;
    this.adaptive.reset();
    if (this.status !== 'ready') return true;

    this.stopStreamOnly();
    this.workerInFlight = false;
    this.lastVideoTime = -1;

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('当前浏览器不支持摄像头接口');
      }
      await this.startCameraStream();
      return true;
    } catch (err) {
      this.stopStreamOnly();
      this.workerInFlight = false;
      this.fps = 0;
      this.inferenceMs = 0;
      this.effectiveResLabel = '--';
      this.lightingStatus = 'unknown';
      this.motion.reset();

      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Permission') || msg.includes('NotAllowed')) {
        this.setStatus('error', '切换画质时摄像头权限被拒绝，已保持鼠标模式，可继续鼠标畅玩');
      } else {
        this.setStatus(
          'error',
          `切换摄像头画质失败（可继续鼠标畅玩或点击重试）：${msg.slice(0, 60)}`,
        );
      }
      return false;
    }
  }

  /**
   * 释放已加载的 Worker 与主线程模型实例（如清理缓存后强制重新加载验证）。
   */
  public resetLoadedRuntime(): void {
    this.runtimeGeneration++;
    this.disposeWorker();
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // ignore close errors
      }
      this.landmarker = null;
    }
    this.inferenceMode = 'none';
    this.delegate = 'none';
    this.modelSourceLabel = '--';
    this.modelInitMs = 0;
    this.modelFromCache = false;
    this.runtimeFallbackInProgress = false;
    this.attemptedRuntimeBackends.clear();
    this.slowRuntimeStartMs = null;
  }

  /**
   * 取消正在进行的模型下载与初始化，回到鼠标畅玩模式。
   */
  public cancelLoading(): void {
    if (this.loadAbortController) {
      this.loadAbortController.abort();
      this.loadAbortController = null;
    }
    if (this.status === 'loading') {
      this.stopStreamOnly();
      this.setStatus('idle', '鼠标模式 · 点击右下角开启摄像头体感');
    }
  }

  /**
   * 由 60 FPS 主渲染循环每帧调用，用于统计真实渲染线程帧率（与视觉推理帧率解耦）
   */
  public recordRenderFrame(nowMs: number): void {
    if (this.lastRenderFpsUpdate === 0) {
      this.lastRenderFpsUpdate = nowMs;
      this.renderFrameCounter = 0;
      return;
    }
    this.renderFrameCounter++;
    const elapsed = nowMs - this.lastRenderFpsUpdate;
    if (elapsed >= 1000) {
      this.renderFps = Math.round((this.renderFrameCounter * 1000) / elapsed);
      this.renderFrameCounter = 0;
      this.lastRenderFpsUpdate = nowMs;
    }
  }

  public getDiagnostics(): VisionDiagnostics {
    const hands = this.motion.getCurrentHands();
    let predictedHands = 0;
    for (const h of hands) {
      if (h.predicted) predictedHands++;
    }
    const tier = this.adaptive.getTier();
    return {
      fps: this.fps,
      renderFps: this.renderFps,
      inferenceMs: Math.round(this.inferenceMs * 10) / 10,
      lightingLuma: Math.round(this.lightingLuma),
      lightingStatus: this.lightingStatus,
      distanceStatus: this.motion.getDistanceStatus(),
      activeHands: hands.length,
      predictedHands,
      delegate: this.delegate,
      inferenceMode: this.inferenceMode,
      adaptiveTierLevel: tier.level,
      adaptiveTierLabel: tier.label,
      effectiveResolution: this.effectiveResLabel,
      frameSkip: this.inferenceMode === 'worker' ? 0 : tier.frameSkip,
      simulatedSlowdown: this.simulatedSlowdown,
      modelSource: this.modelSourceLabel,
      modelInitMs: this.modelInitMs,
      modelFromCache: this.modelFromCache,
    };
  }

  private setStatus(status: TrackerStatus, message: string): void {
    this.status = status;
    this.statusMessage = message;
    this.onStatusChange?.(status, message);
  }

  private emitModelProgress(progress: ModelLoadProgress): void {
    this.onModelProgress?.(progress);
    if (progress.phase === 'downloading' || progress.phase === 'cache-check' || progress.phase === 'initializing') {
      const pctText = `${progress.percent}%`;
      const sourceShort = progress.fromCache ? '本地缓存' : progress.sourceLabel;
      this.setStatus('loading', `加载手势模型 ${pctText} · ${sourceShort}`);
    }
  }

  private async startCameraStream(): Promise<void> {
    const q = QUALITY_PROFILES[this.quality];
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: q.width },
        height: { ideal: q.height },
        frameRate: { ideal: q.frameRate, max: 60 },
        facingMode: 'user',
      },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  public async start(): Promise<boolean> {
    if (this.status === 'loading' || this.status === 'ready') {
      return this.status === 'ready';
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.setStatus(
        'error',
        '当前浏览器不支持摄像头（需 Chrome / Edge / Safari 且在 localhost 或 HTTPS 下）',
      );
      return false;
    }

    const abortController = new AbortController();
    this.loadAbortController = abortController;

    try {
      this.setStatus('loading', '正在请求摄像头权限...');
      await this.startCameraStream();

      if (abortController.signal.aborted) {
        this.stopStreamOnly();
        this.setStatus('idle', '鼠标模式 · 点击右下角开启摄像头体感');
        return false;
      }

      this.adaptive.reset();
      this.motion.reset();
      this.workerFallbackTriggered = false;
      this.runtimeFallbackInProgress = false;
      this.runtimeGeneration++;
      this.attemptedRuntimeBackends.clear();
      this.slowRuntimeStartMs = null;

      const initStartedAt = performance.now();

      if (!this.workerReady && !this.landmarker) {
        const loaderConfig = resolveModelLoaderConfig({
          userSourceMode: this.modelSourceMode,
        });

        if (supportsOffscreenWorkerInference()) {
          const workerAssets = await loadVisionAssets({
            variant: 'module',
            config: loaderConfig,
            signal: abortController.signal,
            onProgress: (p) => this.emitModelProgress(p),
          });

          this.emitModelProgress({
            phase: 'initializing',
            percent: 97,
            loadedBytes: workerAssets.totalBytes,
            totalBytes: workerAssets.totalBytes,
            currentAssetLabel: 'Web Worker 离屏引擎',
            sourceLabel: workerAssets.sourceLabel,
            fromCache: workerAssets.fromCache,
            message: '正在初始化 Web Worker 离屏手势推理引擎...',
          });

          const ok = await this.tryInitWorker(workerAssets);
          if (ok && this.delegate === 'CPU' && supportsMainThreadWebGL2()) {
            // Worker 仅支持 CPU（通常 3-6 FPS），若主线程支持 WebGL2 GPU 则优先切至主线程 GPU
            try {
              this.setStatus('loading', 'Worker 未启用 GPU，正在切换主线程 GPU 加速...');
              const mainLoaded = await this.initMainThreadLandmarker(abortController.signal, ['GPU'], {
                reportProgress: false,
              });
              this.disposeWorker();
              this.landmarker = mainLoaded.landmarker;
              this.delegate = mainLoaded.delegate;
              this.modelSourceLabel = mainLoaded.sourceLabel;
              this.modelFromCache = mainLoaded.fromCache;
              this.inferenceMode = 'main';
            } catch {
              // 主线程 GPU 也不可用，保留 Worker CPU 以确保主线程渲染 60 FPS
              this.modelSourceLabel = workerAssets.sourceLabel;
              this.modelFromCache = workerAssets.fromCache;
            }
          } else if (ok) {
            this.modelSourceLabel = workerAssets.sourceLabel;
            this.modelFromCache = workerAssets.fromCache;
          } else {
            this.setStatus('loading', '离屏 Worker 不可用，自动回退主线程加载手势模型...');
            const mainLoaded = await this.initMainThreadLandmarker(abortController.signal);
            this.landmarker = mainLoaded.landmarker;
            this.delegate = mainLoaded.delegate;
            this.modelSourceLabel = mainLoaded.sourceLabel;
            this.modelFromCache = mainLoaded.fromCache;
            this.inferenceMode = 'main';
          }
        } else {
          const mainLoaded = await this.initMainThreadLandmarker(abortController.signal);
          this.landmarker = mainLoaded.landmarker;
          this.delegate = mainLoaded.delegate;
          this.modelSourceLabel = mainLoaded.sourceLabel;
          this.modelFromCache = mainLoaded.fromCache;
          this.inferenceMode = 'main';
        }

        this.modelInitMs = Math.round(performance.now() - initStartedAt);
        const initSec = (this.modelInitMs / 1000).toFixed(2);
        this.emitModelProgress({
          phase: 'ready',
          percent: 100,
          loadedBytes: 1,
          totalBytes: 1,
          currentAssetLabel: '手势识别模型',
          sourceLabel: this.modelSourceLabel,
          fromCache: this.modelFromCache,
          message: this.modelFromCache
            ? `命中本地缓存，${initSec}s 极速就绪！`
            : `模型已就绪并写入离线缓存 (${initSec}s)`,
        });
      } else if (this.workerReady) {
        this.inferenceMode = 'worker';
      } else if (this.landmarker) {
        this.inferenceMode = 'main';
      }

      this.lastVideoTime = -1;
      this.lastMainTimestampMs = 0;
      this.lastInferenceResultMs = 0;
      this.lastFpsUpdate = performance.now();
      this.frameCounter = 0;
      this.visionSampleCount = 0;
      this.inferenceMs = 0;
      this.fps = 0;
      this.workerInFlight = false;

      const modeBadge = this.inferenceMode === 'worker' ? 'Worker 离屏' : '主线程';
      const cacheBadge = this.modelFromCache ? ' · 缓存秒开' : '';
      this.setStatus('ready', `体感就绪 (${modeBadge}${cacheBadge}) · 挥手出刀 / 握拳弹飞炸弹`);
      return true;
    } catch (err) {
      this.stopStreamOnly();
      if (err instanceof Error && err.name === 'AbortError') {
        this.setStatus('idle', '鼠标模式 · 点击右下角开启摄像头体感');
        return false;
      }

      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof ModelLoadError) {
        const detail = err.failures
          .slice(-3)
          .map((f) => `${f.sourceLabel}: ${f.reason}`)
          .join('；');
        this.onModelProgress?.({
          phase: 'error',
          percent: 0,
          loadedBytes: 0,
          totalBytes: 0,
          currentAssetLabel: '手势识别模型',
          sourceLabel: '加载失败',
          fromCache: false,
          message: msg,
          errorDetail: detail,
        });
        this.setStatus('error', `模型加载失败（可点击重试或继续鼠标畅玩）`);
      } else if (msg.includes('Permission') || msg.includes('NotAllowed')) {
        this.setStatus('error', '摄像头权限被拒绝，已保持鼠标模式');
      } else {
        this.onModelProgress?.({
          phase: 'error',
          percent: 0,
          loadedBytes: 0,
          totalBytes: 0,
          currentAssetLabel: '手势识别引擎',
          sourceLabel: '初始化异常',
          fromCache: false,
          message: '手势推理引擎初始化失败',
          errorDetail: msg.slice(0, 140),
        });
        this.setStatus('error', `体感启动失败（可继续鼠标畅玩）：${msg.slice(0, 60)}`);
      }
      return false;
    } finally {
      if (this.loadAbortController === abortController) {
        this.loadAbortController = null;
      }
    }
  }

  private tryInitWorker(
    assets: LoadedVisionAssets,
    preferredDelegates?: readonly ('GPU' | 'CPU')[],
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if (!ok) {
          this.disposeWorker();
        }
        resolve(ok);
      };

      const timeoutId = window.setTimeout(() => {
        finish(false);
      }, WORKER_INIT_TIMEOUT_MS);

      try {
        const worker = new Worker(new URL('./handWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker = worker;

        worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          if (!settled) {
            if (msg.type === 'ready') {
              this.workerReady = true;
              this.delegate = msg.delegate;
              this.inferenceMode = 'worker';
              finish(true);
              return;
            }
            if (msg.type === 'error' && msg.fatal) {
              finish(false);
              return;
            }
          }
          this.handleWorkerMessage(msg);
        };

        worker.onerror = () => {
          if (!settled) {
            finish(false);
          } else {
            void this.fallbackFromRuntimeWorkerError();
          }
        };

        const initReq: WorkerRequest = {
          type: 'init',
          wasmLoaderBuffer: assets.wasmLoaderBuffer,
          wasmBinaryBuffer: assets.wasmBinaryBuffer,
          modelBuffer: assets.modelBuffer,
          numHands: this.numHands,
          minConfidence: 0.42,
          ...(preferredDelegates ? { delegates: preferredDelegates } : {}),
        };
        // 零拷贝转移已缓存/已下载的 ArrayBuffer，加速 Worker 初始化
        worker.postMessage(initReq, [
          assets.wasmLoaderBuffer,
          assets.wasmBinaryBuffer,
          assets.modelBuffer,
        ]);
      } catch {
        finish(false);
      }
    });
  }

  private handleWorkerMessage(msg: WorkerResponse): void {
    if (msg.type === 'result') {
      this.workerInFlight = false;
      const nowMs = performance.now();
      this.recordVisionInference(msg.inferenceMs, nowMs);
      this.lastInferenceResultMs = nowMs;
      this.motion.ingestDetections(
        msg.hands,
        nowMs,
        msg.videoWidth,
        msg.videoHeight,
        this.lastViewWidth,
        this.lastViewHeight,
      );
      return;
    }

    if (msg.type === 'error') {
      this.workerInFlight = false;
      if (msg.fatal) {
        void this.fallbackFromRuntimeWorkerError();
      }
    }
  }

  private async fallbackFromRuntimeWorkerError(): Promise<void> {
    if (this.workerFallbackTriggered || this.status !== 'ready') return;
    this.workerFallbackTriggered = true;
    const gen = this.runtimeGeneration;
    this.disposeWorker();
    try {
      if (!this.landmarker) {
        const loaded = await this.initMainThreadLandmarker(undefined, undefined, {
          reportProgress: false,
        });
        if (gen !== this.runtimeGeneration || this.status !== 'ready') {
          try {
            loaded.landmarker.close();
          } catch {
            // ignore close errors
          }
          return;
        }
        this.landmarker = loaded.landmarker;
        this.delegate = loaded.delegate;
        this.modelSourceLabel = loaded.sourceLabel;
        this.modelFromCache = loaded.fromCache;
      }
      this.inferenceMode = 'main';
      this.setStatus('ready', '离屏 Worker 异常，已无感切换至主线程推理');
    } catch {
      if (gen === this.runtimeGeneration && this.status === 'ready') {
        this.setStatus('error', '手势推理中断，请点击重试或使用鼠标继续');
      }
    }
  }

  private disposeWorker(): void {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'dispose' } satisfies WorkerRequest);
        this.worker.terminate();
      } catch {
        // ignore termination errors
      }
      this.worker = null;
    }
    this.workerReady = false;
    this.workerInFlight = false;
  }

  private async initMainThreadLandmarker(
    signal?: AbortSignal,
    delegates?: readonly ('GPU' | 'CPU')[],
    options?: { reportProgress?: boolean },
  ): Promise<{
    landmarker: HandLandmarker;
    delegate: 'GPU' | 'CPU';
    sourceLabel: string;
    fromCache: boolean;
  }> {
    const reportProgress = options?.reportProgress ?? true;
    const resolvedDelegates: readonly ('GPU' | 'CPU')[] =
      delegates && delegates.length > 0
        ? delegates
        : supportsMainThreadWebGL2()
          ? ['GPU', 'CPU']
          : ['CPU'];
    const simdSupported = await FilesetResolver.isSimdSupported(false);
    const variant = simdSupported ? 'simd' : 'nosimd';
    const loaderConfig = resolveModelLoaderConfig({
      userSourceMode: this.modelSourceMode,
    });

    const assets = await loadVisionAssets({
      variant,
      config: loaderConfig,
      signal,
      onProgress: reportProgress ? (p) => this.emitModelProgress(p) : undefined,
    });

    let lastErr: unknown;
    for (const delegate of resolvedDelegates) {
      const loaderBlobUrl = URL.createObjectURL(
        new Blob([assets.wasmLoaderBuffer], { type: 'text/javascript' }),
      );
      const wasmBlobUrl = URL.createObjectURL(
        new Blob([assets.wasmBinaryBuffer], { type: 'application/wasm' }),
      );
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      try {
        const createPromise = HandLandmarker.createFromOptions(
          {
            wasmLoaderPath: loaderBlobUrl,
            wasmBinaryPath: wasmBlobUrl,
          },
          {
            baseOptions: {
              modelAssetBuffer: new Uint8Array(assets.modelBuffer.slice(0)),
              delegate,
            },
            runningMode: 'VIDEO',
            numHands: this.numHands,
            minHandDetectionConfidence: 0.42,
            minHandPresenceConfidence: 0.42,
            minTrackingConfidence: 0.42,
          },
        );
        void createPromise.then(
          (lateLm) => {
            if (timedOut) {
              try {
                lateLm.close();
              } catch {
                // ignore close errors
              }
            }
          },
          () => {},
        );
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            reject(new Error(`主线程 ${delegate} 推理引擎初始化超时`));
          }, MAIN_INIT_TIMEOUT_MS);
        });
        const lm = await Promise.race([createPromise, timeoutPromise]);
        return {
          landmarker: lm,
          delegate,
          sourceLabel: assets.sourceLabel,
          fromCache: assets.fromCache,
        };
      } catch (e) {
        lastErr = e;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        URL.revokeObjectURL(loaderBlobUrl);
        URL.revokeObjectURL(wasmBlobUrl);
      }
    }
    throw lastErr ?? new Error('无法初始化主线程手势识别引擎');
  }

  private stopStreamOnly(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  public stop(): void {
    this.runtimeGeneration++;
    this.cancelLoading();
    this.stopStreamOnly();
    this.workerInFlight = false;
    this.fps = 0;
    this.inferenceMs = 0;
    this.effectiveResLabel = '--';
    this.lightingStatus = 'unknown';
    this.motion.reset();
    this.adaptive.reset();
    this.setStatus('idle', '鼠标模式 · 点击右下角开启摄像头体感');
  }

  /**
   * 在 60 FPS 游戏主循环中调用：
   * - Worker 模式：非阻塞捕获并零拷贝转移 ImageBitmap，主线程稳守 60 FPS
   * - 主线程模式：按自适应档位降采样与跳帧执行 detectForVideo
   * - 任何跳帧或高速挥手丢帧 <= 95ms 时自动启用阻尼惯性预测补帧
   */
  public detect(nowMs: number, viewWidth: number, viewHeight: number): TrackedHand[] {
    this.lastViewWidth = viewWidth;
    this.lastViewHeight = viewHeight;

    if (this.status !== 'ready' || !this.isVideoReady()) {
      return [];
    }

    if (nowMs - this.lastLumaCheckMs > 1200) {
      this.lastLumaCheckMs = nowMs;
      this.analyzeLighting();
    }

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;

    if (this.inferenceMode === 'worker' && this.worker && this.workerReady) {
      this.tickWorkerMode(nowMs, vw, vh, viewWidth, viewHeight);
      return this.motion.getCurrentHands();
    }

    if (this.inferenceMode === 'main' && this.landmarker) {
      return this.tickMainMode(nowMs, vw, vh, viewWidth, viewHeight);
    }

    return [];
  }

  private tickWorkerMode(
    nowMs: number,
    vw: number,
    vh: number,
    viewWidth: number,
    viewHeight: number,
  ): void {
    const watchdogMs =
      this.lastInferenceResultMs === 0 ? WORKER_FIRST_FRAME_WATCHDOG_MS : WORKER_FRAME_WATCHDOG_MS;
    if (this.workerInFlight && nowMs - this.workerFrameSentMs > watchdogMs) {
      this.workerInFlight = false;
    }

    const hasNewVideoFrame = this.video.currentTime !== this.lastVideoTime;
    // 仅在 Worker 空闲时推进 lastVideoTime 并派发，避免推理刚好跨帧时误丢待处理帧导致帧率腰斩
    if (hasNewVideoFrame && !this.workerInFlight) {
      this.lastVideoTime = this.video.currentTime;
      this.dispatchFrameToWorker(nowMs, vw, vh);
    }

    // 当自适应跳帧或 Worker 异步间隙超过 42ms 时，使用 95ms 惯性预测平滑桥接
    if (this.lastInferenceResultMs > 0 && nowMs - this.lastInferenceResultMs > 42) {
      this.motion.predictDuringGap(nowMs, viewWidth, viewHeight, 42);
    }
  }

  private dispatchFrameToWorker(nowMs: number, vw: number, vh: number): void {
    const worker = this.worker;
    if (!worker) return;

    const tier = this.adaptive.getTier();
    const effectiveScale = computeEffectiveInferenceScale(vw, tier.resolutionScale, this.delegate);
    const { width: targetW, height: targetH } = computeScaledDimensions(vw, vh, effectiveScale);
    this.effectiveResLabel =
      effectiveScale < 0.999
        ? `${targetW}×${targetH} (${Math.round(effectiveScale * 100)}%)`
        : `${vw}×${vh}`;

    this.workerInFlight = true;
    this.workerFrameSentMs = nowMs;
    const frameId = ++this.workerFrameSeq;

    void this.captureBitmap(vw, vh, targetW, targetH)
      .then((bitmap) => {
        if (!bitmap || !this.worker || this.worker !== worker || this.status !== 'ready') {
          bitmap?.close();
          this.workerInFlight = false;
          return;
        }
        const req: WorkerRequest = {
          type: 'frame',
          frameId,
          timestampMs: nowMs,
          bitmap,
          videoWidth: vw,
          videoHeight: vh,
          simulatedDelayMs: this.simulatedSlowdown ? SIMULATED_SLOW_DELAY_MS : 0,
        };
        worker.postMessage(req, [bitmap]);
      })
      .catch(() => {
        this.workerInFlight = false;
      });
  }

  private async captureBitmap(
    vw: number,
    vh: number,
    targetW: number,
    targetH: number,
  ): Promise<ImageBitmap | null> {
    if (!this.isVideoReady()) return null;

    if (targetW === vw && targetH === vh) {
      return createImageBitmap(this.video);
    }

    // 优先使用 OffscreenCanvas 离屏降采样，兼容所有支持 OffscreenCanvas 的桌面浏览器
    if (typeof OffscreenCanvas !== 'undefined') {
      if (
        !this.offscreenSampleCanvas ||
        this.offscreenSampleCanvas.width !== targetW ||
        this.offscreenSampleCanvas.height !== targetH
      ) {
        this.offscreenSampleCanvas = new OffscreenCanvas(targetW, targetH);
        this.offscreenSampleCtx = this.offscreenSampleCanvas.getContext('2d');
      }
      if (this.offscreenSampleCtx) {
        this.offscreenSampleCtx.drawImage(this.video, 0, 0, targetW, targetH);
        return this.offscreenSampleCanvas.transferToImageBitmap();
      }
    }

    return createImageBitmap(this.video, {
      resizeWidth: targetW,
      resizeHeight: targetH,
      resizeQuality: 'low',
    });
  }

  private tickMainMode(
    nowMs: number,
    vw: number,
    vh: number,
    viewWidth: number,
    viewHeight: number,
  ): TrackedHand[] {
    if (!this.landmarker) return [];

    if (this.video.currentTime === this.lastVideoTime) {
      return this.motion.getCurrentHands();
    }
    this.lastVideoTime = this.video.currentTime;

    if (!this.adaptive.shouldProcessFrame()) {
      return this.motion.predictDuringGap(nowMs, viewWidth, viewHeight, 32).hands;
    }

    const tier = this.adaptive.getTier();
    const effectiveScale = computeEffectiveInferenceScale(vw, tier.resolutionScale, this.delegate);
    const { width: targetW, height: targetH } = computeScaledDimensions(vw, vh, effectiveScale);
    this.effectiveResLabel =
      effectiveScale < 0.999
        ? `${targetW}×${targetH} (${Math.round(effectiveScale * 100)}%)`
        : `${vw}×${vh}`;

    let source: HTMLVideoElement | HTMLCanvasElement = this.video;
    if (effectiveScale < 0.999 && this.sampleCanvas && this.sampleCtx) {
      if (this.sampleCanvas.width !== targetW || this.sampleCanvas.height !== targetH) {
        this.sampleCanvas.width = targetW;
        this.sampleCanvas.height = targetH;
      }
      this.sampleCtx.drawImage(this.video, 0, 0, targetW, targetH);
      source = this.sampleCanvas;
    }

    const safeTs = Math.max(this.lastMainTimestampMs + 1, Math.round(nowMs));
    this.lastMainTimestampMs = safeTs;

    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(source, safeTs);
    if (this.simulatedSlowdown) {
      const end = performance.now() + SIMULATED_SLOW_DELAY_MS;
      while (performance.now() < end) {
        // weak-compute simulation only
      }
    }
    const dtInf = performance.now() - t0;

    this.recordVisionInference(dtInf, nowMs);
    this.lastInferenceResultMs = nowMs;

    const rawLandmarks = result.landmarks ?? [];
    const detections: RawHandDetection[] = rawLandmarks.map((lms, idx) => ({
      landmarks: lms,
      score: result.handedness?.[idx]?.[0]?.score ?? 0.9,
    }));

    return this.motion.ingestDetections(detections, nowMs, vw, vh, viewWidth, viewHeight).hands;
  }

  private recordVisionInference(dtInfMs: number, nowMs: number): void {
    this.visionSampleCount++;
    // 首帧通常包含 WebGL Shader 首次编译耗时，跳过首帧冷启动尖峰，避免污染稳态耗时与误降档
    if (this.visionSampleCount === 1 && dtInfMs > 180) {
      this.lastFpsUpdate = nowMs;
      this.frameCounter = 0;
      return;
    }

    this.frameCounter++;
    if (nowMs - this.lastFpsUpdate >= 1000) {
      this.fps = Math.round((this.frameCounter * 1000) / (nowMs - this.lastFpsUpdate));
      this.frameCounter = 0;
      this.lastFpsUpdate = nowMs;
    }

    this.inferenceMs = this.inferenceMs === 0 ? dtInfMs : this.inferenceMs * 0.78 + dtInfMs * 0.22;

    const decision = this.adaptive.update({
      nowMs,
      inferenceMs: this.inferenceMs,
      fps: this.fps,
    });
    if (decision.changed) {
      this.onPerformanceChange?.(decision);
    }

    // 运行期持续严重卡顿自愈：当非模拟弱算力下稳态耗时 >65ms 或 <12 FPS 持续 2.5s 时，自动切换更快后端
    if (
      !this.simulatedSlowdown &&
      !this.runtimeFallbackInProgress &&
      this.visionSampleCount >= RUNTIME_SLOW_MIN_SAMPLES
    ) {
      const criticallySlow =
        this.inferenceMs > RUNTIME_SLOW_INFERENCE_MS ||
        (this.fps > 0 && this.fps < RUNTIME_SLOW_MIN_FPS);
      if (criticallySlow) {
        if (this.slowRuntimeStartMs === null) {
          this.slowRuntimeStartMs = nowMs;
        } else if (nowMs - this.slowRuntimeStartMs >= RUNTIME_SLOW_SUSTAINED_MS) {
          this.attemptedRuntimeBackends.add(`${this.inferenceMode}:${this.delegate}`);
          const next = pickNextRuntimeFallback(
            this.inferenceMode,
            this.delegate,
            this.attemptedRuntimeBackends,
            {
              mainHardwareWebGL2: supportsMainThreadWebGL2(),
              offscreenWorker: supportsOffscreenWorkerInference(),
            },
          );
          this.slowRuntimeStartMs = null;
          if (next) {
            void this.switchRuntimeBackend(next.mode, next.delegate);
          }
        }
      } else {
        this.slowRuntimeStartMs = null;
      }
    }
  }

  private async switchRuntimeBackend(
    targetMode: 'worker' | 'main',
    targetDelegate: 'GPU' | 'CPU',
  ): Promise<void> {
    if (this.runtimeFallbackInProgress || this.status !== 'ready') return;
    this.runtimeFallbackInProgress = true;
    this.slowRuntimeStartMs = null;
    this.attemptedRuntimeBackends.add(`${targetMode}:${targetDelegate}`);
    const gen = this.runtimeGeneration;

    const disposeCurrentBackend = () => {
      this.disposeWorker();
      if (this.landmarker) {
        try {
          this.landmarker.close();
        } catch {
          // ignore close errors
        }
        this.landmarker = null;
      }
    };

    try {
      if (targetMode === 'worker') {
        const loaderConfig = resolveModelLoaderConfig({
          userSourceMode: this.modelSourceMode,
        });
        const workerAssets = await loadVisionAssets({
          variant: 'module',
          config: loaderConfig,
        });
        if (gen !== this.runtimeGeneration || this.status !== 'ready') return;

        disposeCurrentBackend();
        const ok = await this.tryInitWorker(workerAssets, [targetDelegate]);
        if (gen !== this.runtimeGeneration || this.status !== 'ready') {
          this.disposeWorker();
          return;
        }
        if (!ok) {
          throw new Error(`Worker ${targetDelegate} 初始化失败`);
        }
        this.modelSourceLabel = workerAssets.sourceLabel;
        this.modelFromCache = workerAssets.fromCache;
        this.inferenceMode = 'worker';
      } else {
        const mainLoaded = await this.initMainThreadLandmarker(undefined, [targetDelegate], {
          reportProgress: false,
        });
        if (gen !== this.runtimeGeneration || this.status !== 'ready') {
          try {
            mainLoaded.landmarker.close();
          } catch {
            // ignore close errors
          }
          return;
        }
        disposeCurrentBackend();
        this.landmarker = mainLoaded.landmarker;
        this.delegate = mainLoaded.delegate;
        this.modelSourceLabel = mainLoaded.sourceLabel;
        this.modelFromCache = mainLoaded.fromCache;
        this.inferenceMode = 'main';
      }

      this.lastVideoTime = -1;
      this.lastMainTimestampMs = 0;
      this.lastInferenceResultMs = 0;
      this.lastFpsUpdate = performance.now();
      this.frameCounter = 0;
      this.visionSampleCount = 0;
      this.inferenceMs = 0;
      this.fps = 0;
      this.workerInFlight = false;
      this.adaptive.reset();

      const modeBadge = this.inferenceMode === 'worker' ? 'Worker' : '主线程';
      this.setStatus('ready', `体感就绪 (${modeBadge} ${this.delegate} · 已自动切换加速)`);
    } catch {
      // 切换失败时：若原后端仍在运行则保持继续工作，否则保底回到主线程 CPU
      if (
        !this.workerReady &&
        !this.landmarker &&
        gen === this.runtimeGeneration &&
        this.status === 'ready'
      ) {
        try {
          const fallback = await this.initMainThreadLandmarker(undefined, ['CPU'], {
            reportProgress: false,
          });
          if (gen !== this.runtimeGeneration || this.status !== 'ready') {
            try {
              fallback.landmarker.close();
            } catch {
              // ignore close errors
            }
            return;
          }
          this.landmarker = fallback.landmarker;
          this.delegate = fallback.delegate;
          this.modelSourceLabel = fallback.sourceLabel;
          this.modelFromCache = fallback.fromCache;
          this.inferenceMode = 'main';
        } catch {
          if (gen === this.runtimeGeneration && this.status === 'ready') {
            this.setStatus('error', '手势推理切换失败，请点击重试或使用鼠标继续');
          }
        }
      }
    } finally {
      this.runtimeFallbackInProgress = false;
    }
  }

  private analyzeLighting(): void {
    if (!this.lumaCtx || !this.isVideoReady()) return;
    try {
      this.lumaCtx.drawImage(this.video, 0, 0, 32, 24);
      const { data } = this.lumaCtx.getImageData(0, 0, 32, 24);
      let sum = 0;
      const pixels = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }
      this.lightingLuma = sum / pixels;
      if (this.lightingLuma < 42) this.lightingStatus = 'dark';
      else if (this.lightingLuma < 75) this.lightingStatus = 'dim';
      else if (this.lightingLuma > 228) this.lightingStatus = 'overexposed';
      else this.lightingStatus = 'good';
    } catch {
      // ignore canvas read errors
    }
  }
}
