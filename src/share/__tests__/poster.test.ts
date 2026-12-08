import { afterEach, describe, expect, it, vi } from 'vitest';
import { RunSummary } from '../../game/types';
import {
  POSTER_HEIGHT,
  POSTER_WIDTH,
  buildPosterFilename,
  pickHighlight,
  renderScorePoster,
} from '../poster';

function summary(patch: Partial<RunSummary> = {}): RunSummary {
  return {
    mode: 'classic',
    score: 88,
    bestScore: 88,
    isNewBest: true,
    rank: 'S',
    slicedCount: 40,
    maxCombo: 7,
    deflectedCount: 2,
    crossSlashCount: 1,
    newlyUnlocked: [{ id: 'first_blood', title: '初入道场', desc: '完成首局', icon: '🥋' }],
    highlights: [],
    ...patch,
  };
}

describe('pickHighlight 隐私过滤', () => {
  const camShot = {
    kind: 'cross_slash' as const,
    dataUrl: 'data:image/png;base64,aa',
    includeCamera: true,
    width: 100,
    height: 100,
    capturedAt: 1,
  };
  const woodShot = {
    kind: 'pomegranate_10' as const,
    dataUrl: 'data:image/png;base64,bb',
    includeCamera: false,
    width: 100,
    height: 100,
    capturedAt: 2,
  };

  it('默认隐私模式过滤含摄像头的高光', () => {
    const s = summary({ highlights: [camShot, woodShot] });
    expect(pickHighlight(s, false)?.kind).toBe('pomegranate_10');
    expect(pickHighlight(s, false)?.includeCamera).toBe(false);
  });

  it('开启实景同框后可选摄像头高光', () => {
    const s = summary({ highlights: [camShot] });
    expect(pickHighlight(s, true)?.includeCamera).toBe(true);
  });

  it('无高光时返回 null', () => {
    expect(pickHighlight(summary(), false)).toBeNull();
  });
});

describe('renderScorePoster', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('输出 1080×1920 海报且排版绘制不抛错', async () => {
    const calls: string[] = [];
    const ctx: Record<string, unknown> = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      shadowColor: '',
      shadowBlur: 0,
      fillRect: () => calls.push('fillRect'),
      stroke: () => calls.push('stroke'),
      fill: () => calls.push('fill'),
      beginPath: () => undefined,
      closePath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      arcTo: () => undefined,
      arc: () => undefined,
      fillText: (t: string) => calls.push(`text:${t.slice(0, 12)}`),
      measureText: (t: string) => ({ width: String(t).length * 12 }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      save: () => undefined,
      restore: () => undefined,
      clip: () => undefined,
      translate: () => undefined,
      rotate: () => undefined,
      drawImage: () => calls.push('drawImage'),
    };

    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
    };

    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'canvas') return canvas;
        throw new Error(`unexpected element ${tag}`);
      },
    });

    // Image constructor used by highlight loader — 无高光时不会走到
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 0;
        naturalHeight = 0;
        decode = async () => undefined;
      },
    );

    const result = await renderScorePoster({
      summary: summary(),
      playUrl: 'https://semal.github.io/fruit-motion-dojo/',
      includeCamera: false,
      appVersion: '1.1.0',
    });

    expect(result).toBe(canvas);
    expect(canvas.width).toBe(POSTER_WIDTH);
    expect(canvas.height).toBe(POSTER_HEIGHT);
    expect(calls.some((c) => c.startsWith('text:'))).toBe(true);
    expect(calls).toContain('fillRect');
  });

  it('文件名包含模式、评级与得分', () => {
    expect(buildPosterFilename(summary({ mode: 'arcade', rank: 'A', score: 66 }))).toBe(
      'fruit-dojo-arcade-rankA-66.png',
    );
  });
});
