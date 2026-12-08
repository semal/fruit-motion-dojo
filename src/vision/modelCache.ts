import { MODEL_CACHE_NAME } from './modelConfig';

export interface CacheLike {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(request: RequestInfo | URL): Promise<boolean>;
}

export interface CacheStorageLike {
  open(cacheName: string): Promise<CacheLike>;
  delete(cacheName: string): Promise<boolean>;
}

export interface CachedAssetEntry {
  buffer: ArrayBuffer;
  sourceLabel: string;
  sourceUrl: string;
  mimeType: string;
  sizeBytes: number;
  cachedAt: number;
}

export interface ModelCacheSummary {
  supported: boolean;
  cached: boolean;
  entryCount: number;
  totalBytes: number;
  cachedAt: number | null;
  assets: string[];
}

const CACHE_KEY_PREFIX = '/__fruit_dojo_model_cache__/';

function getDefaultCacheStorage(): CacheStorageLike | null {
  if (typeof globalThis !== 'undefined' && 'caches' in globalThis && globalThis.caches) {
    return globalThis.caches as unknown as CacheStorageLike;
  }
  return null;
}

function getCacheOrigin(): string {
  if (
    typeof globalThis !== 'undefined' &&
    'location' in globalThis &&
    globalThis.location &&
    globalThis.location.origin &&
    globalThis.location.origin !== 'null'
  ) {
    return globalThis.location.origin;
  }
  return 'https://fruit-dojo.local';
}

export function buildCanonicalCacheUrl(assetKey: string): string {
  const cleanKey = assetKey.replace(/^\/+/, '');
  return `${getCacheOrigin()}${CACHE_KEY_PREFIX}${cleanKey}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class ModelCacheStore {
  private readonly cacheStorage: CacheStorageLike | null;
  private readonly cacheName: string;

  constructor(cacheStorage?: CacheStorageLike | null, cacheName = MODEL_CACHE_NAME) {
    this.cacheStorage = cacheStorage === undefined ? getDefaultCacheStorage() : cacheStorage;
    this.cacheName = cacheName;
  }

  public isSupported(): boolean {
    return this.cacheStorage !== null;
  }

  public async get(assetKey: string): Promise<CachedAssetEntry | null> {
    if (!this.cacheStorage) return null;
    try {
      const cache = await this.cacheStorage.open(this.cacheName);
      const url = buildCanonicalCacheUrl(assetKey);
      const response = await cache.match(url);
      if (!response || !response.ok) return null;

      const buffer = await response.arrayBuffer();
      if (buffer.byteLength === 0) return null;

      const cachedAtRaw = Number(response.headers.get('X-Cached-At') ?? '0');
      const sourceLabelHeader = response.headers.get('X-Asset-Source-Label');
      const sourceLabel = sourceLabelHeader ? decodeURIComponent(sourceLabelHeader) : '本地缓存';
      const sourceUrl = response.headers.get('X-Asset-Source-Url') ?? '';
      const mimeType = response.headers.get('Content-Type') ?? 'application/octet-stream';

      return {
        buffer,
        sourceLabel,
        sourceUrl,
        mimeType,
        sizeBytes: buffer.byteLength,
        cachedAt: Number.isFinite(cachedAtRaw) && cachedAtRaw > 0 ? cachedAtRaw : 0,
      };
    } catch {
      return null;
    }
  }

  public async put(
    assetKey: string,
    buffer: ArrayBuffer,
    meta: { mimeType: string; sourceLabel: string; sourceUrl: string },
  ): Promise<boolean> {
    if (!this.cacheStorage) return false;
    try {
      const cache = await this.cacheStorage.open(this.cacheName);
      const url = buildCanonicalCacheUrl(assetKey);
      const headers = new Headers({
        'Content-Type': meta.mimeType,
        'Content-Length': String(buffer.byteLength),
        'X-Asset-Key': assetKey,
        'X-Asset-Size': String(buffer.byteLength),
        'X-Asset-Source-Label': encodeURIComponent(meta.sourceLabel),
        'X-Asset-Source-Url': meta.sourceUrl,
        'X-Cached-At': String(Date.now()),
      });
      // 使用副本避免后续 ArrayBuffer 被 transfer 到 Worker 导致写入失败
      const copy = buffer.slice(0);
      await cache.put(url, new Response(copy, { status: 200, headers }));
      return true;
    } catch {
      return false;
    }
  }

  public async inspect(): Promise<ModelCacheSummary> {
    if (!this.cacheStorage) {
      return {
        supported: false,
        cached: false,
        entryCount: 0,
        totalBytes: 0,
        cachedAt: null,
        assets: [],
      };
    }

    try {
      const cache = await this.cacheStorage.open(this.cacheName);
      const keys = await cache.keys();
      let totalBytes = 0;
      let latestCachedAt = 0;
      const assets: string[] = [];

      for (const req of keys) {
        const res = await cache.match(req);
        if (!res) continue;
        const sizeHeader = Number(res.headers.get('X-Asset-Size') ?? res.headers.get('Content-Length') ?? '0');
        if (Number.isFinite(sizeHeader) && sizeHeader > 0) {
          totalBytes += sizeHeader;
        } else {
          const buf = await res.clone().arrayBuffer();
          totalBytes += buf.byteLength;
        }

        const cachedAt = Number(res.headers.get('X-Cached-At') ?? '0');
        if (Number.isFinite(cachedAt) && cachedAt > latestCachedAt) {
          latestCachedAt = cachedAt;
        }

        const keyHeader = res.headers.get('X-Asset-Key');
        if (keyHeader) {
          assets.push(keyHeader);
        } else {
          const idx = req.url.indexOf(CACHE_KEY_PREFIX);
          assets.push(idx >= 0 ? req.url.slice(idx + CACHE_KEY_PREFIX.length) : req.url);
        }
      }

      return {
        supported: true,
        cached: assets.length > 0,
        entryCount: assets.length,
        totalBytes,
        cachedAt: latestCachedAt > 0 ? latestCachedAt : null,
        assets,
      };
    } catch {
      return {
        supported: true,
        cached: false,
        entryCount: 0,
        totalBytes: 0,
        cachedAt: null,
        assets: [],
      };
    }
  }

  public async clear(): Promise<boolean> {
    if (!this.cacheStorage) return false;
    try {
      return await this.cacheStorage.delete(this.cacheName);
    } catch {
      return false;
    }
  }
}

export const defaultModelCacheStore = new ModelCacheStore();
