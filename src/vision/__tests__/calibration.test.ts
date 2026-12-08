import { describe, expect, it } from 'vitest';
import { TrackedHand, VisionDiagnostics } from '../../game/types';
import { CalibrationGuide, FIST_HOLD_TARGET_MS } from '../calibration';

function makeDiag(overrides: Partial<VisionDiagnostics> = {}): VisionDiagnostics {
  return {
    fps: 30,
    renderFps: 60,
    inferenceMs: 12,
    lightingLuma: 135,
    lightingStatus: 'good',
    distanceStatus: 'ok',
    activeHands: 1,
    predictedHands: 0,
    delegate: 'GPU',
    inferenceMode: 'worker',
    adaptiveTierLevel: 0,
    adaptiveTierLabel: '全速原生',
    effectiveResolution: '640×480',
    frameSkip: 0,
    simulatedSlowdown: false,
    ...overrides,
  };
}

function makeHand(gesture: 'blade' | 'fist', x = 640, y = 374): TrackedHand {
  return {
    id: 'hand-0',
    x,
    y,
    gesture,
    confidence: 0.95,
    palmRadiusNorm: 0.16,
    predicted: false,
  };
}

describe('CalibrationGuide (3-second interactive onboarding)', () => {
  it('completes all 3 steps smoothly: slash target -> hold fist 0.5s -> environment green light', () => {
    const guide = new CalibrationGuide();
    guide.start(1280, 720);
    expect(guide.isActive()).toBe(true);

    const initSnap = guide.getSnapshot();
    expect(initSnap.stage).toBe('slash');
    expect(initSnap.stepIndex).toBe(1);

    // Step 1a: 手在靶附近但速度不足（无 activeSegments），给出加速提示但不通过
    guide.update(16, [makeHand('blade', initSnap.targetX, initSnap.targetY)], [], makeDiag());
    expect(guide.getSnapshot().slashVerified).toBe(false);
    expect(guide.getSnapshot().subtext).toContain('再快一点');

    // Step 1b: 有效挥刀划过测试靶 -> 通过 Step 1
    const slashEv = guide.update(
      16,
      [makeHand('blade', initSnap.targetX + 80, initSnap.targetY)],
      [
        {
          trackId: 'hand-0',
          x1: initSnap.targetX - 100,
          y1: initSnap.targetY,
          x2: initSnap.targetX + 100,
          y2: initSnap.targetY,
          speed: 920,
          angle: 0,
        },
      ],
      makeDiag(),
    );
    expect(slashEv.slashPassed).toBeDefined();
    expect(guide.getSnapshot().slashVerified).toBe(true);

    // 短暂庆祝节拍后自动进入 Step 2
    for (let i = 0; i < 4; i++) {
      guide.update(100, [], [], makeDiag());
    }
    expect(guide.getSnapshot().stage).toBe('fist');
    expect(guide.getSnapshot().stepIndex).toBe(2);

    // Step 2: 握拳保持 0.5 秒点亮护盾（中途短暂松开只温和回退不直接归零）
    guide.update(100, [makeHand('fist')], [], makeDiag());
    guide.update(100, [makeHand('fist')], [], makeDiag());
    guide.update(100, [makeHand('fist')], [], makeDiag());
    expect(guide.getSnapshot().fistProgress).toBeCloseTo(300 / FIST_HOLD_TARGET_MS, 2);

    guide.update(50, [makeHand('blade')], [], makeDiag()); // 短暂抖动
    expect(guide.getSnapshot().fistProgress).toBeGreaterThan(0.45);

    let fistPassed = false;
    for (let i = 0; i < 4; i++) {
      const ev = guide.update(100, [makeHand('fist')], [], makeDiag());
      if (ev.fistPassed) {
        fistPassed = true;
        break;
      }
    }
    expect(fistPassed).toBe(true);
    expect(guide.getSnapshot().stage).toBe('environment');
    expect(guide.getSnapshot().stepIndex).toBe(3);

    // Step 3: 站位与光线双绿灯自动完成
    expect(guide.getSnapshot().lightCheck).toBe('green');
    expect(guide.getSnapshot().distanceCheck).toBe('green');

    let finished = false;
    for (let i = 0; i < 12; i++) {
      const ev = guide.update(100, [makeHand('blade')], [], makeDiag());
      if (ev.finished) {
        finished = true;
        break;
      }
    }
    expect(finished).toBe(true);
    expect(guide.isActive()).toBe(false);
    expect(guide.getSnapshot().stage).toBe('done');
  });

  it('never traps user in suboptimal lighting during Step 3', () => {
    const guide = new CalibrationGuide();
    guide.start(1280, 720);
    const s = guide.getSnapshot();

    // 快速走完 Step 1 & Step 2
    guide.update(
      16,
      [],
      [{ trackId: 'hand-0', x1: s.targetX - 80, y1: s.targetY, x2: s.targetX + 80, y2: s.targetY, speed: 800, angle: 0 }],
      makeDiag({ lightingStatus: 'dark', distanceStatus: 'too_far' }),
    );
    for (let i = 0; i < 5; i++) guide.update(100, [], [], makeDiag({ lightingStatus: 'dark', distanceStatus: 'too_far' }));
    for (let i = 0; i < 6; i++) {
      guide.update(100, [makeHand('fist')], [], makeDiag({ lightingStatus: 'dark', distanceStatus: 'too_far' }));
    }
    expect(guide.getSnapshot().stage).toBe('environment');
    expect(guide.getSnapshot().lightCheck).toBe('warn');
    expect(guide.getSnapshot().distanceCheck).toBe('warn');

    let finished = false;
    for (let i = 0; i < 20; i++) {
      const ev = guide.update(
        100,
        [makeHand('blade')],
        [],
        makeDiag({ lightingStatus: 'dark', distanceStatus: 'too_far' }),
      );
      if (ev.finished) {
        finished = true;
        break;
      }
    }
    expect(finished).toBe(true);
    expect(guide.isActive()).toBe(false);
  });

  it('supports instant one-click skip from any stage', () => {
    const guide = new CalibrationGuide();
    guide.start(1280, 720);
    expect(guide.isActive()).toBe(true);

    guide.skip();
    expect(guide.isActive()).toBe(false);
    expect(guide.getSnapshot().stage).toBe('skipped');
  });
});
