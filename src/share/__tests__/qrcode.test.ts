import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAY_URL } from '../playUrl';
import { encodeQrMatrix } from '../qrcode';

describe('encodeQrMatrix', () => {
  it('为公网试玩链接生成合法方阵（含定位图案）', () => {
    const matrix = encodeQrMatrix(PRODUCTION_PLAY_URL);
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix[0]?.length).toBe(matrix.length);

    // 左上 Finder 中心应为黑色
    expect(matrix[3]![3]).toBe(true);
    // 右上 / 左下 Finder 中心
    const n = matrix.length;
    expect(matrix[3]![n - 4]).toBe(true);
    expect(matrix[n - 4]![3]).toBe(true);
  });

  it('短文本可编码；过长文本抛错', () => {
    expect(() => encodeQrMatrix('https://example.com/')).not.toThrow();
    const tooLong = 'https://example.com/' + 'x'.repeat(80);
    expect(() => encodeQrMatrix(tooLong)).toThrow(/过长/);
  });
});
