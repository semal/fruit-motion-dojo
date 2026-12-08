import { test, expect } from './support/fixtures';
import {
  endGame,
  getSnapshot,
  gotoGame,
  seedFruit,
  startGame,
  swipeHorizontal,
  waitForState,
} from './support/game';

test.describe('P0 · 鼠标挥砍计分', () => {
  test('挥砍命中水果得分并更新 HUD / 切果统计', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');

    await seedFruit(page, 'strawberry', 640, 400);
    await swipeHorizontal(page, 400);

    await page.waitForFunction(() => window.__fruitDojo?.getSnapshot().score === 2);
    await expect(page.locator('#score-value')).toHaveText('2');

    const snap = await getSnapshot(page);
    expect(snap.slicedCount).toBe(1);
    expect(snap.fruits).toHaveLength(0);
    expect(snap.state).toBe('playing');
  });

  test('三连击触发连击奖励（3 个西瓜 3 分 + 连击奖励 3 分）', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'arcade');

    await seedFruit(page, 'watermelon', 540, 400);
    await seedFruit(page, 'watermelon', 640, 400);
    await seedFruit(page, 'watermelon', 740, 400);
    await swipeHorizontal(page, 400);

    await page.waitForFunction(() => {
      const snap = window.__fruitDojo!.getSnapshot();
      return snap.score >= 3 && snap.fruits.length === 0;
    });
    // 连击在最后一次命中 205ms 后结算
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().maxCombo >= 3);

    const snap = await getSnapshot(page);
    expect(snap.score).toBe(6);
    expect(snap.slicedCount).toBe(3);
    expect(snap.maxCombo).toBe(3);
    await expect(page.locator('#score-value')).toHaveText('6');
  });

  test('单帧超大幅跳变触发防穿模重置，不会误切远处水果', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'zen');

    await seedFruit(page, 'watermelon', 640, 400);
    await page.mouse.move(80, 400);
    await page.mouse.down();
    await page.waitForTimeout(50);
    // 一次位移跨越 1120px > 屏幕宽度 48%，应被判定为跳变并清空刀光轨迹
    await page.mouse.move(1200, 400);
    await page.waitForTimeout(250);
    await page.mouse.up();

    const snap = await getSnapshot(page);
    expect(snap.score).toBe(0);
    expect(snap.slicedCount).toBe(0);
    expect(snap.fruits).toHaveLength(1);
  });
});

test.describe('P0 · 炸弹风险与握拳护盾', () => {
  test('经典模式切中炸弹立即结算，不扣命但结束对局', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');

    await seedFruit(page, 'bomb', 640, 400);
    await swipeHorizontal(page, 400);
    await waitForState(page, 'gameover');

    const snap = await getSnapshot(page);
    expect(snap.slicedCount).toBe(0);
    expect(snap.lives).toBe(3);
    expect(snap.profileTotalGames).toBe(1);
  });

  test('街机模式切中炸弹扣 5 分但不结束对局', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'arcade');
    await page.evaluate(() => window.__fruitDojo!.setScore(10));

    await seedFruit(page, 'bomb', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().fruits.length === 0);

    const snap = await getSnapshot(page);
    expect(snap.state).toBe('playing');
    expect(snap.score).toBe(5);
  });

  test('握拳护盾弹飞炸弹：+2 分、弹飞统计 +1、对局继续', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');

    await seedFruit(page, 'bomb', 640, 400);
    await page.evaluate(() => window.__fruitDojo!.shieldAt(640, 400));
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 2);

    const snap = await getSnapshot(page);
    expect(snap.state).toBe('playing');
    expect(snap.deflectedCount).toBe(1);
    expect(snap.fruits[0]?.deflected).toBe(true);
    await expect(page.locator('#score-value')).toHaveText('2');
  });
});

test.describe('P1 · 狂暴石榴连斩', () => {
  test('连续挥砍石榴叠加连斩，倒计时结束爆裂结算', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'zen');
    await seedFruit(page, 'pomegranate', 640, 317);

    const swipeCurrentPomegranate = async () => {
      const fruit = (await getSnapshot(page)).fruits.find((f) => f.kind === 'pomegranate');
      expect(fruit, '石榴应仍在场上').toBeTruthy();
      await swipeHorizontal(
        page,
        fruit!.y,
        Math.max(80, fruit!.x - 320),
        Math.min(1200, fruit!.x + 320),
        4,
      );
    };

    await swipeCurrentPomegranate();
    await page.waitForTimeout(120);
    await swipeCurrentPomegranate();
    await page.waitForTimeout(120);
    await swipeCurrentPomegranate();

    await page.waitForFunction(
      () => window.__fruitDojo!.getSnapshot().fruits.some((f) => (f.multiSliceHits ?? 0) >= 3),
    );
    let snap = await getSnapshot(page);
    const pomegranate = snap.fruits.find((f) => f.kind === 'pomegranate')!;
    expect(pomegranate.multiSliceActive).toBe(true);
    expect(pomegranate.multiSliceHits).toBeGreaterThanOrEqual(3);
    expect(snap.score).toBeGreaterThanOrEqual(6);

    // 1.65s 极慢动作结束后爆裂：额外按连斩数加分并计入切果数
    await page.waitForFunction(
      () => window.__fruitDojo!.getSnapshot().fruits.every((f) => f.kind !== 'pomegranate'),
      undefined,
      { timeout: 8_000 },
    );
    snap = await getSnapshot(page);
    expect(snap.slicedCount).toBe(1);
    expect(snap.score).toBeGreaterThanOrEqual(9);
  });
});

test.describe('P1 · 对局结束后的状态机', () => {
  test('结算后再次开始对局会重置分数 / 连击 / 统计', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');
    await seedFruit(page, 'watermelon', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 1);
    await endGame(page);

    await startGame(page, 'classic');
    const snap = await getSnapshot(page);
    expect(snap.score).toBe(0);
    expect(snap.slicedCount).toBe(0);
    expect(snap.maxCombo).toBe(0);
    expect(snap.lives).toBe(3);
    expect(snap.fruits).toHaveLength(0);
  });
});
