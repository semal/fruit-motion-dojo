import { ACHIEVEMENTS, DEFAULT_SETTINGS } from '../config/gameConfig';
import { AchievementDef, GameMode, PlayerProfile, UserSettings } from './types';

const SETTINGS_KEY = 'fruit_dojo_settings_v1';
const PROFILE_KEY = 'fruit_dojo_profile_v1';
const PROFILE_SCHEMA_VERSION = 1;

export function createDefaultProfile(): PlayerProfile {
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    bestScores: { classic: 0, arcade: 0, zen: 0, duel_pk: 0, coop_guard: 0, daily: 0 },
    totalGames: 0,
    totalSliced: 0,
    totalDeflected: 0,
    totalCrossSlashes: 0,
    bestCombo: 0,
    bestPomegranateHits: 0,
    unlockedAchievements: [],
  };
}

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

export function loadProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return migrateLegacyScores(createDefaultProfile());
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    const base = createDefaultProfile();
    return {
      ...base,
      ...parsed,
      bestScores: {
        ...base.bestScores,
        ...(parsed.bestScores ?? {}),
      },
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
        ? parsed.unlockedAchievements
        : [],
    };
  } catch {
    return createDefaultProfile();
  }
}

function migrateLegacyScores(profile: PlayerProfile): PlayerProfile {
  try {
    const legacyClassic = parseInt(localStorage.getItem('fruit_dojo_best_classic') ?? '0', 10);
    const legacyZen = parseInt(localStorage.getItem('fruit_dojo_best_zen') ?? '0', 10);
    if (legacyClassic > 0) profile.bestScores.classic = legacyClassic;
    if (legacyZen > 0) profile.bestScores.arcade = legacyZen;
  } catch {
    // ignore
  }
  return profile;
}

export function saveProfile(profile: PlayerProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export function computeDojoRank(mode: GameMode, score: number): 'S' | 'A' | 'B' | 'C' {
  const thresholds =
    mode === 'classic' || mode === 'coop_guard' || mode === 'daily'
      ? { s: 80, a: 45, b: 20 }
      : mode === 'arcade' || mode === 'duel_pk'
        ? { s: 95, a: 55, b: 25 }
        : { s: 120, a: 70, b: 35 };

  if (score >= thresholds.s) return 'S';
  if (score >= thresholds.a) return 'A';
  if (score >= thresholds.b) return 'B';
  return 'C';
}

export interface RunStatsInput {
  mode: GameMode;
  score: number;
  slicedCount: number;
  maxCombo: number;
  deflectedCount: number;
  crossSlashCount: number;
  maxPomegranateHits: number;
}

/**
 * 合并单局战绩到玩家档案并返回本局新解锁的成就列表
 */
export function recordRunAndEvaluateAchievements(
  profile: PlayerProfile,
  run: RunStatsInput,
): { updated: PlayerProfile; isNewBest: boolean; newlyUnlocked: AchievementDef[] } {
  const prevBest = profile.bestScores[run.mode] ?? 0;
  const isNewBest = run.score > prevBest;

  const updated: PlayerProfile = {
    ...profile,
    bestScores: {
      ...profile.bestScores,
      [run.mode]: Math.max(prevBest, run.score),
    },
    totalGames: profile.totalGames + 1,
    totalSliced: profile.totalSliced + run.slicedCount,
    totalDeflected: profile.totalDeflected + run.deflectedCount,
    totalCrossSlashes: profile.totalCrossSlashes + run.crossSlashCount,
    bestCombo: Math.max(profile.bestCombo, run.maxCombo),
    bestPomegranateHits: Math.max(profile.bestPomegranateHits, run.maxPomegranateHits),
    unlockedAchievements: [...profile.unlockedAchievements],
  };

  const unlockedSet = new Set(updated.unlockedAchievements);
  const newlyUnlocked: AchievementDef[] = [];

  const check = (id: string, condition: boolean) => {
    if (condition && !unlockedSet.has(id)) {
      unlockedSet.add(id);
      updated.unlockedAchievements.push(id);
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      if (def) newlyUnlocked.push(def);
    }
  };

  check('first_blood', updated.totalGames >= 1);
  check('combo_5', updated.bestCombo >= 5);
  check('bomber_parry', updated.totalDeflected >= 1);
  check('parry_master', updated.totalDeflected >= 10);
  check('dual_blade', updated.totalCrossSlashes >= 1);
  check('pomegranate_8', updated.bestPomegranateHits >= 8);
  check('century_slice', updated.totalSliced >= 100);
  check('score_80', run.score >= 80);

  return { updated, isNewBest, newlyUnlocked };
}
