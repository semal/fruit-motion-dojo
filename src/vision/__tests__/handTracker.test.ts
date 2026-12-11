import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 避免在 Node 环境真正加载 MediaPipe WASM 包
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: vi.fn(),
    isSimdSupported: vi.fn().mockResolvedValue(true),
  },
  HandLandmarker: { createFromOptions: vi.fn() },
}));

vi.mock('../modelLoader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../modelLoader')>();
  return {
    ...actual,
    loadVisionAssets: vi.fn(actual.loadVisionAssets),
  };
});

import { HandLandmarker } from '@mediapipe/tasks-vision';
import { HandMotionTracker, MAX_PREDICTION_BRIDGE_MS } from '../handMotion';
import {
  computeEffectiveInferenceScale,
  HandTracker,
  pickNextRuntimeFallback,
  TrackerStatus,
} from '../handTracker';
import { loadVisionAssets } from '../modelLoader';
import { LandmarkLike } from '../projection';
import {
  hasHardwareWebGL2,
  isSoftwareWebGLRenderer,
  RawHandDetection,
} from '../workerProtocol';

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
  inferenceMode: string;
  landmarker: { detectForVideo: () => { landmarks: LandmarkLike[][] } } | null;
  lumaCtx: { drawImage: () => void; getImageData: () => { data: Uint8ClampedArray } } | null;
  analyzeLighting: () => void;
}

const VIEW = { width: 1280, height: 720, videoWidth: 640, videoHeight: 480 };

/** 张开手掌的 21 点模板（四指伸直），可整体平移 */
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

function detection(landmarks: LandmarkLike[], score = 0.95): RawHandDetection {
  return { landmarks, score };
}

function ingest(
  tracker: HandMotionTracker,
  nowMs: number,
  detections: RawHandDetection[],
): ReturnType<HandMotionTracker['ingestDetections']> {
  return tracker.ingestDetections(
    detections,
    nowMs,
    VIEW.videoWidth,
    VIEW.videoHeight,
    VIEW.width,
    VIEW.height,
  );
}

let frames: LandmarkLike[][] = [];
let video: FakeVideo;
let tracker: HandTracker;
let internals: TrackerInternals;

function makeTracker(lumaCtx: TrackerInternals['lumaCtx'] = null): void {
  video = {
    readyState: 4,
    videoWidth: VIEW.videoWidth,
    videoHeight: VIEW.videoHeight,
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
  // HALL-11 起推理模式显式区分 worker / main；测试使用主线程兼容模式
  internals.inferenceMode = 'main';
  internals.landmarker = {
    detectForVideo: () => ({ landmarks: frames }),
  };
}

/** 推进一帧视频时间，确保主线程模式不会因同一帧被跳过 */
function advanceVideo(): void {
  video.currentTime += 1 / 30;
}

describe('HandTracker 主线程模式下接入 HandMotionTracker', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    frames = [];
    makeTracker();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('高速挥动丢帧 16ms 时经主线程 detect 输出惯性补帧，方向与速度一致', () => {
    frames = [openHand(0)];
    advanceVideo();
    tracker.detect(10_000, VIEW.width, VIEW.height);

    frames = [openHand(0.12)];
    advanceVideo();
    const beforeDrop = tracker.detect(10_016, VIEW.width, VIEW.height)[0];
    expect(beforeDrop).toBeTruthy();

    frames = [];
    advanceVideo();
    const predicted = tracker.detect(10_032, VIEW.width, VIEW.height);

    expect(predicted).toHaveLength(1);
    expect(predicted[0].id).toBe('hand-0');
    expect(predicted[0].predicted).toBe(true);
    // 原始 x 增大 -> 镜像映射后视口 x 减小，预测应继续向左外推
    expect(predicted[0].x).toBeLessThan(beforeDrop.x);
    expect(tracker.getDiagnostics().predictedHands).toBe(1);
  });

  it('摄像头未就绪（status=idle）时始终返回空手部列表', () => {
    internals.status = 'idle';
    frames = [openHand()];
    advanceVideo();
    expect(tracker.detect(10_000, VIEW.width, VIEW.height)).toEqual([]);
  });
});

describe('HandMotionTracker 运动模糊丢帧预测（95ms 桥接窗口）', () => {
  it('丢帧 95ms（窗口边界）仍补帧，96ms 停止补帧', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    ingest(motion, 1000, [detection(openHand(0))]);
    const before = ingest(motion, 1016, [detection(openHand(0.12))]).hands[0];
    expect(before.predicted).toBe(false);

    const at95 = ingest(motion, 1016 + MAX_PREDICTION_BRIDGE_MS, []);
    expect(at95.hands).toHaveLength(1);
    expect(at95.hands[0].predicted).toBe(true);

    const at96 = ingest(motion, 1016 + MAX_PREDICTION_BRIDGE_MS + 1, []);
    expect(at96.hands).toHaveLength(0);
    expect(at96.distanceStatus).toBe('none');
  });

  it('静止手掌丢帧不补帧，避免错误外推', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    ingest(motion, 1000, [detection(openHand(0))]);
    ingest(motion, 1016, [detection(openHand(0))]);
    ingest(motion, 1032, [detection(openHand(0))]);

    const lost = ingest(motion, 1048, []);
    expect(lost.hands).toHaveLength(0);
  });

  it('重新捕获（>260ms 空洞）后不会因跨屏跳变误触发补帧', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    ingest(motion, 1000, [detection(openHand(0))]);
    ingest(motion, 1000 + 300, [detection(openHand(0.3))]);
    const lost = ingest(motion, 1000 + 316, []);
    expect(lost.hands).toHaveLength(0);
  });
});

describe('HandMotionTracker 双手交叉 ID 稳定性（槽位近邻分配）', () => {
  it('默认单手模式下仅追踪 1 只手，切换为双手后输出 2 只手', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    expect(motion.getMaxHands()).toBe(1);
    const single = ingest(motion, 1000, [
      detection(handAtMirroredX(0.25)),
      detection(handAtMirroredX(0.75)),
    ]);
    expect(single.hands).toHaveLength(1);
    expect(single.hands[0].id).toBe('hand-0');

    motion.setMaxHands(2);
    const dual = ingest(motion, 1016, [
      detection(handAtMirroredX(0.25)),
      detection(handAtMirroredX(0.75)),
    ]);
    expect(dual.hands).toHaveLength(2);
  });

  it('双手相向移动且检测数组顺序互换时，hand-0 / hand-1 跟随空间近邻不漂移', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    motion.setMaxHands(2);
    const first = ingest(motion, 1000, [
      detection(handAtMirroredX(0.25)),
      detection(handAtMirroredX(0.75)),
    ]);
    expect(first.hands).toHaveLength(2);
    const firstBySlot = Object.fromEntries(first.hands.map((h) => [h.id, h.x]));
    expect(firstBySlot['hand-0']).toBeLessThan(firstBySlot['hand-1']);

    // 双手向中间靠近（0.40 / 0.60），且检测数组顺序互换
    const second = ingest(motion, 1016, [
      detection(handAtMirroredX(0.6)),
      detection(handAtMirroredX(0.4)),
    ]);
    const secondBySlot = Object.fromEntries(second.hands.map((h) => [h.id, h.x]));
    expect(second.hands).toHaveLength(2);
    // hand-0 仍对应左侧手，hand-1 对应右侧手；不因数组顺序互换而跳变
    expect(secondBySlot['hand-0']).toBeLessThan(secondBySlot['hand-1']);
    expect(Math.abs(secondBySlot['hand-0'] - firstBySlot['hand-0'])).toBeLessThan(600);
  });

  it('单帧完全交叉时槽位分配仍是候选的一一映射（不复制、不丢失）', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    motion.setMaxHands(2);
    const crossed = ingest(motion, 1000, [
      detection(handAtMirroredX(0.65)),
      detection(handAtMirroredX(0.35)),
    ]);

    expect(crossed.hands).toHaveLength(2);
    expect(new Set(crossed.hands.map((h) => h.id)).size).toBe(2);
    const left = crossed.hands.find((h) => h.x < VIEW.width / 2)!;
    const right = crossed.hands.find((h) => h.x > VIEW.width / 2)!;
    expect(left.id).toBe('hand-0');
    expect(right.id).toBe('hand-1');
  });

  it('单手中断 450ms 内吸附最近活跃槽位，超时后回落到 hand-0', () => {
    const motion = new HandMotionTracker('medium', 'exact');
    motion.setMaxHands(2);
    ingest(motion, 1000, [
      detection(handAtMirroredX(0.25)),
      detection(handAtMirroredX(0.75)),
    ]);

    const nearRight = ingest(motion, 1050, [detection(handAtMirroredX(0.78))]);
    expect(nearRight.hands).toHaveLength(1);
    expect(nearRight.hands[0].id).toBe('hand-1');

    const stale = ingest(motion, 1501, [detection(handAtMirroredX(0.78))]);
    expect(stale.hands).toHaveLength(1);
    expect(stale.hands[0].id).toBe('hand-0');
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
    vi.stubGlobal('HTMLMediaElement', { HAVE_HIDDEN: 1, HAVE_CURRENT_DATA: 2 });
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

  it('手掌比例过小 / 过大时分别提示偏远与偏近，无手时提示 none', () => {
    const far = openHand();
    far[0] = { x: 0.5, y: 0.8 };
    far[9] = { x: 0.52, y: 0.8 };
    frames = [far];
    advanceVideo();
    tracker.detect(10_000, VIEW.width, VIEW.height);
    expect(tracker.getDiagnostics().distanceStatus).toBe('too_far');

    const close = openHand();
    close[0] = { x: 0.5, y: 0.9 };
    close[9] = { x: 0.5, y: 0.55 };
    frames = [close];
    advanceVideo();
    tracker.detect(10_016, VIEW.width, VIEW.height);
    expect(tracker.getDiagnostics().distanceStatus).toBe('too_close');

    frames = [];
    advanceVideo();
    tracker.detect(10_032, VIEW.width, VIEW.height);
    expect(tracker.getDiagnostics().distanceStatus).toBe('none');
  });
});

describe('computeEffectiveInferenceScale', () => {
  it('caps CPU inference width to 320px and GPU inference width to 640px', () => {
    expect(computeEffectiveInferenceScale(640, 1.0, 'CPU')).toBe(0.5);
    expect(computeEffectiveInferenceScale(960, 0.75, 'CPU')).toBeCloseTo(320 / 960);
    expect(computeEffectiveInferenceScale(640, 1.0, 'GPU')).toBe(1.0);
    expect(computeEffectiveInferenceScale(1280, 1.0, 'GPU')).toBe(0.5);
    expect(computeEffectiveInferenceScale(640, 0.75, 'GPU')).toBe(0.75);
  });
});

describe('software WebGL detection', () => {
  it('detects common software WebGL renderer strings and accepts hardware GPUs', () => {
    expect(
      isSoftwareWebGLRenderer(
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)',
      ),
    ).toBe(true);
    expect(isSoftwareWebGLRenderer('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(true);
    expect(isSoftwareWebGLRenderer('ANGLE (Microsoft Basic Render Driver)')).toBe(true);
    expect(
      isSoftwareWebGLRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro)'),
    ).toBe(false);
    expect(
      isSoftwareWebGLRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)'),
    ).toBe(false);
  });

  it('hasHardwareWebGL2 rejects caveat-failing or software-backed contexts and accepts hardware', () => {
    const caveatNullCanvas = {
      getContext: vi.fn().mockReturnValue(null),
    } as unknown as HTMLCanvasElement;
    expect(hasHardwareWebGL2(caveatNullCanvas)).toBe(false);

    const loseContext = vi.fn();
    const softwareCanvas = {
      getContext: vi.fn().mockReturnValue({
        RENDERER: 0x1f01,
        getExtension: (name: string) => {
          if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
          if (name === 'WEBGL_lose_context') return { loseContext };
          return null;
        },
        getParameter: () => 'Google SwiftShader',
      }),
    } as unknown as HTMLCanvasElement;
    expect(hasHardwareWebGL2(softwareCanvas)).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);

    const hardwareCanvas = {
      getContext: vi.fn().mockReturnValue({
        RENDERER: 0x1f01,
        getExtension: (name: string) => {
          if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
          if (name === 'WEBGL_lose_context') return { loseContext: vi.fn() };
          return null;
        },
        getParameter: () => 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro)',
      }),
    } as unknown as HTMLCanvasElement;
    expect(hasHardwareWebGL2(hardwareCanvas)).toBe(true);
  });
});

describe('pickNextRuntimeFallback', () => {
  it('walks worker:GPU -> main:GPU -> worker:CPU -> main:CPU -> null without repeating', () => {
    const caps = { mainHardwareWebGL2: true, offscreenWorker: true };
    const attempted = new Set<string>(['worker:GPU']);

    const step1 = pickNextRuntimeFallback('worker', 'GPU', attempted, caps);
    expect(step1).toEqual({ mode: 'main', delegate: 'GPU' });

    attempted.add('main:GPU');
    const step2 = pickNextRuntimeFallback('main', 'GPU', attempted, caps);
    expect(step2).toEqual({ mode: 'worker', delegate: 'CPU' });

    attempted.add('worker:CPU');
    const step3 = pickNextRuntimeFallback('worker', 'CPU', attempted, caps);
    expect(step3).toBeNull();
  });

  it('skips main:GPU when main thread has no hardware WebGL2', () => {
    const attempted = new Set<string>(['worker:GPU']);
    const next = pickNextRuntimeFallback('worker', 'GPU', attempted, {
      mainHardwareWebGL2: false,
      offscreenWorker: true,
    });
    expect(next).toEqual({ mode: 'worker', delegate: 'CPU' });
  });
});

describe('HandTracker worker frame dispatch', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not drop a waiting video frame when worker finishes after currentTime advances', () => {
    const fakeVideo: FakeVideo = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      currentTime: 1.0,
      srcObject: {},
      play: async () => {},
    };
    const tracker = new HandTracker(fakeVideo as unknown as HTMLVideoElement);
    const internals = tracker as unknown as {
      status: string;
      stream: unknown;
      inferenceMode: string;
      worker: unknown;
      workerReady: boolean;
      workerInFlight: boolean;
      lastVideoTime: number;
      dispatchFrameToWorker: (nowMs: number, vw: number, vh: number) => void;
    };

    const dispatchSpy = vi.fn(() => {
      internals.workerInFlight = true;
    });
    internals.status = 'ready';
    internals.stream = {};
    internals.inferenceMode = 'worker';
    internals.worker = {};
    internals.workerReady = true;
    internals.workerInFlight = false;
    internals.lastVideoTime = -1;
    internals.dispatchFrameToWorker = dispatchSpy;

    // Frame 1 at t=1.0 -> dispatched immediately
    tracker.detect(1000, 1280, 720);
    expect(dispatchSpy).toHaveBeenCalledTimes(1);

    // Frame 2 arrives at t=1.033 while worker is still busy -> NOT dropped
    fakeVideo.currentTime = 1.033;
    tracker.detect(1033, 1280, 720);
    expect(dispatchSpy).toHaveBeenCalledTimes(1);

    // Worker finishes at t=1035; next rAF at t=1050 has SAME currentTime=1.033 -> dispatches immediately!
    internals.workerInFlight = false;
    tracker.detect(1050, 1280, 720);
    expect(dispatchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('HandTracker silent runtime backend switch & worker error fallback', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:mock'),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  function mockAssetsAndLandmarker(closeSpy = vi.fn()) {
    vi.mocked(loadVisionAssets).mockImplementation(async (opts) => {
      // Simulate real loadVisionAssets calling onProgress if provided (which used to deadlock status='loading' at 96%)
      opts.onProgress?.({
        phase: 'initializing',
        percent: 96,
        loadedBytes: 18_400_000,
        totalBytes: 18_400_000,
        currentAssetLabel: '手势识别引擎',
        sourceLabel: '本地缓存 + npmmirror 国内镜像',
        fromCache: false,
        message: '模型下载完成 (18.40 MB)，正在初始化推理引擎...',
      });
      return {
        variant: opts.variant,
        wasmLoaderBuffer: new ArrayBuffer(8),
        wasmBinaryBuffer: new ArrayBuffer(8),
        modelBuffer: new ArrayBuffer(8),
        fromCache: false,
        sourceLabel: '本地缓存 + npmmirror 国内镜像',
        totalBytes: 18_400_000,
        loadDurationMs: 100,
      };
    });

    vi.mocked(HandLandmarker.createFromOptions).mockResolvedValue({
      detectForVideo: vi.fn(() => ({ landmarks: [] })),
      close: closeSpy,
      setOptions: vi.fn(),
    } as unknown as HandLandmarker);
  }

  it('switchRuntimeBackend(main, GPU) stays ready without reopening model loader modal or deadlocking at 96%', async () => {
    mockAssetsAndLandmarker();

    const fakeVideo: FakeVideo = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      currentTime: 1.0,
      srcObject: {},
      play: async () => {},
    };
    const statusHistory: TrackerStatus[] = [];
    const progressEvents: unknown[] = [];
    const tracker = new HandTracker(fakeVideo as unknown as HTMLVideoElement, {
      onStatusChange: (s) => statusHistory.push(s),
      onModelProgress: (p) => progressEvents.push(p),
    });

    const workerTerminate = vi.fn();
    const internals = tracker as unknown as {
      status: TrackerStatus;
      stream: unknown;
      inferenceMode: string;
      delegate: string;
      worker: { postMessage: () => void; terminate: () => void } | null;
      workerReady: boolean;
      switchRuntimeBackend: (mode: 'worker' | 'main', delegate: 'GPU' | 'CPU') => Promise<void>;
    };
    internals.status = 'ready';
    internals.stream = {};
    internals.inferenceMode = 'worker';
    internals.delegate = 'GPU';
    internals.worker = { postMessage: vi.fn(), terminate: workerTerminate };
    internals.workerReady = true;

    await internals.switchRuntimeBackend('main', 'GPU');

    expect(progressEvents).toHaveLength(0);
    expect(statusHistory).not.toContain('loading');
    expect(tracker.getStatus()).toBe('ready');
    expect(tracker.getInferenceMode()).toBe('main');
    expect(tracker.getDiagnostics().delegate).toBe('GPU');
    expect(workerTerminate).toHaveBeenCalledTimes(1);
  });

  it('fallbackFromRuntimeWorkerError switches silently to main thread without sticking modal at 96%', async () => {
    mockAssetsAndLandmarker();

    const fakeVideo: FakeVideo = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      currentTime: 1.0,
      srcObject: {},
      play: async () => {},
    };
    const progressEvents: unknown[] = [];
    const statusHistory: TrackerStatus[] = [];
    const tracker = new HandTracker(fakeVideo as unknown as HTMLVideoElement, {
      onStatusChange: (s) => statusHistory.push(s),
      onModelProgress: (p) => progressEvents.push(p),
    });

    const internals = tracker as unknown as {
      status: TrackerStatus;
      stream: unknown;
      inferenceMode: string;
      delegate: string;
      fallbackFromRuntimeWorkerError: () => Promise<void>;
    };
    internals.status = 'ready';
    internals.stream = {};
    internals.inferenceMode = 'worker';
    internals.delegate = 'GPU';

    await internals.fallbackFromRuntimeWorkerError();

    expect(progressEvents).toHaveLength(0);
    expect(statusHistory).not.toContain('loading');
    expect(tracker.getStatus()).toBe('ready');
    expect(tracker.getInferenceMode()).toBe('main');
  });

  it('closes newly created landmarker if stop() is called while switchRuntimeBackend is in-flight', async () => {
    const closeSpy = vi.fn();
    let resolveCreate!: (lm: HandLandmarker) => void;
    vi.mocked(loadVisionAssets).mockResolvedValue({
      variant: 'simd',
      wasmLoaderBuffer: new ArrayBuffer(8),
      wasmBinaryBuffer: new ArrayBuffer(8),
      modelBuffer: new ArrayBuffer(8),
      fromCache: true,
      sourceLabel: '本地缓存',
      totalBytes: 100,
      loadDurationMs: 10,
    });
    vi.mocked(HandLandmarker.createFromOptions).mockImplementation(
      () =>
        new Promise<HandLandmarker>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const fakeVideo: FakeVideo = {
      readyState: 4,
      videoWidth: 640,
      videoHeight: 480,
      currentTime: 1.0,
      srcObject: {},
      play: async () => {},
    };
    const tracker = new HandTracker(fakeVideo as unknown as HTMLVideoElement);
    const internals = tracker as unknown as {
      status: TrackerStatus;
      stream: { getTracks: () => Array<{ stop: () => void }> } | null;
      inferenceMode: string;
      delegate: string;
      switchRuntimeBackend: (mode: 'worker' | 'main', delegate: 'GPU' | 'CPU') => Promise<void>;
    };
    internals.status = 'ready';
    internals.stream = { getTracks: () => [{ stop: vi.fn() }] };
    internals.inferenceMode = 'worker';
    internals.delegate = 'GPU';

    const switchPromise = internals.switchRuntimeBackend('main', 'GPU');
    // Wait a microtask for createFromOptions to be invoked
    await Promise.resolve();
    await Promise.resolve();

    tracker.stop();
    resolveCreate({
      detectForVideo: vi.fn(),
      close: closeSpy,
      setOptions: vi.fn(),
    } as unknown as HandLandmarker);

    await switchPromise;

    expect(tracker.getStatus()).toBe('idle');
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
