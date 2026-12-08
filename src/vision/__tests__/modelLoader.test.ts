import { describe, expect, it } from 'vitest';
import { CacheLike, CacheStorageLike, ModelCacheStore } from '../modelCache';
import { resolveModelLoaderConfig } from '../modelConfig';
import { loadVisionAssets, ModelLoadError, ModelLoadProgress } from '../modelLoader';

class MemoryCache implements CacheLike {
  private map = new Map<string, Response>();
  private keyOf(req: RequestInfo | URL): string {
    if (typeof req === 'string') return req;
    if (req instanceof URL) return req.href;
    return req.url;
  }
  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const res = this.map.get(this.keyOf(request));
    return res ? res.clone() : undefined;
  }
  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    this.map.set(this.keyOf(request), response.clone());
  }
  async keys(): Promise<readonly Request[]> {
    return Array.from(this.map.keys()).map((url) => new Request(url));
  }
  async delete(request: RequestInfo | URL): Promise<boolean> {
    return this.map.delete(this.keyOf(request));
  }
}

class MemoryCacheStorage implements CacheStorageLike {
  private caches = new Map<string, MemoryCache>();
  async open(cacheName: string): Promise<CacheLike> {
    let cache = this.caches.get(cacheName);
    if (!cache) {
      cache = new MemoryCache();
      this.caches.set(cacheName, cache);
    }
    return cache;
  }
  async delete(cacheName: string): Promise<boolean> {
    return this.caches.delete(cacheName);
  }
}

function makeValidJsBytes(): Uint8Array {
  return new TextEncoder().encode(`// mediapipe wasm loader mock\n${'var a=1;\n'.repeat(30)}`);
}

function makeValidWasmBytes(): Uint8Array {
  const arr = new Uint8Array(256);
  arr.set([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00], 0);
  return arr;
}

function makeValidModelBytes(): Uint8Array {
  const arr = new Uint8Array(512);
  arr.set([0x00, 0x00, 0x50, 0x4b, 0x03, 0x04], 0);
  return arr;
}

function streamResponse(bytes: Uint8Array, contentType: string, chunksCount = 4): Response {
  const chunkSize = Math.ceil(bytes.byteLength / chunksCount);
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(bytes.byteLength, offset + chunkSize);
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
    },
  });
}

describe('loadVisionAssets', () => {
  it('streams real download progress, falls back across failed sources, and hits persistent cache on second load', async () => {
    const cacheStore = new ModelCacheStore(new MemoryCacheStorage());
    const config = resolveModelLoaderConfig({ env: {}, search: '' });
    const progressEvents: ModelLoadProgress[] = [];
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);

      // 本地自托管返回 SPA HTML 200（应被校验拦截并触发快速跳过）
      if (url.startsWith('./models/')) {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }

      // 模拟第一优先国内镜像超时/503 失败，自动切到后续镜像
      if (url.includes('npmmirror.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }

      if (url.endsWith('.js')) {
        return streamResponse(makeValidJsBytes(), 'text/javascript', 3);
      }
      if (url.endsWith('.wasm')) {
        return streamResponse(makeValidWasmBytes(), 'application/wasm', 4);
      }
      if (url.endsWith('.task')) {
        return streamResponse(makeValidModelBytes(), 'application/octet-stream', 4);
      }
      return new Response('Not Found', { status: 404 });
    };

    const first = await loadVisionAssets({
      variant: 'module',
      config,
      cacheStore,
      fetchImpl: mockFetch,
      validationOptions: { minModelBytes: 128 },
      onProgress: (p) => progressEvents.push(p),
    });

    expect(first.fromCache).toBe(false);
    expect(first.wasmLoaderBuffer.byteLength).toBeGreaterThan(128);
    expect(first.wasmBinaryBuffer.byteLength).toBe(256);
    expect(first.modelBuffer.byteLength).toBe(512);
    expect(progressEvents.some((e) => e.phase === 'downloading' && e.percent > 0)).toBe(true);
    expect(progressEvents.some((e) => e.attemptIndex && e.attemptIndex > 1)).toBe(true);
    // 首个资源发现本地源不可用后，后续资源应跳过本地探测（仅 1 次 ./models/ 请求）
    expect(requestedUrls.filter((u) => u.startsWith('./models/')).length).toBe(1);

    // 第二次加载应直接命中持久化缓存，0 次网络请求
    let secondNetworkCalls = 0;
    const second = await loadVisionAssets({
      variant: 'module',
      config,
      cacheStore,
      fetchImpl: async () => {
        secondNetworkCalls++;
        throw new Error('不应触发网络请求');
      },
      validationOptions: { minModelBytes: 128 },
    });

    expect(second.fromCache).toBe(true);
    expect(second.sourceLabel).toBe('本地缓存');
    expect(secondNetworkCalls).toBe(0);
    expect(second.loadDurationMs).toBeLessThan(500);
  });

  it('throws ModelLoadError with per-source failure details when all sources fail', async () => {
    const cacheStore = new ModelCacheStore(new MemoryCacheStorage());
    const config = resolveModelLoaderConfig({
      env: { VITE_MODEL_SOURCE_MODE: 'local-only' },
      search: '',
    });

    await expect(
      loadVisionAssets({
        variant: 'module',
        config,
        cacheStore,
        fetchImpl: async () => new Response('Not Found', { status: 404 }),
        validationOptions: { minModelBytes: 128 },
      }),
    ).rejects.toBeInstanceOf(ModelLoadError);
  });

  it('aborts cleanly when external AbortSignal is triggered', async () => {
    const cacheStore = new ModelCacheStore(new MemoryCacheStorage());
    const config = resolveModelLoaderConfig({ env: {}, search: '' });
    const controller = new AbortController();
    controller.abort();

    await expect(
      loadVisionAssets({
        variant: 'module',
        config,
        cacheStore,
        signal: controller.signal,
        fetchImpl: async () => new Response('ok'),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
