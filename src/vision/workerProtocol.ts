import { LandmarkLike } from './projection';

export interface RawHandDetection {
  landmarks: LandmarkLike[];
  score: number;
}

export type WorkerRequest =
  | {
      type: 'init';
      wasmLoaderBuffer: ArrayBuffer;
      wasmBinaryBuffer: ArrayBuffer;
      modelBuffer: ArrayBuffer;
      numHands: number;
      minConfidence: number;
    }
  | {
      type: 'setNumHands';
      numHands: number;
    }
  | {
      type: 'frame';
      frameId: number;
      timestampMs: number;
      bitmap: ImageBitmap;
      videoWidth: number;
      videoHeight: number;
      simulatedDelayMs?: number;
    }
  | {
      type: 'dispose';
    };

export type WorkerResponse =
  | {
      type: 'ready';
      delegate: 'GPU' | 'CPU';
    }
  | {
      type: 'result';
      frameId: number;
      timestampMs: number;
      inferenceMs: number;
      hands: RawHandDetection[];
      videoWidth: number;
      videoHeight: number;
    }
  | {
      type: 'error';
      message: string;
      fatal?: boolean;
    };

/**
 * 检测浏览器是否支持 OffscreenCanvas + ImageBitmap + Web Worker 离屏推理。
 * 不支持时调用方应无感回退至主线程推理模式。
 */
export function supportsOffscreenWorkerInference(env: Partial<typeof globalThis> = globalThis): boolean {
  if (typeof env.Worker === 'undefined') return false;
  if (typeof env.OffscreenCanvas === 'undefined') return false;
  if (typeof env.createImageBitmap !== 'function') return false;
  try {
    const probe = new env.OffscreenCanvas(1, 1);
    return probe.width === 1 && probe.height === 1;
  } catch {
    return false;
  }
}
