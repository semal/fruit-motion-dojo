import { describe, expect, it } from 'vitest';
import {
  analyzeHandPose,
  computeVideoCoverRect,
  LandmarkLike,
  mapVideoPointToViewport,
} from '../projection';
import { OneEuroFilter, Point2DFilter } from '../oneEuroFilter';

function makeOpenHand(): LandmarkLike[] {
  const pts: LandmarkLike[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i: number, x: number, y: number) => {
    pts[i] = { x, y };
  };
  set(0, 0.5, 0.8); // wrist
  set(5, 0.44, 0.58);
  set(6, 0.43, 0.45);
  set(7, 0.42, 0.36);
  set(8, 0.42, 0.28);
  set(9, 0.5, 0.56);
  set(10, 0.5, 0.42);
  set(12, 0.5, 0.24);
  set(13, 0.56, 0.58);
  set(14, 0.57, 0.45);
  set(16, 0.58, 0.28);
  set(17, 0.62, 0.62);
  set(18, 0.64, 0.5);
  set(20, 0.66, 0.36);
  return pts;
}

/** 将近端指节以外的 3 根手指收回掌心，保留小指张开 */
function makeThreeCurledHand(): LandmarkLike[] {
  const pts = makeOpenHand();
  // 食指 / 中指 / 无名指指尖收回腕部附近（tipToWrist < pipToWrist）
  pts[8] = { x: 0.48, y: 0.76 };
  pts[12] = { x: 0.5, y: 0.75 };
  pts[16] = { x: 0.52, y: 0.76 };
  return pts;
}

/** 只回收食指与中指，保持无名指、小指伸直 */
function makeTwoCurledHand(): LandmarkLike[] {
  const pts = makeOpenHand();
  pts[8] = { x: 0.48, y: 0.76 };
  pts[12] = { x: 0.5, y: 0.75 };
  return pts;
}

/** 只回收食指 */
function makeOneCurledHand(): LandmarkLike[] {
  const pts = makeOpenHand();
  pts[8] = { x: 0.48, y: 0.76 };
  return pts;
}

describe('多分辨率 / 多画幅比例投影边界', () => {
  it.each([
    { name: '16:9 同比例', vw: 1920, vh: 1080, viewW: 1280, viewH: 720, dw: 1280, dh: 720, dx: 0, dy: 0 },
    { name: '4:3 视频裁切', vw: 640, vh: 480, viewW: 1280, viewH: 720, dw: 1280, dh: 960, dx: 0, dy: -120 },
    { name: '竖屏摄像头', vw: 480, vh: 640, viewW: 1280, viewH: 720, dw: 1280, dh: 1706.667, dx: 0, dy: -493.333 },
    { name: '超宽屏摄像头', vw: 2560, vh: 1080, viewW: 1280, viewH: 720, dw: 1706.667, dh: 720, dx: -213.333, dy: 0 },
    { name: '方形摄像头', vw: 1000, vh: 1000, viewW: 1280, viewH: 720, dw: 1280, dh: 1280, dx: 0, dy: -280 },
  ])('$name 的 cover 裁切矩形与 object-fit: cover 一致', (c) => {
    const rect = computeVideoCoverRect(c.vw, c.vh, c.viewW, c.viewH);
    expect(rect.dw).toBeCloseTo(c.dw, 2);
    expect(rect.dh).toBeCloseTo(c.dh, 2);
    expect(rect.dx).toBeCloseTo(c.dx, 2);
    expect(rect.dy).toBeCloseTo(c.dy, 2);
  });

  it('视频尺寸无效时回退为整屏矩形，视口尺寸无效时不产生 NaN', () => {
    expect(computeVideoCoverRect(0, 480, 1280, 720)).toEqual({ dx: 0, dy: 0, dw: 1280, dh: 720 });
    expect(computeVideoCoverRect(640, 0, 1280, 720)).toEqual({ dx: 0, dy: 0, dw: 1280, dh: 720 });

    for (const rect of [
      computeVideoCoverRect(640, 480, 0, 720),
      computeVideoCoverRect(640, 480, 1280, 0),
    ]) {
      for (const value of Object.values(rect)) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it.each([
    [1920, 1080, 1280, 720],
    [480, 640, 1280, 720],
    [2560, 1080, 1280, 720],
    [1000, 1000, 720, 1280],
    [640, 480, 390, 844],
  ])('视频 %i×%i → 视口 %i×%i：画面中心始终映射到视口中心', (vw, vh, viewW, viewH) => {
    const center = mapVideoPointToViewport(0.5, 0.5, vw, vh, viewW, viewH, 'exact');
    expect(center.x).toBeCloseTo(viewW / 2, 3);
    expect(center.y).toBeCloseTo(viewH / 2, 3);
  });

  it('水平镜像保持左右对称：x(p) + x(1-p) = 视口宽度', () => {
    for (const p of [0.1, 0.25, 0.4, 0.5, 0.75, 0.9]) {
      const left = mapVideoPointToViewport(p, 0.5, 640, 480, 1280, 720, 'exact');
      const right = mapVideoPointToViewport(1 - p, 0.5, 640, 480, 1280, 720, 'exact');
      expect(left.x + right.x).toBeCloseTo(1280, 3);
    }
  });

  it('4:3 视频在 16:9 视口下纵向有效范围为 0.125~0.875，越界坐标被钳制', () => {
    expect(mapVideoPointToViewport(0.5, 0.125, 640, 480, 1280, 720, 'exact').y).toBeCloseTo(0, 3);
    expect(mapVideoPointToViewport(0.5, 0.875, 640, 480, 1280, 720, 'exact').y).toBeCloseTo(720, 3);
    expect(mapVideoPointToViewport(0.5, 0, 640, 480, 1280, 720, 'exact').y).toBe(0);
    expect(mapVideoPointToViewport(0.5, 1, 640, 480, 1280, 720, 'exact').y).toBe(720);
  });

  it('省力宽域模式按 1.24× 放大，并在四角钳制在视口内', () => {
    const center = mapVideoPointToViewport(0.5, 0.5, 640, 480, 1280, 720, 'ergonomic');
    expect(center).toEqual({ x: 640, y: 360 });

    const exact = mapVideoPointToViewport(0.6, 0.4, 640, 480, 1280, 720, 'exact');
    const ergo = mapVideoPointToViewport(0.6, 0.4, 640, 480, 1280, 720, 'ergonomic');
    expect(ergo.x - 640).toBeCloseTo((exact.x - 640) * 1.24, 3);
    expect(ergo.y - 360).toBeCloseTo((exact.y - 360) * 1.24, 3);

    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [-0.5, 1.5],
    ]) {
      const pt = mapVideoPointToViewport(x, y, 640, 480, 1280, 720, 'ergonomic');
      expect(pt.x).toBeGreaterThanOrEqual(0);
      expect(pt.x).toBeLessThanOrEqual(1280);
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(720);
    }
  });
});

describe('握拳迟滞状态机边界', () => {
  it('三指弯曲且指尖贴近掌心时进入 fist，两指弯曲时保持 fist（迟滞）', () => {
    const three = analyzeHandPose(makeThreeCurledHand(), 'blade');
    expect(three.gesture).toBe('fist');
    expect(three.curledFingers).toBeGreaterThanOrEqual(3);

    const sticky = analyzeHandPose(makeTwoCurledHand(), 'fist');
    expect(sticky.curledFingers).toBe(2);
    expect(sticky.gesture).toBe('fist');

    const released = analyzeHandPose(makeOneCurledHand(), 'fist');
    expect(released.curledFingers).toBe(1);
    expect(released.gesture).toBe('blade');
  });

  it('张开手掌从 fist 恢复 blade，五指向外时不会误判为拳头', () => {
    const open = analyzeHandPose(makeOpenHand(), 'fist');
    expect(open.curledFingers).toBe(0);
    expect(open.gesture).toBe('blade');
  });

  it('握拳锚点取掌心中指近节，刃模式锚点偏向食指指尖', () => {
    const fist = analyzeHandPose(makeThreeCurledHand(), 'blade');
    expect(fist.anchorX).toBeCloseTo(makeThreeCurledHand()[9].x, 6);
    expect(fist.anchorY).toBeCloseTo(makeThreeCurledHand()[9].y, 6);

    const blade = analyzeHandPose(makeOpenHand(), 'blade');
    const pts = makeOpenHand();
    expect(blade.anchorX).toBeCloseTo(pts[8].x * 0.78 + pts[7].x * 0.22, 6);
    expect(blade.anchorY).toBeCloseTo(pts[8].y * 0.78 + pts[7].y * 0.22, 6);
  });
});

describe('1€ 滤波高速跳变与重置边界', () => {
  it('静止微抖被明显抑制，单帧大幅跳变仍能快速跟随', () => {
    const filter = new OneEuroFilter(1.6, 0.06, 1.0);
    let out = filter.filter(100, 0);
    for (let i = 1; i <= 20; i++) {
      out = filter.filter(100 + (i % 2 === 0 ? 2 : -2), i * 0.016);
    }
    expect(Math.abs(out - 100)).toBeLessThan(2.5);

    const jumped = filter.filter(900, 0.4);
    expect(jumped).toBeGreaterThan(600);
    expect(jumped).toBeLessThanOrEqual(900);
  });

  it('reset 后首帧直接返回原始值，不继承历史状态', () => {
    const filter = new OneEuroFilter();
    filter.filter(0, 0);
    filter.filter(500, 0.05);
    filter.reset();
    expect(filter.filter(321, 0.1)).toBe(321);
  });

  it('时间戳相同（dt 极小）不会产生 NaN / Infinity', () => {
    const filter = new OneEuroFilter();
    filter.filter(100, 1);
    const out = filter.filter(200, 1);
    expect(Number.isFinite(out)).toBe(true);
  });

  it('Point2DFilter 对 x / y 独立滤波且 reset 后恢复直通', () => {
    const filter = new Point2DFilter();
    const first = filter.filter(10, 20, 0);
    expect(first).toEqual({ x: 10, y: 20 });
    const second = filter.filter(80, 90, 0.016);
    expect(second.x).toBeGreaterThan(10);
    expect(second.x).toBeLessThanOrEqual(80);
    expect(second.y).toBeGreaterThan(20);
    expect(second.y).toBeLessThanOrEqual(90);

    filter.reset();
    expect(filter.filter(300, 400, 0.02)).toEqual({ x: 300, y: 400 });
  });
});
