import { describe, expect, it } from 'vitest';
import { segmentCircleIntersect, segmentSegmentIntersection } from '../blade';
import {
  computeDojoRank,
  createDefaultProfile,
  recordRunAndEvaluateAchievements,
} from '../storage';

describe('Blade Geometry Collision', () => {
  it('detects fast slashes passing straight through a fruit without tunneling', () => {
    // Segment jumps across the entire fruit from x=0 to x=400 while fruit sits at (200, 100, r=40)
    expect(segmentCircleIntersect(0, 100, 400, 100, 200, 100, 40)).toBe(true);
    // Misses fruit above the line
    expect(segmentCircleIntersect(0, 100, 400, 100, 200, 200, 40)).toBe(false);
  });

  it('detects dual-hand cross-slash intersection point accurately', () => {
    const hit = segmentSegmentIntersection(0, 0, 100, 100, 0, 100, 100, 0);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(50, 3);
    expect(hit!.y).toBeCloseTo(50, 3);

    const parallel = segmentSegmentIntersection(0, 0, 100, 0, 0, 50, 100, 50);
    expect(parallel).toBeNull();
  });
});

describe('Progression, Rank & Achievements', () => {
  it('assigns expected dojo ranks across modes', () => {
    expect(computeDojoRank('classic', 90)).toBe('S');
    expect(computeDojoRank('classic', 50)).toBe('A');
    expect(computeDojoRank('classic', 22)).toBe('B');
    expect(computeDojoRank('classic', 5)).toBe('C');
  });

  it('evaluates newly unlocked achievements and updates best scores cleanly', () => {
    const init = createDefaultProfile();
    const res = recordRunAndEvaluateAchievements(init, {
      mode: 'arcade',
      score: 88,
      slicedCount: 45,
      maxCombo: 5,
      deflectedCount: 2,
      crossSlashCount: 1,
      maxPomegranateHits: 9,
    });

    expect(res.isNewBest).toBe(true);
    expect(res.updated.bestScores.arcade).toBe(88);
    expect(res.updated.totalGames).toBe(1);

    const unlockedIds = res.newlyUnlocked.map((a) => a.id);
    expect(unlockedIds).toContain('first_blood');
    expect(unlockedIds).toContain('combo_5');
    expect(unlockedIds).toContain('bomber_parry');
    expect(unlockedIds).toContain('dual_blade');
    expect(unlockedIds).toContain('pomegranate_8');
    expect(unlockedIds).toContain('score_80');
  });
});
