import { MODE_META } from '../config/gameConfig';
import { buildSymmetricSpawnXs } from './dualPlay';
import { FRUIT_SPECS, NORMAL_FRUITS } from './fruits';
import { FruitEntity, FruitKind, GameMode, PlayerSide } from './types';

export type RngFn = () => number;

const SPECIAL_KINDS: FruitKind[] = [
  'frost_banana',
  'golden_star',
  'pomegranate',
  'magnetic_pineapple',
  'golden_peach',
];

export class WaveSpawner {
  private nextId = 1;
  private waveCooldown = 0.8;
  private frenzyTick = 0;
  private elapsedSec = 0;
  private specialCooldown = 8;
  private rng: RngFn = Math.random;

  public reset(): void {
    this.waveCooldown = 0.7;
    this.frenzyTick = 0;
    this.elapsedSec = 0;
    this.specialCooldown = 7.5;
  }

  /** 注入确定性 PRNG；传 null/undefined 恢复 Math.random */
  public setRng(rng: RngFn | null): void {
    this.rng = rng ?? Math.random;
  }

  public getRng(): RngFn {
    return this.rng;
  }

  public getGravity(height: number): number {
    return Math.max(760, height * 1.15);
  }

  public update(
    dt: number,
    width: number,
    height: number,
    mode: GameMode,
    isFrenzy: boolean,
    hasActivePomegranate: boolean,
    nowMs: number,
  ): FruitEntity[] {
    this.elapsedSec += dt;
    this.specialCooldown -= dt;
    const spawned: FruitEntity[] = [];
    const rand = this.rng;

    if (hasActivePomegranate) {
      return spawned;
    }

    if (isFrenzy && mode !== 'duel_pk') {
      this.frenzyTick -= dt;
      if (this.frenzyTick <= 0) {
        this.frenzyTick = 0.22;
        const fromLeft = rand() < 0.5;
        spawned.push(this.createSideFountainFruit(width, height, fromLeft, nowMs));
      }
      return spawned;
    }

    this.waveCooldown -= dt;
    if (this.waveCooldown > 0) {
      return spawned;
    }

    if (mode === 'duel_pk') {
      spawned.push(...this.spawnDuelSymmetricWave(width, height, nowMs));
      const difficulty = Math.min(1, this.elapsedSec / 75);
      this.waveCooldown = Math.max(0.9, 1.55 - difficulty * 0.55) + rand() * 0.35;
      return spawned;
    }

    const modeMeta = MODE_META[mode];
    const difficulty = Math.min(1, this.elapsedSec / 75);
    const minCount = 1 + Math.floor(difficulty * 2);
    const maxCount = Math.min(6, 2 + Math.floor(difficulty * 4.5));
    const count = minCount + Math.floor(rand() * (maxCount - minCount + 1));

    const bombChance = !modeMeta.hasBombs
      ? 0
      : mode === 'classic' || mode === 'coop_guard' || mode === 'daily'
        ? 0.14 + difficulty * 0.14
        : 0.11 + difficulty * 0.1;
    let bombsInWave = 0;
    const maxBombs = difficulty > 0.5 ? 2 : 1;

    for (let i = 0; i < count; i++) {
      let kind: FruitKind;
      if (
        modeMeta.hasBombs &&
        bombsInWave < maxBombs &&
        this.elapsedSec > 3.5 &&
        rand() < bombChance
      ) {
        kind = 'bomb';
        bombsInWave++;
      } else if (this.specialCooldown <= 0 && rand() < 0.4) {
        kind = this.pickSpecial(mode, rand);
        this.specialCooldown = 13 + rand() * 8;
      } else {
        kind = NORMAL_FRUITS[Math.floor(rand() * NORMAL_FRUITS.length)];
      }

      spawned.push(this.createBottomLaunchEntity(kind, width, height, i, count, nowMs));
    }

    const baseInterval =
      mode === 'classic' || mode === 'coop_guard' || mode === 'daily' ? 1.92 : 1.5;
    this.waveCooldown = Math.max(0.85, baseInterval - difficulty * 0.7) + rand() * 0.42;
    return spawned;
  }

  /**
   * 双人 PK：左右半区抛射对称水果波次（同种、同高度、X 镜像）。
   */
  public spawnDuelSymmetricWave(
    width: number,
    height: number,
    nowMs: number,
    rng: () => number = this.rng,
  ): FruitEntity[] {
    const difficulty = Math.min(1, this.elapsedSec / 75);
    const pairCount = 1 + Math.floor(difficulty * 2) + (rng() < 0.35 ? 1 : 0);
    const count = Math.min(3, Math.max(1, pairCount));
    const pairs = buildSymmetricSpawnXs(width, count, rng);
    const spawned: FruitEntity[] = [];

    const bombChance = 0.1 + difficulty * 0.1;
    let bombsInWave = 0;

    for (let i = 0; i < pairs.length; i++) {
      let kind: FruitKind;
      if (bombsInWave < 1 && this.elapsedSec > 4 && rng() < bombChance) {
        kind = 'bomb';
        bombsInWave++;
      } else if (this.specialCooldown <= 0 && rng() < 0.32) {
        kind = this.pickSpecial('duel_pk', rng);
        this.specialCooldown = 14 + rng() * 8;
      } else {
        kind = NORMAL_FRUITS[Math.floor(rng() * NORMAL_FRUITS.length)];
      }

      const apexFrac = 0.14 + rng() * 0.25;
      const yJitter = rng() * 50;
      spawned.push(
        this.createSideLockedEntity(kind, pairs[i].p1X, width, height, 'p1', nowMs, apexFrac, yJitter),
      );
      spawned.push(
        this.createSideLockedEntity(kind, pairs[i].p2X, width, height, 'p2', nowMs, apexFrac, yJitter),
      );
    }

    return spawned;
  }

  private pickSpecial(mode: GameMode, rng: RngFn): FruitKind {
    // 回血金桃仅在有生命模式有意义；其他模式仍可出但会当作高分特色果
    const pool =
      mode === 'zen'
        ? SPECIAL_KINDS.filter((k) => k !== 'golden_peach')
        : SPECIAL_KINDS;
    const roll = rng();
    const idx = Math.min(pool.length - 1, Math.floor(roll * pool.length));
    return pool[idx];
  }

  private createSideLockedEntity(
    kind: FruitKind,
    x: number,
    width: number,
    height: number,
    side: PlayerSide,
    nowMs: number,
    apexFrac: number,
    yJitter: number,
  ): FruitEntity {
    const spec = FRUIT_SPECS[kind];
    const gravity = this.getGravity(height);
    const y = height + spec.radius + 10 + yJitter;
    const apexY = height * apexFrac;
    const riseDist = Math.max(220, y - apexY);
    const vy = -Math.sqrt(2 * gravity * riseDist);

    const half = width * 0.5;
    const laneCenter = side === 'p1' ? half * 0.5 : half * 1.5;
    const centerBias = (laneCenter - x) * 0.22;
    const vx = centerBias;
    const rand = this.rng;

    return {
      id: this.nextId++,
      kind,
      x,
      y,
      vx,
      vy,
      radius: spec.radius * Math.min(1.12, Math.max(0.82, Math.min(width, height) / 760)),
      rotation: rand() * Math.PI * 2,
      angularVelocity: (side === 'p1' ? -1 : 1) * (1.5 + rand() * 2.6),
      hasEnteredScreen: false,
      spawnTime: nowMs,
      side,
    };
  }

  private createBottomLaunchEntity(
    kind: FruitKind,
    width: number,
    height: number,
    index: number,
    total: number,
    nowMs: number,
  ): FruitEntity {
    const spec = FRUIT_SPECS[kind];
    const gravity = this.getGravity(height);
    const margin = Math.max(85, width * 0.13);
    const span = Math.max(120, width - margin * 2);
    const rand = this.rng;

    const slotFrac = total > 1 ? (index + 0.5) / total : rand();
    const jitter = (rand() - 0.5) * (span / Math.max(2, total)) * 0.72;
    const x = Math.max(margin, Math.min(width - margin, margin + slotFrac * span + jitter));
    const y = height + spec.radius + 10 + rand() * 50;

    const apexY = height * (0.14 + rand() * 0.25);
    const riseDist = Math.max(220, y - apexY);
    const vy = -Math.sqrt(2 * gravity * riseDist);

    const centerBias = (width * 0.5 - x) * (0.28 + rand() * 0.25);
    const vx = centerBias + (rand() - 0.5) * Math.min(180, width * 0.16);

    return {
      id: this.nextId++,
      kind,
      x,
      y,
      vx,
      vy,
      radius: spec.radius * Math.min(1.12, Math.max(0.82, Math.min(width, height) / 760)),
      rotation: rand() * Math.PI * 2,
      angularVelocity: (rand() < 0.5 ? -1 : 1) * (1.5 + rand() * 2.6),
      hasEnteredScreen: false,
      spawnTime: nowMs,
    };
  }

  private createSideFountainFruit(
    width: number,
    height: number,
    fromLeft: boolean,
    nowMs: number,
  ): FruitEntity {
    const rand = this.rng;
    const kind = NORMAL_FRUITS[Math.floor(rand() * NORMAL_FRUITS.length)];
    const spec = FRUIT_SPECS[kind];
    const gravity = this.getGravity(height);
    const x = fromLeft ? -spec.radius * 0.5 : width + spec.radius * 0.5;
    const y = height * (0.58 + rand() * 0.25);

    const apexY = height * (0.16 + rand() * 0.22);
    const vy = -Math.sqrt(2 * gravity * Math.max(180, y - apexY));
    const vx = (fromLeft ? 1 : -1) * (width * (0.34 + rand() * 0.22));

    return {
      id: this.nextId++,
      kind,
      x,
      y,
      vx,
      vy,
      radius: spec.radius * Math.min(1.12, Math.max(0.82, Math.min(width, height) / 760)),
      rotation: rand() * Math.PI * 2,
      angularVelocity: (fromLeft ? 1 : -1) * (2.5 + rand() * 2.5),
      hasEnteredScreen: false,
      spawnTime: nowMs,
    };
  }
}
