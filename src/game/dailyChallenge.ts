import { createDailyRng, formatLocalDateKey } from './prng';

const DAILY_KEY = 'fruit_dojo_daily_v1';

export interface DailyChallengeRecord {
  dateKey: string;
  bestScore: number;
  streakDays: number;
  /** 上次完成/刷新连胜的日期；跨天未挑战则连胜清零 */
  lastPlayedDateKey: string | null;
}

export function createDefaultDailyRecord(date: Date = new Date()): DailyChallengeRecord {
  return {
    dateKey: formatLocalDateKey(date),
    bestScore: 0,
    streakDays: 0,
    lastPlayedDateKey: null,
  };
}

export function loadDailyRecord(date: Date = new Date()): DailyChallengeRecord {
  const today = formatLocalDateKey(date);
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return createDefaultDailyRecord(date);
    const parsed = JSON.parse(raw) as Partial<DailyChallengeRecord>;
    const lastPlayed = parsed.lastPlayedDateKey ?? null;
    let streakDays = typeof parsed.streakDays === 'number' ? parsed.streakDays : 0;

    // 跨天自动刷新：若昨天未打卡，连胜清零；当日最佳仅保留同日成绩
    if (parsed.dateKey !== today) {
      if (lastPlayed && !isConsecutiveDay(lastPlayed, today) && lastPlayed !== today) {
        // 若 lastPlayed 不是昨天，连胜中断（未打卡）
        const yesterday = shiftDateKey(today, -1);
        if (lastPlayed !== yesterday) {
          streakDays = 0;
        }
      }
      return {
        dateKey: today,
        bestScore: 0,
        streakDays,
        lastPlayedDateKey: lastPlayed,
      };
    }

    return {
      dateKey: today,
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 0,
      streakDays,
      lastPlayedDateKey: lastPlayed,
    };
  } catch {
    return createDefaultDailyRecord(date);
  }
}

export function saveDailyRecord(record: DailyChallengeRecord): void {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(record));
  } catch {
    // ignore quota
  }
}

/**
 * 结算一局每日挑战：更新当日最佳，并按连续打卡规则刷新连胜。
 * 同一天内多次挑战只计一次打卡；跨天连续打卡才 +1。
 */
export function recordDailyRun(
  score: number,
  date: Date = new Date(),
): { record: DailyChallengeRecord; isNewBest: boolean; streakIncreased: boolean } {
  const today = formatLocalDateKey(date);
  const prev = loadDailyRecord(date);
  const isNewBest = score > prev.bestScore;
  let streakDays = prev.streakDays;
  let streakIncreased = false;

  if (prev.lastPlayedDateKey !== today) {
    const yesterday = shiftDateKey(today, -1);
    if (prev.lastPlayedDateKey === yesterday) {
      streakDays = prev.streakDays + 1;
      streakIncreased = true;
    } else {
      streakDays = 1;
      streakIncreased = prev.streakDays !== 1;
    }
  }

  const record: DailyChallengeRecord = {
    dateKey: today,
    bestScore: Math.max(prev.bestScore, score),
    streakDays,
    lastPlayedDateKey: today,
  };
  saveDailyRecord(record);
  return { record, isNewBest, streakIncreased };
}

export function getTodayChallengeMeta(date: Date = new Date()) {
  const { dateKey, seed } = createDailyRng(date);
  const record = loadDailyRecord(date);
  return { dateKey, seed, record };
}

function shiftDateKey(dateKey: string, dayDelta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + dayDelta);
  return formatLocalDateKey(dt);
}

function isConsecutiveDay(earlier: string, later: string): boolean {
  return shiftDateKey(earlier, 1) === later;
}
