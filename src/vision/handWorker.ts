import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { RawHandDetection, WorkerRequest, WorkerResponse } from './workerProtocol';

interface WorkerScopeLike {
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScopeLike;

let landmarker: HandLandmarker | null = null;
let lastVideoTimestampMs = 0;

function post(msg: WorkerResponse): void {
  scope.postMessage(msg);
}

async function initHandLandmarker(
  wasmUrls: string[],
  modelUrls: string[],
  numHands: number,
  minConfidence: number,
): Promise<'GPU' | 'CPU'> {
  let lastErr: unknown;
  const offscreenCanvas =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : undefined;

  // 在 ES Module Worker 中优先使用 useModule=true 加载 vision_wasm_module_internal.js；
  // 若目标环境以 classic Worker 运行，则自动回退 useModule=false
  for (const wasmUrl of wasmUrls) {
    for (const useModule of [true, false]) {
      let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
      try {
        vision = await FilesetResolver.forVisionTasks(wasmUrl, useModule);
      } catch (err) {
        lastErr = err;
        continue;
      }

      for (const modelUrl of modelUrls) {
        for (const delegate of ['GPU', 'CPU'] as const) {
          try {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: modelUrl,
                delegate,
              },
              canvas: offscreenCanvas,
              runningMode: 'VIDEO',
              numHands,
              minHandDetectionConfidence: minConfidence,
              minHandPresenceConfidence: minConfidence,
              minTrackingConfidence: minConfidence,
            });
            lastVideoTimestampMs = 0;
            return delegate;
          } catch (err) {
            lastErr = err;
          }
        }
      }
    }
  }

  throw lastErr ?? new Error('Worker 无法初始化 HandLandmarker');
}

function busyWaitMs(delayMs: number): void {
  if (delayMs <= 0) return;
  const end = performance.now() + Math.min(120, delayMs);
  while (performance.now() < end) {
    // intentional lightweight busy-wait only when weak-compute simulation is explicitly enabled
  }
}

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const delegate = await initHandLandmarker(
        msg.wasmUrls,
        msg.modelUrls,
        msg.numHands,
        msg.minConfidence,
      );
      post({ type: 'ready', delegate });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', message, fatal: true });
    }
    return;
  }

  if (msg.type === 'dispose') {
    try {
      landmarker?.close();
    } catch {
      // ignore close errors
    }
    landmarker = null;
    return;
  }

  if (msg.type === 'frame') {
    const { bitmap, frameId, timestampMs, videoWidth, videoHeight, simulatedDelayMs } = msg;
    try {
      if (!landmarker) {
        post({ type: 'error', message: 'Worker 模型尚未就绪', fatal: false });
        return;
      }

      const safeTs = Math.max(lastVideoTimestampMs + 1, Math.round(timestampMs));
      lastVideoTimestampMs = safeTs;

      const t0 = performance.now();
      const result = landmarker.detectForVideo(bitmap, safeTs);
      if (simulatedDelayMs && simulatedDelayMs > 0) {
        busyWaitMs(simulatedDelayMs);
      }
      const inferenceMs = performance.now() - t0;

      const rawLandmarks = result.landmarks ?? [];
      const hands: RawHandDetection[] = rawLandmarks.map((lms, idx) => ({
        landmarks: lms.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z })),
        score: result.handedness?.[idx]?.[0]?.score ?? 0.9,
      }));

      post({
        type: 'result',
        frameId,
        timestampMs,
        inferenceMs,
        hands,
        videoWidth,
        videoHeight,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', message, fatal: false });
    } finally {
      try {
        bitmap.close();
      } catch {
        // ignore close errors
      }
    }
  }
};
