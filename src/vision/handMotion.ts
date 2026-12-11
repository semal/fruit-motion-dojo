import { SENSITIVITY_PROFILES } from '../config/gameConfig';
import {
  HandGestureMode,
  MappingMode,
  NormalizedPoint,
  SensitivityLevel,
  TrackedHand,
  VisionDiagnostics,
} from '../game/types';
import { Point2DFilter } from './oneEuroFilter';
import { analyzeHandPose, mapVideoPointToViewport } from './projection';
import { RawHandDetection } from './workerProtocol';

export const MAX_PREDICTION_BRIDGE_MS = 95;
export const MIN_PREDICTION_SPEED_PX_S = 260;
export const PREDICTION_VELOCITY_DAMPING = 0.78;
export const REACQUIRE_RESET_GAP_MS = 260;

interface HandSlot {
  id: string;
  filter: Point2DFilter;
  lastRawPalmX: number;
  lastRawPalmY: number;
  lastPx: number;
  lastPy: number;
  vx: number;
  vy: number;
  lastDetectedMs: number;
  lastUpdateMs: number;
  gesture: HandGestureMode;
  confidence: number;
  palmScale: number;
}

export interface MotionStepOutput {
  hands: TrackedHand[];
  distanceStatus: VisionDiagnostics['distanceStatus'];
}

/**
 * 纯函数友好、与 DOM 解耦的双手/四手槽位追踪与 95ms 运动模糊预测补帧管线。
 * 同时服务于 Web Worker 离屏推理与主线程回退模式，并可直接做确定性边界单测。
 */
export class HandMotionTracker {
  private mappingMode: MappingMode = 'exact';
  private sensitivity: SensitivityLevel = 'medium';
  private includeSkeleton = false;
  private maxHands = 1;
  private slots: HandSlot[];
  private lastOutput: TrackedHand[] = [];
  private distanceStatus: VisionDiagnostics['distanceStatus'] = 'none';

  constructor(sensitivity: SensitivityLevel = 'medium', mappingMode: MappingMode = 'exact') {
    this.sensitivity = sensitivity;
    this.mappingMode = mappingMode;
    this.slots = this.buildSlots(1);
  }

  private buildSlots(count: number): HandSlot[] {
    const initXs = [0.22, 0.78, 0.35, 0.65];
    const slots: HandSlot[] = [];
    for (let i = 0; i < count; i++) {
      slots.push(this.createSlot(`hand-${i}`, initXs[i] ?? 0.5));
    }
    return slots;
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

  public getMaxHands(): number {
    return this.maxHands;
  }

  /**
   * 动态切换追踪槽位数（单人单手 1 / 单人双手 2 / 双人 4）。保留已有槽位的滤波器状态，避免切换瞬间刀光断裂。
   */
  public setMaxHands(count: 1 | 2 | 4): void {
    if (count === this.maxHands) return;
    this.maxHands = count;
    if (count > this.slots.length) {
      const next = this.buildSlots(count);
      for (let i = 0; i < this.slots.length; i++) {
        next[i] = this.slots[i];
      }
      this.slots = next;
    } else {
      this.slots = this.slots.slice(0, count);
    }
    this.lastOutput = this.lastOutput.filter((h) => this.slots.some((s) => s.id === h.id));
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

  public reset(): void {
    this.lastOutput = [];
    this.distanceStatus = 'none';
    for (const slot of this.slots) {
      slot.filter.reset();
      slot.lastDetectedMs = 0;
      slot.lastUpdateMs = 0;
      slot.vx = 0;
      slot.vy = 0;
      slot.gesture = 'blade';
      slot.confidence = 0;
    }
  }

  public getCurrentHands(): TrackedHand[] {
    return this.lastOutput;
  }

  public getDistanceStatus(): VisionDiagnostics['distanceStatus'] {
    return this.distanceStatus;
  }

  /**
   * 消费一帧原始手部关键点检测结果，更新 1€ 平滑状态并对短时丢帧手进行 <=95ms 惯性补帧。
   */
  public ingestDetections(
    detections: RawHandDetection[],
    nowMs: number,
    videoWidth: number,
    videoHeight: number,
    viewWidth: number,
    viewHeight: number,
  ): MotionStepOutput {
    const matchedSlotIds = new Set<string>();
    const output: TrackedHand[] = [];
    const nowSec = nowMs / 1000;

    if (detections.length > 0) {
      const candidates = detections.slice(0, this.maxHands).map((det) => {
        const lms = det.landmarks;
        const mirroredPalmX = 1 - (lms[0].x + lms[9].x) * 0.5;
        const palmY = (lms[0].y + lms[9].y) * 0.5;
        return { lms, mirroredPalmX, palmY, confidence: det.score };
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
          videoWidth,
          videoHeight,
          viewWidth,
          viewHeight,
          this.mappingMode,
        );

        const gapMs = nowMs - slot.lastDetectedMs;
        if (gapMs > REACQUIRE_RESET_GAP_MS || slot.lastDetectedMs === 0 || gapMs < 0) {
          slot.filter.reset();
          slot.vx = 0;
          slot.vy = 0;
        }

        const smoothed = slot.filter.filter(projected.x, projected.y, nowSec);

        if (slot.lastUpdateMs > 0 && gapMs > 0 && gapMs <= REACQUIRE_RESET_GAP_MS) {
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
            mapVideoPointToViewport(
              pt.x,
              pt.y,
              videoWidth,
              videoHeight,
              viewWidth,
              viewHeight,
              this.mappingMode,
            ),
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

    // 对未匹配到但刚在 <= 95ms 内高速挥动的手执行惯性预测补帧
    for (const slot of this.slots) {
      if (matchedSlotIds.has(slot.id)) continue;
      const predicted = this.tryPredictSlot(slot, nowMs, viewWidth, viewHeight);
      if (predicted) {
        output.push(predicted);
      }
    }

    this.distanceStatus = this.computeDistanceStatus(output);
    this.lastOutput = output;
    return { hands: output, distanceStatus: this.distanceStatus };
  }

  /**
   * 在自适应跳帧或 Worker 异步返回间隙，对滞后手部位置做短时惯性桥接，
   * 避免跳帧期间刀光停滞或断刀。
   */
  public predictDuringGap(
    nowMs: number,
    viewWidth: number,
    viewHeight: number,
    minGapMs = 38,
  ): MotionStepOutput {
    const output: TrackedHand[] = [];
    for (const slot of this.slots) {
      if (slot.lastDetectedMs === 0) continue;
      const lostMs = nowMs - slot.lastDetectedMs;
      if (lostMs < 0) continue;

      if (lostMs < minGapMs) {
        // 刚刚刷新过的帧直接保持最新状态
        const existing = this.lastOutput.find((h) => h.id === slot.id);
        if (existing) {
          output.push(existing);
        }
        continue;
      }

      const predicted = this.tryPredictSlot(slot, nowMs, viewWidth, viewHeight);
      if (predicted) {
        output.push(predicted);
      }
    }

    this.distanceStatus = this.computeDistanceStatus(output);
    this.lastOutput = output;
    return { hands: output, distanceStatus: this.distanceStatus };
  }

  private tryPredictSlot(
    slot: HandSlot,
    nowMs: number,
    viewWidth: number,
    viewHeight: number,
  ): TrackedHand | null {
    if (slot.lastDetectedMs === 0) return null;

    const lostMs = nowMs - slot.lastDetectedMs;
    if (lostMs < 0 || lostMs > MAX_PREDICTION_BRIDGE_MS) {
      return null;
    }

    const speed = Math.hypot(slot.vx, slot.vy);
    if (speed < MIN_PREDICTION_SPEED_PX_S || slot.gesture !== 'blade') {
      return null;
    }

    const dtSec = Math.max(0, Math.min(0.04, (nowMs - slot.lastUpdateMs) / 1000));
    slot.vx *= PREDICTION_VELOCITY_DAMPING;
    slot.vy *= PREDICTION_VELOCITY_DAMPING;
    slot.lastPx = Math.min(viewWidth, Math.max(0, slot.lastPx + slot.vx * dtSec));
    slot.lastPy = Math.min(viewHeight, Math.max(0, slot.lastPy + slot.vy * dtSec));
    slot.lastUpdateMs = nowMs;

    return {
      id: slot.id,
      x: slot.lastPx,
      y: slot.lastPy,
      gesture: slot.gesture,
      confidence: slot.confidence * 0.7,
      palmRadiusNorm: slot.palmScale,
      predicted: true,
    };
  }

  private computeDistanceStatus(hands: TrackedHand[]): VisionDiagnostics['distanceStatus'] {
    if (hands.length === 0) return 'none';
    const avgPalm = hands.reduce((acc, h) => acc + h.palmRadiusNorm, 0) / hands.length;
    if (avgPalm < 0.065) return 'too_far';
    if (avgPalm > 0.34) return 'too_close';
    return 'ok';
  }

  /**
   * 多手槽位分配：单候选走最近活跃槽；多候选做穷举最小代价匹配（N<=4，最多 24 种）。
   */
  private assignSlots<T extends { mirroredPalmX: number; palmY: number }>(
    candidates: T[],
    nowMs: number,
  ): Array<{ slot: HandSlot; candidate: T }> {
    if (candidates.length === 0) return [];

    if (candidates.length === 1) {
      const c = candidates[0];
      const activeSlots = this.slots.filter((s) => s.lastDetectedMs > 0 && nowMs - s.lastDetectedMs < 450);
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

    const n = Math.min(candidates.length, this.slots.length);
    const slotPool = this.slots.slice(0, Math.max(n, Math.min(this.slots.length, this.maxHands)));
    const usedCandidates = candidates.slice(0, n);

    let bestCost = Infinity;
    let bestPairing: Array<{ slot: HandSlot; candidate: T }> = [];

    const permute = (depth: number, usedSlots: boolean[], acc: Array<{ slot: HandSlot; candidate: T }>, cost: number) => {
      if (cost >= bestCost) return;
      if (depth === usedCandidates.length) {
        bestCost = cost;
        bestPairing = acc.slice();
        return;
      }
      const candidate = usedCandidates[depth];
      for (let i = 0; i < slotPool.length; i++) {
        if (usedSlots[i]) continue;
        const slot = slotPool[i];
        const d = Math.hypot(slot.lastRawPalmX - candidate.mirroredPalmX, slot.lastRawPalmY - candidate.palmY);
        usedSlots[i] = true;
        acc.push({ slot, candidate });
        permute(depth + 1, usedSlots, acc, cost + d);
        acc.pop();
        usedSlots[i] = false;
      }
    };

    permute(0, new Array(slotPool.length).fill(false), [], 0);
    return bestPairing;
  }
}
