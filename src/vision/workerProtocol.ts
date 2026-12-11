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
      delegates?: readonly ('GPU' | 'CPU')[];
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

const SOFTWARE_WEBGL_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|subzero|virtualbox|vmware/i;

/**
 * 判断 WebGL 渲染器字符串是否属于纯软件渲染（如 SwiftShader / llvmpipe）。
 * 软件 WebGL 运行 MediaPipe GPU Delegate 通常仅 3–10 FPS 且首帧冻结 5s+，
 * 远慢于 WASM SIMD CPU Delegate（~40–48 FPS）。
 */
export function isSoftwareWebGLRenderer(renderer: string): boolean {
  return SOFTWARE_WEBGL_RENDERER_RE.test(renderer);
}

/**
 * 检测给定画布是否具备真实硬件加速的 WebGL2 上下文。
 * 通过 `failIfMajorPerformanceCaveat: true` + `UNMASKED_RENDERER_WEBGL` 双重校验过滤软件 WebGL。
 */
export function hasHardwareWebGL2(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): boolean {
  try {
    const gl = canvas.getContext('webgl2', {
      failIfMajorPerformanceCaveat: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) return false;

    let renderer = '';
    try {
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
      renderer = typeof raw === 'string' ? raw : '';
    } catch {
      // ignore parameter read errors
    }

    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (renderer && isSoftwareWebGLRenderer(renderer)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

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
