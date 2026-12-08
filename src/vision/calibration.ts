import { ActiveSliceSegment, segmentCircleIntersect } from '../game/blade';
import { CalibrationSnapshot, TrackedHand, VisionDiagnostics } from '../game/types';

export const FIST_HOLD_TARGET_MS = 500;
const SLASH_ADVANCE_DELAY_MS = 320;
const ENV_GREEN_DURATION_MS = 950;
const ENV_WARN_DURATION_MS = 1500;

export interface CalibrationStepEvent {
  slashPassed?: { x: number; y: number; angle: number; speed: number };
  fistPassed?: { x: number; y: number };
  finished?: boolean;
}

/**
 * 3 秒交互式手势校准引导状态机：
 * ① 挥手划过测试靶验证出刀速度
 * ② 握拳 0.5 秒点亮护盾验证弹反手势
 * ③ 自动给出站位与光线绿灯（全程支持一键跳过）
 */
export class CalibrationGuide {
  private active = false;
  private stage: CalibrationSnapshot['stage'] = 'idle';
  private targetX = 640;
  private targetY = 360;
  private targetRadius = 60;

  private slashVerified = false;
  private slashSpeedPxS = 0;
  private slashAdvanceRemainingMs = 0;
  private slowHintTimerMs = 0;

  private fistHoldMs = 0;
  private fistVerified = false;

  private envElapsedMs = 0;
  private lightLevel: CalibrationSnapshot['lightCheck'] = 'green';
  private distanceLevel: CalibrationSnapshot['distanceCheck'] = 'green';
  private lightHint = '光线充足';
  private distanceHint = '站位适中';

  public isActive(): boolean {
    return this.active;
  }

  public start(viewWidth: number, viewHeight: number): void {
    this.active = true;
    this.stage = 'slash';
    this.updateViewport(viewWidth, viewHeight);
    this.slashVerified = false;
    this.slashSpeedPxS = 0;
    this.slashAdvanceRemainingMs = 0;
    this.slowHintTimerMs = 0;
    this.fistHoldMs = 0;
    this.fistVerified = false;
    this.envElapsedMs = 0;
    this.lightLevel = 'green';
    this.distanceLevel = 'green';
    this.lightHint = '检测中...';
    this.distanceHint = '检测中...';
  }

  public updateViewport(viewWidth: number, viewHeight: number): void {
    this.targetX = viewWidth * 0.5;
    this.targetY = Math.max(240, viewHeight * 0.52);
    this.targetRadius = Math.min(68, Math.max(48, Math.min(viewWidth, viewHeight) * 0.085));
  }

  public skip(): void {
    this.active = false;
    this.stage = 'skipped';
  }

  public finishNow(): void {
    if (!this.active) return;
    this.active = false;
    this.stage = 'done';
  }

  public update(
    dtMs: number,
    hands: TrackedHand[],
    activeSegments: ActiveSliceSegment[],
    diagnostics: VisionDiagnostics,
  ): CalibrationStepEvent {
    const events: CalibrationStepEvent = {};
    if (!this.active) return events;

    const safeDt = Math.max(0, Math.min(100, dtMs));
    this.evaluateEnvironment(diagnostics);

    if (this.stage === 'slash') {
      if (this.slowHintTimerMs > 0) {
        this.slowHintTimerMs = Math.max(0, this.slowHintTimerMs - safeDt);
      }

      if (this.slashVerified) {
        this.slashAdvanceRemainingMs -= safeDt;
        if (this.slashAdvanceRemainingMs <= 0) {
          this.stage = 'fist';
        }
        return events;
      }

      for (const seg of activeSegments) {
        if (
          segmentCircleIntersect(
            seg.x1,
            seg.y1,
            seg.x2,
            seg.y2,
            this.targetX,
            this.targetY,
            this.targetRadius + 14,
          )
        ) {
          this.slashVerified = true;
          this.slashSpeedPxS = Math.round(seg.speed);
          this.slashAdvanceRemainingMs = SLASH_ADVANCE_DELAY_MS;
          events.slashPassed = {
            x: this.targetX,
            y: this.targetY,
            angle: seg.angle,
            speed: seg.speed,
          };
          return events;
        }
      }

      // 如果手停在测试靶附近但挥速不足，给出轻量加速提示
      for (const hand of hands) {
        if (
          hand.gesture === 'blade' &&
          Math.hypot(hand.x - this.targetX, hand.y - this.targetY) <= this.targetRadius + 18
        ) {
          this.slowHintTimerMs = 450;
          break;
        }
      }
      return events;
    }

    if (this.stage === 'fist') {
      const fistHand = hands.find((h) => h.gesture === 'fist');
      if (fistHand) {
        this.fistHoldMs = Math.min(FIST_HOLD_TARGET_MS, this.fistHoldMs + safeDt);
        if (this.fistHoldMs >= FIST_HOLD_TARGET_MS) {
          this.fistVerified = true;
          this.stage = 'environment';
          this.envElapsedMs = 0;
          events.fistPassed = { x: fistHand.x, y: fistHand.y };
        }
      } else {
        // 轻微回退而不是直接清零，减少手势临界抖动带来的挫败感
        this.fistHoldMs = Math.max(0, this.fistHoldMs - safeDt * 0.65);
      }
      return events;
    }

    if (this.stage === 'environment') {
      this.envElapsedMs += safeDt;
      const bothGreen = this.lightLevel === 'green' && this.distanceLevel === 'green';
      const requiredMs = bothGreen ? ENV_GREEN_DURATION_MS : ENV_WARN_DURATION_MS;
      if (this.envElapsedMs >= requiredMs) {
        this.active = false;
        this.stage = 'done';
        events.finished = true;
      }
      return events;
    }

    return events;
  }

  private evaluateEnvironment(d: VisionDiagnostics): void {
    if (d.lightingStatus === 'good' || d.lightingStatus === 'unknown') {
      this.lightLevel = 'green';
      this.lightHint = d.lightingStatus === 'good' ? '光线绿灯（充足）' : '光线绿灯（正常）';
    } else if (d.lightingStatus === 'dim') {
      this.lightLevel = 'warn';
      this.lightHint = '光线略暗（可用，建议补光）';
    } else if (d.lightingStatus === 'dark') {
      this.lightLevel = 'warn';
      this.lightHint = '环境偏暗（建议打开灯光）';
    } else {
      this.lightLevel = 'warn';
      this.lightHint = '逆光过曝（建议避开强光源）';
    }

    if (d.distanceStatus === 'ok') {
      this.distanceLevel = 'green';
      this.distanceHint = '站位绿灯（最佳距离）';
    } else if (d.distanceStatus === 'too_far') {
      this.distanceLevel = 'warn';
      this.distanceHint = '偏远（建议靠近至 0.6~1.4m）';
    } else if (d.distanceStatus === 'too_close') {
      this.distanceLevel = 'warn';
      this.distanceHint = '偏近（建议后退半步）';
    } else {
      this.distanceLevel = 'warn';
      this.distanceHint = '请保持手部在镜头画面内';
    }
  }

  public getSnapshot(): CalibrationSnapshot {
    const stepIndex =
      this.stage === 'slash' ? 1 : this.stage === 'fist' ? 2 : this.stage === 'environment' ? 3 : 0;

    let headline = '';
    let subtext = '';

    if (this.stage === 'slash') {
      headline = this.slashVerified ? '✅ 出刀速度验证通过！' : '① 挥手划过中间测试靶';
      subtext = this.slashVerified
        ? `挥刀峰值 ${this.slashSpeedPxS} px/s · 即将进入护盾验证`
        : this.slowHintTimerMs > 0
          ? '再快一点挥动即可触发刀光斩断测试靶！'
          : '张开手掌或伸出食指快速划过中央西瓜靶';
    } else if (this.stage === 'fist') {
      headline = '② 握紧拳头保持 0.5 秒点亮护盾';
      subtext = '对局中握拳即可激活金色护盾，安全弹飞炸弹并 +2 分';
    } else if (this.stage === 'environment') {
      const bothGreen = this.lightLevel === 'green' && this.distanceLevel === 'green';
      headline = bothGreen ? '③ 站位与光线双绿灯 · 准备开切！' : '③ 环境体检完成 · 即将进入道场';
      subtext = bothGreen ? '识别状态极佳，即将自动进入道场' : '可按下方建议微调光线或距离，随时开玩';
    }

    return {
      active: this.active,
      stage: this.stage,
      stepIndex,
      targetX: this.targetX,
      targetY: this.targetY,
      targetRadius: this.targetRadius,
      slashVerified: this.slashVerified,
      slashSpeedPxS: this.slashSpeedPxS,
      fistProgress: Math.min(1, this.fistHoldMs / FIST_HOLD_TARGET_MS),
      fistVerified: this.fistVerified,
      lightCheck: this.lightLevel,
      distanceCheck: this.distanceLevel,
      lightHint: this.lightHint,
      distanceHint: this.distanceHint,
      headline,
      subtext,
    };
  }
}
