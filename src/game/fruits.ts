import { FruitKind } from './types';

export interface FruitSpec {
  name: string;
  radius: number;
  juiceColor: string;
  rindColor: string;
  fleshColor: string;
  points: number;
  isSpecial?: boolean;
}

export const FRUIT_SPECS: Record<FruitKind, FruitSpec> = {
  watermelon: {
    name: '西瓜',
    radius: 52,
    juiceColor: '#ff3b5c',
    rindColor: '#1f6f3b',
    fleshColor: '#ff4365',
    points: 1,
  },
  orange: {
    name: '橙子',
    radius: 40,
    juiceColor: '#ff9500',
    rindColor: '#ff7b00',
    fleshColor: '#ffb703',
    points: 1,
  },
  apple: {
    name: '苹果',
    radius: 38,
    juiceColor: '#ffe8b6',
    rindColor: '#d92638',
    fleshColor: '#fff3d6',
    points: 1,
  },
  banana: {
    name: '香蕉',
    radius: 42,
    juiceColor: '#ffe066',
    rindColor: '#f5cb24',
    fleshColor: '#fff5c0',
    points: 1,
  },
  strawberry: {
    name: '草莓',
    radius: 33,
    juiceColor: '#ff2e55',
    rindColor: '#e01e37',
    fleshColor: '#ff6b81',
    points: 2,
  },
  pineapple: {
    name: '菠萝',
    radius: 47,
    juiceColor: '#ffd166',
    rindColor: '#d48c1c',
    fleshColor: '#ffe66d',
    points: 2,
  },
  kiwi: {
    name: '猕猴桃',
    radius: 36,
    juiceColor: '#80ed99',
    rindColor: '#7f5539',
    fleshColor: '#6bbf3b',
    points: 1,
  },
  frost_banana: {
    name: '冰霜香蕉',
    radius: 45,
    juiceColor: '#72efdd',
    rindColor: '#48cae4',
    fleshColor: '#caf0f8',
    points: 3,
    isSpecial: true,
  },
  golden_star: {
    name: '黄金杨桃',
    radius: 46,
    juiceColor: '#ffd60a',
    rindColor: '#ffb703',
    fleshColor: '#fff3b0',
    points: 3,
    isSpecial: true,
  },
  pomegranate: {
    name: '狂暴石榴',
    radius: 54,
    juiceColor: '#e01e37',
    rindColor: '#9b111e',
    fleshColor: '#ff4d6d',
    points: 2,
    isSpecial: true,
  },
  magnetic_pineapple: {
    name: '磁力菠萝',
    radius: 48,
    juiceColor: '#ffe066',
    rindColor: '#c77d0a',
    fleshColor: '#ffd60a',
    points: 3,
    isSpecial: true,
  },
  golden_peach: {
    name: '回血金桃',
    radius: 44,
    juiceColor: '#ffd6a5',
    rindColor: '#f4a261',
    fleshColor: '#ffe8c8',
    points: 3,
    isSpecial: true,
  },
  bomb: {
    name: '炸弹',
    radius: 42,
    juiceColor: '#ff595e',
    rindColor: '#1b1b1e',
    fleshColor: '#ff4d4f',
    points: 0,
  },
};

export const NORMAL_FRUITS: FruitKind[] = [
  'watermelon',
  'orange',
  'apple',
  'banana',
  'strawberry',
  'pineapple',
  'kiwi',
];

export function drawFruitArt(
  ctx: CanvasRenderingContext2D,
  kind: FruitKind,
  r: number,
  timeSec: number,
  showCrossSection = false,
): void {
  switch (kind) {
    case 'watermelon':
      drawWatermelon(ctx, r, showCrossSection);
      break;
    case 'orange':
      drawOrange(ctx, r, showCrossSection);
      break;
    case 'apple':
      drawApple(ctx, r, showCrossSection);
      break;
    case 'banana':
      drawBanana(ctx, r, false, timeSec);
      break;
    case 'frost_banana':
      drawBanana(ctx, r, true, timeSec);
      break;
    case 'strawberry':
      drawStrawberry(ctx, r);
      break;
    case 'pineapple':
      drawPineapple(ctx, r);
      break;
    case 'kiwi':
      drawKiwi(ctx, r, showCrossSection);
      break;
    case 'golden_star':
      drawGoldenStar(ctx, r, timeSec);
      break;
    case 'pomegranate':
      drawPomegranate(ctx, r, timeSec, showCrossSection);
      break;
    case 'magnetic_pineapple':
      drawMagneticPineapple(ctx, r, timeSec);
      break;
    case 'golden_peach':
      drawGoldenPeach(ctx, r, timeSec, showCrossSection);
      break;
    case 'bomb':
      drawBomb(ctx, r, timeSec);
      break;
  }
}

export function drawSlicedFruitHalf(
  ctx: CanvasRenderingContext2D,
  kind: FruitKind,
  r: number,
  sliceAngle: number,
  side: 1 | -1,
  timeSec: number,
): void {
  ctx.save();
  ctx.rotate(sliceAngle);
  ctx.beginPath();
  const clipSize = r * 2.6;
  if (side === 1) {
    ctx.rect(-clipSize, -clipSize, clipSize * 2, clipSize);
  } else {
    ctx.rect(-clipSize, 0, clipSize * 2, clipSize);
  }
  ctx.clip();

  ctx.rotate(-sliceAngle);
  drawFruitArt(ctx, kind, r, timeSec, true);

  ctx.rotate(sliceAngle);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.lineTo(r, 0);
  ctx.stroke();

  ctx.restore();
}

function drawWatermelon(ctx: CanvasRenderingContext2D, r: number, cut: boolean): void {
  const rindGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
  rindGrad.addColorStop(0, '#3da35d');
  rindGrad.addColorStop(1, '#14452f');
  ctx.fillStyle = rindGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  if (!cut) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = '#0e3322';
    ctx.lineWidth = r * 0.16;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * r * 0.38, -r * 1.1);
      ctx.quadraticCurveTo(i * r * 0.55, 0, i * r * 0.38, r * 1.1);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    ctx.fillStyle = '#d8f3dc';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.87, 0, Math.PI * 2);
    ctx.fill();

    const fleshGrad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 0.8);
    fleshGrad.addColorStop(0, '#ff6b81');
    fleshGrad.addColorStop(1, '#e62245');
    ctx.fillStyle = fleshGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.79, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#241618';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      const dist = r * (0.42 + (i % 2) * 0.14);
      ctx.save();
      ctx.translate(Math.cos(a) * dist, Math.sin(a) * dist);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.075, r * 0.04, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.3, -r * 0.35, r * 0.28, r * 0.14, -0.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawOrange(ctx: CanvasRenderingContext2D, r: number, cut: boolean): void {
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ffbe0b');
  grad.addColorStop(0.6, '#fb8500');
  grad.addColorStop(1, '#d95d00');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  if (cut) {
    ctx.fillStyle = '#fff3d6';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ff9f1c';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#fff3d6';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff8e7';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = '#386641';
    ctx.beginPath();
    ctx.arc(0, -r * 0.85, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.3, -r * 0.3, r * 0.24, r * 0.13, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawApple(ctx: CanvasRenderingContext2D, r: number, cut: boolean): void {
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ff4d5a');
  grad.addColorStop(0.7, '#d90429');
  grad.addColorStop(1, '#8d0801');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.82);
  ctx.bezierCurveTo(r * 0.85, -r * 1.1, r * 1.15, -r * 0.1, r * 0.65, r * 0.82);
  ctx.bezierCurveTo(r * 0.3, r * 1.08, 0, r * 0.88, 0, r * 0.82);
  ctx.bezierCurveTo(0, r * 0.88, -r * 0.3, r * 1.08, -r * 0.65, r * 0.82);
  ctx.bezierCurveTo(-r * 1.15, -r * 0.1, -r * 0.85, -r * 1.1, 0, -r * 0.82);
  ctx.fill();

  if (cut) {
    ctx.fillStyle = '#fff5d6';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4a2511';
    ctx.beginPath();
    ctx.ellipse(-r * 0.14, 0, r * 0.06, r * 0.11, -0.25, 0, Math.PI * 2);
    ctx.ellipse(r * 0.14, 0, r * 0.06, r * 0.11, 0.25, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = '#5c3a21';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.78);
    ctx.quadraticCurveTo(r * 0.08, -r * 1.12, r * 0.2, -r * 1.18);
    ctx.stroke();

    ctx.fillStyle = '#52b788';
    ctx.beginPath();
    ctx.ellipse(r * 0.3, -r * 0.96, r * 0.28, r * 0.13, -0.45, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.35, -r * 0.25, r * 0.18, r * 0.3, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBanana(ctx: CanvasRenderingContext2D, r: number, frost: boolean, timeSec: number): void {
  if (frost) {
    const pulse = 0.85 + Math.sin(timeSec * 7) * 0.15;
    const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.45 * pulse);
    halo.addColorStop(0, 'rgba(114, 239, 221, 0.45)');
    halo.addColorStop(1, 'rgba(72, 202, 228, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.45 * pulse, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.rotate(-0.3);
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  if (frost) {
    grad.addColorStop(0, '#e0fbfc');
    grad.addColorStop(0.5, '#72efdd');
    grad.addColorStop(1, '#0096c7');
  } else {
    grad.addColorStop(0, '#fff275');
    grad.addColorStop(0.55, '#ffd100');
    grad.addColorStop(1, '#d99b00');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-r * 0.95, -r * 0.35);
  ctx.quadraticCurveTo(0, r * 0.98, r * 0.98, -r * 0.25);
  ctx.quadraticCurveTo(r * 0.15, r * 0.22, -r * 0.95, -r * 0.35);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = frost ? '#caf0f8' : '#b57c00';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = frost ? '#023e8a' : '#583101';
  ctx.beginPath();
  ctx.arc(-r * 0.94, -r * 0.35, r * 0.09, 0, Math.PI * 2);
  ctx.arc(r * 0.96, -r * 0.24, r * 0.08, 0, Math.PI * 2);
  ctx.fill();

  if (frost) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = timeSec * 1.8 + (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.28, r * 0.12 + Math.sin(a) * r * 0.28);
      ctx.lineTo(-Math.cos(a) * r * 0.28, r * 0.12 - Math.sin(a) * r * 0.28);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawStrawberry(ctx: CanvasRenderingContext2D, r: number): void {
  const grad = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ff4d6d');
  grad.addColorStop(1, '#a4133c');
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(0, r);
  ctx.bezierCurveTo(r * 0.95, r * 0.35, r * 1.05, -r * 0.65, 0, -r * 0.78);
  ctx.bezierCurveTo(-r * 1.05, -r * 0.65, -r * 0.95, r * 0.35, 0, r);
  ctx.fill();

  ctx.fillStyle = '#ffe66d';
  const seeds = [
    [-0.35, -0.25], [0, -0.32], [0.35, -0.25],
    [-0.45, 0.08], [-0.15, 0.08], [0.15, 0.08], [0.45, 0.08],
    [-0.25, 0.42], [0.05, 0.45], [0.28, 0.38], [0, 0.7],
  ];
  for (const [sx, sy] of seeds) {
    ctx.beginPath();
    ctx.ellipse(sx * r, sy * r, r * 0.055, r * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#40916c';
  for (let i = -2; i <= 2; i++) {
    ctx.save();
    ctx.translate(0, -r * 0.76);
    ctx.rotate(i * 0.42);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.16, r * 0.14, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPineapple(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.fillStyle = '#2d6a4f';
  for (let i = -2; i <= 2; i++) {
    ctx.save();
    ctx.translate(0, -r * 0.72);
    ctx.rotate(i * 0.32);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.65);
    ctx.lineTo(r * 0.18, r * 0.1);
    ctx.lineTo(-r * 0.18, r * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.2, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ffd166');
  grad.addColorStop(0.7, '#e09f3e');
  grad.addColorStop(1, '#9e5a16');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.06, r * 0.78, r * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, r * 0.06, r * 0.78, r * 0.92, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(104, 52, 10, 0.48)';
  ctx.lineWidth = 2;
  for (let i = -4; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(i * r * 0.35 - r, -r);
    ctx.lineTo(i * r * 0.35 + r, r * 1.2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i * r * 0.35 + r, -r);
    ctx.lineTo(i * r * 0.35 - r, r * 1.2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawKiwi(ctx: CanvasRenderingContext2D, r: number, cut: boolean): void {
  const outer = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r);
  outer.addColorStop(0, '#a98467');
  outer.addColorStop(1, '#583101');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  const fleshR = cut ? r * 0.86 : r * 0.78;
  const fleshGrad = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, fleshR);
  fleshGrad.addColorStop(0, '#e9ff70');
  fleshGrad.addColorStop(0.35, '#80ed99');
  fleshGrad.addColorStop(1, '#38b000');
  ctx.fillStyle = fleshGrad;
  ctx.beginPath();
  ctx.arc(0, 0, fleshR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8ffe5';
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.22, r * 0.15, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#1b1b1e';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42, r * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawGoldenStar(ctx: CanvasRenderingContext2D, r: number, timeSec: number): void {
  const pulse = 0.9 + Math.sin(timeSec * 8) * 0.14;
  const halo = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.55 * pulse);
  halo.addColorStop(0, 'rgba(255, 224, 102, 0.65)');
  halo.addColorStop(1, 'rgba(255, 183, 3, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.55 * pulse, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.08, 0, 0, r);
  grad.addColorStop(0, '#fffdf0');
  grad.addColorStop(0.45, '#ffd60a');
  grad.addColorStop(1, '#e85d04');
  ctx.fillStyle = grad;

  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const rad = i % 2 === 0 ? r * 1.05 : r * 0.48;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#fff3b0';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
  ctx.fill();
}

function drawPomegranate(
  ctx: CanvasRenderingContext2D,
  r: number,
  timeSec: number,
  cut: boolean,
): void {
  const pulse = 0.9 + Math.sin(timeSec * 10) * 0.15;
  const halo = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.52 * pulse);
  halo.addColorStop(0, 'rgba(255, 59, 92, 0.58)');
  halo.addColorStop(1, 'rgba(180, 15, 45, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.52 * pulse, 0, Math.PI * 2);
  ctx.fill();

  // 顶部石榴皇冠花萼
  ctx.fillStyle = '#a4133c';
  ctx.beginPath();
  ctx.moveTo(-r * 0.3, -r * 0.86);
  ctx.lineTo(-r * 0.22, -r * 1.2);
  ctx.lineTo(-r * 0.08, -r * 0.98);
  ctx.lineTo(0, -r * 1.24);
  ctx.lineTo(r * 0.08, -r * 0.98);
  ctx.lineTo(r * 0.22, -r * 1.2);
  ctx.lineTo(r * 0.3, -r * 0.86);
  ctx.closePath();
  ctx.fill();

  // 饱满红宝石球体
  const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ff4d6d');
  grad.addColorStop(0.55, '#c9184a');
  grad.addColorStop(1, '#590d22');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  if (cut) {
    ctx.fillStyle = '#ffe5ec';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
    ctx.fill();

    // 璀璨红宝石石榴籽
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (i % 3) * 0.2;
      const dist = r * (0.22 + (i % 3) * 0.22);
      ctx.fillStyle = i % 2 === 0 ? '#d90429' : '#ff4d6d';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, r * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // 裂纹金红微光提示可疯狂连切
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.32, r * 0.24, r * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMagneticPineapple(ctx: CanvasRenderingContext2D, r: number, timeSec: number): void {
  const pulse = 0.9 + Math.sin(timeSec * 9) * 0.12;
  const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.55 * pulse);
  halo.addColorStop(0, 'rgba(255, 214, 10, 0.5)');
  halo.addColorStop(0.55, 'rgba(72, 202, 228, 0.28)');
  halo.addColorStop(1, 'rgba(72, 202, 228, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.55 * pulse, 0, Math.PI * 2);
  ctx.fill();

  // 磁力环
  ctx.strokeStyle = `rgba(72, 202, 228, ${0.55 + pulse * 0.35})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.18 * pulse, 0, Math.PI * 2);
  ctx.stroke();

  drawPineapple(ctx, r);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const a = timeSec * 2.4 + (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.55 + (i % 2) * 0.2), a, a + 0.7);
    ctx.stroke();
  }
}

function drawGoldenPeach(
  ctx: CanvasRenderingContext2D,
  r: number,
  timeSec: number,
  cut: boolean,
): void {
  const pulse = 0.88 + Math.sin(timeSec * 7) * 0.14;
  const halo = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.5 * pulse);
  halo.addColorStop(0, 'rgba(255, 214, 160, 0.55)');
  halo.addColorStop(1, 'rgba(244, 162, 97, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.5 * pulse, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#fff1d6');
  grad.addColorStop(0.45, '#ffb703');
  grad.addColorStop(1, '#e76f51');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.72);
  ctx.bezierCurveTo(r * 0.95, -r * 1.05, r * 1.15, r * 0.15, r * 0.55, r * 0.85);
  ctx.bezierCurveTo(r * 0.2, r * 1.08, -r * 0.2, r * 1.08, -r * 0.55, r * 0.85);
  ctx.bezierCurveTo(-r * 1.15, r * 0.15, -r * 0.95, -r * 1.05, 0, -r * 0.72);
  ctx.fill();

  // 桃心沟
  ctx.strokeStyle = 'rgba(180, 70, 40, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.55);
  ctx.quadraticCurveTo(r * 0.05, 0, 0, r * 0.7);
  ctx.stroke();

  if (cut) {
    ctx.fillStyle = '#fff8e7';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e09f3e';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.08, r * 0.12, r * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = '#40916c';
    ctx.beginPath();
    ctx.ellipse(r * 0.22, -r * 0.78, r * 0.28, r * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5c3a21';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.68);
    ctx.quadraticCurveTo(r * 0.08, -r * 1.05, r * 0.18, -r * 1.12);
    ctx.stroke();

    // 十字回血符
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.22);
    ctx.lineTo(0, r * 0.22);
    ctx.moveTo(-r * 0.22, 0);
    ctx.lineTo(r * 0.22, 0);
    ctx.stroke();
  }
}

function drawBomb(ctx: CanvasRenderingContext2D, r: number, timeSec: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(timeSec * 14);

  const warn = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 1.48);
  warn.addColorStop(0, `rgba(255, 45, 65, ${0.32 + pulse * 0.28})`);
  warn.addColorStop(1, 'rgba(255, 45, 65, 0)');
  ctx.fillStyle = warn;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.48, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#4a4e57');
  grad.addColorStop(0.45, '#1d1f24');
  grad.addColorStop(1, '#09090b');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = `rgba(255, 77, 79, ${0.55 + pulse * 0.45})`;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#3b3e47';
  ctx.fillRect(-r * 0.22, -r * 1.12, r * 0.44, r * 0.26);

  ctx.strokeStyle = '#d4a373';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.12);
  ctx.quadraticCurveTo(r * 0.35, -r * 1.5, r * 0.62, -r * 1.28);
  ctx.stroke();

  const sparkX = r * 0.62;
  const sparkY = -r * 1.28;
  const sparkR = r * (0.22 + pulse * 0.14);
  const sparkGrad = ctx.createRadialGradient(sparkX, sparkY, 0, sparkX, sparkY, sparkR);
  sparkGrad.addColorStop(0, '#ffffff');
  sparkGrad.addColorStop(0.4, '#ffbe0b');
  sparkGrad.addColorStop(1, 'rgba(255, 59, 48, 0)');
  ctx.fillStyle = sparkGrad;
  ctx.beginPath();
  ctx.arc(sparkX, sparkY, sparkR, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#ff3b4e';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const c = r * 0.34;
  ctx.beginPath();
  ctx.moveTo(-c, -c);
  ctx.lineTo(c, c);
  ctx.moveTo(c, -c);
  ctx.lineTo(-c, c);
  ctx.stroke();
}
