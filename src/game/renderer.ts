import { BLADE_SKINS, DOJO_THEMES, MODE_META } from '../config/gameConfig';
import { computeVideoCoverRect } from '../vision/projection';
import { BladeTrackState } from './blade';
import { sideLabel } from './dualPlay';
import { drawFruitArt, drawSlicedFruitHalf } from './fruits';
import {
  BgMode,
  BladeSkinId,
  CalibrationSnapshot,
  DojoThemeId,
  FloatingText,
  FruitEntity,
  GameMode,
  GameState,
  JuiceParticle,
  JuiceStain,
  MenuTarget,
  PlayerSide,
  RunSummary,
  Shockwave,
  SlicedHalf,
  TrackedHand,
} from './types';

export interface DualHudRenderState {
  p1Score: number;
  p2Score: number;
  p1Combo: number;
  p2Combo: number;
  showDivider: boolean;
  unionCritCount: number;
}

// MediaPipe 21 关键点骨骼连线定义
const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export interface RenderContextData {
  width: number;
  height: number;
  timeSec: number;
  nowMs: number;
  bgMode: BgMode;
  dojoTheme: DojoThemeId;
  bladeSkin: BladeSkinId;
  showSkeleton: boolean;
  video: HTMLVideoElement | null;
  videoReady: boolean;
  gameState: GameState;
  gameMode: GameMode;
  runSummary: RunSummary | null;
  frostRemaining: number;
  frenzyRemaining: number;
  flashAlpha: number;
  flashColor: string;
  shakeX: number;
  shakeY: number;
  fruits: FruitEntity[];
  halves: SlicedHalf[];
  particles: JuiceParticle[];
  stains: JuiceStain[];
  texts: FloatingText[];
  shockwaves: Shockwave[];
  menuTargets: MenuTarget[];
  bladeTracks: BladeTrackState[];
  hands: TrackedHand[];
  comboHeat: number;
  calibration: CalibrationSnapshot;
  dualHud?: DualHudRenderState | null;
  handSideByTrack?: Map<string, PlayerSide>;
}

export class GameRenderer {
  private woodCanvas: HTMLCanvasElement;
  private woodWidth = 0;
  private woodHeight = 0;
  private woodTheme: DojoThemeId = 'classic';

  constructor() {
    this.woodCanvas = document.createElement('canvas');
  }

  private ensureWoodTexture(width: number, height: number, theme: DojoThemeId): void {
    if (this.woodWidth === width && this.woodHeight === height && this.woodTheme === theme) return;
    this.woodWidth = width;
    this.woodHeight = height;
    this.woodTheme = theme;
    this.woodCanvas.width = width;
    this.woodCanvas.height = height;

    const ctx = this.woodCanvas.getContext('2d');
    if (!ctx) return;

    const palette = DOJO_THEMES[theme]?.colors ?? DOJO_THEMES.classic.colors;
    const baseGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.1,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78,
    );
    baseGrad.addColorStop(0, palette[0]);
    baseGrad.addColorStop(0.55, palette[1]);
    baseGrad.addColorStop(1, palette[2]);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, width, height);

    const plankCount = Math.max(5, Math.round(height / 125));
    const plankH = height / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const y = i * plankH;
      const shade = i % 2 === 0 ? 'rgba(255, 195, 130, 0.035)' : 'rgba(0, 0, 0, 0.08)';
      ctx.fillStyle = shade;
      ctx.fillRect(0, y, width, plankH);

      ctx.strokeStyle = 'rgba(25, 10, 3, 0.16)';
      ctx.lineWidth = 1.3;
      const grainLines = 9;
      for (let g = 0; g < grainLines; g++) {
        const gy = y + ((g + 0.5) / grainLines) * plankH;
        const amp = 3 + ((i * 7 + g * 3) % 5);
        const freq = 0.004 + (g % 3) * 0.0015;
        ctx.beginPath();
        for (let x = 0; x <= width; x += 28) {
          const wy = gy + Math.sin(x * freq + i * 2.1 + g) * amp;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(10, 4, 1, 0.52)';
      ctx.fillRect(0, y, width, 3);
      ctx.fillStyle = 'rgba(255, 210, 150, 0.07)';
      ctx.fillRect(0, y + 3, width, 1.5);
    }

    if (theme === 'sakura') {
      this.paintSakuraMotifs(ctx, width, height);
    } else if (theme === 'bamboo_moon') {
      this.paintBambooMoonMotifs(ctx, width, height);
    }

    const vignette = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.25,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72,
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, theme === 'bamboo_moon' ? 'rgba(4, 12, 10, 0.62)' : 'rgba(12, 5, 2, 0.58)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  private paintSakuraMotifs(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.fillStyle = 'rgba(255, 182, 193, 0.14)';
    for (let i = 0; i < 28; i++) {
      const x = ((i * 97) % width) + (i % 5) * 11;
      const y = ((i * 53) % height) + (i % 3) * 17;
      const r = 4 + (i % 5);
      ctx.beginPath();
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2 - Math.PI / 2;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (p === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    // 淡粉光带
    const glow = ctx.createLinearGradient(0, 0, width, height * 0.4);
    glow.addColorStop(0, 'rgba(255, 160, 180, 0.08)');
    glow.addColorStop(1, 'rgba(255, 160, 180, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height * 0.55);
  }

  private paintBambooMoonMotifs(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    // 夜月
    const moonX = width * 0.82;
    const moonY = height * 0.18;
    const moonR = Math.min(width, height) * 0.08;
    const moonGrad = ctx.createRadialGradient(moonX - moonR * 0.2, moonY - moonR * 0.2, moonR * 0.2, moonX, moonY, moonR);
    moonGrad.addColorStop(0, 'rgba(255, 248, 220, 0.85)');
    moonGrad.addColorStop(1, 'rgba(200, 220, 180, 0.15)');
    ctx.fillStyle = moonGrad;
    ctx.beginPath();
    ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
    ctx.fill();

    // 竹影竖条
    ctx.strokeStyle = 'rgba(120, 200, 150, 0.12)';
    ctx.lineWidth = 6;
    for (let i = 0; i < 9; i++) {
      const x = width * (0.08 + i * 0.1);
      ctx.beginPath();
      ctx.moveTo(x, height * 0.15);
      ctx.lineTo(x + (i % 2 === 0 ? 12 : -10), height * 0.95);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(80, 160, 120, 0.1)';
      ctx.lineWidth = 2;
      for (let n = 0; n < 4; n++) {
        const ny = height * (0.25 + n * 0.16);
        ctx.beginPath();
        ctx.moveTo(x - 10, ny);
        ctx.lineTo(x + 14, ny - 8);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(120, 200, 150, 0.12)';
      ctx.lineWidth = 6;
    }
  }

  public render(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, shakeX, shakeY } = data;
    this.ensureWoodTexture(width, height, data.dojoTheme);

    ctx.save();
    ctx.translate(shakeX, shakeY);

    this.drawBackground(ctx, data);
    this.drawJuiceStains(ctx, data.stains);

    if (data.dualHud?.showDivider && (data.gameState === 'playing' || data.gameState === 'paused')) {
      this.drawDojoDivider(ctx, data);
    }

    if (data.showSkeleton) {
      this.drawHandSkeletons(ctx, data.hands);
    }

    if (data.calibration.active) {
      this.drawCalibrationStage(ctx, data);
    } else {
      if (data.gameState === 'menu') {
        this.drawMenuOverlay(ctx, data);
      } else if (data.gameState === 'gameover') {
        this.drawGameOverOverlay(ctx, data);
      }

      for (const target of data.menuTargets) {
        if (!target.sliced) {
          this.drawMenuTarget(ctx, target, data.timeSec);
        }
      }
    }

    for (const h of data.halves) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, h.alpha);
      ctx.translate(h.x, h.y);
      ctx.rotate(h.rotation);
      drawSlicedFruitHalf(ctx, h.kind, h.radius, h.sliceAngle, h.side, data.timeSec);
      ctx.restore();
    }

    for (const f of data.fruits) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 8;

      if (f.multiSliceActive) {
        const pulseScale = 1.08 + Math.sin(data.timeSec * 28) * 0.07;
        ctx.scale(pulseScale, pulseScale);
      }

      ctx.rotate(f.rotation);
      drawFruitArt(ctx, f.kind, f.radius, data.timeSec, Boolean(f.multiSliceActive));
      ctx.restore();

      if (f.multiSliceActive && f.multiSliceHits) {
        this.drawPomegranateRushOverlay(ctx, f);
      }
    }

    this.drawShockwaves(ctx, data.shockwaves);
    this.drawParticles(ctx, data.particles);
    this.drawBlades(ctx, data);
    this.drawHandIndicators(ctx, data);
    if (data.dualHud && (data.gameState === 'playing' || data.gameState === 'paused')) {
      this.drawDualScoreBadges(ctx, data);
    }
    this.drawBuffVignette(ctx, data);
    this.drawFloatingTexts(ctx, data.texts);

    if (data.gameState === 'paused' && !data.calibration.active) {
      this.drawPausedOverlay(ctx, data);
    }

    if (data.flashAlpha > 0.01) {
      ctx.fillStyle = data.flashColor;
      ctx.globalAlpha = data.flashAlpha;
      ctx.fillRect(-30, -30, width + 60, height + 60);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawBackground(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, bgMode, video, videoReady } = data;

    if (videoReady && video && bgMode !== 'wood') {
      const { dx, dy, dw, dh } = computeVideoCoverRect(
        video.videoWidth,
        video.videoHeight,
        width,
        height,
      );

      ctx.save();
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, dx, dy, dw, dh);
      ctx.restore();

      if (bgMode === 'blend') {
        ctx.save();
        ctx.globalAlpha = 0.62;
        ctx.drawImage(this.woodCanvas, 0, 0);
        ctx.restore();

        ctx.fillStyle = 'rgba(26, 12, 4, 0.24)';
        ctx.fillRect(0, 0, width, height);
      } else {
        const vig = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          Math.min(width, height) * 0.35,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.75,
        );
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, 'rgba(20, 9, 3, 0.45)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, width, height);
      }
    } else {
      ctx.drawImage(this.woodCanvas, 0, 0);
    }
  }

  private drawHandSkeletons(ctx: CanvasRenderingContext2D, hands: TrackedHand[]): void {
    for (const hand of hands) {
      if (!hand.skeleton || hand.skeleton.length < 21) continue;
      ctx.save();
      ctx.strokeStyle = hand.gesture === 'fist' ? 'rgba(255, 209, 102, 0.7)' : 'rgba(125, 211, 252, 0.65)';
      ctx.lineWidth = 2.2;
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = hand.skeleton[a];
        const pb = hand.skeleton[b];
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
      for (let i = 0; i < hand.skeleton.length; i++) {
        const pt = hand.skeleton[i];
        ctx.fillStyle = i === 8 ? '#ffffff' : 'rgba(255, 246, 229, 0.8)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, i === 8 ? 5 : 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawPomegranateRushOverlay(ctx: CanvasRenderingContext2D, f: FruitEntity): void {
    ctx.save();
    ctx.translate(f.x, f.y);
    const remainRatio = Math.max(0, (f.multiSliceRemaining ?? 0) / 1.65);

    ctx.strokeStyle = 'rgba(255, 214, 10, 0.9)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, f.radius + 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remainRatio);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '900 30px "PingFang SC", sans-serif';
    ctx.fillStyle = '#ffe28a';
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 12;
    ctx.fillText(`狂斩 ${f.multiSliceHits} 刀!`, 0, -f.radius - 26);
    ctx.restore();
  }

  private drawJuiceStains(ctx: CanvasRenderingContext2D, stains: JuiceStain[]): void {
    for (const s of stains) {
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();
      for (const sp of s.splats) {
        ctx.beginPath();
        ctx.arc(s.x + sp.dx, s.y + sp.dy, sp.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawCalibrationStage(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { calibration: cal, timeSec, hands, width, height } = data;
    ctx.save();

    if (cal.stage === 'slash' && !cal.slashVerified) {
      const bobY = Math.sin(timeSec * 3.2) * 8;
      const cx = cal.targetX;
      const cy = cal.targetY + bobY;
      const r = cal.targetRadius;

      // 呼吸光晕
      const glow = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r + 42);
      glow.addColorStop(0, 'rgba(74, 222, 128, 0.32)');
      glow.addColorStop(1, 'rgba(74, 222, 128, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 42, 0, Math.PI * 2);
      ctx.fill();

      // 旋转虚线靶环
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(timeSec * 1.1);
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 4;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, r + 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 引导挥刀斜切虚线箭头
      const swipeProgress = (timeSec * 1.15) % 1;
      const xStart = cx - r * 1.9;
      const yStart = cy + r * 0.85;
      const xEnd = cx + r * 1.9;
      const yEnd = cy - r * 0.85;
      ctx.save();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(xStart, yStart);
      ctx.lineTo(xEnd, yEnd);
      ctx.stroke();
      ctx.setLineDash([]);

      const dotX = xStart + (xEnd - xStart) * swipeProgress;
      const dotY = yStart + (yEnd - yStart) * swipeProgress;
      ctx.fillStyle = '#e0f2fe';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 测试靶西瓜
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
      ctx.shadowBlur = 18;
      ctx.rotate(timeSec * 0.9);
      drawFruitArt(ctx, 'watermelon', r, timeSec, false);
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.font = '800 18px "PingFang SC", sans-serif';
      ctx.fillStyle = '#fff6e5';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 10;
      ctx.fillText('⚡ 快速挥手斩断测试靶', cx, cy + r + 52);
    } else if (cal.stage === 'fist') {
      const fistHand = hands.find((h) => h.gesture === 'fist');
      const cx = fistHand ? fistHand.x : width * 0.5;
      const cy = fistHand ? fistHand.y : Math.max(250, height * 0.52);
      const ringR = Math.max(66, Math.min(88, Math.min(width, height) * 0.1));

      // 底圈
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.25)';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // 0.5s 充能弧
      if (cal.fistProgress > 0.01) {
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cal.fistProgress);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      ctx.textAlign = 'center';
      ctx.font = '900 40px "PingFang SC", sans-serif';
      ctx.fillStyle = '#ffe28a';
      ctx.fillText('✊', cx, cy + 14);

      const pct = Math.round(cal.fistProgress * 100);
      ctx.font = '800 18px "PingFang SC", sans-serif';
      ctx.fillStyle = '#fff6e5';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 8;
      ctx.fillText(
        pct > 0 ? `护盾点亮中 ${pct}%` : '请握紧拳头保持 0.5 秒',
        cx,
        cy + ringR + 36,
      );
    } else if (cal.stage === 'environment') {
      const cx = width * 0.5;
      const cy = Math.max(250, height * 0.52);
      const allGreen = cal.lightCheck === 'green' && cal.distanceCheck === 'green';
      const color = allGreen ? '#4ade80' : '#fbbf24';

      const glow = ctx.createRadialGradient(cx, cy, 18, cx, cy, 110);
      glow.addColorStop(0, allGreen ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 191, 36, 0.28)');
      glow.addColorStop(1, 'rgba(74, 222, 128, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, 110, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, 62 + Math.sin(timeSec * 6) * 4, 0, Math.PI * 2);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = '900 44px "PingFang SC", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(allGreen ? '✓' : '!', cx, cy + 16);
    }

    ctx.restore();
  }

  private drawMenuOverlay(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height } = data;
    ctx.save();
    ctx.textAlign = 'center';

    const titleY = Math.max(118, height * 0.2);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;

    ctx.font = `900 ${Math.min(60, Math.max(34, width * 0.048))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const grad = ctx.createLinearGradient(0, titleY - 40, 0, titleY + 20);
    grad.addColorStop(0, '#fff7d6');
    grad.addColorStop(0.5, '#f6c453');
    grad.addColorStop(1, '#e07a16');
    ctx.fillStyle = grad;
    ctx.fillText('体感切水果 · 木板道场', width * 0.5, titleY);

    ctx.shadowBlur = 8;
    ctx.font = `600 ${Math.min(18, Math.max(13, width * 0.015))}px "PingFang SC", sans-serif`;
    ctx.fillStyle = '#f3dfc1';
    ctx.fillText('挥手切开模式水果开局 · 支持双人同屏 PK / 合作守护', width * 0.5, titleY + 38);
    ctx.restore();
  }

  private drawDojoDivider(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, timeSec } = data;
    const mid = width * 0.5;
    ctx.save();

    // 竹木分界柱
    const grad = ctx.createLinearGradient(mid - 10, 0, mid + 10, 0);
    grad.addColorStop(0, 'rgba(90, 50, 20, 0.15)');
    grad.addColorStop(0.45, 'rgba(196, 145, 78, 0.92)');
    grad.addColorStop(0.55, 'rgba(240, 210, 150, 0.95)');
    grad.addColorStop(1, 'rgba(90, 50, 20, 0.15)');
    ctx.fillStyle = grad;
    ctx.fillRect(mid - 7, 70, 14, height - 100);

    ctx.strokeStyle = 'rgba(60, 30, 10, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mid - 7, 70);
    ctx.lineTo(mid - 7, height - 30);
    ctx.moveTo(mid + 7, 70);
    ctx.lineTo(mid + 7, height - 30);
    ctx.stroke();

    // 竹节
    for (let y = 110; y < height - 50; y += 78) {
      const wobble = Math.sin(timeSec * 1.4 + y * 0.02) * 1.5;
      ctx.fillStyle = 'rgba(40, 20, 8, 0.55)';
      ctx.fillRect(mid - 9, y + wobble, 18, 5);
      ctx.fillStyle = 'rgba(255, 230, 180, 0.25)';
      ctx.fillRect(mid - 8, y + 1 + wobble, 16, 1.5);
    }

    // 半区淡色氛围
    const leftTint = ctx.createLinearGradient(0, 0, mid, 0);
    leftTint.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
    leftTint.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = leftTint;
    ctx.fillRect(0, 0, mid, height);

    const rightTint = ctx.createLinearGradient(mid, 0, width, 0);
    rightTint.addColorStop(0, 'rgba(239, 35, 60, 0)');
    rightTint.addColorStop(1, 'rgba(239, 35, 60, 0.1)');
    ctx.fillStyle = rightTint;
    ctx.fillRect(mid, 0, mid, height);

    ctx.restore();
  }

  private drawDualScoreBadges(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const dual = data.dualHud;
    if (!dual) return;
    const { width, height } = data;
    ctx.save();
    ctx.textAlign = 'center';

    const drawBadge = (
      x: number,
      label: string,
      score: number,
      combo: number,
      color: string,
    ) => {
      ctx.fillStyle = 'rgba(20, 10, 4, 0.55)';
      roundRect(ctx, x - 78, 78, 156, 54, 12);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.font = '800 13px "PingFang SC", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(label, x, 98);
      ctx.font = '900 22px "PingFang SC", sans-serif';
      ctx.fillStyle = '#fff6e5';
      ctx.fillText(`${score}`, x, 122);
      if (combo > 0) {
        ctx.font = '700 11px "PingFang SC", sans-serif';
        ctx.fillStyle = '#ffd166';
        ctx.fillText(`连击 ${combo}x`, x, height - 28);
      }
    };

    drawBadge(Math.max(100, width * 0.22), 'P1 冷钢青锋', dual.p1Score, dual.p1Combo, '#7dd3fc');
    drawBadge(Math.min(width - 100, width * 0.78), 'P2 绯红烈焰', dual.p2Score, dual.p2Combo, '#ff6b6b');

    if (data.gameMode === 'coop_guard' && dual.unionCritCount > 0) {
      ctx.font = '800 13px "PingFang SC", sans-serif';
      ctx.fillStyle = '#ff8fab';
      ctx.fillText(`合璧暴击 ×${dual.unionCritCount}`, width * 0.5, height - 28);
    }

    ctx.restore();
  }

  private drawPausedOverlay(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height } = data;
    ctx.save();
    ctx.fillStyle = 'rgba(18, 9, 4, 0.65)';
    ctx.fillRect(0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 16;
    ctx.font = '900 52px "PingFang SC", sans-serif';
    ctx.fillStyle = '#ffe28a';
    ctx.fillText('道场暂停', width * 0.5, height * 0.45);

    ctx.font = '600 18px "PingFang SC", sans-serif';
    ctx.fillStyle = '#e7d2b5';
    ctx.fillText('点击右上角「继续」或按空格键恢复战斗', width * 0.5, height * 0.45 + 46);
    ctx.restore();
  }

  private drawGameOverOverlay(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, runSummary, gameMode } = data;
    if (!runSummary) return;

    if (runSummary.duel) {
      this.drawDuelGameOver(ctx, data);
      return;
    }

    ctx.save();
    ctx.textAlign = 'center';

    const topY = Math.max(104, height * 0.17);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 18;

    ctx.font = `900 ${Math.min(50, Math.max(30, width * 0.044))}px "PingFang SC", sans-serif`;
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`${MODE_META[gameMode].name} · 道场结算`, width * 0.5, topY);

    const cardW = Math.min(540, width - 40);
    const hasNewAch = runSummary.newlyUnlocked.length > 0;
    const hasCoop = Boolean(runSummary.coop);
    const cardH = hasNewAch ? 168 : hasCoop ? 150 : 134;
    const cx = (width - cardW) * 0.5;
    const cy = topY + 20;

    ctx.shadowBlur = 24;
    ctx.fillStyle = 'rgba(26, 13, 6, 0.85)';
    roundRect(ctx, cx, cy, cardW, cardH, 18);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.6)';
    ctx.stroke();

    // 左侧评级印章 (S/A/B/C)
    const rankColors: Record<RunSummary['rank'], string> = {
      S: '#ffd60a',
      A: '#ff6b6b',
      B: '#4ade80',
      C: '#7dd3fc',
    };
    const stampX = cx + 62;
    const stampY = cy + 66;
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rankColors[runSummary.rank];
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(stampX, stampY, 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = '900 38px "PingFang SC", sans-serif';
    ctx.fillStyle = rankColors[runSummary.rank];
    ctx.fillText(runSummary.rank, stampX, stampY + 13);

    // 得分与破纪录徽标
    const infoCenterX = cx + cardW * 0.5 + 24;
    ctx.font = '900 36px "PingFang SC", sans-serif';
    ctx.fillStyle = '#ffe28a';
    ctx.fillText(`本局得分 ${runSummary.score}`, infoCenterX, cy + 52);

    if (runSummary.isNewBest && runSummary.score > 0) {
      ctx.font = '800 13px "PingFang SC", sans-serif';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('✨ NEW BEST 新纪录!', infoCenterX, cy + 74);
    }

    ctx.font = '600 14px "PingFang SC", sans-serif';
    ctx.fillStyle = '#e7d2b5';
    let stats = `最高 ${runSummary.bestScore}  ·  切果 ${runSummary.slicedCount}  ·  连击 ${runSummary.maxCombo}x  ·  弹飞炸弹 ${runSummary.deflectedCount}`;
    if (runSummary.coop) {
      stats = `合璧暴击 ${runSummary.coop.unionCritCount}  ·  剩余生命 ${runSummary.coop.sharedLivesLeft}  ·  ${stats}`;
    }
    ctx.fillText(stats, infoCenterX, cy + 104);

    if (hasNewAch) {
      const titles = runSummary.newlyUnlocked.map((a) => `${a.icon} ${a.title}`).join('  ');
      ctx.font = '700 14px "PingFang SC", sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.fillText(`新解锁成就：${titles}`, width * 0.5, cy + 144);
    }

    ctx.font = '600 15px "PingFang SC", sans-serif';
    ctx.fillStyle = '#f6c453';
    ctx.fillText('直接挥手切开下方水果即可再来一局', width * 0.5, cy + cardH + 28);

    ctx.restore();
  }

  private drawDuelGameOver(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, runSummary } = data;
    if (!runSummary?.duel) return;
    const duel = runSummary.duel;

    ctx.save();
    ctx.textAlign = 'center';
    const topY = Math.max(96, height * 0.15);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 16;

    ctx.font = `900 ${Math.min(42, Math.max(26, width * 0.038))}px "PingFang SC", sans-serif`;
    ctx.fillStyle = '#ffd166';
    ctx.fillText('双人分屏 PK · 道场结算', width * 0.5, topY);

    const winnerText =
      duel.winner === 'draw'
        ? '平局！势均力敌'
        : `${sideLabel(duel.winner)} 获胜!`;
    ctx.font = '800 26px "PingFang SC", sans-serif';
    ctx.fillStyle = duel.winner === 'p2' ? '#ff6b6b' : duel.winner === 'p1' ? '#7dd3fc' : '#ffe28a';
    ctx.fillText(winnerText, width * 0.5, topY + 36);

    ctx.font = '700 15px "PingFang SC", sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`MVP · ${sideLabel(duel.mvpSide)}（${duel.mvpReason}）`, width * 0.5, topY + 64);

    const cardW = Math.min(620, width - 36);
    const cardH = 120;
    const cx = (width - cardW) * 0.5;
    const cy = topY + 80;
    ctx.shadowBlur = 20;
    ctx.fillStyle = 'rgba(26, 13, 6, 0.88)';
    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const drawSide = (side: 'p1' | 'p2', x: number, color: string) => {
      const s = side === 'p1' ? duel.p1 : duel.p2;
      ctx.shadowBlur = 0;
      ctx.fillStyle = color;
      ctx.font = '800 15px "PingFang SC", sans-serif';
      ctx.fillText(sideLabel(side), x, cy + 32);
      ctx.fillStyle = '#fff6e5';
      ctx.font = '900 28px "PingFang SC", sans-serif';
      ctx.fillText(`${s.score}`, x, cy + 64);
      ctx.fillStyle = '#e7d2b5';
      ctx.font = '600 12px "PingFang SC", sans-serif';
      ctx.fillText(`切果 ${s.slicedCount} · 连击 ${s.maxCombo}x · 弹飞 ${s.deflectedCount}`, x, cy + 92);
    };

    drawSide('p1', cx + cardW * 0.28, '#7dd3fc');
    drawSide('p2', cx + cardW * 0.72, '#ff6b6b');

    ctx.font = '600 14px "PingFang SC", sans-serif';
    ctx.fillStyle = '#f6c453';
    ctx.fillText('挥手切开下方水果再来一局 · 或切换模式', width * 0.5, cy + cardH + 28);
    ctx.restore();
  }

  private drawMenuTarget(ctx: CanvasRenderingContext2D, target: MenuTarget, timeSec: number): void {
    ctx.save();
    ctx.translate(target.x, target.y);

    ctx.save();
    ctx.rotate(timeSec * 0.85);
    ctx.strokeStyle = target.ringColor;
    ctx.lineWidth = 4;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, target.radius + 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const glow = ctx.createRadialGradient(0, 0, target.radius * 0.3, 0, 0, target.radius + 24);
    glow.addColorStop(0, 'rgba(255, 224, 130, 0.25)');
    glow.addColorStop(1, 'rgba(255, 224, 130, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, target.radius + 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 16;
    ctx.rotate(target.rotation);
    drawFruitArt(ctx, target.kind, target.radius, timeSec, false);
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 10;
    ctx.font = '800 19px "PingFang SC", sans-serif';
    ctx.fillStyle = '#fff6e5';
    ctx.fillText(target.label, 0, target.radius + 50);

    ctx.font = '500 12.5px "PingFang SC", sans-serif';
    ctx.fillStyle = '#e6c99f';
    ctx.fillText(target.sublabel, 0, target.radius + 71);

    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D, shockwaves: Shockwave[]): void {
    for (const sw of shockwaves) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sw.alpha);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lineWidth;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, particles: JuiceParticle[]): void {
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      if (p.spark) {
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawBlades(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const defaultSkin = BLADE_SKINS[data.bladeSkin] ?? BLADE_SKINS.steel;
    const dualActive = Boolean(data.dualHud);

    for (const track of data.bladeTracks) {
      const pts = track.points;
      if (pts.length < 2) continue;

      const owner = data.handSideByTrack?.get(track.id);
      const skin =
        dualActive && owner === 'p2'
          ? BLADE_SKINS.crimson
          : dualActive && owner === 'p1'
            ? BLADE_SKINS.steel
            : defaultSkin;

      let outerColor = skin.outerColor;
      let glowColor = skin.glowColor;
      let coreColor = skin.coreColor;

      if (data.frenzyRemaining > 0) {
        outerColor = '#ffd60a';
        glowColor = '#ff9500';
        coreColor = '#fffdf0';
      } else if (data.frostRemaining > 0) {
        outerColor = '#72efdd';
        glowColor = '#00b4d8';
        coreColor = '#ffffff';
      } else if (data.comboHeat >= 3 && skin.id === 'steel') {
        outerColor = '#ff6b6b';
        glowColor = '#ff3b30';
      }

      const leftOuter: Array<{ x: number; y: number }> = [];
      const rightOuter: Array<{ x: number; y: number }> = [];
      const leftCore: Array<{ x: number; y: number }> = [];
      const rightCore: Array<{ x: number; y: number }> = [];

      for (let i = 0; i < pts.length; i++) {
        const curr = pts[i];
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        tx /= len;
        ty /= len;
        const nx = -ty;
        const ny = tx;

        const ageRatio = Math.max(0, 1 - (data.nowMs - curr.time) / 170);
        const progress = i / (pts.length - 1);
        const speedBoost = Math.min(1.5, 0.75 + curr.speed / 1900);
        const taper = Math.pow(progress, 1.35) * (i === pts.length - 1 ? 0.55 : 1);
        const outerHalf = taper * ageRatio * 13 * speedBoost;
        const coreHalf = outerHalf * 0.42;

        leftOuter.push({ x: curr.x + nx * outerHalf, y: curr.y + ny * outerHalf });
        rightOuter.push({ x: curr.x - nx * outerHalf, y: curr.y - ny * outerHalf });
        leftCore.push({ x: curr.x + nx * coreHalf, y: curr.y + ny * coreHalf });
        rightCore.push({ x: curr.x - nx * coreHalf, y: curr.y - ny * coreHalf });
      }

      const drawRibbon = (
        left: Array<{ x: number; y: number }>,
        right: Array<{ x: number; y: number }>,
      ) => {
        ctx.beginPath();
        ctx.moveTo(left[0].x, left[0].y);
        for (let i = 1; i < left.length; i++) {
          ctx.lineTo(left[i].x, left[i].y);
        }
        const tip = pts[pts.length - 1];
        ctx.lineTo(tip.x, tip.y);
        for (let i = right.length - 1; i >= 0; i--) {
          ctx.lineTo(right[i].x, right[i].y);
        }
        ctx.closePath();
        ctx.fill();
      };

      ctx.save();
      const tail = pts[0];
      const head = pts[pts.length - 1];

      const outerGrad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      outerGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      outerGrad.addColorStop(0.35, outerColor);
      outerGrad.addColorStop(1, outerColor);
      ctx.fillStyle = outerGrad;
      ctx.globalAlpha = 0.8;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 18;
      drawRibbon(leftOuter, rightOuter);

      const coreGrad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      coreGrad.addColorStop(0.25, coreColor);
      coreGrad.addColorStop(1, coreColor);
      ctx.fillStyle = coreGrad;
      ctx.globalAlpha = 0.96;
      ctx.shadowBlur = 6;
      drawRibbon(leftCore, rightCore);

      ctx.restore();
    }
  }

  private drawHandIndicators(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, hands, timeSec, bladeSkin } = data;
    const defaultSkin = BLADE_SKINS[bladeSkin] ?? BLADE_SKINS.steel;
    const dualActive = Boolean(data.dualHud);

    for (const hand of hands) {
      const skin =
        dualActive && hand.owner === 'p2'
          ? BLADE_SKINS.crimson
          : dualActive && hand.owner === 'p1'
            ? BLADE_SKINS.steel
            : defaultSkin;
      ctx.save();
      ctx.translate(hand.x, hand.y);

      if (hand.gesture === 'fist') {
        const shieldR = Math.max(46, Math.min(72, Math.min(width, height) * 0.085));
        const grad = ctx.createRadialGradient(0, 0, shieldR * 0.2, 0, 0, shieldR);
        grad.addColorStop(0, 'rgba(255, 224, 130, 0.35)');
        grad.addColorStop(0.75, 'rgba(245, 158, 11, 0.22)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, shieldR, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(timeSec * 3);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3.5;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.arc(0, 0, shieldR * 0.88, 0, Math.PI * 2);
        ctx.stroke();

        ctx.rotate(-timeSec * 3);
        ctx.setLineDash([]);
        ctx.font = '700 13px "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff3b0';
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = 6;
        ctx.fillText('✊ 弹反护盾', 0, shieldR + 18);
      } else {
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
        g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        g.addColorStop(0.45, skin.outerColor);
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = g;
        ctx.globalAlpha = hand.predicted ? 0.65 : 0.95;
        ctx.beginPath();
        ctx.arc(0, 0, 20, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawBuffVignette(ctx: CanvasRenderingContext2D, data: RenderContextData): void {
    const { width, height, frostRemaining, frenzyRemaining, timeSec } = data;

    if (frostRemaining > 0) {
      const intensity = Math.min(1, frostRemaining / 1.2) * (0.28 + Math.sin(timeSec * 5) * 0.05);
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.35,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(114, 239, 221, 0)');
      grad.addColorStop(1, `rgba(56, 189, 248, ${intensity})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    if (frenzyRemaining > 0) {
      const intensity = Math.min(1, frenzyRemaining / 1.2) * (0.3 + Math.sin(timeSec * 9) * 0.08);
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.35,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(255, 214, 10, 0)');
      grad.addColorStop(1, `rgba(255, 149, 0, ${intensity})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D, texts: FloatingText[]): void {
    for (const t of texts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, t.alpha);
      ctx.translate(t.x, t.y);
      ctx.scale(t.scale, t.scale);
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 12;

      ctx.font = '900 30px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, 0, 0);

      if (t.subtext) {
        ctx.font = '700 16px "PingFang SC", sans-serif';
        ctx.fillStyle = '#fff6e5';
        ctx.fillText(t.subtext, 0, 24);
      }
      ctx.restore();
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
