import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { QUALITY_PROFILES, SENSITIVITY_PROFILES } from '../config/gameConfig';
import {
  HandGestureMode,
  MappingMode,
  NormalizedPoint,
  QualityPreset,
  SensitivityLevel,
  TrackedHand,
  VisionDiagnostics,
} from '../game/types';
import { Point2DFilter } from './oneEuroFilter';
import { analyzeHandPose, mapVideoPointToViewport } from './projection';

const WASM_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://unpkg.com/@mediapipe/tasks-vision@0.10.35/wasm',
];

const MODEL_CDN_URLS = [
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
];

export type TrackerStatus = 'idle' | 'loading' | 'ready' | 'error';

interface HandSlot {
  id: string;
  filter: Point2DFilter;
  lastRawPalmX: number; // mirrored normalized for slot matching
  lastRawPalmY: number;
  lastPx: number;
  lastPy: number;
  vx: number; // viewport px/s
  vy: number; // viewport px/s
  lastDetectedMs: number;
  lastUpdateMs: number;
  gesture: HandGestureMode;
  confidence: number;
  palmScale: number;
}

const MAX_PREDICTION_BRIDGE_MS = 95; // 运动模糊短时惯性补帧窗口

/**
 * 生产级浏览器本地双手体感追踪器（MediaPipe HandLandmarker）
 * 1. 与 Canvas object-fit: cover 像素级对齐（消除 4:3 视频在宽屏上的偏移）
 * 2. 逐指弯曲度 + 迟滞握拳识别，抗倾斜与远近变化
 * 3. 1€ Filter 自适应平滑 + 95ms 运动模糊惯性预测补帧（高速挥砍不断刀）
 * 4. 实时环境光线亮度、手部距离、推理耗时与 FPS 诊断
 */
export class HandTracker {
  private video: HTMLVideoElement;
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private status: TrackerStatus = 'idle';
  private statusMessage = '';
  private delegate: 'GPU' | 'CPU' | 'none' = 'none';

  private lastVideoTime = -1;
  private currentHands: TrackedHand[] = [];
  private fps = 0;
  private frameCounter = 0;
  private lastFpsUpdate = 0;
  private inferenceMs = 0;

  private quality: QualityPreset = 'balanced';
  private mappingMode: MappingMode = 'exact';
  private sensitivity: SensitivityLevel = 'medium';
  private includeSkeleton = false;

  // 环境亮度采样小画布
  private lumaCanvas: HTMLCanvasElement;
  private lumaCtx: CanvasRenderingContext2D | null;
  private lastLumaCheckMs = 0;
  private lightingLuma = 0;
  private lightingStatus: VisionDiagnostics['lightingStatus'] = 'unknown';
  private distanceStatus: VisionDiagnostics['distanceStatus'] = 'none';

  private onStatusChange?: (status: TrackerStatus, msg: string) => void;

  private slots: HandSlot[] = [this.createSlot('hand-0', 0.3), this.createSlot('hand-1', 0.7)];

  constructor(video: HTMLVideoElement, onStatusChange?: (status: TrackerStatus, msg: string) => void) {
    this.video = video;
    this.onStatusChange = onStatusChange;
    this.lumaCanvas = document.createElement('canvas');
    this.lumaCanvas.width = 32;
    this.lumaCanvas.height = 24;
    this.lumaCtx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
  }

  private createSlot(id: string, initX: number): HandSlot {
    const prof = SENSITIVITY_PROFILES[this.sensitivity];
    return {
      id,
      filter: new Point2DFilter(prof.filterMinCutoff, prof.filterBeta, 1.0),
      lastRawPalmX: initX,
      lastRawPalmY: 0.5,
      lastPx: 0,
      lastPy: 0,
      vx: 0,
      vy: 0,
      lastDetectedMs: 0,
      lastUpdateMs: 0,
      gesture: 'blade',
      confidence: 0,
      palmScale: 0.14,
    };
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

  public isVideoReady(): boolean {
    return (
      this.stream !== null &&
      this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      this.video.videoWidth > 0
    );
  }

  public setMappingMode(mode: MappingMode): void {
    this.mappingMode = mode;
  }

  public setIncludeSkeleton(show: boolean): void {
    this.includeSkeleton = show;
  }

  public setSensitivity(level: SensitivityLevel): void {
    this.sensitivity = level;
    const prof = SENSITIVITY_PROFILES[level];
    for (const slot of this.slots) {
      slot.filter = new Point2DFilter(prof.filterMinCutoff, prof.filterBeta, 1.0);
    }
  }

  public async setQuality(preset: QualityPreset): Promise<void> {
    if (this.quality === preset) return;
    this.quality = preset;
    if (this.status === 'ready') {
      this.stopStreamOnly();
      await this.startCameraStream();
    }
  }

  public getDiagnostics(): VisionDiagnostics {
    let predictedHands = 0;
    for (const h of this.currentHands) {
      if (h.predicted) predictedHands++;
    }
    return {
      fps: this.fps,
      inferenceMs: Math.round(this.inferenceMs * 10) / 10,
      lightingLuma: Math.round(this.lightingLuma),
      lightingStatus: this.lightingStatus,
      distanceStatus: this.distanceStatus,
      activeHands: this.currentHands.length,
      predictedHands,
      delegate: this.delegate,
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
      this.setStatus('error', '当前浏览器不支持摄像头（需 Chrome / Edge / Safari 且在 localhost 或 HTTPS 下）');
      return false;
    }

    try {
      this.setStatus('loading', '正在请求摄像头权限...');
      await this.startCameraStream();

      if (!this.landmarker) {
        this.setStatus('loading', '正在从 CDN 加载 MediaPipe 手势识别模型...');
        this.landmarker = await this.initLandmarker();
      }

      this.lastVideoTime = -1;
      this.lastFpsUpdate = performance.now();
      this.frameCounter = 0;
      this.setStatus('ready', '体感就绪 · 挥手出刀 / 握拳弹飞炸弹');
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

  private async initLandmarker(): Promise<HandLandmarker> {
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
    this.currentHands = [];
    this.fps = 0;
    this.inferenceMs = 0;
    this.lightingStatus = 'unknown';
    this.distanceStatus = 'none';
    for (const slot of this.slots) {
      slot.filter.reset();
      slot.lastDetectedMs = 0;
      slot.lastUpdateMs = 0;
      slot.vx = 0;
      slot.vy = 0;
    }
    this.setStatus('idle', '鼠标模式 · 点击右下角开启摄像头体感');
  }

  /**
   * 在 60 FPS 游戏主循环中调用：
   * - 有新视频帧时执行 MediaPipe 推理 + 精确 cover 投影 + 1€ 平滑
   * - 若因高速挥手模糊丢帧 <= 95ms，使用阻尼惯性预测无缝桥接
   */
  public detect(nowMs: number, viewWidth: number, viewHeight: number): TrackedHand[] {
    if (this.status !== 'ready' || !this.landmarker || !this.isVideoReady()) {
      this.currentHands = [];
      return this.currentHands;
    }

    // 定期采样环境光线质量
    if (nowMs - this.lastLumaCheckMs > 1200) {
      this.lastLumaCheckMs = nowMs;
      this.analyzeLighting();
    }

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;

    // 同一视频帧不重复跑推理，但可对高速手部做微小帧间插值
    if (this.video.currentTime === this.lastVideoTime) {
      return this.currentHands;
    }
    this.lastVideoTime = this.video.currentTime;

    this.frameCounter++;
    if (nowMs - this.lastFpsUpdate >= 1000) {
      this.fps = Math.round((this.frameCounter * 1000) / (nowMs - this.lastFpsUpdate));
      this.frameCounter = 0;
      this.lastFpsUpdate = nowMs;
    }

    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(this.video, nowMs);
    const dtInf = performance.now() - t0;
    this.inferenceMs = this.inferenceMs === 0 ? dtInf : this.inferenceMs * 0.8 + dtInf * 0.2;

    const rawLandmarks = result.landmarks ?? [];
    const matchedSlotIds = new Set<string>();
    const output: TrackedHand[] = [];
    const nowSec = nowMs / 1000;

    if (rawLandmarks.length > 0) {
      const candidates = rawLandmarks.map((lms, idx) => {
        const mirroredPalmX = 1 - (lms[0].x + lms[9].x) * 0.5;
        const palmY = (lms[0].y + lms[9].y) * 0.5;
        const confidence = result.handedness?.[idx]?.[0]?.score ?? 0.9;
        return { lms, mirroredPalmX, palmY, confidence };
      });

      const assignments = this.assignSlots(candidates, nowMs);

      for (const { slot, candidate } of assignments) {
        matchedSlotIds.add(slot.id);
        const pose = analyzeHandPose(candidate.lms, slot.gesture);
        slot.gesture = pose.gesture;
        slot.palmScale = pose.palmScale;
        slot.confidence = candidate.confidence;
        slot.lastRawPalmX = candidate.mirroredPalmX;
        slot.lastRawPalmY = candidate.palmY;

        const projected = mapVideoPointToViewport(
          pose.anchorX,
          pose.anchorY,
          vw,
          vh,
          viewWidth,
          viewHeight,
          this.mappingMode,
        );

        const gapMs = nowMs - slot.lastDetectedMs;
        if (gapMs > 260 || slot.lastDetectedMs === 0) {
          slot.filter.reset();
          slot.vx = 0;
          slot.vy = 0;
        }

        const smoothed = slot.filter.filter(projected.x, projected.y, nowSec);

        if (slot.lastUpdateMs > 0 && gapMs <= 260) {
          const dtSec = Math.max(0.008, (nowMs - slot.lastUpdateMs) / 1000);
          const instVx = (smoothed.x - slot.lastPx) / dtSec;
          const instVy = (smoothed.y - slot.lastPy) / dtSec;
          slot.vx = slot.vx * 0.35 + instVx * 0.65;
          slot.vy = slot.vy * 0.35 + instVy * 0.65;
        }

        slot.lastPx = smoothed.x;
        slot.lastPy = smoothed.y;
        slot.lastDetectedMs = nowMs;
        slot.lastUpdateMs = nowMs;

        let skeleton: NormalizedPoint[] | undefined;
        if (this.includeSkeleton) {
          skeleton = candidate.lms.map((pt) =>
            mapVideoPointToViewport(pt.x, pt.y, vw, vh, viewWidth, viewHeight, this.mappingMode),
          );
        }

        output.push({
          id: slot.id,
          x: smoothed.x,
          y: smoothed.y,
          gesture: slot.gesture,
          confidence: slot.confidence,
          palmRadiusNorm: slot.palmScale,
          predicted: false,
          skeleton,
        });
      }
    }

    // 运动模糊短时惯性预测：如果某只高速挥动的手刚丢帧 <= 95ms，平滑外推避免断刀
    for (const slot of this.slots) {
      if (matchedSlotIds.has(slot.id)) continue;
      if (slot.lastDetectedMs === 0) continue;

      const lostMs = nowMs - slot.lastDetectedMs;
      const speed = Math.hypot(slot.vx, slot.vy);
      if (lostMs <= MAX_PREDICTION_BRIDGE_MS && speed >= 260 && slot.gesture === 'blade') {
        const dtSec = Math.min(0.04, (nowMs - slot.lastUpdateMs) / 1000);
        const damping = 0.78;
        slot.vx *= damping;
        slot.vy *= damping;
        slot.lastPx = Math.min(viewWidth, Math.max(0, slot.lastPx + slot.vx * dtSec));
        slot.lastPy = Math.min(viewHeight, Math.max(0, slot.lastPy + slot.vy * dtSec));
        slot.lastUpdateMs = nowMs;

        output.push({
          id: slot.id,
          x: slot.lastPx,
          y: slot.lastPy,
          gesture: slot.gesture,
          confidence: slot.confidence * 0.7,
          palmRadiusNorm: slot.palmScale,
          predicted: true,
        });
      }
    }

    // 更新手部距离诊断
    if (output.length === 0) {
      this.distanceStatus = 'none';
    } else {
      const avgPalm = output.reduce((acc, h) => acc + h.palmRadiusNorm, 0) / output.length;
      if (avgPalm < 0.065) this.distanceStatus = 'too_far';
      else if (avgPalm > 0.34) this.distanceStatus = 'too_close';
      else this.distanceStatus = 'ok';
    }

    this.currentHands = output;
    return this.currentHands;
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

  private assignSlots<T extends { mirroredPalmX: number; palmY: number }>(
    candidates: T[],
    nowMs: number,
  ): Array<{ slot: HandSlot; candidate: T }> {
    if (candidates.length === 1) {
      const c = candidates[0];
      const activeSlots = this.slots.filter((s) => nowMs - s.lastDetectedMs < 450);
      if (activeSlots.length > 0) {
        let best = activeSlots[0];
        let bestDist = Infinity;
        for (const s of activeSlots) {
          const d = Math.hypot(s.lastRawPalmX - c.mirroredPalmX, s.lastRawPalmY - c.palmY);
          if (d < bestDist) {
            bestDist = d;
            best = s;
          }
        }
        return [{ slot: best, candidate: c }];
      }
      return [{ slot: this.slots[0], candidate: c }];
    }

    const [c0, c1] = candidates;
    const [s0, s1] = this.slots;
    const dDirect =
      Math.hypot(s0.lastRawPalmX - c0.mirroredPalmX, s0.lastRawPalmY - c0.palmY) +
      Math.hypot(s1.lastRawPalmX - c1.mirroredPalmX, s1.lastRawPalmY - c1.palmY);
    const dSwap =
      Math.hypot(s0.lastRawPalmX - c1.mirroredPalmX, s0.lastRawPalmY - c1.palmY) +
      Math.hypot(s1.lastRawPalmX - c0.mirroredPalmX, s1.lastRawPalmY - c0.palmY);

    if (dDirect <= dSwap) {
      return [
        { slot: s0, candidate: c0 },
        { slot: s1, candidate: c1 },
      ];
    }
    return [
      { slot: s0, candidate: c1 },
      { slot: s1, candidate: c0 },
    ];
  }
}
