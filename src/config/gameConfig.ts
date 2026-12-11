import {
  AchievementDef,
  BladeSkinId,
  DojoThemeId,
  GameMode,
  QualityPreset,
  SensitivityLevel,
  UserSettings,
} from '../game/types';

export const APP_VERSION = '1.1.0';

export const MODE_META: Record<
  GameMode,
  {
    name: string;
    shortDesc: string;
    durationSec: number;
    hasLives: boolean;
    hasBombs: boolean;
    dual: boolean;
  }
> = {
  classic: {
    name: '经典模式',
    shortDesc: '3 条生命 · 躲避炸弹，专注切水果',
    durationSec: 0,
    hasLives: true,
    hasBombs: true,
    dual: false,
  },
  arcade: {
    name: '60秒街机',
    shortDesc: '限时冲分 · 冰霜/狂热/石榴全开',
    durationSec: 60,
    hasLives: false,
    hasBombs: true,
    dual: false,
  },
  zen: {
    name: '90秒禅意',
    shortDesc: '零炸弹纯享连击 · 舒压练手感',
    durationSec: 90,
    hasLives: false,
    hasBombs: false,
    dual: false,
  },
  duel_pk: {
    name: '双人分屏 PK',
    shortDesc: '左右半区对决 · 60 秒独立计分',
    durationSec: 60,
    hasLives: false,
    hasBombs: true,
    dual: true,
  },
  coop_guard: {
    name: '双人合作守护',
    shortDesc: '共享 5 命 · 跨界合璧暴击',
    durationSec: 0,
    hasLives: true,
    hasBombs: true,
    dual: true,
  },
  daily: {
    name: '每日道场挑战',
    shortDesc: '同日同种子 · 打卡连胜冲榜',
    durationSec: 0,
    hasLives: true,
    hasBombs: true,
    dual: false,
  },
};

export interface DojoThemeSpec {
  id: DojoThemeId;
  name: string;
  colors: [string, string, string];
}

export const DOJO_THEMES: Record<DojoThemeId, DojoThemeSpec> = {
  classic: {
    id: 'classic',
    name: '经典木板',
    colors: ['#5a331a', '#3e2110', '#201007'],
  },
  sakura: {
    id: 'sakura',
    name: '樱花庭院',
    colors: ['#6b3a4a', '#3d2432', '#1a1018'],
  },
  bamboo_moon: {
    id: 'bamboo_moon',
    name: '竹林夜月',
    colors: ['#1e3a2f', '#12261f', '#0a1410'],
  },
};

export interface BladeSkinSpec {
  id: BladeSkinId;
  name: string;
  outerColor: string;
  glowColor: string;
  coreColor: string;
}

export const BLADE_SKINS: Record<BladeSkinId, BladeSkinSpec> = {
  steel: {
    id: 'steel',
    name: '经典冷钢',
    outerColor: '#7dd3fc',
    glowColor: '#38bdf8',
    coreColor: '#ffffff',
  },
  crimson: {
    id: 'crimson',
    name: '绯红烈焰',
    outerColor: '#ff6b6b',
    glowColor: '#ef233c',
    coreColor: '#fff3d6',
  },
  bamboo: {
    id: 'bamboo',
    name: '翠竹青锋',
    outerColor: '#6ee7b7',
    glowColor: '#10b981',
    coreColor: '#f0fdf4',
  },
  thunder: {
    id: 'thunder',
    name: '紫电雷鸣',
    outerColor: '#c084fc',
    glowColor: '#9333ea',
    coreColor: '#faf5ff',
  },
};

export const QUALITY_PROFILES: Record<
  QualityPreset,
  { label: string; width: number; height: number; frameRate: number }
> = {
  fast: { label: '流畅 (480×360)', width: 480, height: 360, frameRate: 30 },
  balanced: { label: '均衡 (640×480)', width: 640, height: 480, frameRate: 30 },
  hd: { label: '高清 (960×540)', width: 960, height: 540, frameRate: 60 },
};

export const SENSITIVITY_PROFILES: Record<
  SensitivityLevel,
  { label: string; minSliceSpeed: number; filterMinCutoff: number; filterBeta: number }
> = {
  low: { label: '沉稳防误触', minSliceSpeed: 460, filterMinCutoff: 1.4, filterBeta: 0.04 },
  medium: { label: '均衡推荐', minSliceSpeed: 310, filterMinCutoff: 1.9, filterBeta: 0.06 },
  high: { label: '极速高敏', minSliceSpeed: 210, filterMinCutoff: 2.3, filterBeta: 0.09 },
};

export const DEFAULT_SETTINGS: UserSettings = {
  bgMode: 'blend',
  dojoTheme: 'classic',
  bladeSkin: 'steel',
  sensitivity: 'medium',
  quality: 'balanced',
  mappingMode: 'exact',
  handTrackingMode: 'single',
  volume: 0.85,
  muted: false,
  bgmVolume: 0.55,
  bgmMuted: false,
  showSkeleton: false,
  showDiagnostics: false,
  calibrationCompleted: false,
  modelSourceMode: 'auto',
  posterIncludeCamera: false,
};

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_blood', title: '初入道场', desc: '完成首局切水果挑战', icon: '🥋' },
  { id: 'combo_5', title: '五连斩大师', desc: '单刀触发 5 连击或以上', icon: '🔥' },
  { id: 'bomber_parry', title: '铁拳拆弹', desc: '使用握拳护盾弹飞至少 1 颗炸弹', icon: '✊' },
  { id: 'parry_master', title: '不动明王', desc: '累计弹飞 10 颗炸弹', icon: '🛡️' },
  { id: 'dual_blade', title: '双刀流宗师', desc: '触发「双刀合斩 / 十字暴击」', icon: '⚔️' },
  { id: 'pomegranate_8', title: '石榴狂暴者', desc: '单颗石榴连续挥斩 8 刀以上', icon: '💥' },
  { id: 'century_slice', title: '百果斩', desc: '累计切开 100 个水果', icon: '🍉' },
  { id: 'score_80', title: '道场剑豪', desc: '任意模式单局达到 80 分', icon: '👑' },
];
