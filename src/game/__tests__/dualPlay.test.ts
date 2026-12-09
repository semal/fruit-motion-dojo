import { describe, expect, it } from 'vitest';
import {
  assignPlayerSide,
  buildSymmetricSpawnXs,
  createEmptyDualStats,
  isDualMode,
  mirrorX,
  needsFourHands,
  settleDuelPk,
} from '../dualPlay';
import { WaveSpawner } from '../spawner';

describe('双人半区归属', () => {
  it('按视口 X 中线划分 P1 / P2', () => {
    expect(assignPlayerSide(0, 1000)).toBe('p1');
    expect(assignPlayerSide(499, 1000)).toBe('p1');
    expect(assignPlayerSide(500, 1000)).toBe('p2');
    expect(assignPlayerSide(999, 1000)).toBe('p2');
  });

  it('仅双人模式需要 4 手追踪', () => {
    expect(needsFourHands('classic')).toBe(false);
    expect(needsFourHands('arcade')).toBe(false);
    expect(needsFourHands('zen')).toBe(false);
    expect(needsFourHands('duel_pk')).toBe(true);
    expect(needsFourHands('coop_guard')).toBe(true);
    expect(isDualMode('duel_pk')).toBe(true);
    expect(isDualMode('classic')).toBe(false);
  });
});

describe('对称波次坐标', () => {
  it('左右 X 严格镜像且落在各自半区', () => {
    const width = 1280;
    const pairs = buildSymmetricSpawnXs(width, 3, () => 0.42);
    expect(pairs).toHaveLength(3);
    for (const { p1X, p2X } of pairs) {
      expect(p1X).toBeLessThan(width * 0.5);
      expect(p2X).toBeGreaterThan(width * 0.5);
      expect(p2X).toBeCloseTo(mirrorX(p1X, width), 6);
    }
  });

  it('PK 刷怪生成成对对称水果（同种、同高度、X 镜像）', () => {
    const spawner = new WaveSpawner();
    spawner.reset();
    let seed = 0;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const fruits = spawner.spawnDuelSymmetricWave(1280, 720, 1000, rng);
    expect(fruits.length).toBeGreaterThanOrEqual(2);
    expect(fruits.length % 2).toBe(0);

    for (let i = 0; i < fruits.length; i += 2) {
      const left = fruits[i];
      const right = fruits[i + 1];
      expect(left.side).toBe('p1');
      expect(right.side).toBe('p2');
      expect(left.kind).toBe(right.kind);
      expect(left.y).toBeCloseTo(right.y, 5);
      expect(left.vy).toBeCloseTo(right.vy, 5);
      expect(right.x).toBeCloseTo(mirrorX(left.x, 1280), 5);
      expect(left.x).toBeLessThan(640);
      expect(right.x).toBeGreaterThan(640);
    }
  });
});

describe('PK 结算与 MVP', () => {
  it('比分高者获胜并作为 MVP', () => {
    const p1 = { ...createEmptyDualStats(), score: 40, slicedCount: 12, maxCombo: 4 };
    const p2 = { ...createEmptyDualStats(), score: 28, slicedCount: 18, maxCombo: 6 };
    const result = settleDuelPk(p1, p2);
    expect(result.winner).toBe('p1');
    expect(result.mvpSide).toBe('p1');
    expect(result.mvpReason).toContain('得分');
  });

  it('同分时按切果数决胜，全平则平局', () => {
    const a = settleDuelPk(
      { ...createEmptyDualStats(), score: 30, slicedCount: 10, maxCombo: 3 },
      { ...createEmptyDualStats(), score: 30, slicedCount: 14, maxCombo: 2 },
    );
    expect(a.winner).toBe('p2');

    const b = settleDuelPk(
      { ...createEmptyDualStats(), score: 20, slicedCount: 8, maxCombo: 3 },
      { ...createEmptyDualStats(), score: 20, slicedCount: 8, maxCombo: 3 },
    );
    expect(b.winner).toBe('draw');
  });
});
