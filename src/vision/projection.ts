import { HandGestureMode, MappingMode, NormalizedPoint } from '../game/types';

export interface CoverRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * 计算与 Canvas object-fit: cover 完全一致的视频绘制矩形，
 * 让摄像头实景画面与手部追踪坐标实现像素级对齐（修复 4:3 视频在 16:9 屏幕上的纵向偏移）。
 */
export function computeVideoCoverRect(
  videoWidth: number,
  videoHeight: number,
  viewWidth: number,
  viewHeight: number,
): CoverRect {
  if (videoWidth <= 0 || videoHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { dx: 0, dy: 0, dw: viewWidth, dh: viewHeight };
  }
  const scale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const dw = videoWidth * scale;
  const dh = videoHeight * scale;
  const dx = (viewWidth - dw) * 0.5;
  const dy = (viewHeight - dh) * 0.5;
  return { dx, dy, dw, dh };
}

/**
 * 将 MediaPipe 归一化关键点 (0..1，未镜像) 映射为视口像素坐标（已镜像）。
 * - exact 模式：与 cover 后的摄像头画面像素级贴合
 * - ergonomic 模式：以画面中心向外适度放大 1.22 倍，小幅度挥手即可触及四角
 */
export function mapVideoPointToViewport(
  lmX: number,
  lmY: number,
  videoWidth: number,
  videoHeight: number,
  viewWidth: number,
  viewHeight: number,
  mappingMode: MappingMode,
): NormalizedPoint {
  const { dx, dy, dw, dh } = computeVideoCoverRect(videoWidth, videoHeight, viewWidth, viewHeight);
  // 水平镜像：原图右侧对应屏幕左侧
  let px = dx + (1 - lmX) * dw;
  let py = dy + lmY * dh;

  if (mappingMode === 'ergonomic') {
    const cx = viewWidth * 0.5;
    const cy = viewHeight * 0.5;
    const boost = 1.24;
    px = cx + (px - cx) * boost;
    py = cy + (py - cy) * boost;
  }

  return {
    x: Math.min(viewWidth, Math.max(0, px)),
    y: Math.min(viewHeight, Math.max(0, py)),
  };
}

export interface LandmarkLike {
  x: number;
  y: number;
  z?: number;
}

export interface HandPoseAnalysis {
  gesture: HandGestureMode;
  anchorX: number; // raw normalized landmark X (unmirrored)
  anchorY: number; // raw normalized landmark Y
  palmCenterX: number;
  palmCenterY: number;
  palmScale: number;
  curledFingers: number;
}

/**
 * 逐指弯曲度 + 距离无关比例判定握拳 vs 刀刃手势（带迟滞防抖）
 * 比单点质心比值更抗倾斜角度与远近变化，支持手刀/食指/五指自然挥砍。
 */
export function analyzeHandPose(
  lms: LandmarkLike[],
  prevGesture: HandGestureMode,
): HandPoseAnalysis {
  const wrist = lms[0];
  const midMcp = lms[9];
  const palmCenterX = (wrist.x + midMcp.x) * 0.5;
  const palmCenterY = (wrist.y + midMcp.y) * 0.5;
  const palmScale = Math.max(0.025, Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y));

  // 检查四根主手指（食指、中指、无名指、小指）：指尖到腕部距离 vs 近端指节(PIP)到腕部距离
  const fingers: Array<[number, number, number]> = [
    [5, 6, 8], // index: MCP, PIP, TIP
    [9, 10, 12], // middle
    [13, 14, 16], // ring
    [17, 18, 20], // pinky
  ];

  let curledFingers = 0;
  let avgTipToPalm = 0;

  for (const [mcpIdx, pipIdx, tipIdx] of fingers) {
    const mcp = lms[mcpIdx];
    const pip = lms[pipIdx];
    const tip = lms[tipIdx];

    const tipToWrist = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
    const pipToWrist = Math.hypot(pip.x - wrist.x, pip.y - wrist.y);
    const tipToMcp = Math.hypot(tip.x - mcp.x, tip.y - mcp.y);
    const tipToPalm = Math.hypot(tip.x - palmCenterX, tip.y - palmCenterY);
    avgTipToPalm += tipToPalm;

    // 弯曲条件：指尖比 PIP 更靠近手腕，或者指尖紧贴掌根
    if (tipToWrist < pipToWrist * 1.06 || tipToMcp < palmScale * 0.62) {
      curledFingers++;
    }
  }

  const tipRatio = avgTipToPalm / (fingers.length * palmScale);

  // 迟滞状态机：避免握拳边缘抖动
  let gesture: HandGestureMode = prevGesture;
  if (prevGesture === 'blade') {
    if (curledFingers >= 4 || (curledFingers >= 3 && tipRatio < 1.15)) {
      gesture = 'fist';
    }
  } else {
    if (curledFingers <= 1 || (curledFingers <= 2 && tipRatio > 1.32)) {
      gesture = 'blade';
    }
  }

  // 锚点选择：
  // - 握拳护盾：取掌心中心 (#9 与 #0 中点偏掌心)
  // - 刀刃模式：取食指指尖 (#8) 78% + 食指远节 (#7) 22% 加权，大幅压低高速挥动时的指尖抖动
  const anchorX = gesture === 'fist' ? midMcp.x : lms[8].x * 0.78 + lms[7].x * 0.22;
  const anchorY = gesture === 'fist' ? midMcp.y : lms[8].y * 0.78 + lms[7].y * 0.22;

  return {
    gesture,
    anchorX,
    anchorY,
    palmCenterX,
    palmCenterY,
    palmScale,
    curledFingers,
  };
}
