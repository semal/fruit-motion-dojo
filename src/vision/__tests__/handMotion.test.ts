import { describe, expect, it } from 'vitest';
import {
  HandMotionTracker,
  MAX_PREDICTION_BRIDGE_MS,
  REACQUIRE_RESET_GAP_MS,
} from '../handMotion';
import { LandmarkLike } from '../projection';

function makeHandAt(centerX: number, centerY: number, scale = 0.2, fist = false): LandmarkLike[] {
  const pts: LandmarkLike[] = Array.from({ length: 21 }, () => ({ x: centerX, y: centerY }));
  pts[0] = { x: centerX, y: centerY + scale * 1.1 }; // wrist
  pts[9] = { x: centerX, y: centerY }; // middle MCP

  if (!fist) {
    // Open blade hand
    pts[5] = { x: centerX - scale * 0.3, y: centerY + scale * 0.1 };
    pts[6] = { x: centerX - scale * 0.32, y: centerY - scale * 0.45 };
    pts[7] = { x: centerX - scale * 0.34, y: centerY - scale * 0.85 };
    pts[8] = { x: centerX - scale * 0.35, y: centerY - scale * 1.2 };

    pts[10] = { x: centerX, y: centerY - scale * 0.55 };
    pts[12] = { x: centerX, y: centerY - scale * 1.3 };

    pts[13] = { x: centerX + scale * 0.3, y: centerY + scale * 0.1 };
    pts[14] = { x: centerX + scale * 0.32, y: centerY - scale * 0.45 };
    pts[16] = { x: centerX + scale * 0.35, y: centerY - scale * 1.2 };

    pts[17] = { x: centerX + scale * 0.55, y: centerY + scale * 0.25 };
    pts[18] = { x: centerX + scale * 0.6, y: centerY - scale * 0.2 };
    pts[20] = { x: centerX + scale * 0.65, y: centerY - scale * 0.85 };
  } else {
    // Closed fist
    pts[5] = { x: centerX - scale * 0.28, y: centerY + scale * 0.1 };
    pts[6] = { x: centerX - scale * 0.28, y: centerY - scale * 0.1 };
    pts[7] = { x: centerX - scale * 0.22, y: centerY + scale * 0.22 };
    pts[8] = { x: centerX - scale * 0.18, y: centerY + scale * 0.42 };

    pts[10] = { x: centerX, y: centerY - scale * 0.15 };
    pts[12] = { x: centerX, y: centerY + scale * 0.42 };

    pts[13] = { x: centerX + scale * 0.28, y: centerY + scale * 0.1 };
    pts[14] = { x: centerX + scale * 0.28, y: centerY - scale * 0.1 };
    pts[16] = { x: centerX + scale * 0.22, y: centerY + scale * 0.44 };

    pts[17] = { x: centerX + scale * 0.5, y: centerY + scale * 0.22 };
    pts[18] = { x: centerX + scale * 0.5, y: centerY + scale * 0.08 };
    pts[20] = { x: centerX + scale * 0.42, y: centerY + scale * 0.52 };
  }
  return pts;
}

describe('HandMotionTracker Motion-Blur Prediction Boundaries', () => {
  it('bridges fast blade motion up to exactly 95ms and stops at 96ms', () => {
    const tracker = new HandMotionTracker('medium', 'exact');

    // 建立高速向右挥砍速度（注意原始 X 减小 -> 镜像后屏幕 X 增大）
    tracker.ingestDetections([{ landmarks: makeHandAt(0.7, 0.5), score: 0.95 }], 1000, 640, 480, 1280, 720);
    const frame2 = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.55, 0.5), score: 0.95 }],
      1033,
      640,
      480,
      1280,
      720,
    );
    expect(frame2.hands).toHaveLength(1);
    expect(frame2.hands[0].predicted).toBe(false);
    const xAtLastDetect = frame2.hands[0].x;

    // 丢失 32ms：仍在 95ms 窗口内，应执行惯性外推补帧
    const pred1 = tracker.ingestDetections([], 1065, 640, 480, 1280, 720);
    expect(pred1.hands).toHaveLength(1);
    expect(pred1.hands[0].predicted).toBe(true);
    expect(pred1.hands[0].x).toBeGreaterThan(xAtLastDetect);
    expect(pred1.hands[0].confidence).toBeLessThan(0.95);

    // 恰好在 95ms 边界（1033 + 95 = 1128ms）：仍允许桥接
    const atExactBoundary = tracker.ingestDetections(
      [],
      1033 + MAX_PREDICTION_BRIDGE_MS,
      640,
      480,
      1280,
      720,
    );
    expect(atExactBoundary.hands).toHaveLength(1);
    expect(atExactBoundary.hands[0].predicted).toBe(true);

    // 超过 95ms 边界（1033 + 96 = 1129ms）：立刻停止补帧，避免产生幽灵刀光
    const pastBoundary = tracker.ingestDetections(
      [],
      1033 + MAX_PREDICTION_BRIDGE_MS + 1,
      640,
      480,
      1280,
      720,
    );
    expect(pastBoundary.hands).toHaveLength(0);
    expect(pastBoundary.distanceStatus).toBe('none');
  });

  it('does not extrapolate when hand speed is below 260 px/s or when hand is a closed fist', () => {
    const tracker = new HandMotionTracker('medium', 'exact');

    // 低速微移：不应预测补帧
    tracker.ingestDetections([{ landmarks: makeHandAt(0.5, 0.5), score: 0.9 }], 1000, 640, 480, 1280, 720);
    tracker.ingestDetections([{ landmarks: makeHandAt(0.499, 0.5), score: 0.9 }], 1033, 640, 480, 1280, 720);
    const lostSlow = tracker.ingestDetections([], 1066, 640, 480, 1280, 720);
    expect(lostSlow.hands).toHaveLength(0);

    // 握拳快速移动后丢帧：不应预测出幽灵护盾
    tracker.reset();
    tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.75, 0.5, 0.2, true), score: 0.95 }],
      2000,
      640,
      480,
      1280,
      720,
    );
    const fistMove = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.5, 0.5, 0.2, true), score: 0.95 }],
      2033,
      640,
      480,
      1280,
      720,
    );
    expect(fistMove.hands[0].gesture).toBe('fist');
    const lostFist = tracker.ingestDetections([], 2060, 640, 480, 1280, 720);
    expect(lostFist.hands).toHaveLength(0);
  });

  it('clamps predicted coordinates strictly inside viewport bounds', () => {
    const tracker = new HandMotionTracker('high', 'exact');

    // 高速冲向屏幕右边缘（原始 X 趋近 0）
    tracker.ingestDetections([{ landmarks: makeHandAt(0.25, 0.5), score: 0.9 }], 1000, 640, 480, 1280, 720);
    tracker.ingestDetections([{ landmarks: makeHandAt(0.05, 0.5), score: 0.9 }], 1030, 640, 480, 1280, 720);

    const pred = tracker.ingestDetections([], 1070, 640, 480, 1280, 720);
    expect(pred.hands).toHaveLength(1);
    expect(Number.isFinite(pred.hands[0].x)).toBe(true);
    expect(Number.isFinite(pred.hands[0].y)).toBe(true);
    expect(pred.hands[0].x).toBeLessThanOrEqual(1280);
    expect(pred.hands[0].x).toBeGreaterThanOrEqual(0);
    expect(pred.hands[0].y).toBeLessThanOrEqual(720);
    expect(pred.hands[0].y).toBeGreaterThanOrEqual(0);
  });

  it('resets filter and velocity cleanly after re-acquiring a hand past 260ms gap', () => {
    const tracker = new HandMotionTracker('medium', 'exact');

    tracker.ingestDetections([{ landmarks: makeHandAt(0.8, 0.5), score: 0.9 }], 1000, 640, 480, 1280, 720);
    // 超过 260ms 后在另一侧重新出现：直接瞬移对齐新坐标，不产生旧滤波拖影或虚高速度
    const reacquired = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.2, 0.5), score: 0.9 }],
      1000 + REACQUIRE_RESET_GAP_MS + 40,
      640,
      480,
      1280,
      720,
    );
    expect(reacquired.hands).toHaveLength(1);
    expect(reacquired.hands[0].x).toBeGreaterThan(950);

    // 立刻丢帧不应因重置前的跨屏跳变而触发错误补帧
    const afterLost = tracker.ingestDetections(
      [],
      1000 + REACQUIRE_RESET_GAP_MS + 70,
      640,
      480,
      1280,
      720,
    );
    expect(afterLost.hands).toHaveLength(0);
  });

  it('maintains dual-hand slot identity and classifies hand distance accurately', () => {
    const tracker = new HandMotionTracker('medium', 'exact');
    expect(tracker.getMaxHands()).toBe(1);
    tracker.setMaxHands(2);

    const first = tracker.ingestDetections(
      [
        { landmarks: makeHandAt(0.75, 0.5, 0.16), score: 0.9 },
        { landmarks: makeHandAt(0.25, 0.5, 0.16), score: 0.9 },
      ],
      1000,
      640,
      480,
      1280,
      720,
    );
    expect(first.hands).toHaveLength(2);
    expect(first.distanceStatus).toBe('ok');

    // 即使输入数组顺序反转，近邻槽位分配仍保持原有 hand-0 / hand-1 ID 稳定不互换
    const leftIdBefore = first.hands.find((h) => h.x < 640)!.id;
    const second = tracker.ingestDetections(
      [
        { landmarks: makeHandAt(0.26, 0.5, 0.16), score: 0.9 },
        { landmarks: makeHandAt(0.74, 0.5, 0.16), score: 0.9 },
      ],
      1033,
      640,
      480,
      1280,
      720,
    );
    const leftIdAfter = second.hands.find((h) => h.x < 640)!.id;
    expect(leftIdAfter).toBe(leftIdBefore);

    // 手掌过小 -> too_far；手掌过大 -> too_close
    const far = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.5, 0.5, 0.04), score: 0.9 }],
      2000,
      640,
      480,
      1280,
      720,
    );
    expect(far.distanceStatus).toBe('too_far');

    const close = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.5, 0.5, 0.36), score: 0.9 }],
      2500,
      640,
      480,
      1280,
      720,
    );
    expect(close.distanceStatus).toBe('too_close');
  });

  it('bridges skipped frames smoothly via predictDuringGap()', () => {
    const tracker = new HandMotionTracker('medium', 'exact');

    tracker.ingestDetections([{ landmarks: makeHandAt(0.7, 0.5), score: 0.95 }], 1000, 640, 480, 1280, 720);
    const base = tracker.ingestDetections(
      [{ landmarks: makeHandAt(0.55, 0.5), score: 0.95 }],
      1033,
      640,
      480,
      1280,
      720,
    );

    // 刚刚更新 < 38ms 时直接保持最新真实坐标
    const fresh = tracker.predictDuringGap(1050, 1280, 720, 38);
    expect(fresh.hands).toHaveLength(1);
    expect(fresh.hands[0].predicted).toBe(false);

    // 跳帧间隙 >= 38ms 且 <= 95ms 时自动补帧前进
    const bridged = tracker.predictDuringGap(1080, 1280, 720, 38);
    expect(bridged.hands).toHaveLength(1);
    expect(bridged.hands[0].predicted).toBe(true);
    expect(bridged.hands[0].x).toBeGreaterThan(base.hands[0].x);
  });
});
