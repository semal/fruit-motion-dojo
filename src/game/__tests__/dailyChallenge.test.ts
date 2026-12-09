import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultDailyRecord,
  loadDailyRecord,
  recordDailyRun,
  saveDailyRecord,
} from '../dailyChallenge';
import {
  createDailyRng,
  createMulberry32,
  dailySeedFromDateKey,
  formatLocalDateKey,
  hashStringToSeed,
} from '../prng';
import { WaveSpawner } from '../spawner';
import { FruitEntity } from '../types';

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function collectKinds(
  seed: number,
  seconds: number,
  width = 1280,
  height = 720,
): Array<FruitEntity['kind']> {
  const spawner = new WaveSpawner();
  spawner.reset();
  spawner.setRng(createMulberry32(seed));
  const kinds: Array<FruitEntity['kind']> = [];
  const step = 1 / 60;
  for (let t = 0; t < seconds; t += step) {
    const spawned = spawner.update(step, width, height, 'daily', false, false, t * 1000);
    for (const f of spawned) kinds.push(f.kind);
  }
  return kinds;
}

describe('PRNG 确定性', () => {
  it('同一种子序列逐位一致，不同种子发散', () => {
    const a = createMulberry32(123456);
    const b = createMulberry32(123456);
    const c = createMulberry32(654321);
    const seqA = Array.from({ length: 40 }, () => a());
    const seqB = Array.from({ length: 40 }, () => b());
    const seqC = Array.from({ length: 40 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('日期键哈希稳定，跨日种子不同', () => {
    const s1 = dailySeedFromDateKey('2026-12-09');
    const s2 = dailySeedFromDateKey('2026-12-09');
    const s3 = dailySeedFromDateKey('2026-12-10');
    expect(s1).toBe(s2);
    expect(s1).not.toBe(s3);
    expect(hashStringToSeed('fruit-dojo-daily:2026-12-09')).toBe(s1);
  });

  it('createDailyRng 与 formatLocalDateKey 一致', () => {
    const d = new Date(2026, 11, 9, 15, 30, 0);
    const meta = createDailyRng(d);
    expect(meta.dateKey).toBe('2026-12-09');
    expect(meta.seed).toBe(dailySeedFromDateKey('2026-12-09'));
    expect(formatLocalDateKey(d)).toBe('2026-12-09');
  });
});

describe('每日挑战波次确定性', () => {
  it('同一日期种子下波次种类序列完全一致', () => {
    const seed = dailySeedFromDateKey('2026-12-09');
    const a = collectKinds(seed, 25);
    const b = collectKinds(seed, 25);
    expect(a.length).toBeGreaterThan(8);
    expect(a).toEqual(b);
  });

  it('跨天种子刷新后波次序列不同', () => {
    const dayA = collectKinds(dailySeedFromDateKey('2026-12-09'), 20);
    const dayB = collectKinds(dailySeedFromDateKey('2026-12-10'), 20);
    expect(dayA).not.toEqual(dayB);
  });
});

describe('每日打卡存档', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('无存档时返回默认记录', () => {
    const d = new Date(2026, 11, 9);
    expect(loadDailyRecord(d)).toEqual(createDefaultDailyRecord(d));
  });

  it('同日多次挑战只更新最佳分，连胜不重复累加', () => {
    const d = new Date(2026, 11, 9);
    const first = recordDailyRun(40, d);
    expect(first.isNewBest).toBe(true);
    expect(first.record.streakDays).toBe(1);
    expect(first.record.bestScore).toBe(40);

    const second = recordDailyRun(55, d);
    expect(second.isNewBest).toBe(true);
    expect(second.record.bestScore).toBe(55);
    expect(second.record.streakDays).toBe(1);

    const third = recordDailyRun(30, d);
    expect(third.isNewBest).toBe(false);
    expect(third.record.bestScore).toBe(55);
    expect(third.record.streakDays).toBe(1);
  });

  it('连续两天打卡连胜 +1，隔天未打卡则重置', () => {
    const day1 = new Date(2026, 11, 8);
    const day2 = new Date(2026, 11, 9);
    const day4 = new Date(2026, 11, 11);

    recordDailyRun(10, day1);
    const next = recordDailyRun(20, day2);
    expect(next.record.streakDays).toBe(2);
    expect(next.streakIncreased).toBe(true);

    // 跳过 day3，day4 应重置为 1
    const broken = recordDailyRun(15, day4);
    expect(broken.record.streakDays).toBe(1);
  });

  it('跨天自动刷新当日最佳', () => {
    saveDailyRecord({
      dateKey: '2026-12-08',
      bestScore: 99,
      streakDays: 3,
      lastPlayedDateKey: '2026-12-08',
    });
    const today = loadDailyRecord(new Date(2026, 11, 9));
    expect(today.dateKey).toBe('2026-12-09');
    expect(today.bestScore).toBe(0);
    expect(today.streakDays).toBe(3);
  });
});
