import { HandLandmarker } from '@mediapipe/tasks-vision';
import {
  hasHardwareWebGL2,
  RawHandDetection,
  WorkerRequest,
  WorkerResponse,
} from './workerProtocol';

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

function supportsHardwareOffscreenWebGL2(): boolean {
  if (typeof OffscreenCanvas === 'undefined') return false;
  try {
    return hasHardwareWebGL2(new OffscreenCanvas(1, 1));
  } catch {
    return false;
  }
}

/**
 * 直接从零拷贝传入的持久化缓存 / 下载 ArrayBuffer 实例化 HandLandmarker：
 * - 每次 delegate 尝试生成独立的 blob: URL，避免 GPU 失败后 ES Module 缓存导致 ModuleFactory 未重新挂载；
 * - 若 OffscreenCanvas WebGL2 为软件模拟（如 SwiftShader），直接跳过 GPU 走 WASM SIMD CPU，避免 3–10 FPS 陷阱；
 * - wasm 二进制附带 application/wasm MIME，支持 WebAssembly.instantiateStreaming 极速编译。
 */
async function initHandLandmarkerFromBuffers(
  wasmLoaderBuffer: ArrayBuffer,
  wasmBinaryBuffer: ArrayBuffer,
  modelBuffer: ArrayBuffer,
  numHands: number,
  minConfidence: number,
  preferredDelegates?: readonly ('GPU' | 'CPU')[],
): Promise<'GPU' | 'CPU'> {
  let lastErr: unknown;
  const delegates: readonly ('GPU' | 'CPU')[] =
    preferredDelegates && preferredDelegates.length > 0
      ? preferredDelegates
      : supportsHardwareOffscreenWebGL2()
        ? ['GPU', 'CPU']
        : ['CPU'];

  for (const delegate of delegates) {
    const offscreenCanvas =
      delegate === 'GPU' && typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(1, 1)
        : undefined;
    const loaderBlobUrl = URL.createObjectURL(
      new Blob([wasmLoaderBuffer], { type: 'text/javascript' }),
    );
    const wasmBlobUrl = URL.createObjectURL(
      new Blob([wasmBinaryBuffer], { type: 'application/wasm' }),
    );
    try {
      landmarker = await HandLandmarker.createFromOptions(
        {
          wasmLoaderPath: loaderBlobUrl,
          wasmBinaryPath: wasmBlobUrl,
        },
        {
          baseOptions: {
            modelAssetBuffer: new Uint8Array(modelBuffer.slice(0)),
            delegate,
          },
          ...(offscreenCanvas ? { canvas: offscreenCanvas } : {}),
          runningMode: 'VIDEO',
          numHands,
          minHandDetectionConfidence: minConfidence,
          minHandPresenceConfidence: minConfidence,
          minTrackingConfidence: minConfidence,
        },
      );
      lastVideoTimestampMs = 0;
      return delegate;
    } catch (err) {
      lastErr = err;
    } finally {
      URL.revokeObjectURL(loaderBlobUrl);
      URL.revokeObjectURL(wasmBlobUrl);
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
      const delegate = await initHandLandmarkerFromBuffers(
        msg.wasmLoaderBuffer,
        msg.wasmBinaryBuffer,
        msg.modelBuffer,
        msg.numHands,
        msg.minConfidence,
        msg.delegates,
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

  if (msg.type === 'setNumHands') {
    try {
      if (!landmarker) {
        post({ type: 'error', message: 'Worker 模型尚未就绪，无法切换手数', fatal: false });
        return;
      }
      await landmarker.setOptions({ numHands: msg.numHands });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', message: `切换手数失败: ${message}`, fatal: false });
    }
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
