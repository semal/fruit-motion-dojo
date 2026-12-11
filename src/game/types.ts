export type GameState = 'menu' | 'playing' | 'paused' | 'gameover';

export type GameMode = 'classic' | 'arcade' | 'zen' | 'duel_pk' | 'coop_guard' | 'daily';

export type PlayerSide = 'p1' | 'p2';

export type BgMode = 'blend' | 'wood' | 'camera';

/** 道场底板主题皮肤（与摄像头融合模式独立） */
export type DojoThemeId = 'classic' | 'sakura' | 'bamboo_moon';

export type BladeSkinId = 'steel' | 'crimson' | 'bamboo' | 'thunder';

export type SensitivityLevel = 'low' | 'medium' | 'high';

export type QualityPreset = 'fast' | 'balanced' | 'hd';

export type MappingMode = 'exact' | 'ergonomic';

export type ModelSourceMode = 'auto' | 'local-only' | 'cdn-first';

export type FruitKind =
  | 'watermelon'
  | 'orange'
  | 'apple'
  | 'banana'
  | 'strawberry'
  | 'pineapple'
  | 'kiwi'
  | 'frost_banana'
  | 'golden_star'
  | 'pomegranate'
  | 'magnetic_pineapple'
  | 'golden_peach'
  | 'bomb';

export type HandGestureMode = 'blade' | 'fist';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface TrackedHand {
  id: string; // 'hand-0' | 'hand-1' | 'hand-2' | 'hand-3'
  x: number; // viewport pixel x
  y: number; // viewport pixel y
  gesture: HandGestureMode;
  confidence: number;
  palmRadiusNorm: number;
  predicted: boolean;
  /** 映射到视口坐标后的 21 个手部关键点（用于可选骨骼调试层） */
  skeleton?: NormalizedPoint[];
  /** 双人模式下按 X 半区归属的玩家侧 */
  owner?: PlayerSide;
}

export type InferenceThreadMode = 'worker' | 'main' | 'none';

export interface VisionDiagnostics {
  fps: number;
  renderFps: number;
  inferenceMs: number;
  lightingLuma: number;
  lightingStatus: 'good' | 'dim' | 'dark' | 'overexposed' | 'unknown';
  distanceStatus: 'ok' | 'too_close' | 'too_far' | 'none';
  activeHands: number;
  predictedHands: number;
  delegate: 'GPU' | 'CPU' | 'none';
  inferenceMode: InferenceThreadMode;
  adaptiveTierLevel: number;
  adaptiveTierLabel: string;
  effectiveResolution: string;
  frameSkip: number;
  simulatedSlowdown: boolean;
  modelSource?: string;
  modelInitMs?: number;
  modelFromCache?: boolean;
}

export interface CalibrationSnapshot {
  active: boolean;
  stage: 'idle' | 'slash' | 'fist' | 'environment' | 'done' | 'skipped';
  stepIndex: number; // 1 | 2 | 3 | 0
  targetX: number;
  targetY: number;
  targetRadius: number;
  slashVerified: boolean;
  slashSpeedPxS: number;
  fistProgress: number; // 0..1
  fistVerified: boolean;
  lightCheck: 'green' | 'warn';
  distanceCheck: 'green' | 'warn';
  lightHint: string;
  distanceHint: string;
  headline: string;
  subtext: string;
}

export type HandTrackingMode = 'single' | 'dual';

export interface UserSettings {
  bgMode: BgMode;
  dojoTheme: DojoThemeId;
  bladeSkin: BladeSkinId;
  sensitivity: SensitivityLevel;
  quality: QualityPreset;
  mappingMode: MappingMode;
  /** 单人模式手部追踪数量：single(1只手，默认更省算力) / dual(2只手，支持双刀合斩) */
  handTrackingMode: HandTrackingMode;
  /** 音效音量 0..1 */
  volume: number;
  /** 音效静音 */
  muted: boolean;
  /** BGM 音量 0..1 */
  bgmVolume: number;
  /** BGM 静音 */
  bgmMuted: boolean;
  showSkeleton: boolean;
  showDiagnostics: boolean;
  calibrationCompleted: boolean;
  modelSourceMode: ModelSourceMode;
  /**
   * 战绩海报 / 高光定格是否允许摄像头实景同框。
   * 默认 false：只抓拍纯木板游戏画面，避免泄露人脸。
   */
  posterIncludeCamera: boolean;
}

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  icon: string;
}

export interface PlayerProfile {
  schemaVersion: number;
  bestScores: Record<GameMode, number>;
  totalGames: number;
  totalSliced: number;
  totalDeflected: number;
  totalCrossSlashes: number;
  bestCombo: number;
  bestPomegranateHits: number;
  unlockedAchievements: string[];
}

export interface FruitEntity {
  id: number;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rotation: number;
  angularVelocity: number;
  hasEnteredScreen: boolean;
  deflected?: boolean;
  spawnTime: number;
  /** PK 分屏归属；合作/单人模式为 undefined（全场共享） */
  side?: PlayerSide;
  /** 石榴连切状态 */
  multiSliceActive?: boolean;
  multiSliceRemaining?: number;
  multiSliceHits?: number;
  lastMultiHitMs?: number;
}

export interface SlicedHalf {
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rotation: number;
  angularVelocity: number;
  sliceAngle: number;
  side: 1 | -1;
  alpha: number;
}

export interface JuiceParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  decay: number;
  gravity: number;
  spark?: boolean;
}

export interface JuiceStain {
  x: number;
  y: number;
  radius: number;
  color: string;
  alpha: number;
  seed: number;
  splats: Array<{ dx: number; dy: number; r: number }>;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  scale: number;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
  lineWidth: number;
}

export interface BladePoint {
  x: number;
  y: number;
  time: number;
  speed: number;
}

export interface MenuTarget {
  id:
    | 'start_classic'
    | 'start_arcade'
    | 'start_zen'
    | 'start_duel_pk'
    | 'start_coop_guard'
    | 'start_daily'
    | 'restart'
    | 'back_menu';
  label: string;
  sublabel: string;
  kind: FruitKind;
  x: number;
  y: number;
  baseY: number;
  radius: number;
  rotation: number;
  ringColor: string;
  sliced: boolean;
}

export interface DualSideSummary {
  score: number;
  maxCombo: number;
  slicedCount: number;
  deflectedCount: number;
  crossSlashCount: number;
}

export type HighlightKind = 'cross_slash' | 'pomegranate_10';

/** 本局精彩瞬间定格（默认不含摄像头人脸） */
export interface HighlightShot {
  kind: HighlightKind;
  dataUrl: string;
  includeCamera: boolean;
  width: number;
  height: number;
  capturedAt: number;
}

export interface RunSummary {
  mode: GameMode;
  score: number;
  bestScore: number;
  isNewBest: boolean;
  rank: 'S' | 'A' | 'B' | 'C';
  slicedCount: number;
  maxCombo: number;
  deflectedCount: number;
  crossSlashCount: number;
  newlyUnlocked: AchievementDef[];
  highlights: HighlightShot[];
  /** 双人 PK 结算 */
  duel?: {
    winner: PlayerSide | 'draw';
    mvpSide: PlayerSide;
    mvpReason: string;
    p1: DualSideSummary;
    p2: DualSideSummary;
  };
  /** 合作守护结算 */
  coop?: {
    sharedLivesLeft: number;
    unionCritCount: number;
  };
}

export interface HudSnapshot {
  state: GameState;
  mode: GameMode;
  score: number;
  bestScore: number;
  lives: number;
  maxLives: number;
  timeLeft: number;
  frostRemaining: number;
  frenzyRemaining: number;
  pomegranateHits: number;
  maxCombo: number;
  slicedCount: number;
  deflectedCount: number;
  diagnostics: VisionDiagnostics;
  calibration: CalibrationSnapshot;
  dual?: {
    p1Score: number;
    p2Score: number;
    p1Combo: number;
    p2Combo: number;
    unionCritCount: number;
  };
}
