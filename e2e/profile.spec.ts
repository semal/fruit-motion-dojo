import { test, expect } from './support/fixtures';
import {
  endGame,
  getSnapshot,
  gotoGame,
  readProfileStorage,
  seedFruit,
  startGame,
  swipeHorizontal,
} from './support/game';

test.describe('P0 · 战绩、成就与存档', () => {
  test('单局结算写入战绩、解锁「初入道场」并跨刷新保留', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');
    await seedFruit(page, 'strawberry', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 2);
    await endGame(page);

    // 结算实时成就飘窗
    await expect(page.locator('#toast-container .toast-item').first()).toContainText('初入道场');

    // 档案落盘
    expect(await readProfileStorage(page)).toMatchObject({
      bestScores: { classic: 2, arcade: 0, zen: 0, duel_pk: 0, coop_guard: 0 },
      totalGames: 1,
      totalSliced: 1,
      unlockedAchievements: ['first_blood'],
    });
    expect((await getSnapshot(page)).profileTotalGames).toBe(1);

    // 战绩弹窗渲染
    await page.locator('#btn-profile').click();
    await expect(page.locator('#profile-modal')).not.toHaveClass(/hidden/);
    await expect(page.locator('#ach-count')).toHaveText('1/8');
    await expect(page.locator('#ach-grid .ach-card.unlocked')).toHaveCount(1);
    await expect(page.locator('#ach-grid .ach-card.unlocked')).toContainText('初入道场');
    await expect(page.locator('#profile-stats')).toContainText('总对局数');

    // 刷新后战绩仍在，HUD 最高分同步
    await gotoGame(page);
    await expect(page.locator('#best-value')).toHaveText('2');
    await page.locator('#btn-profile').click();
    await expect(page.locator('#ach-count')).toHaveText('1/8');
    expect(await readProfileStorage(page)).toMatchObject({ totalGames: 1 });
  });

  test('同一成就不会重复解锁，累计战绩持续累加', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'classic');
    await seedFruit(page, 'watermelon', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 1);
    await endGame(page);
    await expect(page.locator('#toast-container .toast-item')).toHaveCount(1);

    // 等待飘窗自动消失后再开一局
    await expect(page.locator('#toast-container .toast-item')).toHaveCount(0, { timeout: 6_000 });

    await startGame(page, 'classic');
    await seedFruit(page, 'watermelon', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 1);
    await endGame(page);

    const profile = await readProfileStorage(page);
    expect(profile).toMatchObject({
      totalGames: 2,
      totalSliced: 2,
      unlockedAchievements: ['first_blood'],
    });
    // 第二次不再弹出重复成就
    await expect(page.locator('#toast-container .toast-item')).toHaveCount(0);
  });

  test('高分局解锁 80 分成就并更新最高分', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'arcade');
    await page.evaluate(() => window.__fruitDojo!.setScore(86));
    await endGame(page);

    expect(await readProfileStorage(page)).toMatchObject({
      bestScores: { classic: 0, arcade: 86, zen: 0, duel_pk: 0, coop_guard: 0 },
      totalGames: 1,
      unlockedAchievements: expect.arrayContaining(['first_blood', 'score_80']),
    });
    await page.locator('#btn-profile').click();
    await expect(page.locator('#ach-count')).toHaveText('2/8');
  });
});
