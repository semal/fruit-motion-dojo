import { SoundEngine } from '../audio/soundEngine';
import { MODE_META, SENSITIVITY_PROFILES } from '../config/gameConfig';
import { CalibrationGuide } from '../vision/calibration';
import { HandTracker } from '../vision/handTracker';
import { ActiveSliceSegment, BladeManager, segmentCircleIntersect } from './blade';
import {
  assignPlayerSide,
  COOP_MAX_LIVES,
  createEmptyDualStats,
  DualPlayerStats,
  DUAL_UNION_CRIT_BONUS,
  isDualMode,
  needsFourHands,
  settleDuelPk,
} from './dualPlay';
import { FRUIT_SPECS } from './fruits';
import { GameRenderer } from './renderer';
import { WaveSpawner } from './spawner';
import { recordDailyRun } from './dailyChallenge';
import { createDailyRng } from './prng';
import {
  computeDojoRank,
  loadProfile,
  recordRunAndEvaluateAchievements,
  saveProfile,
} from './storage';
import {
  AchievementDef,
  FloatingText,
  FruitEntity,
  FruitKind,
  GameMode,
  GameState,
  HighlightKind,
  HighlightShot,
  HudSnapshot,
  JuiceParticle,
  JuiceStain,
  MenuTarget,
  PlayerProfile,
  PlayerSide,
  RunSummary,
  Shockwave,
  SlicedHalf,
  TrackedHand,
  UserSettings,
} from './types';
import type { RenderContextData } from './renderer';

interface ComboBucket {
  count: number;
  lastHitMs: number;
  x: number;
  y: number;
  side?: PlayerSide;
}

const CLASSIC_MAX_LIVES = 3;
const POMEGRANATE_RUSH_SEC = 1.65;

export interface EngineCallbacks {
  onHudUpdate?: (snap: HudSnapshot) => void;
  onProfileChange?: (profile: PlayerProfile) => void;
  onAchievementUnlocked?: (achievements: AchievementDef[]) => void;
  onCalibrationFinished?: (skipped: boolean) => void;
  /** 进入结算页时回调，便于 UI 展示「生成战绩海报」入口 */
  onGameOver?: (summary: RunSummary) => void;
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tracker: HandTracker;
  private sound: SoundEngine;
  private renderer = new GameRenderer();
  private spawner = new WaveSpawner();
  private blades = new BladeManager();
  private calibration = new CalibrationGuide();
  private resumeAfterCalibration = false;

  private settings: UserSettings;
  private profile: PlayerProfile;
  private callbacks: EngineCallbacks;

  private width = window.innerWidth;
  private height = window.innerHeight;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);

  private rafId = 0;
  private lastFrameMs = 0;
  private timeSec = 0;

  private state: GameState = 'menu';
  private mode: GameMode = 'classic';

  private score = 0;
  private lives = CLASSIC_MAX_LIVES;
  private timeLeft = 60;
  private maxCombo = 0;
  private slicedCount = 0;
  private deflectedCount = 0;
  private crossSlashCount = 0;
  private maxPomegranateHits = 0;
  private comboHeat = 0;
  private runSummary: RunSummary | null = null;
  private highlights: HighlightShot[] = [];
  private pendingHighlightKind: HighlightKind | null = null;
  private capturedPomegranate10 = false;

  private dualP1 = createEmptyDualStats();
  private dualP2 = createEmptyDualStats();
  private unionCritCount = 0;
  private handSideByTrack = new Map<string, PlayerSide>();

  private frostRemaining = 0;
  private frenzyRemaining = 0;
  private magnetRemaining = 0;
  private magnetX = 0;
  private magnetY = 0;

  private flashAlpha = 0;
  private flashColor = '#ffffff';
  private shakeMag = 0;

  private fruits: FruitEntity[] = [];
  private halves: SlicedHalf[] = [];
  private particles: JuiceParticle[] = [];
  private stains: JuiceStain[] = [];
  private texts: FloatingText[] = [];
  private shockwaves: Shockwave[] = [];
  private menuTargets: MenuTarget[] = [];
  private hands: TrackedHand[] = [];

  private comboBuckets = new Map<string, ComboBucket>();
  private lastHandSliceTime = new Map<string, number>();
  private lastCrossSlashMs = 0;
  private pendingTransitionTimer = 0;
  private pendingAction: (() => void) | null = null;

  private pointerDown = false;
  private pointerX = 0;
  private pointerY = 0;
  private pointerMoved = false;
  private lastHudPushMs = 0;

  constructor(
    canvas: HTMLCanvasElement,
    tracker: HandTracker,
    sound: SoundEngine,
    initialSettings: UserSettings,
    callbacks: EngineCallbacks = {},
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法获取 Canvas 2D 上下文');
    this.ctx = ctx;
    this.tracker = tracker;
    this.sound = sound;
    this.settings = { ...initialSettings };
    this.profile = loadProfile();
    this.callbacks = callbacks;

    this.applySettings(this.settings);
    this.resize();
    this.setupMenuTargets();
    this.bindPointerFallback();
  }

  public getProfile(): PlayerProfile {
    return this.profile;
  }

  public getState(): GameState {
    return this.state;
  }

  public getRunSummary(): RunSummary | null {
    return this.runSummary;
  }

  public getHighlights(): HighlightShot[] {
    return [...this.highlights];
  }

  public isCalibrating(): boolean {
    return this.calibration.isActive();
  }

  public startCalibration(): void {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.resumeAfterCalibration = true;
    } else {
      this.resumeAfterCalibration = false;
    }
    this.blades.clearAll();
    this.calibration.start(this.width, this.height);
    this.pushHud(true);
  }

  public skipCalibration(): void {
    if (!this.calibration.isActive()) return;
    this.calibration.skip();
    this.finishCalibrationTransition(true);
  }

  private finishCalibrationTransition(skipped: boolean): void {
    if (this.resumeAfterCalibration && this.state === 'paused') {
      this.state = 'playing';
      this.lastFrameMs = performance.now();
    }
    this.resumeAfterCalibration = false;
    this.blades.clearAll();
    this.callbacks.onCalibrationFinished?.(skipped);
    this.pushHud(true);
  }

  private getSinglePlayerNumHands(): 1 | 2 {
    return this.settings.handTrackingMode === 'dual' ? 2 : 1;
  }

  public applySettings(next: UserSettings): void {
    this.settings = { ...next };
    const sens = SENSITIVITY_PROFILES[next.sensitivity];
    this.blades.setMinSliceSpeed(sens.minSliceSpeed);
    this.tracker.setSensitivity(next.sensitivity);
    this.tracker.setMappingMode(next.mappingMode);
    this.tracker.setIncludeSkeleton(next.showSkeleton);
    this.tracker.setModelSourceMode(next.modelSourceMode);
    void this.tracker.setQuality(next.quality);
    if (!(this.state === 'playing' && needsFourHands(this.mode))) {
      void this.tracker.setNumHands(this.getSinglePlayerNumHands());
    }

    this.sound.setEnabled(!next.muted);
    this.sound.setVolume(next.volume);
    this.sound.setBgmEnabled(!next.bgmMuted);
    this.sound.setBgmVolume(next.bgmVolume);
  }

  public togglePause(): void {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.blades.clearAll();
      this.pushHud(true);
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this.lastFrameMs = performance.now();
      this.pushHud(true);
    }
  }

  public pauseIfPlaying(): void {
    if (this.state === 'playing') {
      this.togglePause();
    }
  }

  public returnToMenu(): void {
    this.state = 'menu';
    this.fruits = [];
    this.pendingAction = null;
    this.blades.clearAll();
    this.handSideByTrack.clear();
    this.spawner.setRng(null);
    this.sound.stopBgm();
    this.sound.setBgmIntensity(0);
    void this.tracker.setNumHands(this.getSinglePlayerNumHands());
    this.setupMenuTargets();
    this.pushHud(true);
  }

  public start(): void {
    this.lastFrameMs = performance.now();
    this.pushHud(true);
    const loop = (nowMs: number) => {
      this.tick(nowMs);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    cancelAnimationFrame(this.rafId);
  }

  public resize(): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.calibration.updateViewport(this.width, this.height);
    if (this.state === 'menu') {
      this.setupMenuTargets();
    } else if (this.state === 'gameover') {
      this.setupGameOverTargets();
    }
  }

  private setupMenuTargets(): void {
    const cyTop = Math.max(this.height * 0.46, 245);
    const cyBot = Math.max(this.height * 0.68, 390);
    const spreadTop = Math.min(260, this.width * 0.27);
    const spreadBot = Math.min(240, this.width * 0.26);
    const r = Math.min(46, Math.max(32, Math.min(this.width, this.height) * 0.055));
    this.menuTargets = [
      {
        id: 'start_classic',
        label: '经典模式',
        sublabel: '3 命 · 躲避或握拳弹飞炸弹',
        kind: 'watermelon',
        x: this.width * 0.5 - spreadTop,
        y: cyTop,
        baseY: cyTop,
        radius: r,
        rotation: 0,
        ringColor: '#4ade80',
        sliced: false,
      },
      {
        id: 'start_arcade',
        label: '60秒街机',
        sublabel: '限时冲分 · 道具石榴全开',
        kind: 'golden_star',
        x: this.width * 0.5,
        y: cyTop,
        baseY: cyTop,
        radius: r,
        rotation: 0,
        ringColor: '#ffd166',
        sliced: false,
      },
      {
        id: 'start_zen',
        label: '90秒禅意',
        sublabel: '零炸弹纯享连击 · 舒压练手',
        kind: 'kiwi',
        x: this.width * 0.5 + spreadTop,
        y: cyTop,
        baseY: cyTop,
        radius: r,
        rotation: 0,
        ringColor: '#80ed99',
        sliced: false,
      },
      {
        id: 'start_daily',
        label: '每日道场挑战',
        sublabel: '同日同种子 · 打卡连胜',
        kind: 'magnetic_pineapple',
        x: this.width * 0.5 - spreadBot,
        y: cyBot,
        baseY: cyBot,
        radius: r,
        rotation: 0,
        ringColor: '#48cae4',
        sliced: false,
      },
      {
        id: 'start_duel_pk',
        label: '双人分屏 PK',
        sublabel: '左右半区 · 60 秒对决',
        kind: 'pineapple',
        x: this.width * 0.5,
        y: cyBot,
        baseY: cyBot,
        radius: r,
        rotation: 0,
        ringColor: '#7dd3fc',
        sliced: false,
      },
      {
        id: 'start_coop_guard',
        label: '双人合作守护',
        sublabel: '共享 5 命 · 合璧暴击',
        kind: 'strawberry',
        x: this.width * 0.5 + spreadBot,
        y: cyBot,
        baseY: cyBot,
        radius: r,
        rotation: 0,
        ringColor: '#ff6b6b',
        sliced: false,
      },
    ];
  }

  private setupGameOverTargets(): void {
    const cy = Math.max(this.height * 0.71, 430);
    const spread = Math.min(185, this.width * 0.22);
    const r = Math.min(46, Math.max(36, Math.min(this.width, this.height) * 0.06));
    this.menuTargets = [
      {
        id: 'restart',
        label: '再来一局',
        sublabel: `继续${MODE_META[this.mode].name}`,
        kind: 'watermelon',
        x: this.width * 0.5 - spread,
        y: cy,
        baseY: cy,
        radius: r,
        rotation: 0,
        ringColor: '#4ade80',
        sliced: false,
      },
      {
        id: 'back_menu',
        label: '切换模式',
        sublabel: '返回道场主页',
        kind: 'orange',
        x: this.width * 0.5 + spread,
        y: cy,
        baseY: cy,
        radius: r,
        rotation: 0,
        ringColor: '#fb8500',
        sliced: false,
      },
    ];
  }

  private startGame(mode: GameMode): void {
    this.mode = mode;
    this.state = 'playing';
    this.score = 0;
    this.lives = mode === 'coop_guard' ? COOP_MAX_LIVES : CLASSIC_MAX_LIVES;
    this.timeLeft = MODE_META[mode].durationSec;
    this.maxCombo = 0;
    this.slicedCount = 0;
    this.deflectedCount = 0;
    this.crossSlashCount = 0;
    this.maxPomegranateHits = 0;
    this.comboHeat = 0;
    this.runSummary = null;
    this.highlights = [];
    this.pendingHighlightKind = null;
    this.capturedPomegranate10 = false;
    this.dualP1 = createEmptyDualStats();
    this.dualP2 = createEmptyDualStats();
    this.unionCritCount = 0;
    this.handSideByTrack.clear();
    this.frostRemaining = 0;
    this.frenzyRemaining = 0;
    this.magnetRemaining = 0;
    this.fruits = [];
    this.menuTargets = [];
    this.comboBuckets.clear();
    this.lastHandSliceTime.clear();
    this.spawner.reset();
    if (mode === 'daily') {
      const { rng } = createDailyRng();
      this.spawner.setRng(rng);
    } else {
      this.spawner.setRng(null);
    }
    void this.tracker.setNumHands(needsFourHands(mode) ? 4 : this.getSinglePlayerNumHands());
    this.sound.playStart();
    this.sound.setBgmIntensity(0);
    this.sound.startBgm();
    this.pushHud(true);
  }

  private endGame(): void {
    if (this.state === 'gameover') return;
    this.state = 'gameover';
    this.sound.stopBgm();
    this.sound.setBgmIntensity(0);

    if (this.mode === 'duel_pk') {
      this.score = this.dualP1.score + this.dualP2.score;
      this.slicedCount = this.dualP1.slicedCount + this.dualP2.slicedCount;
      this.maxCombo = Math.max(this.dualP1.maxCombo, this.dualP2.maxCombo);
      this.deflectedCount = this.dualP1.deflectedCount + this.dualP2.deflectedCount;
      this.crossSlashCount = this.dualP1.crossSlashCount + this.dualP2.crossSlashCount;
    }

    const { updated, isNewBest, newlyUnlocked } = recordRunAndEvaluateAchievements(this.profile, {
      mode: this.mode,
      score: this.score,
      slicedCount: this.slicedCount,
      maxCombo: this.maxCombo,
      deflectedCount: this.deflectedCount,
      crossSlashCount: this.crossSlashCount,
      maxPomegranateHits: this.maxPomegranateHits,
    });
    this.profile = updated;
    saveProfile(this.profile);

    let dailyBest = this.profile.bestScores.daily;
    let dailyIsNewBest = isNewBest;
    if (this.mode === 'daily') {
      const daily = recordDailyRun(this.score);
      dailyBest = daily.record.bestScore;
      dailyIsNewBest = daily.isNewBest;
      this.profile.bestScores.daily = Math.max(this.profile.bestScores.daily, dailyBest);
      saveProfile(this.profile);
    }

    this.callbacks.onProfileChange?.(this.profile);

    if (newlyUnlocked.length > 0) {
      this.sound.playAchievement();
      this.callbacks.onAchievementUnlocked?.(newlyUnlocked);
    }

    const duel =
      this.mode === 'duel_pk' ? settleDuelPk(this.dualP1, this.dualP2) : undefined;

    this.runSummary = {
      mode: this.mode,
      score: this.score,
      bestScore: this.mode === 'daily' ? dailyBest : this.profile.bestScores[this.mode],
      isNewBest: this.mode === 'daily' ? dailyIsNewBest : isNewBest,
      rank: computeDojoRank(this.mode, this.score),
      slicedCount: this.slicedCount,
      maxCombo: this.maxCombo,
      deflectedCount: this.deflectedCount,
      crossSlashCount: this.crossSlashCount,
      newlyUnlocked,
      highlights: [...this.highlights],
      duel: duel
        ? {
            winner: duel.winner,
            mvpSide: duel.mvpSide,
            mvpReason: duel.mvpReason,
            p1: { ...duel.p1 },
            p2: { ...duel.p2 },
          }
        : undefined,
      coop:
        this.mode === 'coop_guard'
          ? { sharedLivesLeft: this.lives, unionCritCount: this.unionCritCount }
          : undefined,
    };

    this.frostRemaining = 0;
    this.frenzyRemaining = 0;
    this.magnetRemaining = 0;
    this.fruits = [];
    this.comboBuckets.clear();
    this.spawner.setRng(null);
    void this.tracker.setNumHands(this.getSinglePlayerNumHands());
    this.setupGameOverTargets();
    this.pushHud(true);
    this.callbacks.onGameOver?.(this.runSummary);
  }

  private bindPointerFallback(): void {
    const updatePos = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerX = clientX - rect.left;
      this.pointerY = clientY - rect.top;
      this.pointerMoved = true;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (this.state === 'paused') return;
      this.pointerDown = true;
      updatePos(e.clientX, e.clientY);
      this.blades.clearTrack('mouse');
      this.blades.pushPoint('mouse', this.pointerX, this.pointerY, performance.now(), this.width);

      if (
        !this.calibration.isActive() &&
        (this.state === 'menu' || this.state === 'gameover') &&
        !this.pendingAction
      ) {
        for (const t of this.menuTargets) {
          if (!t.sliced && Math.hypot(this.pointerX - t.x, this.pointerY - t.y) <= t.radius + 14) {
            this.triggerMenuTarget(t, -Math.PI / 4);
            break;
          }
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.pointerDown || this.state === 'paused') return;
      updatePos(e.clientX, e.clientY);
    });

    const release = () => {
      this.pointerDown = false;
      this.pointerMoved = false;
      this.blades.clearTrack('mouse');
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
  }

  private tick(nowMs: number): void {
    const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.tracker.recordRenderFrame(nowMs);

    // 3 秒交互式手势校准引导期间：保持 60 FPS 手势追踪、刀光与特效，暂停游戏逻辑
    if (this.calibration.isActive()) {
      this.timeSec += rawDt;
      this.hands = this.tracker.detect(nowMs, this.width, this.height);
      const activeSegments: ActiveSliceSegment[] = [];

      for (const hand of this.hands) {
        if (hand.gesture === 'fist') {
          this.blades.clearTrack(hand.id);
        } else {
          const seg = this.blades.pushPoint(hand.id, hand.x, hand.y, nowMs, this.width);
          if (seg) {
            activeSegments.push(seg);
            if (seg.speed > 1300) {
              this.sound.playWhoosh(seg.speed / 1200);
            }
          }
        }
      }

      if (this.pointerDown && this.pointerMoved) {
        this.pointerMoved = false;
        const seg = this.blades.pushPoint('mouse', this.pointerX, this.pointerY, nowMs, this.width);
        if (seg) activeSegments.push(seg);
      }

      this.blades.prune(nowMs);

      const calEvent = this.calibration.update(
        rawDt * 1000,
        this.hands,
        activeSegments,
        this.tracker.getDiagnostics(),
      );
      if (calEvent.slashPassed) {
        const { x, y, angle } = calEvent.slashPassed;
        this.sound.unlock();
        this.sound.playSlice(2);
        this.spawnSlicedFruitFx('watermelon', x, y, 58, 0, angle, 0, -100);
        this.spawnShockwave(x, y, 200, '#4ade80', 6);
        this.spawnText(x, y - 34, '⚡ 出刀速度通过!', undefined, '#4ade80', 1.15);
        this.shakeMag = Math.max(this.shakeMag, 7);
      }
      if (calEvent.fistPassed) {
        const { x, y } = calEvent.fistPassed;
        this.sound.playParry();
        this.spawnShockwave(x, y, 220, '#ffd166', 6);
        this.spawnSparks(x, y, '#ffd166', 24);
        this.spawnText(x, y - 42, '✊ 弹反护盾已点亮!', undefined, '#ffe28a', 1.15);
      }
      if (calEvent.finished) {
        this.sound.playAchievement();
        this.finishCalibrationTransition(false);
      }

      this.updatePhysics(rawDt, rawDt);
      this.renderFrame(nowMs);
      if (nowMs - this.lastHudPushMs >= 60) {
        this.pushHud(true);
        this.lastHudPushMs = nowMs;
      }
      return;
    }

    // 暂停状态只绘制当前画面与摄像头实时反馈，不推进游戏逻辑
    if (this.state === 'paused') {
      this.hands = this.tracker.detect(nowMs, this.width, this.height);
      this.renderFrame(nowMs);
      if (nowMs - this.lastHudPushMs >= 200) {
        this.pushHud(false);
        this.lastHudPushMs = nowMs;
      }
      return;
    }

    this.timeSec += rawDt;

    // 1. 体感识别与像素对齐映射（双人模式按 X 半区标注归属）
    this.hands = this.annotateHandOwners(this.tracker.detect(nowMs, this.width, this.height));
    if (this.pointerDown) {
      this.handSideByTrack.set('mouse', assignPlayerSide(this.pointerX, this.width));
    }
    const activeSegments: ActiveSliceSegment[] = [];

    for (const hand of this.hands) {
      if (hand.gesture === 'fist') {
        this.blades.clearTrack(hand.id);
        this.handleFistShield(hand.x, hand.y, hand.owner ?? null);
      } else {
        const seg = this.blades.pushPoint(hand.id, hand.x, hand.y, nowMs, this.width);
        if (seg) {
          activeSegments.push(seg);
          if (seg.speed > 1300) {
            this.sound.playWhoosh(seg.speed / 1200);
          }
        }
      }
    }

    if (this.pointerDown && this.pointerMoved) {
      this.pointerMoved = false;
      const seg = this.blades.pushPoint('mouse', this.pointerX, this.pointerY, nowMs, this.width);
      if (seg) {
        activeSegments.push(seg);
        if (seg.speed > 1250) {
          this.sound.playWhoosh(seg.speed / 1200);
        }
      }
    }

    this.blades.prune(nowMs);

    if (this.pendingAction) {
      this.pendingTransitionTimer -= rawDt;
      if (this.pendingTransitionTimer <= 0) {
        const fn = this.pendingAction;
        this.pendingAction = null;
        fn();
      }
    }

    if (activeSegments.length > 0) {
      if (this.state === 'playing') {
        this.processPlayingSlices(activeSegments, nowMs);
      } else if (!this.pendingAction) {
        this.processMenuSlices(activeSegments);
      }
    }

    // 双手交叉 / 双人跨界合璧暴击
    if (this.state === 'playing' && nowMs - this.lastCrossSlashMs > 1200) {
      this.tryTriggerCrossOrUnionCrit(nowMs);
    }

    // Buff 倒计时 & 时间缩放（石榴连切优先极慢动作，其次冰霜慢动作）
    if (this.frostRemaining > 0) {
      this.frostRemaining = Math.max(0, this.frostRemaining - rawDt);
    }
    if (this.frenzyRemaining > 0) {
      this.frenzyRemaining = Math.max(0, this.frenzyRemaining - rawDt);
    }
    if (this.magnetRemaining > 0) {
      this.magnetRemaining = Math.max(0, this.magnetRemaining - rawDt);
    }

    const activePomegranate = this.fruits.find((f) => f.multiSliceActive);
    const physicsScale = activePomegranate ? 0.16 : this.frostRemaining > 0 ? 0.46 : 1.0;
    const physDt = rawDt * physicsScale;

    // 自适应 BGM：狂热喷泉 / 石榴连斩时加速升调
    if (this.state === 'playing') {
      const pomHits = activePomegranate?.multiSliceHits ?? 0;
      const intensity =
        (this.frenzyRemaining > 0 ? 1 : 0) + Math.min(0.5, pomHits * 0.05);
      this.sound.setBgmIntensity(intensity);
    }

    if (this.state === 'playing') {
      const modeMeta = MODE_META[this.mode];
      if (!modeMeta.hasLives) {
        this.timeLeft = Math.max(0, this.timeLeft - rawDt);
        if (this.timeLeft <= 0) {
          this.endGame();
        }
      }

      if (this.state === 'playing') {
        const newEntities = this.spawner.update(
          physDt,
          this.width,
          this.height,
          this.mode,
          this.frenzyRemaining > 0,
          Boolean(activePomegranate),
          nowMs,
        );
        if (newEntities.length > 0) {
          this.fruits.push(...newEntities);
        }
      }
    } else {
      for (let i = 0; i < this.menuTargets.length; i++) {
        const t = this.menuTargets[i];
        t.rotation += rawDt * (i % 2 === 0 ? 0.85 : -0.95);
        t.y = t.baseY + Math.sin(this.timeSec * 2.4 + i * 1.7) * 9;
      }
    }

    this.flushCombos(nowMs);
    this.comboHeat = Math.max(0, this.comboHeat - rawDt * 1.4);
    this.updatePhysics(physDt, rawDt);
    this.renderFrame(nowMs);

    if (nowMs - this.lastHudPushMs >= 80) {
      this.pushHud(false);
      this.lastHudPushMs = nowMs;
    }
  }

  private buildRenderData(nowMs: number, shakeX: number, shakeY: number): RenderContextData {
    return {
      width: this.width,
      height: this.height,
      timeSec: this.timeSec,
      nowMs,
      bgMode: this.settings.bgMode,
      dojoTheme: this.settings.dojoTheme,
      bladeSkin: this.settings.bladeSkin,
      showSkeleton: this.settings.showSkeleton,
      video: this.tracker.getVideo(),
      videoReady: this.tracker.isVideoReady(),
      gameState: this.state,
      gameMode: this.mode,
      runSummary: this.runSummary,
      frostRemaining: this.frostRemaining,
      frenzyRemaining: this.frenzyRemaining,
      flashAlpha: this.flashAlpha,
      flashColor: this.flashColor,
      shakeX,
      shakeY,
      fruits: this.fruits,
      halves: this.halves,
      particles: this.particles,
      stains: this.stains,
      texts: this.texts,
      shockwaves: this.shockwaves,
      menuTargets: this.menuTargets,
      bladeTracks: this.blades.getTracks(),
      hands: this.hands,
      comboHeat: this.comboHeat,
      calibration: this.calibration.getSnapshot(),
      dualHud:
        this.state === 'playing' || this.state === 'paused'
          ? isDualMode(this.mode)
            ? {
                p1Score: this.mode === 'duel_pk' ? this.dualP1.score : this.score,
                p2Score: this.mode === 'duel_pk' ? this.dualP2.score : this.score,
                p1Combo: this.mode === 'duel_pk' ? this.dualP1.maxCombo : this.maxCombo,
                p2Combo: this.mode === 'duel_pk' ? this.dualP2.maxCombo : this.maxCombo,
                showDivider: this.mode === 'duel_pk',
                unionCritCount: this.unionCritCount,
              }
            : null
          : null,
      handSideByTrack: this.handSideByTrack,
    };
  }

  private queueHighlightCapture(kind: HighlightKind): void {
    // 同帧末尾再抓拍，确保冲击波/飘字已经写入渲染列表
    this.pendingHighlightKind = kind;
  }

  /**
   * 抓拍当前游戏画面。默认强制纯木板背景（不含摄像头人脸）；
   * 仅当设置 `posterIncludeCamera` 为 true 时保留当前背景融合模式。
   */
  private captureHighlightFrame(kind: HighlightKind): void {
    const includeCamera = this.settings.posterIncludeCamera === true;
    const offscreen = document.createElement('canvas');
    offscreen.width = this.canvas.width;
    offscreen.height = this.canvas.height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const data = this.buildRenderData(performance.now(), 0, 0);
    if (!includeCamera) {
      data.bgMode = 'wood';
      data.video = null;
      data.videoReady = false;
      data.showSkeleton = false;
    }
    this.renderer.render(ctx, data);

    let dataUrl = '';
    try {
      dataUrl = offscreen.toDataURL('image/jpeg', 0.92);
    } catch {
      return;
    }

    const shot: HighlightShot = {
      kind,
      dataUrl,
      includeCamera,
      width: this.width,
      height: this.height,
      capturedAt: Date.now(),
    };

    // 每种高光只保留最新一帧，总量最多 3 张
    this.highlights = this.highlights.filter((h) => h.kind !== kind);
    this.highlights.push(shot);
    if (this.highlights.length > 3) {
      this.highlights = this.highlights.slice(-3);
    }
  }

  private renderFrame(nowMs: number): void {
    const shakeX = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag * 2 : 0;
    const shakeY = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag * 2 : 0;

    this.renderer.render(this.ctx, this.buildRenderData(nowMs, shakeX, shakeY));

    if (this.pendingHighlightKind) {
      const kind = this.pendingHighlightKind;
      this.pendingHighlightKind = null;
      this.captureHighlightFrame(kind);
    }
  }

  private tryTriggerCrossOrUnionCrit(nowMs: number): void {
    if (this.mode === 'coop_guard') {
      const p1Tracks = [...this.handSideByTrack.entries()]
        .filter(([, side]) => side === 'p1')
        .map(([id]) => id);
      const p2Tracks = [...this.handSideByTrack.entries()]
        .filter(([, side]) => side === 'p2')
        .map(([id]) => id);
      const crossPt = this.blades.detectCrossBetweenTracks(p1Tracks, p2Tracks, nowMs);
      if (!crossPt || this.fruits.length === 0) return;
      const nearby = this.fruits.filter(
        (f) =>
          f.kind !== 'bomb' &&
          !f.multiSliceActive &&
          Math.hypot(f.x - crossPt.x, f.y - crossPt.y) < 210,
      );
      if (nearby.length > 0) {
        this.triggerUnionCrit(crossPt.x, crossPt.y, nearby, nowMs);
      }
      return;
    }

    if (this.mode === 'duel_pk') return;

    const crossPt = this.blades.detectDualCrossPoint(nowMs);
    if (crossPt && this.fruits.length > 0) {
      const nearby = this.fruits.filter(
        (f) =>
          f.kind !== 'bomb' &&
          !f.multiSliceActive &&
          Math.hypot(f.x - crossPt.x, f.y - crossPt.y) < 175,
      );
      if (nearby.length > 0) {
        this.triggerCrossSlash(crossPt.x, crossPt.y, nearby, nowMs);
      }
    }
  }

  private processMenuSlices(segments: ActiveSliceSegment[]): void {
    for (const seg of segments) {
      for (const target of this.menuTargets) {
        if (target.sliced) continue;
        if (segmentCircleIntersect(seg.x1, seg.y1, seg.x2, seg.y2, target.x, target.y, target.radius + 8)) {
          this.triggerMenuTarget(target, seg.angle);
          return;
        }
      }
    }
  }

  private triggerMenuTarget(target: MenuTarget, sliceAngle: number): void {
    target.sliced = true;
    this.sound.unlock();
    this.sound.playSlice(2);
    this.spawnSlicedFruitFx(target.kind, target.x, target.y, target.radius, target.rotation, sliceAngle, 0, -100);
    this.shakeMag = Math.max(this.shakeMag, 6);

    this.pendingTransitionTimer = 0.42;
    this.pendingAction = () => {
      if (target.id === 'start_classic') {
        this.startGame('classic');
      } else if (target.id === 'start_arcade') {
        this.startGame('arcade');
      } else if (target.id === 'start_zen') {
        this.startGame('zen');
      } else if (target.id === 'start_duel_pk') {
        this.startGame('duel_pk');
      } else if (target.id === 'start_coop_guard') {
        this.startGame('coop_guard');
      } else if (target.id === 'start_daily') {
        this.startGame('daily');
      } else if (target.id === 'restart') {
        this.startGame(this.mode);
      } else if (target.id === 'back_menu') {
        this.returnToMenu();
      }
    };
  }

  private annotateHandOwners(hands: TrackedHand[]): TrackedHand[] {
    this.handSideByTrack.clear();
    return hands.map((hand) => {
      const owner = assignPlayerSide(hand.x, this.width);
      this.handSideByTrack.set(hand.id, owner);
      return { ...hand, owner };
    });
  }

  private resolveTrackSide(trackId: string, fallbackX?: number): PlayerSide | null {
    if (trackId === 'mouse' && fallbackX !== undefined) {
      return assignPlayerSide(fallbackX, this.width);
    }
    return this.handSideByTrack.get(trackId) ?? null;
  }

  private dualStats(side: PlayerSide): DualPlayerStats {
    return side === 'p1' ? this.dualP1 : this.dualP2;
  }

  private addScore(points: number, side: PlayerSide | null): void {
    if (this.mode === 'duel_pk' && side) {
      this.dualStats(side).score = Math.max(0, this.dualStats(side).score + points);
      this.score = this.dualP1.score + this.dualP2.score;
      return;
    }
    this.score = Math.max(0, this.score + points);
  }

  private processPlayingSlices(segments: ActiveSliceSegment[], nowMs: number): void {
    const slicedIds = new Set<number>();

    for (const seg of segments) {
      const trackSide = this.resolveTrackSide(
        seg.trackId,
        seg.trackId === 'mouse' ? (seg.x1 + seg.x2) * 0.5 : undefined,
      );

      for (const fruit of this.fruits) {
        if (slicedIds.has(fruit.id) || fruit.deflected) continue;

        // PK 分屏：只能切自己半区水果
        if (this.mode === 'duel_pk' && fruit.side && trackSide && fruit.side !== trackSide) {
          continue;
        }

        const hitRadius = fruit.kind === 'bomb' ? fruit.radius * 0.88 : fruit.radius * 1.1;
        if (!segmentCircleIntersect(seg.x1, seg.y1, seg.x2, seg.y2, fruit.x, fruit.y, hitRadius)) {
          continue;
        }

        if (fruit.kind === 'bomb') {
          slicedIds.add(fruit.id);
          this.handleBombHit(fruit, trackSide ?? fruit.side ?? null);
          if (this.state !== 'playing') return;
        } else if (fruit.kind === 'pomegranate') {
          this.handlePomegranateSlash(fruit, seg, nowMs, trackSide);
        } else {
          slicedIds.add(fruit.id);
          this.handleFruitSliced(fruit, seg, nowMs, trackSide);
        }
      }
    }

    if (slicedIds.size > 0) {
      this.fruits = this.fruits.filter((f) => !slicedIds.has(f.id));
    }
  }

  private handlePomegranateSlash(
    fruit: FruitEntity,
    seg: ActiveSliceSegment,
    nowMs: number,
    side: PlayerSide | null,
  ): void {
    if (fruit.lastMultiHitMs && nowMs - fruit.lastMultiHitMs < 65) {
      return;
    }
    fruit.lastMultiHitMs = nowMs;

    if (!fruit.multiSliceActive) {
      fruit.multiSliceActive = true;
      fruit.multiSliceRemaining = POMEGRANATE_RUSH_SEC;
      fruit.multiSliceHits = 1;
      fruit.vx *= 0.12;
      fruit.vy *= 0.12;
      this.spawnText(fruit.x, fruit.y - 54, '💥 狂暴石榴!', '疯狂连续挥砍!', '#ff4d6d', 1.2);
    } else {
      fruit.multiSliceHits = (fruit.multiSliceHits ?? 0) + 1;
    }

    const hits = fruit.multiSliceHits;
    this.maxPomegranateHits = Math.max(this.maxPomegranateHits, hits);
    this.addScore(2, side ?? fruit.side ?? null);
    this.sound.playPomegranateHit(hits);
    this.shakeMag = Math.max(this.shakeMag, 6 + Math.min(8, hits * 0.5));
    this.spawnSparks(fruit.x, fruit.y, hits % 2 === 0 ? '#ffd60a' : '#ff4d6d', 10);

    // 每次挥砍留下红宝石刀痕微震
    fruit.x += Math.cos(seg.angle) * 4;
    fruit.y += Math.sin(seg.angle) * 4;

    if (hits >= 10 && !this.capturedPomegranate10) {
      this.capturedPomegranate10 = true;
      this.queueHighlightCapture('pomegranate_10');
    }

    this.pushHud(true);
  }

  private detonatePomegranate(fruit: FruitEntity): void {
    const hits = fruit.multiSliceHits ?? 1;
    const bonus = hits;
    this.addScore(bonus, fruit.side ?? null);
    if (this.mode === 'duel_pk' && fruit.side) {
      this.dualStats(fruit.side).slicedCount++;
    } else {
      this.slicedCount++;
    }
    this.sound.playPomegranateBurst();
    this.flashColor = '#ffccd5';
    this.flashAlpha = 0.52;
    this.shakeMag = 18;
    this.spawnShockwave(fruit.x, fruit.y, 340, '#ff4d6d', 8);
    this.spawnSparks(fruit.x, fruit.y, '#ffd60a', 34);
    this.spawnSlicedFruitFx('pomegranate', fruit.x, fruit.y, fruit.radius, fruit.rotation, Math.PI / 6, 0, -140);
    this.spawnText(
      fruit.x,
      fruit.y - 24,
      `💥 ${hits} 连斩爆裂!`,
      `额外暴击 +${bonus} 分`,
      '#ffe28a',
      1.35,
    );
    this.pushHud(true);
  }

  private handleFruitSliced(
    fruit: FruitEntity,
    seg: ActiveSliceSegment,
    nowMs: number,
    side: PlayerSide | null,
  ): void {
    const spec = FRUIT_SPECS[fruit.kind];
    const mult = this.frenzyRemaining > 0 && this.mode !== 'duel_pk' ? 2 : 1;
    const gained = spec.points * mult;
    const creditSide = side ?? fruit.side ?? null;

    this.addScore(gained, creditSide);
    if (this.mode === 'duel_pk' && creditSide) {
      this.dualStats(creditSide).slicedCount++;
    } else {
      this.slicedCount++;
    }

    this.spawnSlicedFruitFx(fruit.kind, fruit.x, fruit.y, fruit.radius, fruit.rotation, seg.angle, fruit.vx, fruit.vy);

    let bucket = this.comboBuckets.get(seg.trackId);
    if (!bucket || nowMs - bucket.lastHitMs > 200) {
      bucket = { count: 0, lastHitMs: nowMs, x: fruit.x, y: fruit.y, side: creditSide ?? undefined };
      this.comboBuckets.set(seg.trackId, bucket);
    }
    bucket.count++;
    bucket.lastHitMs = nowMs;
    bucket.x = fruit.x;
    bucket.y = fruit.y;
    bucket.side = creditSide ?? bucket.side;
    this.comboHeat = Math.min(5, this.comboHeat + 0.9);
    this.sound.playSlice(bucket.count);

    if (fruit.kind === 'frost_banana') {
      this.frostRemaining = 5.5;
      this.sound.playFrost();
      this.spawnShockwave(fruit.x, fruit.y, 260, '#72efdd', 5);
      this.spawnText(fruit.x, fruit.y - 20, '❄️ 冰霜慢动作!', '水果减速 5.5 秒', '#a8f9ff', 1.15);
    } else if (fruit.kind === 'golden_star' && this.mode !== 'duel_pk') {
      this.frenzyRemaining = 5.5;
      this.sound.playFrenzy();
      this.spawnShockwave(fruit.x, fruit.y, 290, '#ffd60a', 6);
      this.spawnText(fruit.x, fruit.y - 20, '⭐ 狂热双倍喷泉!', '零炸弹 · 双倍得分', '#ffe28a', 1.2);
    } else if (fruit.kind === 'magnetic_pineapple') {
      this.magnetRemaining = 1.35;
      this.magnetX = fruit.x;
      this.magnetY = fruit.y;
      this.sound.playFrenzy();
      this.spawnShockwave(fruit.x, fruit.y, 300, '#48cae4', 6);
      this.spawnText(fruit.x, fruit.y - 20, '🧲 磁力菠萝!', '附近水果聚拢便于一刀全收', '#90e0ef', 1.15);
    } else if (fruit.kind === 'golden_peach') {
      const canHeal =
        (this.mode === 'classic' || this.mode === 'daily' || this.mode === 'coop_guard') &&
        this.lives < (this.mode === 'coop_guard' ? COOP_MAX_LIVES : CLASSIC_MAX_LIVES);
      if (canHeal) {
        this.lives += 1;
        this.sound.playAchievement();
        this.spawnShockwave(fruit.x, fruit.y, 240, '#ffb703', 5);
        this.spawnText(fruit.x, fruit.y - 20, '🍑 回血金桃!', '恢复 1 条生命', '#ffe8c8', 1.15);
      } else {
        this.spawnText(fruit.x, fruit.y - 20, '🍑 金桃加分!', `+${gained}`, '#ffe8c8', 1.05);
      }
    } else if (mult > 1) {
      this.spawnText(fruit.x, fruit.y - 16, `+${gained}`, undefined, '#ffe28a', 0.8);
    }

    if (!isDualMode(this.mode) && (seg.trackId === 'hand-0' || seg.trackId === 'hand-1')) {
      this.lastHandSliceTime.set(seg.trackId, nowMs);
      const otherId = seg.trackId === 'hand-0' ? 'hand-1' : 'hand-0';
      const otherTime = this.lastHandSliceTime.get(otherId) ?? 0;
      if (nowMs - otherTime <= 220 && nowMs - this.lastCrossSlashMs > 1200) {
        this.lastCrossSlashMs = nowMs;
        this.crossSlashCount++;
        this.addScore(5, null);
        this.sound.playCrossSlash();
        this.spawnShockwave(fruit.x, fruit.y, 220, '#ffd60a', 5);
        this.spawnText(fruit.x, fruit.y - 45, '⚔️ 双刀合斩 +5!', '双手齐鸣暴击', '#ffd60a', 1.25);
        this.shakeMag = Math.max(this.shakeMag, 8);
        this.queueHighlightCapture('cross_slash');
      }
    }

    this.pushHud(true);
  }

  private triggerCrossSlash(cx: number, cy: number, targets: FruitEntity[], nowMs: number): void {
    this.lastCrossSlashMs = nowMs;
    this.crossSlashCount++;
    this.sound.playCrossSlash();
    this.spawnShockwave(cx, cy, 280, '#ffd60a', 7);
    this.flashColor = '#fff3b0';
    this.flashAlpha = 0.28;
    this.shakeMag = Math.max(this.shakeMag, 11);

    const cutIds = new Set<number>();
    for (const f of targets) {
      cutIds.add(f.id);
      this.addScore(FRUIT_SPECS[f.kind].points * (this.frenzyRemaining > 0 ? 2 : 1), null);
      this.slicedCount++;
      this.spawnSlicedFruitFx(f.kind, f.x, f.y, f.radius, f.rotation, Math.PI / 4, f.vx, f.vy);
    }
    this.fruits = this.fruits.filter((f) => !cutIds.has(f.id));

    this.addScore(5, null);
    this.spawnText(cx, cy - 28, '⚔️ 十字合斩 +5!', `剑气斩裂 ${targets.length} 个水果`, '#ffe28a', 1.3);
    this.queueHighlightCapture('cross_slash');
    this.pushHud(true);
  }

  private triggerUnionCrit(cx: number, cy: number, targets: FruitEntity[], nowMs: number): void {
    this.lastCrossSlashMs = nowMs;
    this.unionCritCount++;
    this.crossSlashCount++;
    this.sound.playCrossSlash();
    this.spawnShockwave(cx, cy, 340, '#ff6b6b', 9);
    this.spawnShockwave(cx, cy, 220, '#7dd3fc', 5);
    this.flashColor = '#ffd6e0';
    this.flashAlpha = 0.36;
    this.shakeMag = Math.max(this.shakeMag, 14);

    const cutIds = new Set<number>();
    for (const f of targets) {
      cutIds.add(f.id);
      this.addScore(FRUIT_SPECS[f.kind].points * (this.frenzyRemaining > 0 ? 2 : 1), null);
      this.slicedCount++;
      this.spawnSlicedFruitFx(f.kind, f.x, f.y, f.radius, f.rotation, Math.PI / 4, f.vx, f.vy);
    }
    this.fruits = this.fruits.filter((f) => !cutIds.has(f.id));

    this.addScore(DUAL_UNION_CRIT_BONUS, null);
    this.spawnText(
      cx,
      cy - 28,
      `⚔️ 双人合璧暴击 +${DUAL_UNION_CRIT_BONUS}!`,
      `跨界刀光交汇 · 斩裂 ${targets.length} 果`,
      '#ff8fab',
      1.4,
    );
    this.pushHud(true);
  }

  private handleFistShield(hx: number, hy: number, side: PlayerSide | null = null): void {
    if (this.state !== 'playing') return;
    const shieldR = Math.max(50, Math.min(78, Math.min(this.width, this.height) * 0.095));
    const creditSide = side ?? assignPlayerSide(hx, this.width);

    for (const f of this.fruits) {
      if (f.kind !== 'bomb' || f.deflected) continue;
      if (this.mode === 'duel_pk' && f.side && f.side !== creditSide) continue;

      const dx = f.x - hx;
      const dy = f.y - hy;
      const dist = Math.hypot(dx, dy);
      if (dist <= f.radius + shieldR) {
        f.deflected = true;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        f.vx = nx * 980 + (Math.random() - 0.5) * 200;
        f.vy = ny * 980 - 320;
        f.angularVelocity = 16;

        if (this.mode === 'duel_pk') {
          this.dualStats(creditSide).deflectedCount++;
        } else {
          this.deflectedCount++;
        }
        this.addScore(2, this.mode === 'duel_pk' ? creditSide : null);

        this.sound.playParry();
        this.shakeMag = Math.max(this.shakeMag, 9);
        this.spawnShockwave(f.x, f.y, 175, '#ffd166', 5);
        this.spawnSparks(f.x, f.y, '#ffd166', 18);
        this.spawnText(f.x, f.y - 26, '✊ 弹飞炸弹 +2!', '完美道场格挡', '#ffe28a', 1.15);
        this.pushHud(true);
      }
    }
  }

  private handleBombHit(bomb: FruitEntity, side: PlayerSide | null): void {
    this.sound.playExplosion();
    this.flashColor = '#ffffff';
    this.flashAlpha = 0.85;
    this.shakeMag = 24;
    this.spawnShockwave(bomb.x, bomb.y, 340, '#ff4d4f', 9);
    this.spawnSparks(bomb.x, bomb.y, '#ff6b35', 38);

    if (this.mode === 'classic' || this.mode === 'daily' || this.mode === 'coop_guard') {
      if (this.mode === 'coop_guard') {
        this.lives = Math.max(0, this.lives - 1);
        this.spawnText(bomb.x, bomb.y, '💥 切到炸弹 -1 命!', '握拳可弹飞 · 共守道场', '#ff6b6b', 1.25);
        this.pushHud(true);
        if (this.lives <= 0) {
          this.endGame();
        }
      } else {
        this.spawnText(bomb.x, bomb.y, '💥 切到炸弹!', '提示：握拳可弹飞炸弹', '#ff6b6b', 1.3);
        this.endGame();
      }
    } else if (this.mode === 'duel_pk') {
      const credit = side ?? bomb.side ?? 'p1';
      this.addScore(-5, credit);
      this.spawnText(bomb.x, bomb.y, '💥 炸弹 -5 分', `${credit === 'p1' ? 'P1' : 'P2'} 握拳可弹飞`, '#ff6b6b', 1.15);
      this.pushHud(true);
    } else {
      this.addScore(-5, null);
      this.spawnText(bomb.x, bomb.y, '💥 炸弹 -5 分', '握拳可弹飞炸弹！', '#ff6b6b', 1.2);
      this.pushHud(true);
    }
  }

  private flushCombos(nowMs: number): void {
    for (const [id, b] of this.comboBuckets.entries()) {
      if (nowMs - b.lastHitMs > 205) {
        if (b.count >= 3) {
          const bonus = b.count;
          this.addScore(bonus, this.mode === 'duel_pk' ? b.side ?? null : null);
          if (this.mode === 'duel_pk' && b.side) {
            this.dualStats(b.side).maxCombo = Math.max(this.dualStats(b.side).maxCombo, b.count);
            this.maxCombo = Math.max(this.dualP1.maxCombo, this.dualP2.maxCombo);
          } else {
            this.maxCombo = Math.max(this.maxCombo, b.count);
          }
          this.sound.playCombo(b.count);
          this.spawnShockwave(b.x, b.y, 150 + b.count * 18, '#ffd166', 4);
          this.spawnText(
            Math.max(120, Math.min(this.width - 120, b.x)),
            Math.max(110, b.y - 28),
            `🔥 ${b.count} 连击! +${bonus}`,
            '行云流水!',
            '#ffd166',
            1.15 + Math.min(0.35, b.count * 0.05),
          );
          this.pushHud(true);
        }
        this.comboBuckets.delete(id);
      }
    }
  }

  private spawnSlicedFruitFx(
    kind: FruitKind,
    x: number,
    y: number,
    radius: number,
    rotation: number,
    sliceAngle: number,
    vx: number,
    vy: number,
  ): void {
    const spec = FRUIT_SPECS[kind];
    const normalX = -Math.sin(sliceAngle);
    const normalY = Math.cos(sliceAngle);
    const splitSpeed = 145;

    for (const side of [1, -1] as const) {
      this.halves.push({
        kind,
        x: x + normalX * side * 6,
        y: y + normalY * side * 6,
        vx: vx * 0.55 + normalX * side * splitSpeed,
        vy: Math.min(vy * 0.55, -80) + normalY * side * splitSpeed - 40,
        radius,
        rotation,
        angularVelocity: side * (2.8 + Math.random() * 2.5),
        sliceAngle: sliceAngle - rotation,
        side,
        alpha: 1,
      });
    }

    const splats = Array.from({ length: 6 }, () => {
      const a = Math.random() * Math.PI * 2;
      const d = radius * (0.45 + Math.random() * 0.9);
      return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, r: 4 + Math.random() * 11 };
    });
    this.stains.push({
      x,
      y,
      radius: radius * 0.45,
      color: spec.juiceColor,
      alpha: 0.42,
      seed: Math.random(),
      splats,
    });
    if (this.stains.length > 14) {
      this.stains.shift();
    }

    for (let i = 0; i < 20; i++) {
      const a = sliceAngle + (Math.random() - 0.5) * Math.PI * 1.6;
      const spd = 140 + Math.random() * 420;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 80,
        radius: 3 + Math.random() * 5.5,
        color: i % 4 === 0 ? spec.fleshColor : spec.juiceColor,
        alpha: 0.95,
        decay: 1.15 + Math.random() * 0.65,
        gravity: 680,
      });
    }
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 180 + Math.random() * 520;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        radius: 2.5 + Math.random() * 4,
        color: i % 3 === 0 ? '#ffffff' : color,
        alpha: 1,
        decay: 1.6 + Math.random() * 0.8,
        gravity: 300,
        spark: true,
      });
    }
  }

  private spawnShockwave(x: number, y: number, maxRadius: number, color: string, lineWidth: number): void {
    this.shockwaves.push({
      x,
      y,
      radius: 14,
      maxRadius,
      color,
      alpha: 0.95,
      lineWidth,
    });
  }

  private spawnText(
    x: number,
    y: number,
    text: string,
    subtext: string | undefined,
    color: string,
    scale = 1,
  ): void {
    this.texts.push({
      x: Math.max(110, Math.min(this.width - 110, x)),
      y: Math.max(95, Math.min(this.height - 95, y)),
      vy: -65,
      text,
      subtext,
      color,
      scale,
      alpha: 1,
      life: 0,
      maxLife: 1.15,
    });
  }

  private updatePhysics(physDt: number, rawDt: number): void {
    const g = this.spawner.getGravity(this.height);

    const remainingFruits: FruitEntity[] = [];
    for (const f of this.fruits) {
      if (f.multiSliceActive) {
        f.multiSliceRemaining = (f.multiSliceRemaining ?? 0) - rawDt;
        f.x += (this.width * 0.5 - f.x) * Math.min(1, rawDt * 2.2);
        f.y += (this.height * 0.44 - f.y) * Math.min(1, rawDt * 2.2);
        f.rotation += rawDt * 6;
        if (f.multiSliceRemaining <= 0) {
          this.detonatePomegranate(f);
          continue;
        }
        remainingFruits.push(f);
        continue;
      }

      if (this.magnetRemaining > 0 && f.kind !== 'bomb' && !f.deflected) {
        const dx = this.magnetX - f.x;
        const dy = this.magnetY - f.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < Math.min(this.width, this.height) * 0.42) {
          const pull = 520 * (1 - dist / (Math.min(this.width, this.height) * 0.42));
          f.vx += (dx / dist) * pull * physDt;
          f.vy += (dy / dist) * pull * physDt;
        }
      }

      f.x += f.vx * physDt;
      f.y += f.vy * physDt;
      f.vy += g * physDt;
      f.rotation += f.angularVelocity * physDt;

      if (f.y < this.height - f.radius * 0.4) {
        f.hasEnteredScreen = true;
      }

      if (f.y > this.height + f.radius + 90 && f.vy > 0) {
        const isNormalFruit = f.kind !== 'bomb' && !FRUIT_SPECS[f.kind].isSpecial;
        if (
          this.state === 'playing' &&
          (this.mode === 'classic' || this.mode === 'coop_guard' || this.mode === 'daily') &&
          isNormalFruit &&
          f.hasEnteredScreen &&
          this.frenzyRemaining <= 0
        ) {
          this.lives--;
          this.sound.playMiss();
          this.shakeMag = Math.max(this.shakeMag, 8);
          this.spawnText(
            Math.max(80, Math.min(this.width - 80, f.x)),
            this.height - 70,
            '✕ 漏切 -1 命',
            undefined,
            '#ff595e',
            0.95,
          );
          this.pushHud(true);
          if (this.lives <= 0) {
            this.endGame();
            return;
          }
        }
        continue;
      }

      if (f.deflected && (f.x < -150 || f.x > this.width + 150 || f.y < -150)) {
        continue;
      }

      remainingFruits.push(f);
    }
    this.fruits = remainingFruits;

    this.halves = this.halves.filter((h) => {
      h.x += h.vx * physDt;
      h.y += h.vy * physDt;
      h.vy += g * 1.05 * physDt;
      h.rotation += h.angularVelocity * physDt;
      h.alpha -= rawDt * 0.42;
      return h.alpha > 0.02 && h.y < this.height + h.radius + 120;
    });

    this.particles = this.particles.filter((p) => {
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      p.vy += p.gravity * rawDt;
      p.alpha -= p.decay * rawDt;
      return p.alpha > 0.02;
    });

    this.stains = this.stains.filter((s) => {
      s.alpha -= rawDt * 0.06;
      return s.alpha > 0.01;
    });

    this.shockwaves = this.shockwaves.filter((sw) => {
      sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, rawDt * 9);
      sw.alpha -= rawDt * 2.2;
      return sw.alpha > 0.02;
    });

    this.texts = this.texts.filter((t) => {
      t.life += rawDt;
      t.y += t.vy * rawDt;
      t.vy *= Math.pow(0.2, rawDt);
      t.alpha = Math.max(0, 1 - Math.pow(t.life / t.maxLife, 2));
      return t.life < t.maxLife;
    });

    this.flashAlpha = Math.max(0, this.flashAlpha - rawDt * 2.4);
    this.shakeMag *= Math.pow(0.008, rawDt);
    if (this.shakeMag < 0.2) this.shakeMag = 0;
  }

  private pushHud(force: boolean): void {
    if (!this.callbacks.onHudUpdate) return;
    if (
      !force &&
      this.state === 'menu' &&
      !this.settings.showDiagnostics &&
      !this.calibration.isActive() &&
      this.tracker.getStatus() !== 'ready'
    ) {
      return;
    }

    const activePom = this.fruits.find((f) => f.multiSliceActive);
    const displayScore =
      this.mode === 'duel_pk' ? this.dualP1.score + this.dualP2.score : this.score;
    this.callbacks.onHudUpdate({
      state: this.state,
      mode: this.mode,
      score: displayScore,
      bestScore: Math.max(displayScore, this.profile.bestScores[this.mode] ?? 0),
      lives: this.lives,
      maxLives: this.mode === 'coop_guard' ? COOP_MAX_LIVES : CLASSIC_MAX_LIVES,
      timeLeft: this.timeLeft,
      frostRemaining: this.frostRemaining,
      frenzyRemaining: this.frenzyRemaining,
      pomegranateHits: activePom?.multiSliceHits ?? 0,
      maxCombo:
        this.mode === 'duel_pk'
          ? Math.max(this.dualP1.maxCombo, this.dualP2.maxCombo)
          : this.maxCombo,
      slicedCount:
        this.mode === 'duel_pk'
          ? this.dualP1.slicedCount + this.dualP2.slicedCount
          : this.slicedCount,
      deflectedCount:
        this.mode === 'duel_pk'
          ? this.dualP1.deflectedCount + this.dualP2.deflectedCount
          : this.deflectedCount,
      diagnostics: this.tracker.getDiagnostics(),
      calibration: this.calibration.getSnapshot(),
      dual: isDualMode(this.mode)
        ? {
            p1Score: this.mode === 'duel_pk' ? this.dualP1.score : this.score,
            p2Score: this.mode === 'duel_pk' ? this.dualP2.score : this.score,
            p1Combo: this.mode === 'duel_pk' ? this.dualP1.maxCombo : this.maxCombo,
            p2Combo: this.mode === 'duel_pk' ? this.dualP2.maxCombo : this.maxCombo,
            unionCritCount: this.unionCritCount,
          }
        : undefined,
    });
  }
}
