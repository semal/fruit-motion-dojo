import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../config/gameConfig';
import {
  computeDojoRank,
  createDefaultProfile,
  loadProfile,
  loadSettings,
  recordRunAndEvaluateAchievements,
  saveProfile,
  saveSettings,
  RunStatsInput,
} from '../storage';
import { PlayerProfile } from '../types';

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

const run = (patch: Partial<RunStatsInput> = {}): RunStatsInput => ({
  mode: 'classic',
  score: 10,
  slicedCount: 5,
  maxCombo: 1,
  deflectedCount: 0,
  crossSlashCount: 0,
  maxPomegranateHits: 0,
  ...patch,
});

describe('设置存档 Settings', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('无存档时返回完整默认值', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('保存后可完整往返读取', () => {
    const custom = {
      ...DEFAULT_SETTINGS,
      bladeSkin: 'crimson' as const,
      sensitivity: 'high' as const,
      mappingMode: 'ergonomic' as const,
      quality: 'hd' as const,
      volume: 0.42,
      muted: true,
      showSkeleton: true,
      showDiagnostics: true,
    };
    saveSettings(custom);
    expect(loadSettings()).toEqual(custom);
  });

  it('旧版本 / 部分字段存档与默认值合并，缺失字段不丢失', () => {
    localStorage.setItem('fruit_dojo_settings_v1', JSON.stringify({ bladeSkin: 'bamboo' }));
    const loaded = loadSettings();
    expect(loaded.bladeSkin).toBe('bamboo');
    expect(loaded.sensitivity).toBe(DEFAULT_SETTINGS.sensitivity);
    expect(loaded.volume).toBe(DEFAULT_SETTINGS.volume);
  });

  it('JSON 损坏时静默回退默认值', () => {
    localStorage.setItem('fruit_dojo_settings_v1', '{not-json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('localStorage 写入配额异常时不向上抛出', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
  });
});

describe('玩家档案 PlayerProfile', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('无存档时返回全新档案；损坏 JSON 同样回退', () => {
    expect(loadProfile()).toEqual(createDefaultProfile());

    localStorage.setItem('fruit_dojo_profile_v1', 'not-json');
    expect(loadProfile()).toEqual(createDefaultProfile());
  });

  it('缺失字段与旧版本档案合并为完整结构', () => {
    localStorage.setItem(
      'fruit_dojo_profile_v1',
      JSON.stringify({ bestScores: { classic: 12 }, totalGames: 3 }),
    );
    const profile = loadProfile();
    expect(profile.totalGames).toBe(3);
    expect(profile.bestScores).toEqual({
      classic: 12,
      arcade: 0,
      zen: 0,
      duel_pk: 0,
      coop_guard: 0,
      daily: 0,
    });
    expect(profile.unlockedAchievements).toEqual([]);
  });

  it('非法 unlockedAchievements 类型回退为空数组', () => {
    localStorage.setItem(
      'fruit_dojo_profile_v1',
      JSON.stringify({ unlockedAchievements: 'first_blood' }),
    );
    expect(loadProfile().unlockedAchievements).toEqual([]);
  });

  it('迁移旧版最高分键（classic / zen → arcade 历史兼容）', () => {
    localStorage.setItem('fruit_dojo_best_classic', '31');
    localStorage.setItem('fruit_dojo_best_zen', '44');
    const profile = loadProfile();
    expect(profile.bestScores.classic).toBe(31);
    expect(profile.bestScores.arcade).toBe(44);
  });

  it('档案保存后可往返读取', () => {
    const profile = createDefaultProfile();
    profile.totalGames = 7;
    profile.bestScores.zen = 66;
    profile.unlockedAchievements = ['first_blood'];
    saveProfile(profile);
    expect(loadProfile()).toEqual(profile);
  });
});

describe('段位评级边界', () => {
  it.each([
    ['classic', 80, 'S'],
    ['classic', 79, 'A'],
    ['classic', 45, 'A'],
    ['classic', 44, 'B'],
    ['classic', 20, 'B'],
    ['classic', 19, 'C'],
    ['classic', 0, 'C'],
    ['arcade', 95, 'S'],
    ['arcade', 94, 'A'],
    ['arcade', 55, 'A'],
    ['arcade', 54, 'B'],
    ['arcade', 25, 'B'],
    ['arcade', 24, 'C'],
    ['zen', 120, 'S'],
    ['zen', 119, 'A'],
    ['zen', 70, 'A'],
    ['zen', 69, 'B'],
    ['zen', 35, 'B'],
    ['zen', 34, 'C'],
  ] as const)('%s 模式 %i 分 → %s', (mode, score, rank) => {
    expect(computeDojoRank(mode, score)).toBe(rank);
  });
});

describe('战绩合并与成就判定', () => {
  it('首局解锁 first_blood，累计统计与最高分正确更新', () => {
    const result = recordRunAndEvaluateAchievements(createDefaultProfile(), run());
    expect(result.isNewBest).toBe(true);
    expect(result.updated.bestScores.classic).toBe(10);
    expect(result.updated.totalGames).toBe(1);
    expect(result.updated.totalSliced).toBe(5);
    expect(result.newlyUnlocked.map((a) => a.id)).toEqual(['first_blood']);
  });

  it('低分对局不覆盖最高分，isNewBest=false', () => {
    const profile: PlayerProfile = {
      ...createDefaultProfile(),
      bestScores: { classic: 50, arcade: 0, zen: 0, duel_pk: 0, coop_guard: 0, daily: 0 },
      totalGames: 4,
      unlockedAchievements: ['first_blood'],
    };
    const result = recordRunAndEvaluateAchievements(profile, run({ score: 20 }));
    expect(result.isNewBest).toBe(false);
    expect(result.updated.bestScores.classic).toBe(50);
    expect(result.updated.totalGames).toBe(5);
    expect(result.newlyUnlocked).toEqual([]);
  });

  it('同成就只解锁一次，重复达标不再返回', () => {
    const first = recordRunAndEvaluateAchievements(
      createDefaultProfile(),
      run({ score: 90, maxCombo: 5, deflectedCount: 1, crossSlashCount: 1, maxPomegranateHits: 8 }),
    );
    const second = recordRunAndEvaluateAchievements(
      first.updated,
      run({ score: 95, maxCombo: 6, deflectedCount: 1, crossSlashCount: 1, maxPomegranateHits: 9 }),
    );
    expect(first.newlyUnlocked.map((a) => a.id)).toEqual([
      'first_blood',
      'combo_5',
      'bomber_parry',
      'dual_blade',
      'pomegranate_8',
      'score_80',
    ]);
    expect(second.newlyUnlocked).toEqual([]);
    expect(second.updated.unlockedAchievements).toEqual(first.updated.unlockedAchievements);
    expect(second.updated.totalDeflected).toBe(2);
  });

  it('累计类成就（弹飞 10 次 / 切果 100 个）在跨局累计后触发', () => {
    const profile: PlayerProfile = {
      ...createDefaultProfile(),
      totalGames: 1,
      totalDeflected: 8,
      totalSliced: 96,
      unlockedAchievements: ['first_blood', 'bomber_parry'],
    };
    const result = recordRunAndEvaluateAchievements(
      profile,
      run({ deflectedCount: 2, slicedCount: 4, score: 5 }),
    );
    const ids = result.newlyUnlocked.map((a) => a.id);
    expect(ids).toContain('parry_master');
    expect(ids).toContain('century_slice');
    expect(result.updated.totalDeflected).toBe(10);
    expect(result.updated.totalSliced).toBe(100);
  });
});
