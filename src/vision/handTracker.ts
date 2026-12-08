import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { QUALITY_PROFILES } from '../config/gameConfig';
import {
  InferenceThreadMode,
  MappingMode,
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
import {
  RawHandDetection,
  supportsOffscreenWorkerInference,
  WorkerRequest,
  WorkerResponse,
} from './workerProtocol';

const WASM_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://unpkg.com/@mediapipe/tasks-vision@0.10.35/wasm',
];

const MODEL_CDN_URLS = [
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
];

const WORKER_INIT_TIMEOUT_MS = 30000;
const WORKER_FIRST_FRAME_WATCHDOG_MS = 12000;
const WORKER_FRAME_WATCHDOG_MS = 3000;
const SIMULATED_SLOW_DELAY_MS = 34;

export type TrackerStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface HandTrackerCallbacks {
  onStatusChange?: (status: TrackerStatus, msg: string) => void;
  onPerformanceChange?: (decision: AdaptiveDecision) => void;
}

/**
 * 生产级浏览器本地双手体感追踪器（MediaPipe HandLandmarker）
 * 1. 支持 OffscreenCanvas + ImageBitmap 的浏览器自动启用 Web Worker 离屏推理，主线程稳守 60 FPS
 * 2. 不支持或 Worker 初始化异常时无感回退主线程模式，零阻断
 * 3. 自适应性能降级：连续 2s 推理 > 28ms 或 FPS < 22 时平滑降档采样分辨率与跳帧步长
 * 4. 像素级 cover 对齐 + 逐指弯曲握拳识别 + 1€ Filter + 95ms 运动模糊惯性预测补帧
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

  private stream: MediaStream | null = null;
  private status: TrackerStatus = 'idle';
  private statusMessage = '';
  private delegate: 'GPU' | 'CPU' | 'none' = 'none';
  private inferenceMode: InferenceThreadMode = 'none';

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

  private motion = new HandMotionTracker('medium', 'exact');
  private adaptive = new AdaptivePerformanceController();

  // 主线程降采样画布（无需重启摄像头即可平滑降档分辨率）
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D | null;
  // Worker 离屏降采样画布
  private offscreenSampleCanvas: OffscreenCanvas | null = null;
  private offscreenSampleCtx: OffscreenCanvasRenderingContext2D | null = null;

  // 环境亮度采样小画布
  private lumaCanvas: HTMLCanvasElement;
  private lumaCtx: CanvasRenderingContext2D | null;
  private lastLumaCheckMs = 0;
  private lightingLuma = 0;
  private lightingStatus: VisionDiagnostics['lightingStatus'] = 'unknown';

  private onStatusChange?: (status: TrackerStatus, msg: string) => void;
  private onPerformanceChange?: (decision: AdaptiveDecision) => void;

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
    }

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: false });

    this.lumaCanvas = document.createElement('canvas');
    this.lumaCanvas.width = 32;
    this.lumaCanvas.height = 24;
    this.lumaCtx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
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

  public setSimulatedSlowdown(enabled: boolean): void {
    this.simulatedSlowdown = enabled;
    if (!enabled) {
      this.adaptive.reset();
    }
  }

  public isSimulatedSlowdown(): boolean {
    return this.simulatedSlowdown;
  }

  public async setQuality(preset: QualityPreset): Promise<void> {
    if (this.quality === preset) return;
    this.quality = preset;
    this.adaptive.reset();
    if (this.status === 'ready') {
      this.stopStreamOnly();
      await this.startCameraStream();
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
      frameSkip: tier.frameSkip,
      simulatedSlowdown: this.simulatedSlowdown,
    };
  }

  private setStatus(status: TrackerStatus, message: string): void {
    this.status = status;
    this.statusMessage = message;
    this.onStatusChange?.(status, message);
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

    try {
      this.setStatus('loading', '正在请求摄像头权限...');
      await this.startCameraStream();

      this.adaptive.reset();
      this.motion.reset();
      this.workerFallbackTriggered = false;

      if (!this.workerReady && !this.landmarker) {
        if (supportsOffscreenWorkerInference()) {
          this.setStatus('loading', '正在启动 Web Worker 离屏手势推理引擎...');
          const ok = await this.tryInitWorker();
          if (!ok) {
            this.setStatus('loading', '离屏 Worker 不可用，自动回退主线程加载手势模型...');
            this.landmarker = await this.initMainThreadLandmarker();
            this.inferenceMode = 'main';
          }
        } else {
          this.setStatus('loading', '正在加载 MediaPipe 手势识别模型（主线程兼容模式）...');
          this.landmarker = await this.initMainThreadLandmarker();
          this.inferenceMode = 'main';
        }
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
      this.setStatus('ready', `体感就绪 (${modeBadge}) · 挥手出刀 / 握拳弹飞炸弹`);
      return true;
    } catch (err) {
      this.stopStreamOnly();
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Permission') || msg.includes('NotAllowed')) {
        this.setStatus('error', '摄像头权限被拒绝，已保持鼠标模式');
      } else {
        this.setStatus('error', `体感启动失败（可继续鼠标畅玩）：${msg.slice(0, 60)}`);
      }
      return false;
    }
  }

  private tryInitWorker(): Promise<boolean> {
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
          wasmUrls: WASM_CDN_URLS,
          modelUrls: MODEL_CDN_URLS,
          numHands: 2,
          minConfidence: 0.42,
        };
        worker.postMessage(initReq);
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
    this.disposeWorker();
    try {
      if (!this.landmarker) {
        this.landmarker = await this.initMainThreadLandmarker();
      }
      this.inferenceMode = 'main';
      this.setStatus('ready', '离屏 Worker 异常，已无感切换至主线程推理');
    } catch {
      this.setStatus('error', '手势推理中断，请点击重试或使用鼠标继续');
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

  private async initMainThreadLandmarker(): Promise<HandLandmarker> {
    let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
    let lastErr: unknown;

    for (const wasmUrl of WASM_CDN_URLS) {
      try {
        vision = await FilesetResolver.forVisionTasks(wasmUrl);
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!vision) {
      throw lastErr ?? new Error('无法从 CDN 加载 MediaPipe WASM');
    }

    for (const modelUrl of MODEL_CDN_URLS) {
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          const lm = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelUrl,
              delegate,
            },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.42,
            minHandPresenceConfidence: 0.42,
            minTrackingConfidence: 0.42,
          });
          this.delegate = delegate;
          return lm;
        } catch (e) {
          lastErr = e;
        }
      }
    }
    throw lastErr ?? new Error('无法加载手势模型');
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
    if (hasNewVideoFrame) {
      this.lastVideoTime = this.video.currentTime;
      const shouldDispatch = !this.workerInFlight && this.adaptive.shouldProcessFrame();
      if (shouldDispatch) {
        this.dispatchFrameToWorker(nowMs, vw, vh);
      }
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
    const { width: targetW, height: targetH } = computeScaledDimensions(vw, vh, tier.resolutionScale);
    this.effectiveResLabel =
      tier.resolutionScale < 0.999
        ? `${targetW}×${targetH} (${Math.round(tier.resolutionScale * 100)}%)`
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
    const { width: targetW, height: targetH } = computeScaledDimensions(vw, vh, tier.resolutionScale);
    this.effectiveResLabel =
      tier.resolutionScale < 0.999
        ? `${targetW}×${targetH} (${Math.round(tier.resolutionScale * 100)}%)`
        : `${vw}×${vh}`;

    let source: HTMLVideoElement | HTMLCanvasElement = this.video;
    if (tier.resolutionScale < 0.999 && this.sampleCtx) {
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
