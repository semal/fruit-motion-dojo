import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaveSpawner } from '../spawner';
import { FruitEntity, GameMode } from '../types';

function simulate(
  spawner: WaveSpawner,
  seconds: number,
  mode: GameMode,
  options: { frenzy?: boolean; pomegranate?: boolean; step?: number } = {},
): FruitEntity[] {
  const step = options.step ?? 1 / 60;
  const all: FruitEntity[] = [];
  for (let t = 0; t < seconds; t += step) {
    all.push(
      ...spawner.update(
        step,
        1280,
        720,
        mode,
        options.frenzy ?? false,
        options.pomegranate ?? false,
        t * 1000,
      ),
    );
  }
  return all;
}

describe('波次生成与模式差异', () => {
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('禅意模式 120 秒内绝不出炸弹，且持续生成水果', () => {
    const spawner = new WaveSpawner();
    spawner.reset();
    const fruits = simulate(spawner, 120, 'zen');
    expect(fruits.length).toBeGreaterThan(10);
    expect(fruits.some((f) => f.kind === 'bomb')).toBe(false);
  });

  it('经典 / 街机模式在 3.5 秒保护期后会出现炸弹', () => {
    for (const mode of ['classic', 'arcade'] as const) {
      vi.mocked(Math.random).mockReturnValue(0);
      const spawner = new WaveSpawner();
      spawner.reset();
      const fruits = simulate(spawner, 12, mode);
      expect(fruits.some((f) => f.kind === 'bomb'), `${mode} 应出现炸弹`).toBe(true);
    }
  });

  it('难度随时间提升：后期单波水果数量多于开局', () => {
    const spawner = new WaveSpawner();
    spawner.reset();
    // 第一次 update 仅推进 0.8s 触发首波（此时 elapsedSec≈0.8，难度低）
    const first = spawner.update(0.8, 1280, 720, 'classic', false, false, 0);
    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first.length).toBeLessThanOrEqual(2);

    // 直接把内部计时推进到 75s 之后的满难度区间
    (spawner as unknown as { elapsedSec: number }).elapsedSec = 80;
    (spawner as unknown as { waveCooldown: number }).waveCooldown = 0;
    const late = spawner.update(1 / 60, 1280, 720, 'classic', false, false, 80_000);
    expect(late.length).toBeGreaterThan(first.length);
    expect(late.length).toBeLessThanOrEqual(6);
  });

  it('生成物初速向上且出生在屏幕下沿之外，保证从底部抛入', () => {
    vi.mocked(Math.random).mockReturnValue(0.5);
    const spawner = new WaveSpawner();
    spawner.reset();
    const fruits = spawner.update(0.8, 1280, 720, 'zen', false, false, 0);
    expect(fruits.length).toBeGreaterThan(0);
    for (const fruit of fruits) {
      expect(fruit.vy).toBeLessThan(0);
      expect(fruit.y).toBeGreaterThan(720);
      expect(fruit.x).toBeGreaterThan(0);
      expect(fruit.x).toBeLessThan(1280);
      expect(fruit.hasEnteredScreen).toBe(false);
    }
  });

  it('狂暴石榴悬浮期间暂停刷怪', () => {
    const spawner = new WaveSpawner();
    spawner.reset();
    const fruits = simulate(spawner, 10, 'classic', { pomegranate: true });
    expect(fruits).toEqual([]);
  });
});

describe('狂热双倍喷泉', () => {
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('狂热期间从屏幕外侧喷出水果，且不含炸弹', () => {
    // 随机值 < 0.5 从左侧喷出，>= 0.5 从右侧喷出；分别固定随机源验证两侧
    for (const [randomValue, fromLeft] of [
      [0.2, true],
      [0.8, false],
    ] as const) {
      vi.mocked(Math.random).mockReturnValue(randomValue);
      const spawner = new WaveSpawner();
      spawner.reset();
      const fruits = simulate(spawner, 2, 'arcade', { frenzy: true });
      expect(fruits.length).toBeGreaterThan(4);
      expect(fruits.some((f) => f.kind === 'bomb')).toBe(false);
      for (const fruit of fruits) {
        expect(fromLeft ? fruit.x < 0 : fruit.x > 1280).toBe(true);
        expect(fromLeft ? fruit.vx > 0 : fruit.vx < 0).toBe(true);
        expect(fruit.vy).toBeLessThan(0);
      }
    }
  });
});

describe('重力与边界配置', () => {
  it('重力随屏幕高度提升且保底 760', () => {
    const spawner = new WaveSpawner();
    expect(spawner.getGravity(500)).toBe(760);
    expect(spawner.getGravity(720)).toBeCloseTo(828, 5);
    expect(spawner.getGravity(1440)).toBeCloseTo(1656, 5);
  });

  it('reset 后重新从友好难度开始（波次冷却恢复默认）', () => {
    const spawner = new WaveSpawner();
    spawner.reset();
    expect((spawner as unknown as { waveCooldown: number }).waveCooldown).toBe(0.7);
    expect((spawner as unknown as { specialCooldown: number }).specialCooldown).toBe(7.5);
  });
});
