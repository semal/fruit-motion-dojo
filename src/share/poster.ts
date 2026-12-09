import { MODE_META } from '../config/gameConfig';
import { HighlightShot, RunSummary } from '../game/types';
import { resolvePlayUrl } from './playUrl';
import { drawQrToCanvas } from './qrcode';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1920;

const RANK_COLORS: Record<RunSummary['rank'], string> = {
  S: '#ffd60a',
  A: '#ff6b6b',
  B: '#4ade80',
  C: '#7dd3fc',
};

export interface PosterRenderOptions {
  summary: RunSummary;
  playUrl?: string;
  /** 是否允许把含摄像头实景的高光贴入海报；默认 false（隐私保护） */
  includeCamera?: boolean;
  /** 覆盖默认选用的高光帧 */
  highlight?: HighlightShot | null;
  appVersion?: string;
}

/** 按隐私开关挑选可用于海报的高光帧（导出供单测） */
export function pickHighlight(
  summary: RunSummary,
  includeCamera: boolean,
  override?: HighlightShot | null,
): HighlightShot | null {
  if (override) {
    if (!includeCamera && override.includeCamera) return null;
    return override;
  }
  const list = summary.highlights ?? [];
  const usable = includeCamera ? list : list.filter((h) => !h.includeCamera);
  if (usable.length === 0) return null;
  return (
    usable.find((h) => h.kind === 'pomegranate_10') ??
    usable.find((h) => h.kind === 'cross_slash') ??
    usable[usable.length - 1] ??
    null
  );
}

function drawWoodBackground(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const base = ctx.createRadialGradient(w * 0.5, h * 0.38, w * 0.08, w * 0.5, h * 0.5, h * 0.72);
  base.addColorStop(0, '#6b3b1c');
  base.addColorStop(0.55, '#3e2110');
  base.addColorStop(1, '#1a0c05');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const plankH = 118;
  const planks = Math.ceil(h / plankH);
  for (let i = 0; i < planks; i++) {
    const y = i * plankH;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 195, 130, 0.04)' : 'rgba(0, 0, 0, 0.1)';
    ctx.fillRect(0, y, w, plankH);
    ctx.fillStyle = 'rgba(10, 4, 1, 0.55)';
    ctx.fillRect(0, y, w, 4);
    ctx.fillStyle = 'rgba(255, 210, 150, 0.08)';
    ctx.fillRect(0, y + 4, w, 2);

    ctx.strokeStyle = 'rgba(25, 10, 3, 0.18)';
    ctx.lineWidth = 1.5;
    for (let g = 0; g < 8; g++) {
      const gy = y + ((g + 0.5) / 8) * plankH;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 36) {
        const wy = gy + Math.sin(x * 0.005 + i + g) * 4;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }
  }

  const vig = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.2, w * 0.5, h * 0.5, h * 0.7);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(8, 3, 1, 0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSpec: (size: number) => string,
  maxSize: number,
  minSize: number,
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = fontSpec(size);
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 2;
  }
  ctx.font = fontSpec(minSize);
  return minSize;
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) {
    t = t.slice(0, -1);
  }
  return `${t}…`;
}

async function loadHighlightImage(shot: HighlightShot): Promise<HTMLImageElement | null> {
  try {
    const img = new Image();
    img.src = shot.dataUrl;
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('highlight decode failed'));
      });
    }
    return img;
  } catch {
    return null;
  }
}

/**
 * 在离屏 Canvas 上渲染 1080×1920 道场战绩海报。
 */
export async function renderScorePoster(options: PosterRenderOptions): Promise<HTMLCanvasElement> {
  const {
    summary,
    playUrl = resolvePlayUrl(),
    includeCamera = false,
    highlight = null,
    appVersion = '1.1.0',
  } = options;

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建海报 Canvas 上下文');

  const w = POSTER_WIDTH;
  const h = POSTER_HEIGHT;
  drawWoodBackground(ctx, w, h);

  // 顶部品牌
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe28a';
  ctx.font = '900 54px "PingFang SC", "Hiragino Sans GB", sans-serif';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 18;
  ctx.fillText('体感切水果 · 经典木板道场', w * 0.5, 118);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#e7d2b5';
  ctx.font = '600 28px "PingFang SC", sans-serif';
  ctx.fillText(`${MODE_META[summary.mode].name} · 本局战绩海报`, w * 0.5, 168);

  // 高光装饰区
  const shot = pickHighlight(summary, includeCamera, highlight);
  const highlightTop = 210;
  const highlightH = 420;
  roundRectPath(ctx, 72, highlightTop, w - 144, highlightH, 28);
  ctx.save();
  ctx.clip();
  if (shot) {
    const img = await loadHighlightImage(shot);
    if (img) {
      const iw = img.naturalWidth || shot.width || 1280;
      const ih = img.naturalHeight || shot.height || 720;
      const scale = Math.max((w - 144) / iw, highlightH / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = 72 + ((w - 144) - dw) * 0.5;
      const dy = highlightTop + (highlightH - dh) * 0.5;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.fillStyle = 'rgba(26, 12, 4, 0.28)';
      ctx.fillRect(72, highlightTop, w - 144, highlightH);
    } else {
      drawHighlightFallback(ctx, 72, highlightTop, w - 144, highlightH, shot.kind);
    }
  } else {
    drawHighlightFallback(ctx, 72, highlightTop, w - 144, highlightH, null);
  }
  ctx.restore();

  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.55)';
  roundRectPath(ctx, 72, highlightTop, w - 144, highlightH, 28);
  ctx.stroke();

  if (shot) {
    ctx.fillStyle = 'rgba(26, 13, 6, 0.72)';
    roundRectPath(ctx, 96, highlightTop + 24, 280, 48, 14);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.font = '700 22px "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    const label = shot.kind === 'pomegranate_10' ? '💥 石榴 10 连斩' : '⚔️ 双刀十字合斩';
    ctx.fillText(label, 118, highlightTop + 56);
  }

  // 主战绩卡片
  const cardY = highlightTop + highlightH + 48;
  const cardH = 520;
  ctx.fillStyle = 'rgba(26, 13, 6, 0.88)';
  roundRectPath(ctx, 72, cardY, w - 144, cardH, 32);
  ctx.fill();
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.65)';
  ctx.lineWidth = 3;
  roundRectPath(ctx, 72, cardY, w - 144, cardH, 32);
  ctx.stroke();

  // 评级印章
  const stampX = 220;
  const stampY = cardY + 160;
  const rankColor = RANK_COLORS[summary.rank];
  ctx.save();
  ctx.translate(stampX, stampY);
  ctx.rotate(-0.12);
  ctx.strokeStyle = rankColor;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(0, 0, 96, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = rankColor;
  ctx.textAlign = 'center';
  ctx.font = '900 110px "PingFang SC", sans-serif';
  ctx.fillText(summary.rank, 0, 38);
  ctx.font = '800 22px "PingFang SC", sans-serif';
  ctx.fillText('道场评级', 0, 72);
  ctx.restore();

  // 得分
  ctx.textAlign = 'left';
  const infoX = 380;
  ctx.fillStyle = '#e7d2b5';
  ctx.font = '700 28px "PingFang SC", sans-serif';
  ctx.fillText('本局得分', infoX, cardY + 96);

  const scoreText = String(summary.score);
  fitText(ctx, scoreText, 520, (s) => `900 ${s}px "PingFang SC", sans-serif`, 120, 64);
  ctx.fillStyle = '#ffe28a';
  ctx.fillText(scoreText, infoX, cardY + 210);

  if (summary.isNewBest && summary.score > 0) {
    ctx.fillStyle = '#4ade80';
    ctx.font = '800 26px "PingFang SC", sans-serif';
    ctx.fillText('✨ NEW BEST 新纪录', infoX, cardY + 258);
  }

  // 数据格
  const stats = [
    { label: '最高纪录', value: String(summary.bestScore) },
    { label: '最高连击', value: `${summary.maxCombo}x` },
    { label: '切果数', value: String(summary.slicedCount) },
    { label: '弹飞炸弹', value: String(summary.deflectedCount) },
  ];
  const gridY = cardY + 320;
  const cellW = (w - 144 - 72) / 4;
  stats.forEach((s, i) => {
    const cx = 72 + 36 + i * cellW + cellW * 0.5;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe28a';
    ctx.font = '900 44px "PingFang SC", sans-serif';
    ctx.fillText(s.value, cx, gridY);
    ctx.fillStyle = '#d8c2a6';
    ctx.font = '600 22px "PingFang SC", sans-serif';
    ctx.fillText(s.label, cx, gridY + 42);
  });

  // 新解锁成就
  let cursorY = cardY + cardH + 40;
  if (summary.newlyUnlocked.length > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd166';
    ctx.font = '800 28px "PingFang SC", sans-serif';
    ctx.fillText('新解锁成就', 96, cursorY);
    cursorY += 28;
    const titles = summary.newlyUnlocked.map((a) => `${a.icon} ${a.title}`).join('   ');
    ctx.fillStyle = '#fff6e5';
    ctx.font = '700 26px "PingFang SC", sans-serif';
    ctx.fillText(ellipsize(ctx, titles, w - 192), 96, cursorY + 36);
    cursorY += 80;
  } else {
    cursorY += 24;
  }

  // 底部试玩链接 + 二维码
  const footerY = Math.min(cursorY + 20, h - 420);
  ctx.fillStyle = 'rgba(26, 13, 6, 0.82)';
  roundRectPath(ctx, 72, footerY, w - 144, 340, 28);
  ctx.fill();
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.45)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, 72, footerY, w - 144, 340, 28);
  ctx.stroke();

  const qrSize = 220;
  const qrX = w - 72 - 48 - qrSize;
  const qrY = footerY + (340 - qrSize) * 0.5;
  drawQrToCanvas(ctx, playUrl, qrX, qrY, qrSize);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffe28a';
  ctx.font = '800 32px "PingFang SC", sans-serif';
  ctx.fillText('扫码或点击链接 · 在线试玩', 110, footerY + 78);

  ctx.fillStyle = '#e7d2b5';
  ctx.font = '600 24px "PingFang SC", sans-serif';
  const lines = wrapText(ctx, playUrl, w - 144 - 96 - qrSize - 40);
  lines.slice(0, 3).forEach((line, i) => {
    ctx.fillText(line, 110, footerY + 130 + i * 34);
  });

  ctx.fillStyle = '#d8c2a6';
  ctx.font = '600 20px "PingFang SC", sans-serif';
  const privacyNote = includeCamera
    ? '本海报可能含摄像头实景同框（你已显式开启）'
    : '默认隐私保护：海报不含摄像头人脸';
  ctx.fillText(privacyNote, 110, footerY + 280);

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(231, 210, 181, 0.7)';
  ctx.font = '600 20px "PingFang SC", sans-serif';
  ctx.fillText(`Fruit Motion Dojo  v${appVersion}`, w * 0.5, h - 48);

  return canvas;
}

function drawHighlightFallback(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  kind: HighlightShot['kind'] | null,
): void {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, 'rgba(90, 40, 18, 0.9)');
  g.addColorStop(1, 'rgba(40, 18, 8, 0.95)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe28a';
  ctx.font = '900 48px "PingFang SC", sans-serif';
  const title =
    kind === 'pomegranate_10'
      ? '💥 石榴狂斩高光'
      : kind === 'cross_slash'
        ? '⚔️ 双刀合斩高光'
        : '🪵 道场木板战绩';
  ctx.fillText(title, x + w * 0.5, y + h * 0.5 + 16);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let current = '';
  for (const ch of chars) {
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** 触发浏览器下载 PNG */
export function downloadPosterPng(canvas: HTMLCanvasElement, filename: string): void {
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** 复制海报到剪贴板（PNG）；不支持时回退为下载 */
export async function copyPosterToClipboard(canvas: HTMLCanvasElement): Promise<'copied' | 'downloaded'> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('海报导出失败');

  const canClipboard =
    typeof navigator !== 'undefined' &&
    !!navigator.clipboard &&
    typeof ClipboardItem !== 'undefined' &&
    window.isSecureContext;

  if (canClipboard) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // fall through
    }
  }

  downloadPosterPng(canvas, `fruit-dojo-poster-${Date.now()}.png`);
  return 'downloaded';
}

/** 尽量调用系统分享；失败则回退下载 */
export async function sharePosterPng(
  canvas: HTMLCanvasElement,
  title: string,
): Promise<'shared' | 'downloaded'> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('海报导出失败');
  const file = new File([blob], `fruit-dojo-poster.png`, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text: title });
      return 'shared';
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'shared';
    }
  }

  downloadPosterPng(canvas, `fruit-dojo-poster-${Date.now()}.png`);
  return 'downloaded';
}

export function buildPosterFilename(summary: RunSummary): string {
  return `fruit-dojo-${summary.mode}-rank${summary.rank}-${summary.score}.png`;
}
