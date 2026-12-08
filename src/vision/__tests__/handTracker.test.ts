import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 避免在 Node 环境真正加载 MediaPipe WASM 包
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: vi.fn() },
  HandLandmarker: { createFromOptions: vi.fn() },
}));

import { HandTracker } from '../handTracker';
import { LandmarkLike } from '../projection';

interface FakeVideo {
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  srcObject: unknown;
  play: () => Promise<void>;
}

interface TrackerInternals {
  status: string;
  stream: unknown;
  landmarker: { detectForVideo: () => { landmarks: LandmarkLike[][] } } | null;
  slots: Array<{
    id: string;
    lastRawPalmX: number;
    lastRawPalmY: number;
    lastDetectedMs: number;
    lastUpdateMs: number;
    vx: number;
    vy: number;
    gesture: string;
    filter: { reset: () => void };
    lastPx: number;
    lastPy: number;
  }>;
  lumaCtx: { drawImage: () => void; getImageData: () => { data: Uint8ClampedArray } } | null;
  analyzeLighting: () => void;
  assignSlots: (
    candidates: Array<{ mirroredPalmX: number; palmY: number }>,
    nowMs: number,
  ) => Array<{ slot: { id: string }; candidate: { mirroredPalmX: number; palmY: number } }>;
}

let frames: LandmarkLike[][] = [];
let video: FakeVideo;
let tracker: HandTracker;
let internals: TrackerInternals;

/** 张开手掌的 21 点模板（食指/中指/无名指/小指伸直），可整体平移 */
function openHand(offsetX = 0, offsetY = 0): LandmarkLike[] {
  const pts: LandmarkLike[] = Array.from({ length: 21 }, () => ({
    x: 0.5 + offsetX,
    y: 0.5 + offsetY,
  }));
  const set = (i: number, x: number, y: number) => {
    pts[i] = { x: x + offsetX, y: y + offsetY };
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

/** 按目标「镜像后掌心 x」构造单手关键点 */
function handAtMirroredX(mirroredX: number): LandmarkLike[] {
  // mirroredPalmX = 1 - (lm[0].x + lm[9].x) * 0.5，模板中 lm[0].x = lm[9].x = 0.5
  const rawPalmX = 1 - mirroredX;
  return openHand(rawPalmX - 0.5);
}

function makeTracker(lumaCtx: TrackerInternals['lumaCtx'] = null): void {
  video = {
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    currentTime: 0,
    srcObject: null,
    play: async () => undefined,
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => lumaCtx,
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  tracker = new HandTracker(video as unknown as HTMLVideoElement);
  internals = tracker as unknown as TrackerInternals;
  internals.status = 'ready';
  internals.stream = {};
  internals.landmarker = {
    detectForVideo: () => ({ landmarks: frames }),
  };
}

/** 推进一帧视频时间，确保 detect 不会因同一帧被跳过 */
function advanceVideo(): void {
  video.currentTime += 1 / 30;
}

describe('HandTracker 运动模糊丢帧预测（95ms 桥接窗口）', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    frames = [];
    makeTracker();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function feedMovingHand(nowMs: number, offsetX: number): void {
    frames = [openHand(offsetX)];
    advanceVideo();
    tracker.detect(nowMs, 1280, 720);
  }

  it('高速挥动丢帧 16ms 时用惯性预测补帧，方向与速度一致', () => {
    feedMovingHand(10_000, 0);
    feedMovingHand(10_016, 0.12);
    const beforeDrop = tracker.detect(10_016, 1280, 720)[0];
    expect(beforeDrop).toBeTruthy();

    frames = [];
    advanceVideo();
    const predicted = tracker.detect(10_032, 1280, 720);

    expect(predicted).toHaveLength(1);
    expect(predicted[0].id).toBe('hand-0');
    expect(predicted[0].predicted).toBe(true);
    // 原始 x 增大 -> 镜像映射后视口 x 减小，预测应继续向左外推
    expect(predicted[0].x).toBeLessThan(beforeDrop.x);
    expect(tracker.getDiagnostics().predictedHands).toBe(1);
  });

  it('丢帧 95ms（窗口边界）仍补帧，96ms 停止补帧', () => {
    feedMovingHand(10_000, 0);
    feedMovingHand(10_016, 0.12);

    frames = [];
    advanceVideo();
    const at95 = tracker.detect(10_111, 1280, 720);
    expect(at95.some((h) => h.predicted)).toBe(true);

    // 同一时间线再丢一帧：已超过 95ms 窗口
    advanceVideo();
    const at96 = tracker.detect(10_112, 1280, 720);
    expect(at96.some((h) => h.predicted)).toBe(false);
  });

  it('静止手掌丢帧不补帧，避免错误外推', () => {
    feedMovingHand(10_000, 0);
    feedMovingHand(10_016, 0);
    feedMovingHand(10_032, 0);

    frames = [];
    advanceVideo();
    expect(tracker.detect(10_048, 1280, 720)).toHaveLength(0);
  });

  it('摄像头未就绪（status=idle）时始终返回空手部列表', () => {
    internals.status = 'idle';
    frames = [openHand()];
    advanceVideo();
    expect(tracker.detect(10_000, 1280, 720)).toEqual([]);
  });
});

describe('HandTracker 双手交叉 ID 稳定性（槽位近邻分配）', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    frames = [];
    makeTracker();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('双手相向移动且 MediaPipe 返回顺序互换时，hand-0 / hand-1 跟随空间近邻不漂移', () => {
    // 第 1 帧：左手镜像 x=0.25，右手 0.75
    frames = [handAtMirroredX(0.25), handAtMirroredX(0.75)];
    advanceVideo();
    const first = tracker.detect(10_000, 1280, 720);
    expect(first).toHaveLength(2);
    const firstBySlot = Object.fromEntries(first.map((h) => [h.id, h.x]));
    expect(firstBySlot['hand-0']).toBeLessThan(firstBySlot['hand-1']);

    // 第 2 帧：双手向中间靠近（0.40 / 0.60），且检测数组顺序互换
    frames = [handAtMirroredX(0.60), handAtMirroredX(0.40)];
    advanceVideo();
    const second = tracker.detect(10_016, 1280, 720);
    const secondBySlot = Object.fromEntries(second.map((h) => [h.id, h.x]));
    expect(second).toHaveLength(2);
    // hand-0 仍对应左侧手，hand-1 对应右侧手；不因数组顺序互换而跳变
    expect(secondBySlot['hand-0']).toBeLessThan(secondBySlot['hand-1']);
    expect(Math.abs(secondBySlot['hand-0'] - firstBySlot['hand-0'])).toBeLessThan(600);
  });

  it('单帧完全交叉时槽位分配仍是候选的一一映射（不复制、不丢失）', () => {
    const slots = internals.slots;
    slots[0].lastDetectedMs = 10_000;
    slots[0].lastRawPalmX = 0.25;
    slots[1].lastDetectedMs = 10_000;
    slots[1].lastRawPalmX = 0.75;

    const assignments = internals.assignSlots(
      [
        { mirroredPalmX: 0.65, palmY: 0.5 },
        { mirroredPalmX: 0.35, palmY: 0.5 },
      ],
      10_100,
    );
    const slotIds = assignments.map((a) => a.slot.id);
    const candidateXs = assignments.map((a) => a.candidate.mirroredPalmX);
    expect(slotIds.sort()).toEqual(['hand-0', 'hand-1']);
    expect(candidateXs.sort()).toEqual([0.35, 0.65]);
  });

  it('单手中断 450ms 内吸附最近活跃槽位，超时后回落到 hand-0', () => {
    const slots = internals.slots;
    slots[0].lastDetectedMs = 10_000;
    slots[0].lastRawPalmX = 0.2;
    slots[1].lastDetectedMs = 10_000;
    slots[1].lastRawPalmX = 0.8;

    const nearRight = internals.assignSlots([{ mirroredPalmX: 0.78, palmY: 0.5 }], 10_100);
    expect(nearRight[0].slot.id).toBe('hand-1');

    const stale = internals.assignSlots([{ mirroredPalmX: 0.78, palmY: 0.5 }], 10_500);
    expect(stale[0].slot.id).toBe('hand-0');
  });
});

describe('HandTracker 弱光 / 距离诊断阈值', () => {
  let lumaValue = 150;
  const lumaCtx = {
    drawImage: () => undefined,
    getImageData: () => {
      const data = new Uint8ClampedArray(32 * 24 * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lumaValue;
        data[i + 1] = lumaValue;
        data[i + 2] = lumaValue;
        data[i + 3] = 255;
      }
      return { data };
    },
  };

  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    frames = [];
    makeTracker(lumaCtx);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [30, 'dark'],
    [60, 'dim'],
    [150, 'good'],
    [240, 'overexposed'],
  ])('平均亮度 %i 判定为 %s', (luma, expected) => {
    lumaValue = luma;
    internals.analyzeLighting();
    expect(tracker.getDiagnostics().lightingStatus).toBe(expected);
    expect(tracker.getDiagnostics().lightingLuma).toBe(luma);
  });

  it('手掌比例过小 / 过大时分别提示偏远与偏近', () => {
    const far = openHand();
    far[0] = { x: 0.5, y: 0.8 };
    far[9] = { x: 0.52, y: 0.8 };
    frames = [far];
    advanceVideo();
    tracker.detect(10_000, 1280, 720);
    expect(tracker.getDiagnostics().distanceStatus).toBe('too_far');

    const close = openHand();
    close[0] = { x: 0.5, y: 0.9 };
    close[9] = { x: 0.5, y: 0.55 };
    frames = [close];
    advanceVideo();
    tracker.detect(10_016, 1280, 720);
    expect(tracker.getDiagnostics().distanceStatus).toBe('too_close');

    frames = [];
    advanceVideo();
    tracker.detect(10_032, 1280, 720);
    expect(tracker.getDiagnostics().distanceStatus).toBe('none');
  });
});
