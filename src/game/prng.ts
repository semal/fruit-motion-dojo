/**
 * 确定性伪随机数生成器（Mulberry32）
 * 用于每日挑战：同一日期种子 → 完全相同的波次序列。
 */

export function hashStringToSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 返回 [0, 1) 浮点的无状态可复现 PRNG */
export function createMulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** YYYY-MM-DD（本地时区） */
export function formatLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dailySeedFromDateKey(dateKey: string): number {
  return hashStringToSeed(`fruit-dojo-daily:${dateKey}`);
}

export function createDailyRng(date: Date = new Date()): {
  dateKey: string;
  seed: number;
  rng: () => number;
} {
  const dateKey = formatLocalDateKey(date);
  const seed = dailySeedFromDateKey(dateKey);
  return { dateKey, seed, rng: createMulberry32(seed) };
}
