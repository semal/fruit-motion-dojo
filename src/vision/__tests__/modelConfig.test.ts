import { describe, expect, it } from 'vitest';
import {
  getVariantAssetDescriptors,
  resolveAssetCandidates,
  resolveModelLoaderConfig,
  validateAssetPayload,
} from '../modelConfig';

describe('modelConfig candidate resolution and payload validation', () => {
  it('orders local self-hosted first in auto mode and appends China/global CDN mirrors', () => {
    const config = resolveModelLoaderConfig({ env: {}, search: '' });
    const [, wasmDesc, modelDesc] = getVariantAssetDescriptors('module');

    const wasmCandidates = resolveAssetCandidates(wasmDesc, config);
    expect(wasmCandidates[0].id).toBe('local');
    expect(wasmCandidates[0].url).toBe('./models/wasm/vision_wasm_module_internal.wasm');
    expect(wasmCandidates.some((c) => c.url.includes('npmmirror.com'))).toBe(true);
    expect(wasmCandidates.some((c) => c.url.includes('cdn.jsdelivr.net'))).toBe(true);
    expect(wasmCandidates.some((c) => c.url.includes('unpkg.com'))).toBe(true);

    const modelCandidates = resolveAssetCandidates(modelDesc, config);
    expect(modelCandidates[0].id).toBe('local');
    expect(modelCandidates[0].url).toBe('./models/hand_landmarker.task');
    expect(modelCandidates[1].url).toContain('storage.googleapis.com');
  });

  it('restricts candidates strictly to local origin in local-only mode', () => {
    const config = resolveModelLoaderConfig({
      env: {
        VITE_MODEL_SOURCE_MODE: 'local-only',
        VITE_MODEL_BASE_URL: '/assets/mediapipe/',
      },
      search: '',
    });
    const [loaderDesc, wasmDesc, modelDesc] = getVariantAssetDescriptors('simd');

    expect(resolveAssetCandidates(loaderDesc, config)).toHaveLength(1);
    expect(resolveAssetCandidates(wasmDesc, config)[0].url).toBe(
      '/assets/mediapipe/wasm/vision_wasm_internal.wasm',
    );
    expect(resolveAssetCandidates(modelDesc, config)[0].url).toBe(
      '/assets/mediapipe/hand_landmarker.task',
    );
  });

  it('places custom mirrors ahead of default CDNs and local last in cdn-first mode', () => {
    const config = resolveModelLoaderConfig({
      env: {
        VITE_MODEL_SOURCE_MODE: 'cdn-first',
        VITE_WASM_MIRROR_URLS: 'https://mirror-a.example.com/wasm, https://mirror-b.example.com/wasm/',
        VITE_MODEL_MIRROR_URLS: 'https://mirror-a.example.com/models',
      },
      search: '',
    });
    const [, wasmDesc, modelDesc] = getVariantAssetDescriptors('module');

    const wasmCandidates = resolveAssetCandidates(wasmDesc, config);
    expect(wasmCandidates[0].url).toBe(
      'https://mirror-a.example.com/wasm/vision_wasm_module_internal.wasm',
    );
    expect(wasmCandidates[1].url).toBe(
      'https://mirror-b.example.com/wasm/vision_wasm_module_internal.wasm',
    );
    expect(wasmCandidates[wasmCandidates.length - 1].isLocal).toBe(true);

    const modelCandidates = resolveAssetCandidates(modelDesc, config);
    expect(modelCandidates[0].url).toBe('https://mirror-a.example.com/models/hand_landmarker.task');
    expect(modelCandidates[modelCandidates.length - 1].isLocal).toBe(true);
  });

  it('allows URL query parameters to override env and user source mode', () => {
    const config = resolveModelLoaderConfig({
      env: { VITE_MODEL_SOURCE_MODE: 'cdn-first' },
      userSourceMode: 'cdn-first',
      search: '?modelSource=local-only&modelBase=https://static.dojo.cn/models/',
    });
    expect(config.sourceMode).toBe('local-only');
    expect(config.localBaseUrl).toBe('https://static.dojo.cn/models');
  });

  it('rejects SPA HTML 200 fallback pages and invalid magic bytes', () => {
    const htmlBuf = new TextEncoder().encode('<!doctype html><html><body>SPA fallback</body></html>').buffer;
    expect(validateAssetPayload('wasm-binary', htmlBuf, 'text/html').ok).toBe(false);
    expect(validateAssetPayload('wasm-binary', htmlBuf, 'application/octet-stream').ok).toBe(false);
    expect(validateAssetPayload('wasm-loader', htmlBuf, 'application/javascript').ok).toBe(false);
    expect(validateAssetPayload('model', htmlBuf, 'application/octet-stream', { minModelBytes: 16 }).ok).toBe(false);

    // 合法 WASM 魔数 \0asm
    const validWasm = new Uint8Array(128);
    validWasm.set([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00], 0);
    expect(validateAssetPayload('wasm-binary', validWasm.buffer, 'application/wasm').ok).toBe(true);

    // 合法 hand_landmarker.task（2 字节对齐 ZIP 头 \x00\x00PK\x03\x04）
    const validTask = new Uint8Array(256);
    validTask.set([0x00, 0x00, 0x50, 0x4b, 0x03, 0x04], 0);
    expect(
      validateAssetPayload('model', validTask.buffer, 'application/octet-stream', { minModelBytes: 64 }).ok,
    ).toBe(true);
  });
});
