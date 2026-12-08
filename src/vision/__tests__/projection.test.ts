import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from '../oneEuroFilter';
import {
  analyzeHandPose,
  computeVideoCoverRect,
  LandmarkLike,
  mapVideoPointToViewport,
} from '../projection';

function makeOpenHand(): LandmarkLike[] {
  const pts: LandmarkLike[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  pts[0] = { x: 0.5, y: 0.8 }; // wrist
  pts[5] = { x: 0.44, y: 0.58 };
  pts[6] = { x: 0.43, y: 0.45 };
  pts[7] = { x: 0.42, y: 0.36 };
  pts[8] = { x: 0.42, y: 0.28 }; // extended index tip

  pts[9] = { x: 0.5, y: 0.56 }; // middle MCP
  pts[10] = { x: 0.5, y: 0.42 };
  pts[12] = { x: 0.5, y: 0.24 };

  pts[13] = { x: 0.56, y: 0.58 };
  pts[14] = { x: 0.57, y: 0.45 };
  pts[16] = { x: 0.58, y: 0.28 };

  pts[17] = { x: 0.62, y: 0.62 };
  pts[18] = { x: 0.64, y: 0.5 };
  pts[20] = { x: 0.66, y: 0.36 };
  return pts;
}

function makeClosedFist(): LandmarkLike[] {
  const pts: LandmarkLike[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6 }));
  pts[0] = { x: 0.5, y: 0.82 }; // wrist
  pts[5] = { x: 0.44, y: 0.58 };
  pts[6] = { x: 0.44, y: 0.54 };
  pts[7] = { x: 0.45, y: 0.6 };
  pts[8] = { x: 0.46, y: 0.65 }; // curled back toward wrist

  pts[9] = { x: 0.5, y: 0.56 };
  pts[10] = { x: 0.5, y: 0.52 };
  pts[12] = { x: 0.5, y: 0.65 };

  pts[13] = { x: 0.56, y: 0.58 };
  pts[14] = { x: 0.56, y: 0.54 };
  pts[16] = { x: 0.55, y: 0.66 };

  pts[17] = { x: 0.61, y: 0.61 };
  pts[18] = { x: 0.61, y: 0.58 };
  pts[20] = { x: 0.59, y: 0.68 };
  return pts;
}

describe('Vision Projection & Alignment', () => {
  it('computes exact cover crop for 4:3 webcam on 16:9 viewport', () => {
    const rect = computeVideoCoverRect(640, 480, 1280, 720);
    // Scale must match width (2x): dw=1280, dh=960, dy=-120
    expect(rect.dw).toBeCloseTo(1280, 3);
    expect(rect.dh).toBeCloseTo(960, 3);
    expect(rect.dx).toBeCloseTo(0, 3);
    expect(rect.dy).toBeCloseTo(-120, 3);
  });

  it('mirrors horizontally and preserves center alignment in exact mode', () => {
    const center = mapVideoPointToViewport(0.5, 0.5, 640, 480, 1280, 720, 'exact');
    expect(center.x).toBeCloseTo(640, 2);
    expect(center.y).toBeCloseTo(360, 2);

    const rightInRaw = mapVideoPointToViewport(0.75, 0.5, 640, 480, 1280, 720, 'exact');
    // Mirrored -> should appear on left quarter (320px)
    expect(rightInRaw.x).toBeCloseTo(320, 2);
  });

  it('expands reach comfortably in ergonomic mode without escaping viewport bounds', () => {
    const exactPt = mapVideoPointToViewport(0.2, 0.3, 640, 480, 1280, 720, 'exact');
    const ergoPt = mapVideoPointToViewport(0.2, 0.3, 640, 480, 1280, 720, 'ergonomic');
    expect(ergoPt.x).toBeGreaterThan(exactPt.x);
    expect(ergoPt.x).toBeLessThanOrEqual(1280);
    expect(ergoPt.y).toBeGreaterThanOrEqual(0);
  });
});

describe('Hand Gesture Classifier', () => {
  it('detects open hand as blade mode and closed fist as shield mode', () => {
    const open = analyzeHandPose(makeOpenHand(), 'blade');
    expect(open.gesture).toBe('blade');
    expect(open.curledFingers).toBe(0);

    const fist = analyzeHandPose(makeClosedFist(), 'blade');
    expect(fist.gesture).toBe('fist');
    expect(fist.curledFingers).toBe(4);
  });

  it('exits fist back to blade cleanly when hand opens', () => {
    const reopened = analyzeHandPose(makeOpenHand(), 'fist');
    expect(reopened.gesture).toBe('blade');
  });
});

describe('OneEuroFilter', () => {
  it('dampens small stationary jitter while staying responsive to large swings', () => {
    const f = new OneEuroFilter(1.6, 0.06, 1.0);
    f.filter(100, 0);
    const jittered = f.filter(103, 0.033);
    expect(jittered - 100).toBeLessThan(2.5);

    // Rapid swing jump should track aggressively with low lag
    let val = jittered;
    val = f.filter(300, 0.066);
    val = f.filter(500, 0.099);
    expect(val).toBeGreaterThan(420);
  });
});
