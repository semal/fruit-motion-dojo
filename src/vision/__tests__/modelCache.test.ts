import { describe, expect, it } from 'vitest';
import { CacheLike, CacheStorageLike, formatBytes, ModelCacheStore } from '../modelCache';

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

describe('ModelCacheStore', () => {
  it('stores, retrieves, inspects, and clears cached model assets', async () => {
    const store = new ModelCacheStore(new MemoryCacheStorage());
    expect(store.isSupported()).toBe(true);

    const payload = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 2, 3, 4]).buffer;
    const saved = await store.put('v0.10.35/vision_wasm_module_internal.wasm', payload, {
      mimeType: 'application/wasm',
      sourceLabel: 'jsDelivr CDN',
      sourceUrl: 'https://cdn.jsdelivr.net/example.wasm',
    });
    expect(saved).toBe(true);

    const hit = await store.get('v0.10.35/vision_wasm_module_internal.wasm');
    expect(hit).not.toBeNull();
    expect(hit!.sizeBytes).toBe(8);
    expect(hit!.sourceLabel).toBe('jsDelivr CDN');
    expect(hit!.mimeType).toBe('application/wasm');
    expect(new Uint8Array(hit!.buffer)).toEqual(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 2, 3, 4]));

    const summary = await store.inspect();
    expect(summary.cached).toBe(true);
    expect(summary.entryCount).toBe(1);
    expect(summary.totalBytes).toBe(8);
    expect(summary.assets).toContain('v0.10.35/vision_wasm_module_internal.wasm');

    await store.clear();
    const afterClear = await store.inspect();
    expect(afterClear.cached).toBe(false);
    expect(afterClear.entryCount).toBe(0);
  });

  it('degrades gracefully when Cache Storage is unavailable', async () => {
    const store = new ModelCacheStore(null);
    expect(store.isSupported()).toBe(false);
    expect(await store.get('any')).toBeNull();
    expect(
      await store.put('any', new ArrayBuffer(4), {
        mimeType: 'application/octet-stream',
        sourceLabel: 'none',
        sourceUrl: '',
      }),
    ).toBe(false);
    const summary = await store.inspect();
    expect(summary.supported).toBe(false);
    expect(summary.cached).toBe(false);
  });

  it('formats byte sizes cleanly for progress UI', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(19 * 1024 * 1024)).toBe('19.00 MB');
  });
});
