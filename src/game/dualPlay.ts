import { GameMode } from './types';

export type PlayerSide = 'p1' | 'p2';

export interface DualPlayerStats {
  score: number;
  maxCombo: number;
  slicedCount: number;
  deflectedCount: number;
  crossSlashCount: number;
}

export interface DualPkResult {
  winner: PlayerSide | 'draw';
  mvpSide: PlayerSide;
  mvpReason: string;
  p1: DualPlayerStats;
  p2: DualPlayerStats;
}

export const COOP_MAX_LIVES = 5;
export const DUAL_UNION_CRIT_BONUS = 12;

export function isDualMode(mode: GameMode): boolean {
  return mode === 'duel_pk' || mode === 'coop_guard';
}

export function needsFourHands(mode: GameMode): boolean {
  return isDualMode(mode);
}

/**
 * 按视口 X 半区归属玩家：左半屏 P1，右半屏 P2。
 * 摄像头画面已镜像，x=0 对应用户面向屏幕时的左侧。
 */
export function assignPlayerSide(x: number, width: number): PlayerSide {
  const mid = width * 0.5;
  return x < mid ? 'p1' : 'p2';
}

export function createEmptyDualStats(): DualPlayerStats {
  return {
    score: 0,
    maxCombo: 0,
    slicedCount: 0,
    deflectedCount: 0,
    crossSlashCount: 0,
  };
}

export function mirrorX(x: number, width: number): number {
  return width - x;
}

/**
 * 生成对称 PK 波次的左右 X 坐标对：左半区随机点，右半区严格镜像。
 */
export function buildSymmetricSpawnXs(
  width: number,
  count: number,
  rng: () => number = Math.random,
): Array<{ p1X: number; p2X: number }> {
  const half = width * 0.5;
  const margin = Math.max(48, half * 0.12);
  const usable = Math.max(40, half - margin * 2);
  const pairs: Array<{ p1X: number; p2X: number }> = [];

  for (let i = 0; i < count; i++) {
    const slotFrac = count > 1 ? (i + 0.5) / count : 0.35 + rng() * 0.3;
    const jitter = (rng() - 0.5) * (usable / Math.max(2, count)) * 0.55;
    const p1X = Math.max(margin, Math.min(half - margin, margin + slotFrac * usable + jitter));
    pairs.push({ p1X, p2X: mirrorX(p1X, width) });
  }
  return pairs;
}

/**
 * 结算 60 秒 PK：先比分，再切果数，再最高连击；全平则平局。
 * MVP 优先取胜方；平局取切果/连击更优一侧。
 */
export function settleDuelPk(p1: DualPlayerStats, p2: DualPlayerStats): DualPkResult {
  let winner: PlayerSide | 'draw' = 'draw';
  if (p1.score !== p2.score) {
    winner = p1.score > p2.score ? 'p1' : 'p2';
  } else if (p1.slicedCount !== p2.slicedCount) {
    winner = p1.slicedCount > p2.slicedCount ? 'p1' : 'p2';
  } else if (p1.maxCombo !== p2.maxCombo) {
    winner = p1.maxCombo > p2.maxCombo ? 'p1' : 'p2';
  }

  const mvpSide =
    winner !== 'draw'
      ? winner
      : p1.slicedCount + p1.maxCombo >= p2.slicedCount + p2.maxCombo
        ? 'p1'
        : 'p2';

  const mvp = mvpSide === 'p1' ? p1 : p2;
  const reasons: string[] = [];
  if (winner === 'draw') reasons.push('战平高光');
  else if (winner === mvpSide) reasons.push('本局胜者');
  if (mvp.score >= Math.max(p1.score, p2.score)) reasons.push(`得分 ${mvp.score}`);
  if (mvp.maxCombo > 0) reasons.push(`连击 ${mvp.maxCombo}x`);
  if (mvp.deflectedCount > 0) reasons.push(`弹飞 ${mvp.deflectedCount}`);

  return {
    winner,
    mvpSide,
    mvpReason: reasons.slice(0, 3).join(' · ') || '势均力敌',
    p1: { ...p1 },
    p2: { ...p2 },
  };
}

export function sideLabel(side: PlayerSide): string {
  return side === 'p1' ? 'P1 冷钢青锋' : 'P2 绯红烈焰';
}
