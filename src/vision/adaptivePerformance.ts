export type AdaptiveTierId = 'full' | 'scaled' | 'skip1' | 'ultra_safe';

export interface PerformanceTierConfig {
  level: number;
  id: AdaptiveTierId;
  label: string;
  resolutionScale: number;
  /** 0 = 每帧推理，1 = 隔 1 帧推理（1/2），2 = 隔 2 帧推理（1/3） */
  frameSkip: number;
}

export const PERFORMANCE_TIERS: readonly PerformanceTierConfig[] = [
  { level: 0, id: 'full', label: '全速原生', resolutionScale: 1.0, frameSkip: 0 },
  { level: 1, id: 'scaled', label: '降采样 75%', resolutionScale: 0.75, frameSkip: 0 },
  { level: 2, id: 'skip1', label: '降采样 60% · 隔帧', resolutionScale: 0.6, frameSkip: 1 },
  { level: 3, id: 'ultra_safe', label: '极速保帧 50% · 1/3', resolutionScale: 0.5, frameSkip: 2 },
] as const;

export interface AdaptivePerformanceOptions {
  inferenceThresholdMs?: number;
  minFps?: number;
  sustainedDegradeMs?: number;
  cooldownMs?: number;
  recoveryStableMs?: number;
  recoveryInferenceMs?: number;
  recoveryMinFps?: number;
  allowRecovery?: boolean;
}

export interface PerformanceSample {
  nowMs: number;
  inferenceMs: number;
  fps: number;
}

export interface AdaptiveDecision {
  tier: PerformanceTierConfig;
  changed: boolean;
  direction: 'degraded' | 'recovered' | 'unchanged';
  reason?: 'high_latency' | 'low_fps' | 'recovered';
  notice?: string;
  overloadDurationMs: number;
}

/**
 * 计算按比例缩放后的偶数采样尺寸，避免 WebGL / MediaPipe 纹理奇数对齐或过小异常。
 */
export function computeScaledDimensions(
  sourceWidth: number,
  sourceHeight: number,
  scale: number,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(sourceWidth));
  const safeH = Math.max(1, Math.round(sourceHeight));
  const clampedScale = Math.max(0.25, Math.min(1, scale));
  if (clampedScale >= 0.999) {
    return { width: safeW, height: safeH };
  }
  const minW = Math.min(safeW, 160);
  const minH = Math.min(safeH, 120);
  const rawW = Math.max(minW, Math.round(safeW * clampedScale));
  const rawH = Math.max(minH, Math.round(safeH * clampedScale));
  const evenW = rawW - (rawW % 2);
  const evenH = rawH - (rawH % 2);
  return {
    width: Math.max(2, evenW),
    height: Math.max(2, evenH),
  };
}

/**
 * 自适应性能降级状态机：
 * 当连续 2 秒推理耗时 > 28ms 或视觉 FPS < 22 时，自动平滑降档采样分辨率与跳帧步长，
 * 避免低配设备/集成显卡主线程或推理队列卡顿影响切果判定。
 */
export class AdaptivePerformanceController {
  private readonly inferenceThresholdMs: number;
  private readonly minFps: number;
  private readonly sustainedDegradeMs: number;
  private readonly cooldownMs: number;
  private readonly recoveryStableMs: number;
  private readonly recoveryInferenceMs: number;
  private readonly recoveryMinFps: number;
  private readonly allowRecovery: boolean;

  private tierIndex = 0;
  private overloadStartMs: number | null = null;
  private overloadReason: 'high_latency' | 'low_fps' | null = null;
  private healthyStartMs: number | null = null;
  private lastTransitionMs = -Infinity;
  private frameCounter = 0;

  constructor(options: AdaptivePerformanceOptions = {}) {
    this.inferenceThresholdMs = options.inferenceThresholdMs ?? 28;
    this.minFps = options.minFps ?? 22;
    this.sustainedDegradeMs = options.sustainedDegradeMs ?? 2000;
    this.cooldownMs = options.cooldownMs ?? 3000;
    this.recoveryStableMs = options.recoveryStableMs ?? 8000;
    this.recoveryInferenceMs = options.recoveryInferenceMs ?? 15;
    this.recoveryMinFps = options.recoveryMinFps ?? 26;
    this.allowRecovery = options.allowRecovery ?? true;
  }

  public getTier(): PerformanceTierConfig {
    return PERFORMANCE_TIERS[this.tierIndex];
  }

  public reset(): void {
    this.tierIndex = 0;
    this.overloadStartMs = null;
    this.overloadReason = null;
    this.healthyStartMs = null;
    this.lastTransitionMs = -Infinity;
    this.frameCounter = 0;
  }

  /**
   * 决定当前新视频帧是否提交推理（根据当前档位 frameSkip 均匀跳帧）
   */
  public shouldProcessFrame(): boolean {
    const stride = this.getTier().frameSkip + 1;
    const process = this.frameCounter % stride === 0;
    this.frameCounter = (this.frameCounter + 1) % 1000000;
    return process;
  }

  public update(sample: PerformanceSample): AdaptiveDecision {
    const { nowMs, inferenceMs, fps } = sample;
    const currentTier = this.getTier();
    const stride = currentTier.frameSkip + 1;
    const effectiveMinFps = this.minFps / stride;
    const effectiveRecoveryMinFps = this.recoveryMinFps / stride;

    const highLatency = inferenceMs > this.inferenceThresholdMs;
    // fps === 0 表示首个统计周期尚未完成，仅在已采集到有效帧率时触发 low_fps 判定；
    // 按当前跳帧步长折算阈值，避免跳帧本身导致 fps 永久低于 minFps 而连环降档/无法回升
    const lowFps = fps > 0 && fps < effectiveMinFps;
    const overloaded = highLatency || lowFps;

    const inCooldown = nowMs - this.lastTransitionMs < this.cooldownMs;

    if (overloaded) {
      this.healthyStartMs = null;
      if (this.overloadStartMs === null) {
        this.overloadStartMs = nowMs;
      }
      // 优先记录高延迟原因，其次低帧率
      this.overloadReason = highLatency ? 'high_latency' : 'low_fps';
      const overloadDurationMs = Math.max(0, nowMs - this.overloadStartMs);

      if (
        !inCooldown &&
        overloadDurationMs >= this.sustainedDegradeMs &&
        this.tierIndex < PERFORMANCE_TIERS.length - 1
      ) {
        this.tierIndex++;
        this.overloadStartMs = null;
        this.lastTransitionMs = nowMs;
        const nextTier = this.getTier();
        const reason = this.overloadReason;
        const metricText =
          reason === 'high_latency'
            ? `推理耗时 ${Math.round(inferenceMs)}ms`
            : `视觉帧率 ${Math.round(fps)} FPS`;
        return {
          tier: nextTier,
          changed: true,
          direction: 'degraded',
          reason,
          notice: `检测到高负载（${metricText}），已平滑降档至「${nextTier.label}」保持流畅`,
          overloadDurationMs,
        };
      }

      return {
        tier: this.getTier(),
        changed: false,
        direction: 'unchanged',
        overloadDurationMs,
      };
    }

    // 指标恢复正常，清空过载计时
    this.overloadStartMs = null;
    this.overloadReason = null;

    // 若已处于降档状态且持续非常流畅，允许温和回升一档
    const veryHealthy =
      this.allowRecovery &&
      this.tierIndex > 0 &&
      inferenceMs > 0 &&
      inferenceMs <= this.recoveryInferenceMs &&
      (fps === 0 || fps >= effectiveRecoveryMinFps);

    if (veryHealthy) {
      if (this.healthyStartMs === null) {
        this.healthyStartMs = nowMs;
      }
      const healthyDurationMs = nowMs - this.healthyStartMs;
      if (!inCooldown && healthyDurationMs >= this.recoveryStableMs) {
        this.tierIndex--;
        this.healthyStartMs = null;
        this.lastTransitionMs = nowMs;
        const nextTier = this.getTier();
        return {
          tier: nextTier,
          changed: true,
          direction: 'recovered',
          reason: 'recovered',
          notice: `算力充裕，已自动回升至「${nextTier.label}」`,
          overloadDurationMs: 0,
        };
      }
    } else {
      this.healthyStartMs = null;
    }

    return {
      tier: this.getTier(),
      changed: false,
      direction: 'unchanged',
      overloadDurationMs: 0,
    };
  }
}
