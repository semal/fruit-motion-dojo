import { describe, expect, it } from 'vitest';
import {
  AdaptivePerformanceController,
  computeScaledDimensions,
  PERFORMANCE_TIERS,
} from '../adaptivePerformance';
import { supportsOffscreenWorkerInference } from '../workerProtocol';

describe('AdaptivePerformanceController', () => {
  it('degrades smoothly after 2 seconds of inference latency > 28ms', () => {
    const ctrl = new AdaptivePerformanceController();
    expect(ctrl.getTier().level).toBe(0);

    // 持续 1.9 秒高延迟尚不触发降档
    expect(ctrl.update({ nowMs: 1000, inferenceMs: 32, fps: 30 }).changed).toBe(false);
    expect(ctrl.update({ nowMs: 2900, inferenceMs: 35, fps: 30 }).changed).toBe(false);
    expect(ctrl.getTier().level).toBe(0);

    // 达到连续 2000ms 时触发降档至 level 1（75% 采样）
    const dec = ctrl.update({ nowMs: 3000, inferenceMs: 34, fps: 30 });
    expect(dec.changed).toBe(true);
    expect(dec.direction).toBe('degraded');
    expect(dec.reason).toBe('high_latency');
    expect(dec.tier.level).toBe(1);
    expect(dec.tier.resolutionScale).toBe(0.75);
    expect(dec.notice).toContain('降采样 75%');
  });

  it('degrades smoothly after 2 seconds of FPS < 22 while ignoring unmeasured fps=0', () => {
    const ctrl = new AdaptivePerformanceController();

    // 冷启动 fps === 0 不应误触发低帧率降档
    expect(ctrl.update({ nowMs: 0, inferenceMs: 15, fps: 0 }).changed).toBe(false);
    expect(ctrl.update({ nowMs: 3000, inferenceMs: 15, fps: 0 }).changed).toBe(false);
    expect(ctrl.getTier().level).toBe(0);

    // 持续 2s 低于 22 FPS 触发降档
    expect(ctrl.update({ nowMs: 4000, inferenceMs: 20, fps: 18 }).changed).toBe(false);
    const dec = ctrl.update({ nowMs: 6000, inferenceMs: 21, fps: 19 });
    expect(dec.changed).toBe(true);
    expect(dec.direction).toBe('degraded');
    expect(dec.reason).toBe('low_fps');
    expect(dec.tier.level).toBe(1);
  });

  it('resets overload timer on brief latency spikes shorter than 2 seconds', () => {
    const ctrl = new AdaptivePerformanceController();

    ctrl.update({ nowMs: 1000, inferenceMs: 36, fps: 30 });
    ctrl.update({ nowMs: 2500, inferenceMs: 36, fps: 30 }); // 1.5s
    // 短暂恢复正常 -> 过载计时清零
    const ok = ctrl.update({ nowMs: 2600, inferenceMs: 14, fps: 30 });
    expect(ok.overloadDurationMs).toBe(0);
    expect(ok.changed).toBe(false);

    // 再次出现 1.5s 高延迟仍不应误降档
    ctrl.update({ nowMs: 3000, inferenceMs: 36, fps: 30 });
    const afterSpike = ctrl.update({ nowMs: 4500, inferenceMs: 36, fps: 30 });
    expect(afterSpike.changed).toBe(false);
    expect(ctrl.getTier().level).toBe(0);
  });

  it('cascades down to ultra_safe tier under sustained weak compute without overflowing', () => {
    const ctrl = new AdaptivePerformanceController({ cooldownMs: 3000 });

    // Tier 0 -> 1 at t=2000
    ctrl.update({ nowMs: 0, inferenceMs: 40, fps: 16 });
    expect(ctrl.update({ nowMs: 2000, inferenceMs: 40, fps: 16 }).tier.level).toBe(1);

    // 冷却期（3000ms）内即使持续高延迟满 2s 也不连跳多档
    expect(ctrl.update({ nowMs: 2500, inferenceMs: 42, fps: 15 }).changed).toBe(false);
    expect(ctrl.update({ nowMs: 4500, inferenceMs: 42, fps: 15 }).changed).toBe(false);

    // 冷却期过后持续过载 -> Tier 2 (skip1)
    expect(ctrl.update({ nowMs: 5200, inferenceMs: 42, fps: 15 }).tier.level).toBe(2);
    expect(ctrl.getTier().frameSkip).toBe(1);

    // 继续弱算力 -> Tier 3 (ultra_safe)
    ctrl.update({ nowMs: 8500, inferenceMs: 45, fps: 14 });
    expect(ctrl.update({ nowMs: 10500, inferenceMs: 45, fps: 14 }).tier.level).toBe(
      PERFORMANCE_TIERS.length - 1,
    );
    expect(ctrl.getTier().frameSkip).toBe(2);

    // 已达最低档后持续高负载不会报错或越界
    ctrl.update({ nowMs: 14000, inferenceMs: 80, fps: 10 });
    const clamped = ctrl.update({ nowMs: 17000, inferenceMs: 80, fps: 10 });
    expect(clamped.changed).toBe(false);
    expect(clamped.tier.level).toBe(PERFORMANCE_TIERS.length - 1);
  });

  it('enforces exact frame-skip cadence across performance tiers', () => {
    const ctrl = new AdaptivePerformanceController({ cooldownMs: 0, sustainedDegradeMs: 100 });

    // Level 0 (frameSkip=0): 每帧都处理
    expect([0, 1, 2, 3].map(() => ctrl.shouldProcessFrame())).toEqual([true, true, true, true]);

    // 降档至 Level 2 (frameSkip=1): 隔帧处理（1/2）
    ctrl.update({ nowMs: 0, inferenceMs: 35, fps: 20 });
    ctrl.update({ nowMs: 200, inferenceMs: 35, fps: 20 }); // level 1
    ctrl.update({ nowMs: 300, inferenceMs: 35, fps: 20 });
    ctrl.update({ nowMs: 500, inferenceMs: 35, fps: 20 }); // level 2
    expect(ctrl.getTier().frameSkip).toBe(1);
    const skip1Pattern = Array.from({ length: 6 }, () => ctrl.shouldProcessFrame());
    expect(skip1Pattern.filter(Boolean).length).toBe(3);

    // 降档至 Level 3 (frameSkip=2): 每 3 帧处理 1 帧（1/3）
    ctrl.update({ nowMs: 600, inferenceMs: 35, fps: 20 });
    ctrl.update({ nowMs: 800, inferenceMs: 35, fps: 20 }); // level 3
    expect(ctrl.getTier().frameSkip).toBe(2);
    const skip2Pattern = Array.from({ length: 6 }, () => ctrl.shouldProcessFrame());
    expect(skip2Pattern.filter(Boolean).length).toBe(2);
  });

  it('recovers smoothly after sustained healthy performance and supports reset()', () => {
    const ctrl = new AdaptivePerformanceController({
      cooldownMs: 1000,
      sustainedDegradeMs: 1000,
      recoveryStableMs: 4000,
    });

    ctrl.update({ nowMs: 0, inferenceMs: 35, fps: 20 });
    expect(ctrl.update({ nowMs: 1000, inferenceMs: 35, fps: 20 }).tier.level).toBe(1);

    // 连续 4s 非常流畅（<15ms 且 >=26 FPS）后平滑回升一档
    expect(ctrl.update({ nowMs: 2500, inferenceMs: 10, fps: 30 }).changed).toBe(false);
    const rec = ctrl.update({ nowMs: 6500, inferenceMs: 10, fps: 30 });
    expect(rec.changed).toBe(true);
    expect(rec.direction).toBe('recovered');
    expect(rec.tier.level).toBe(0);

    // reset 恢复初始状态
    ctrl.update({ nowMs: 8000, inferenceMs: 35, fps: 18 });
    ctrl.update({ nowMs: 9200, inferenceMs: 35, fps: 18 });
    expect(ctrl.getTier().level).toBe(1);
    ctrl.reset();
    expect(ctrl.getTier().level).toBe(0);
  });

  it('computes even, bounded scaled dimensions', () => {
    expect(computeScaledDimensions(640, 480, 1.0)).toEqual({ width: 640, height: 480 });
    const d75 = computeScaledDimensions(640, 480, 0.75);
    expect(d75).toEqual({ width: 480, height: 360 });
    const dOdd = computeScaledDimensions(641, 481, 0.6);
    expect(dOdd.width % 2).toBe(0);
    expect(dOdd.height % 2).toBe(0);
    // 过小缩放保底不低于 160x120
    const dMin = computeScaledDimensions(320, 240, 0.25);
    expect(dMin.width).toBeGreaterThanOrEqual(160);
    expect(dMin.height).toBeGreaterThanOrEqual(120);
  });

  it('scales FPS thresholds by frameSkip stride to prevent death-spiral and allow recovery', () => {
    const ctrl = new AdaptivePerformanceController({
      cooldownMs: 0,
      sustainedDegradeMs: 100,
      recoveryStableMs: 500,
    });

    // 降档至 Tier 2 (frameSkip=1, stride=2)
    ctrl.update({ nowMs: 0, inferenceMs: 35, fps: 18 });
    ctrl.update({ nowMs: 150, inferenceMs: 35, fps: 18 }); // Tier 1
    ctrl.update({ nowMs: 200, inferenceMs: 35, fps: 18 });
    ctrl.update({ nowMs: 350, inferenceMs: 35, fps: 18 }); // Tier 2 (frameSkip=1)
    expect(ctrl.getTier().level).toBe(2);
    expect(ctrl.getTier().frameSkip).toBe(1);

    // 在 frameSkip=1 下，30 FPS 摄像头最高只能 15 FPS；fps=14 且推理 12ms 不应继续降档到 Tier 3
    expect(ctrl.update({ nowMs: 500, inferenceMs: 12, fps: 14 }).changed).toBe(false);
    expect(ctrl.update({ nowMs: 800, inferenceMs: 12, fps: 14 }).changed).toBe(false);
    expect(ctrl.getTier().level).toBe(2);

    // 持续稳定 500ms（14 >= 26/2 = 13）后应能平滑回升至 Tier 1
    const rec = ctrl.update({ nowMs: 1050, inferenceMs: 12, fps: 14 });
    expect(rec.changed).toBe(true);
    expect(rec.direction).toBe('recovered');
    expect(rec.tier.level).toBe(1);
  });
});

describe('Worker Capability Detection', () => {
  it('returns true only when Worker, OffscreenCanvas and createImageBitmap are available', () => {
    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
    }

    expect(
      supportsOffscreenWorkerInference({
        Worker: (function () {}) as unknown as typeof Worker,
        OffscreenCanvas: MockOffscreenCanvas as unknown as typeof OffscreenCanvas,
        createImageBitmap: (() => Promise.resolve({} as ImageBitmap)) as typeof createImageBitmap,
      }),
    ).toBe(true);

    // 缺失 OffscreenCanvas 时自动回退主线程
    expect(
      supportsOffscreenWorkerInference({
        Worker: (function () {}) as unknown as typeof Worker,
        createImageBitmap: (() => Promise.resolve({} as ImageBitmap)) as typeof createImageBitmap,
      }),
    ).toBe(false);

    // 缺失 createImageBitmap 时自动回退主线程
    expect(
      supportsOffscreenWorkerInference({
        Worker: (function () {}) as unknown as typeof Worker,
        OffscreenCanvas: MockOffscreenCanvas as unknown as typeof OffscreenCanvas,
      }),
    ).toBe(false);
  });
});
