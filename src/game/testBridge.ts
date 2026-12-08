/**
 * E2E 测试桥（仅测试使用，生产环境不会加载）
 *
 * 由 `main.ts` 在 `import.meta.env.DEV && location.search 包含 e2e` 时动态导入。
 * 目的：为 Playwright 提供确定性的状态快照与受控的水果投放能力，
 * 避免依赖随机刷怪位置做脆弱断言。本模块不参与任何业务逻辑决策。
 */
import { GameEngine } from './engine';
import { FRUIT_SPECS } from './fruits';
import {
  FruitEntity,
  FruitKind,
  GameMode,
  GameState,
  MenuTarget,
  PlayerProfile,
  UserSettings,
} from './types';

export interface TestFruitSnapshot {
  id: number;
  kind: FruitKind;
  x: number;
  y: number;
  radius: number;
  deflected: boolean;
  multiSliceActive: boolean;
  multiSliceHits: number;
}

export interface TestMenuTargetSnapshot {
  id: MenuTarget['id'];
  x: number;
  y: number;
  radius: number;
  sliced: boolean;
}

export interface TestSnapshot {
  state: GameState;
  mode: GameMode;
  score: number;
  bestScore: number;
  lives: number;
  timeLeft: number;
  maxCombo: number;
  slicedCount: number;
  deflectedCount: number;
  fruits: TestFruitSnapshot[];
  menuTargets: TestMenuTargetSnapshot[];
  settings: UserSettings;
  profileTotalGames: number;
  unlockedAchievements: string[];
}

export interface SeedFruitOptions {
  vx?: number;
  vy?: number;
}

export interface FruitDojoTestBridge {
  readonly ready: true;
  getSnapshot(): TestSnapshot;
  /** 直接开局，并立即清空刷怪队列，保证用例只与桥投放的水果交互 */
  startGame(mode: GameMode): void;
  /** 结束当前对局（走真实结算/存档/成就流程） */
  endGame(): void;
  /** 返回主菜单 */
  returnToMenu(): void;
  /** 清空场上水果 */
  clearFruits(): void;
  /** 投放一个静止水果，返回其 id */
  seedFruit(kind: FruitKind, x: number, y: number, options?: SeedFruitOptions): number;
  setScore(score: number): void;
  setLives(lives: number): void;
  setTimeLeft(seconds: number): void;
  /** 在指定位置模拟一次握拳护盾判定（不经过摄像头识别链路） */
  shieldAt(x: number, y: number): void;
}

interface SpawnerInternals {
  waveCooldown: number;
  specialCooldown: number;
  frenzyTick: number;
  getGravity(height: number): number;
}

interface EngineInternals {
  state: GameState;
  mode: GameMode;
  score: number;
  lives: number;
  timeLeft: number;
  maxCombo: number;
  slicedCount: number;
  deflectedCount: number;
  fruits: FruitEntity[];
  menuTargets: MenuTarget[];
  settings: UserSettings;
  profile: PlayerProfile;
  spawner: SpawnerInternals;
  startGame(mode: GameMode): void;
  endGame(): void;
  returnToMenu(): void;
  handleFistShield(x: number, y: number): void;
}

const DEBUG_ID_BASE = 900000;
let debugFruitId = DEBUG_ID_BASE;

export function installTestBridge(engine: GameEngine): void {
  const e = engine as unknown as EngineInternals;

  const isolateSpawning = (): void => {
    // 让后续波次/特殊道具/狂热喷泉在测试期间不再生成
    e.spawner.waveCooldown = 1e9;
    e.spawner.specialCooldown = 1e9;
    e.spawner.frenzyTick = 1e9;
    // 冻结重力：测试投放的水果保持静止，避免 CI 低帧率下挥砍期间下坠导致碰运气
    e.spawner.getGravity = () => 0;
  };

  const bridge: FruitDojoTestBridge = {
    ready: true,

    getSnapshot(): TestSnapshot {
      return {
        state: e.state,
        mode: e.mode,
        score: e.score,
        bestScore: Math.max(e.score, e.profile.bestScores[e.mode] ?? 0),
        lives: e.lives,
        timeLeft: e.timeLeft,
        maxCombo: e.maxCombo,
        slicedCount: e.slicedCount,
        deflectedCount: e.deflectedCount,
        fruits: e.fruits.map((f) => ({
          id: f.id,
          kind: f.kind,
          x: f.x,
          y: f.y,
          radius: f.radius,
          deflected: Boolean(f.deflected),
          multiSliceActive: Boolean(f.multiSliceActive),
          multiSliceHits: f.multiSliceHits ?? 0,
        })),
        menuTargets: e.menuTargets.map((t) => ({
          id: t.id,
          x: t.x,
          y: t.y,
          radius: t.radius,
          sliced: t.sliced,
        })),
        settings: { ...e.settings },
        profileTotalGames: e.profile.totalGames,
        unlockedAchievements: [...e.profile.unlockedAchievements],
      };
    },

    startGame(mode: GameMode): void {
      e.startGame(mode);
      e.fruits = [];
      isolateSpawning();
    },

    endGame(): void {
      e.endGame();
    },

    returnToMenu(): void {
      e.returnToMenu();
      e.fruits = [];
      isolateSpawning();
    },

    clearFruits(): void {
      e.fruits = [];
    },

    seedFruit(kind: FruitKind, x: number, y: number, options: SeedFruitOptions = {}): number {
      const spec = FRUIT_SPECS[kind];
      const id = debugFruitId++;
      e.fruits.push({
        id,
        kind,
        x,
        y,
        vx: options.vx ?? 0,
        vy: options.vy ?? 0,
        radius: spec.radius,
        rotation: 0,
        angularVelocity: 0,
        hasEnteredScreen: true,
        spawnTime: performance.now(),
      });
      return id;
    },

    setScore(score: number): void {
      e.score = score;
    },

    setLives(lives: number): void {
      e.lives = lives;
    },

    setTimeLeft(seconds: number): void {
      e.timeLeft = seconds;
    },

    shieldAt(x: number, y: number): void {
      e.handleFistShield(x, y);
    },
  };

  window.__fruitDojo = bridge;
}

declare global {
  interface Window {
    __fruitDojo?: FruitDojoTestBridge;
  }
}
