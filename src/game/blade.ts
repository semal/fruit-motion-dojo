import { BladePoint } from './types';

export interface ActiveSliceSegment {
  trackId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  speed: number;
  angle: number;
}

export interface BladeTrackState {
  id: string;
  points: BladePoint[];
  lastSpeed: number;
  isActiveBlade: boolean;
  lastUpdateMs: number;
}

const MAX_TRAIL_AGE_MS = 170;

/**
 * 管理多路刀光（左手、右手、鼠标），支持动态灵敏度阈值、线段-圆防穿模碰撞、双刀交叉检测
 */
export class BladeManager {
  private tracks = new Map<string, BladeTrackState>();
  private minSliceSpeedPxS = 310;

  public setMinSliceSpeed(pxPerSec: number): void {
    this.minSliceSpeedPxS = Math.max(120, pxPerSec);
  }

  public getTracks(): BladeTrackState[] {
    return Array.from(this.tracks.values());
  }

  public clearTrack(trackId: string): void {
    this.tracks.delete(trackId);
  }

  public clearAll(): void {
    this.tracks.clear();
  }

  public pushPoint(
    trackId: string,
    x: number,
    y: number,
    nowMs: number,
    screenWidth: number,
  ): ActiveSliceSegment | null {
    let track = this.tracks.get(trackId);
    if (!track) {
      track = {
        id: trackId,
        points: [],
        lastSpeed: 0,
        isActiveBlade: false,
        lastUpdateMs: nowMs,
      };
      this.tracks.set(trackId, track);
    }

    const prev = track.points[track.points.length - 1];
    track.lastUpdateMs = nowMs;

    if (!prev || nowMs - prev.time > 155) {
      track.points = [{ x, y, time: nowMs, speed: 0 }];
      track.lastSpeed = 0;
      track.isActiveBlade = false;
      return null;
    }

    const dx = x - prev.x;
    const dy = y - prev.y;
    const dist = Math.hypot(dx, dy);
    if (dist > screenWidth * 0.48) {
      track.points = [{ x, y, time: nowMs, speed: 0 }];
      track.lastSpeed = 0;
      track.isActiveBlade = false;
      return null;
    }

    const dtSec = Math.max(0.004, (nowMs - prev.time) / 1000);
    const instantSpeed = dist / dtSec;
    const smoothedSpeed = track.lastSpeed * 0.35 + instantSpeed * 0.65;
    track.lastSpeed = smoothedSpeed;

    const threshold = trackId === 'mouse' ? Math.min(220, this.minSliceSpeedPxS) : this.minSliceSpeedPxS;
    track.isActiveBlade = smoothedSpeed >= threshold && dist >= 3.5;

    if (dist >= 2) {
      track.points.push({ x, y, time: nowMs, speed: smoothedSpeed });
      if (track.points.length > 28) {
        track.points.shift();
      }
    }

    if (!track.isActiveBlade) {
      return null;
    }

    return {
      trackId,
      x1: prev.x,
      y1: prev.y,
      x2: x,
      y2: y,
      speed: smoothedSpeed,
      angle: Math.atan2(dy, dx),
    };
  }

  public prune(nowMs: number): void {
    for (const [id, track] of this.tracks.entries()) {
      track.points = track.points.filter((p) => nowMs - p.time <= MAX_TRAIL_AGE_MS);
      if (nowMs - track.lastUpdateMs > 280 && track.points.length === 0) {
        this.tracks.delete(id);
      }
    }
  }

  public detectDualCrossPoint(nowMs: number): { x: number; y: number } | null {
    const t0 = this.tracks.get('hand-0');
    const t1 = this.tracks.get('hand-1');
    if (!t0 || !t1) return null;
    if (nowMs - t0.lastUpdateMs > 125 || nowMs - t1.lastUpdateMs > 125) return null;
    if (!t0.isActiveBlade || !t1.isActiveBlade) return null;

    const p0 = t0.points.filter((p) => nowMs - p.time <= 135);
    const p1 = t1.points.filter((p) => nowMs - p.time <= 135);
    if (p0.length < 2 || p1.length < 2) return null;

    for (let i = p0.length - 1; i >= 1; i--) {
      for (let j = p1.length - 1; j >= 1; j--) {
        const hit = segmentSegmentIntersection(
          p0[i - 1].x,
          p0[i - 1].y,
          p0[i].x,
          p0[i].y,
          p1[j - 1].x,
          p1[j - 1].y,
          p1[j].x,
          p1[j].y,
        );
        if (hit) return hit;
      }
    }
    return null;
  }
}

export function segmentCircleIntersect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number,
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return Math.hypot(cx - x1, cy - y1) <= r;
  }
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  const distSq = (cx - closestX) ** 2 + (cy - closestY) ** 2;
  return distSq <= r * r;
}

export function segmentSegmentIntersection(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
): { x: number; y: number } | null {
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denom) < 1e-6) return null;

  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return {
      x: x1 + t * (x2 - x1),
      y: y1 + t * (y2 - y1),
    };
  }
  return null;
}
