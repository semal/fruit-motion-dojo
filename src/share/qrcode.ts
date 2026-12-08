/**
 * 极简 QR Code（字节模式 / ECC Level M / 自动选 Version 1–10）编码器。
 * 无外部依赖，专供海报离线绘制短 URL。
 */

const ECC_CODEWORDS: Record<number, number> = {
  1: 10,
  2: 16,
  3: 26,
  4: 36,
  5: 48,
  6: 64,
  7: 72,
  8: 88,
  9: 110,
  10: 130,
};

/** Level M 数据容量（字节，不含 EC） */
const DATA_CAPACITY: Record<number, number> = {
  1: 14,
  2: 26,
  3: 42,
  4: 62,
  5: 84,
  6: 106,
  7: 122,
  8: 152,
  9: 180,
  10: 213,
};

const ALIGNMENT: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a]! + LOG[b]!]!;
}

function rsGenerator(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]!;
      next[j + 1] ^= gfMul(poly[j]!, EXP[i]!);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const res = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ res[0]!;
    res.shift();
    res.push(0);
    if (factor === 0) continue;
    for (let i = 0; i < ecLen; i++) {
      res[i] ^= gfMul(gen[i + 1]!, factor);
    }
  }
  return res;
}

function pushBits(bits: number[], value: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function chooseVersion(byteLen: number): number {
  // Version 1–4 Level M 均为单 EC 块；更高版本需交错分块，本实现刻意不上探
  for (let v = 1; v <= 4; v++) {
    if (byteLen + 3 <= DATA_CAPACITY[v]!) return v;
  }
  throw new Error('二维码内容过长，请缩短试玩链接');
}

function buildDataCodewords(text: string, version: number): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const capacity = DATA_CAPACITY[version]!;
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(bits, b, 8);

  const totalBits = capacity * 8;
  pushBits(bits, 0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] ?? 0);
    codewords.push(v);
  }
  const pads = [0xec, 0x11];
  let p = 0;
  while (codewords.length < capacity) {
    codewords.push(pads[p % 2]!);
    p++;
  }
  return codewords;
}

function moduleCount(version: number): number {
  return 17 + 4 * version;
}

function markRect(reserved: boolean[][], x: number, y: number, w: number, h: number, size: number): void {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (xx >= 0 && yy >= 0 && xx < size && yy < size) reserved[yy]![xx] = true;
    }
  }
}

function reserveAll(reserved: boolean[][], size: number, version: number): void {
  markRect(reserved, 0, 0, 9, 9, size);
  markRect(reserved, size - 8, 0, 8, 9, size);
  markRect(reserved, 0, size - 8, 9, 8, size);
  markRect(reserved, 6, 0, 1, size, size);
  markRect(reserved, 0, 6, size, 1, size);
  markRect(reserved, 0, 8, 9, 1, size);
  markRect(reserved, 8, 0, 1, 9, size);
  markRect(reserved, size - 8, 8, 8, 1, size);
  markRect(reserved, 8, size - 7, 1, 7, size);
  if (version >= 7) {
    markRect(reserved, size - 11, 0, 3, 6, size);
    markRect(reserved, 0, size - 11, 6, 3, size);
  }
  for (const oy of ALIGNMENT[version] ?? []) {
    for (const ox of ALIGNMENT[version] ?? []) {
      if (reserved[oy]?.[ox]) continue;
      markRect(reserved, ox - 2, oy - 2, 5, 5, size);
    }
  }
}

function drawFinder(mod: boolean[][], ox: number, oy: number, size: number): void {
  for (let y = -1; y <= 7; y++) {
    for (let x = -1; x <= 7; x++) {
      const xx = ox + x;
      const yy = oy + y;
      if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
      const outer = x >= 0 && x <= 6 && y >= 0 && y <= 6;
      const white = x >= 1 && x <= 5 && y >= 1 && y <= 5;
      const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
      mod[yy]![xx] = Boolean(outer && (!white || core));
    }
  }
}

function drawAlignments(mod: boolean[][], reserved: boolean[][], version: number): void {
  for (const oy of ALIGNMENT[version] ?? []) {
    for (const ox of ALIGNMENT[version] ?? []) {
      if (reserved[oy]?.[ox]) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          mod[oy + dy]![ox + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
        }
      }
    }
  }
}

function drawTiming(mod: boolean[][], reserved: boolean[][], size: number): void {
  for (let i = 0; i < size; i++) {
    if (!reserved[6]![i]) mod[6]![i] = i % 2 === 0;
    if (!reserved[i]![6]) mod[i]![6] = i % 2 === 0;
  }
}

function placeData(mod: boolean[][], reserved: boolean[][], data: number[]): void {
  const size = mod.length;
  let bitIdx = 0;
  const totalBits = data.length * 8;
  let upward = true;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x--;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (const dx of [0, -1]) {
        const xx = x + dx;
        if (reserved[y]![xx]) continue;
        const bit =
          bitIdx < totalBits ? ((data[bitIdx >> 3]! >>> (7 - (bitIdx & 7))) & 1) === 1 : false;
        mod[y]![xx] = bit;
        bitIdx++;
      }
    }
    upward = !upward;
  }
}

function maskFlip(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(mod: boolean[][], reserved: boolean[][], mask: number): boolean[][] {
  const size = mod.length;
  const out = mod.map((row) => row.slice());
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (reserved[y]![x]) continue;
      if (maskFlip(mask, x, y)) out[y]![x] = !out[y]![x];
    }
  }
  return out;
}

function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask; // ECC M = 00
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function placeFormat(mod: boolean[][], mask: number): void {
  const bits = formatBits(mask);
  const size = mod.length;
  const a: Array<[number, number]> = [];
  for (let i = 0; i <= 5; i++) a.push([8, i]);
  a.push([8, 7], [8, 8], [7, 8]);
  for (let i = 5; i >= 0; i--) a.push([i, 8]);

  const b: Array<[number, number]> = [];
  for (let i = size - 1; i >= size - 8; i--) b.push([i, 8]);
  for (let i = size - 7; i <= size - 1; i++) b.push([8, i]);

  for (let i = 0; i < 15; i++) {
    const bit = ((bits >>> (14 - i)) & 1) === 1;
    const [x1, y1] = a[i]!;
    const [x2, y2] = b[i]!;
    mod[y1]![x1] = bit;
    mod[y2]![x2] = bit;
  }
  mod[size - 8]![8] = true;
}

function penalty(mod: boolean[][]): number {
  const size = mod.length;
  let score = 0;
  for (let y = 0; y < size; y++) {
    let run = 1;
    for (let x = 1; x < size; x++) {
      if (mod[y]![x] === mod[y]![x - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let x = 0; x < size; x++) {
    let run = 1;
    for (let y = 1; y < size; y++) {
      if (mod[y]![x] === mod[y - 1]![x]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = mod[y]![x];
      if (v === mod[y]![x + 1] && v === mod[y + 1]![x] && v === mod[y + 1]![x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (mod[y]![x]) dark++;
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return score;
}

/** 生成二维码布尔矩阵（true = 黑模块） */
export function encodeQrMatrix(text: string): boolean[][] {
  const byteLen = new TextEncoder().encode(text).length;
  const version = chooseVersion(byteLen);
  const size = moduleCount(version);
  const dataCw = buildDataCodewords(text, version);
  const ecCw = rsEncode(dataCw, ECC_CODEWORDS[version]!);
  const all = dataCw.concat(ecCw);

  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  reserveAll(reserved, size, version);

  const base = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  drawFinder(base, 0, 0, size);
  drawFinder(base, size - 7, 0, size);
  drawFinder(base, 0, size - 7, size);
  drawAlignments(base, reserved, version);
  drawTiming(base, reserved, size);
  // 重新用 reserved 标记 finder/timing/align 已占用，避免数据覆盖
  const dataReserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  reserveAll(dataReserved, size, version);
  placeData(base, dataReserved, all);

  let best: boolean[][] | null = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const masked = applyMask(base, dataReserved, mask);
    placeFormat(masked, mask);
    const score = penalty(masked);
    if (score < bestScore) {
      bestScore = score;
      best = masked;
    }
  }
  return best!;
}

/** 将二维码绘制到 Canvas（含静区） */
export function drawQrToCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  dark = '#1a0d06',
  light = '#fff6e5',
): void {
  const matrix = encodeQrMatrix(text);
  const n = matrix.length;
  const quiet = 2;
  const total = n + quiet * 2;
  const cell = sizePx / total;

  ctx.fillStyle = light;
  ctx.fillRect(x, y, sizePx, sizePx);
  ctx.fillStyle = dark;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (!matrix[row]![col]) continue;
      ctx.fillRect(
        x + (col + quiet) * cell,
        y + (row + quiet) * cell,
        Math.ceil(cell + 0.2),
        Math.ceil(cell + 0.2),
      );
    }
  }
}
