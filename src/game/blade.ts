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
    return this.detectCrossBetweenTracks(['hand-0'], ['hand-1'], nowMs);
  }

  /**
   * 检测两组刀轨之间的交叉点（用于单人双刀合斩，或双人跨界合璧暴击）。
   */
  public detectCrossBetweenTracks(
    groupA: string[],
    groupB: string[],
    nowMs: number,
  ): { x: number; y: number; trackA?: string; trackB?: string } | null {
    for (const idA of groupA) {
      const tA = this.tracks.get(idA);
      if (!tA || nowMs - tA.lastUpdateMs > 125 || !tA.isActiveBlade) continue;
      const pA = tA.points.filter((p) => nowMs - p.time <= 135);
      if (pA.length < 2) continue;

      for (const idB of groupB) {
        const tB = this.tracks.get(idB);
        if (!tB || nowMs - tB.lastUpdateMs > 125 || !tB.isActiveBlade) continue;
        const pB = tB.points.filter((p) => nowMs - p.time <= 135);
        if (pB.length < 2) continue;

        for (let i = pA.length - 1; i >= 1; i--) {
          for (let j = pB.length - 1; j >= 1; j--) {
            const hit = segmentSegmentIntersection(
              pA[i - 1].x,
              pA[i - 1].y,
              pA[i].x,
              pA[i].y,
              pB[j - 1].x,
              pB[j - 1].y,
              pB[j].x,
              pB[j].y,
            );
            if (hit) return { ...hit, trackA: idA, trackB: idB };
          }
        }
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
