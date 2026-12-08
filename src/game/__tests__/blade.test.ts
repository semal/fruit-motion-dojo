import { describe, expect, it } from 'vitest';
import { BladeManager, segmentCircleIntersect, segmentSegmentIntersection } from '../blade';

function feed(
  manager: BladeManager,
  trackId: string,
  points: Array<[number, number, number]>,
  screenWidth = 1280,
) {
  return points.map(([x, y, t]) => manager.pushPoint(trackId, x, y, t, screenWidth));
}

describe('刀光速度阈值与轨迹安全', () => {
  it('低于灵敏度阈值不产生有效刀光，达到阈值后返回切割线段', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(310);
    expect(manager.pushPoint('hand-0', 100, 100, 0, 1280)).toBeNull();
    // 10px / 100ms = 100px/s < 310
    expect(manager.pushPoint('hand-0', 110, 100, 100, 1280)).toBeNull();
    // 10px / 16ms = 625px/s > 310
    const seg = manager.pushPoint('hand-0', 120, 100, 116, 1280);
    expect(seg).not.toBeNull();
    expect(seg!.trackId).toBe('hand-0');
    expect(seg!.angle).toBeCloseTo(0, 5);
    expect(seg!.speed).toBeGreaterThan(310);
  });

  it('鼠标轨道使用更低的 220px/s 阈值，手部轨道仍按配置阈值', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(310);
    // 6px / 16ms = 375px/s，平滑后 244px/s：高于鼠标 220 阈值、低于手部 310 阈值
    manager.pushPoint('mouse', 100, 100, 0, 1280);
    const mouseSeg = manager.pushPoint('mouse', 106, 100, 16, 1280);
    expect(mouseSeg).not.toBeNull();

    manager.pushPoint('hand-1', 100, 100, 0, 1280);
    const handSeg = manager.pushPoint('hand-1', 106, 100, 16, 1280);
    expect(handSeg).toBeNull();
  });

  it('单帧位移超过屏幕宽度 48% 视为跳变并重置轨迹（防穿模 / ID 互换假刀光）', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(310);
    manager.pushPoint('hand-0', 100, 100, 0, 1000);
    manager.pushPoint('hand-0', 200, 100, 16, 1000);
    // 600px > 1000 * 0.48
    expect(manager.pushPoint('hand-0', 800, 100, 32, 1000)).toBeNull();
    expect(manager.getTracks()[0].points).toHaveLength(1);
    expect(manager.getTracks()[0].isActiveBlade).toBe(false);
  });

  it('超过 155ms 无新点则重新起刀，不跨越时间空洞连刀', () => {
    const manager = new BladeManager();
    manager.pushPoint('hand-0', 100, 100, 0, 1280);
    manager.pushPoint('hand-0', 200, 100, 16, 1280);
    expect(manager.pushPoint('hand-0', 300, 100, 200, 1280)).toBeNull();
    expect(manager.getTracks()[0].points).toHaveLength(1);
  });

  it('轨迹点最多保留 28 个，陈旧点被 prune 清理，闲置轨道自动删除', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(120);
    for (let i = 0; i <= 40; i++) {
      manager.pushPoint('hand-0', 100 + i * 5, 100, i * 16, 1280);
    }
    expect(manager.getTracks()[0].points.length).toBeLessThanOrEqual(28);

    const staleTime = 41 * 16 + 200;
    manager.prune(staleTime);
    expect(manager.getTracks()[0].points.length).toBe(0);

    manager.prune(staleTime + 300);
    expect(manager.getTracks()).toHaveLength(0);
  });
});

describe('双刀十字交叉检测', () => {
  it('双手刀光交叉时返回交点，且仅在两刀均活跃时成立', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(200);
    // hand-0: 左上 -> 右下
    feed(manager, 'hand-0', [
      [100, 100, 0],
      [300, 300, 16],
    ]);
    // hand-1: 右上 -> 左下
    feed(manager, 'hand-1', [
      [300, 100, 0],
      [100, 300, 16],
    ]);

    const cross = manager.detectDualCrossPoint(20);
    expect(cross).not.toBeNull();
    expect(cross!.x).toBeCloseTo(200, 0);
    expect(cross!.y).toBeCloseTo(200, 0);
  });

  it('两刀平行 / 未交叉时不误报', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(200);
    feed(manager, 'hand-0', [
      [100, 100, 0],
      [300, 100, 16],
    ]);
    feed(manager, 'hand-1', [
      [100, 300, 0],
      [300, 300, 16],
    ]);
    expect(manager.detectDualCrossPoint(20)).toBeNull();
  });

  it('超过 125ms 未更新或一刀速度不足时不检测交叉', () => {
    const manager = new BladeManager();
    manager.setMinSliceSpeed(200);
    feed(manager, 'hand-0', [
      [100, 100, 0],
      [300, 300, 16],
    ]);
    feed(manager, 'hand-1', [
      [300, 100, 0],
      [100, 300, 16],
    ]);
    expect(manager.detectDualCrossPoint(200)).toBeNull();

    const slow = new BladeManager();
    slow.setMinSliceSpeed(30_000);
    feed(slow, 'hand-0', [
      [100, 100, 0],
      [300, 300, 16],
    ]);
    feed(slow, 'hand-1', [
      [300, 100, 0],
      [100, 300, 16],
    ]);
    expect(slow.detectDualCrossPoint(20)).toBeNull();
  });
});

describe('线段几何碰撞边界', () => {
  it('线段穿过圆心 / 恰好相切 / 完全偏离的判定', () => {
    expect(segmentCircleIntersect(0, 100, 400, 100, 200, 100, 40)).toBe(true);
    // 线段距圆心 40px，恰好等于半径 -> 命中
    expect(segmentCircleIntersect(0, 60, 400, 60, 200, 100, 40)).toBe(true);
    // 距圆心 40.001px -> 不命中
    expect(segmentCircleIntersect(0, 59.999, 400, 59.999, 200, 100, 40)).toBe(false);
  });

  it('退化为点的线段（长度为 0）按点-圆距离判定', () => {
    expect(segmentCircleIntersect(200, 100, 200, 100, 200, 100, 40)).toBe(true);
    expect(segmentCircleIntersect(300, 300, 300, 300, 200, 100, 40)).toBe(false);
  });

  it('线段端点位于圆内时命中，线段延长线穿过但有限线段不交叉时不命中', () => {
    expect(segmentCircleIntersect(200, 100, 260, 100, 200, 100, 40)).toBe(true);
    // 线段在 x=0..50，圆在 x=200
    expect(segmentCircleIntersect(0, 100, 50, 100, 200, 100, 40)).toBe(false);
    // 延长线会穿过，但交点在线段外
    expect(segmentCircleIntersect(0, 0, 50, 50, 200, 200, 20)).toBe(false);
  });

  it('线段相交（含端点）判定，共线 / 平行不误报', () => {
    const hit = segmentSegmentIntersection(0, 0, 100, 100, 0, 100, 100, 0);
    expect(hit).toEqual({ x: 50, y: 50 });
    // 两条线段共享端点 (100,0) 且互相垂直
    expect(segmentSegmentIntersection(0, 0, 100, 0, 100, 0, 100, 100)).toEqual({ x: 100, y: 0 });
    expect(segmentSegmentIntersection(0, 0, 100, 0, 0, 50, 100, 50)).toBeNull();
    expect(segmentSegmentIntersection(0, 0, 100, 0, 0, 1, 100, 1)).toBeNull();
    // 共线重叠无法给出唯一交点，按不交叉处理（避免双刀重合时抖动误报）
    expect(segmentSegmentIntersection(0, 0, 100, 0, 50, 0, 150, 0)).toBeNull();
  });
});
