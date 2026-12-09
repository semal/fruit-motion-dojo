import { test, expect } from './support/fixtures';
import {
  clickMenuTarget,
  endGame,
  getSnapshot,
  gotoGame,
  seedFruit,
  startGame,
  swipeHorizontal,
  waitForState,
} from './support/game';

test.describe('P0 · 三模式开局与 HUD', () => {
  test('经典 / 街机 / 禅意模式可从主菜单开局，HUD 与模式参数一致', async ({ page }) => {
    await gotoGame(page);

    // 经典模式：3 条命、无倒计时
    await clickMenuTarget(page, 'start_classic');
    await expect(page.locator('#mode-badge')).toHaveText('经典模式');
    await expect(page.locator('#mode-badge')).not.toHaveClass(/hidden/);
    await expect(page.locator('#lives-display')).not.toHaveClass(/hidden/);
    await expect(page.locator('#timer-display')).toHaveClass(/hidden/);
    await expect(page.locator('#lives-display .life-mark.alive')).toHaveCount(3);
    await expect(page.locator('#btn-pause')).toBeVisible();

    let snap = await getSnapshot(page);
    expect(snap.state).toBe('playing');
    expect(snap.mode).toBe('classic');
    expect(snap.lives).toBe(3);

    await endGame(page);
    await clickMenuTarget(page, 'back_menu', 'menu');

    // 60 秒街机：倒计时、无生命值
    await clickMenuTarget(page, 'start_arcade');
    await expect(page.locator('#mode-badge')).toHaveText('60秒街机');
    await expect(page.locator('#lives-display')).toHaveClass(/hidden/);
    await expect(page.locator('#timer-display')).not.toHaveClass(/hidden/);
    snap = await getSnapshot(page);
    expect(snap.mode).toBe('arcade');
    expect(snap.timeLeft).toBeGreaterThan(55);
    expect(snap.timeLeft).toBeLessThanOrEqual(60);

    await endGame(page);
    await clickMenuTarget(page, 'back_menu', 'menu');

    // 90 秒禅意：倒计时、无生命值
    await clickMenuTarget(page, 'start_zen');
    await expect(page.locator('#mode-badge')).toHaveText('90秒禅意');
    await expect(page.locator('#timer-display')).not.toHaveClass(/hidden/);
    snap = await getSnapshot(page);
    expect(snap.mode).toBe('zen');
    expect(snap.timeLeft).toBeGreaterThan(85);
    expect(snap.timeLeft).toBeLessThanOrEqual(90);

    // 三局均完成结算并写入档案
    await endGame(page);
    expect((await getSnapshot(page)).profileTotalGames).toBe(3);
  });

  test('结算页「再来一局」与「切换模式」闭环可用', async ({ page }) => {
    await gotoGame(page);
    await clickMenuTarget(page, 'start_classic');

    // 切一颗草莓得 2 分后结算
    await seedFruit(page, 'strawberry', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo?.getSnapshot().score === 2);
    await endGame(page);
    await expect(page.locator('#score-value')).toHaveText('2');

    let snap = await getSnapshot(page);
    expect(snap.menuTargets.map((t) => t.id)).toEqual(['restart', 'back_menu']);

    // 再来一局：同模式、分数归零、生命恢复
    await clickMenuTarget(page, 'restart');
    snap = await getSnapshot(page);
    expect(snap.state).toBe('playing');
    expect(snap.mode).toBe('classic');
    expect(snap.score).toBe(0);
    expect(snap.lives).toBe(3);
    await expect(page.locator('#score-value')).toHaveText('0');

    // 返回主菜单
    await endGame(page);
    await clickMenuTarget(page, 'back_menu', 'menu');
    snap = await getSnapshot(page);
    expect(snap.menuTargets.map((t) => t.id)).toEqual([
      'start_classic',
      'start_arcade',
      'start_zen',
      'start_daily',
      'start_duel_pk',
      'start_coop_guard',
    ]);
  });
});

test.describe('P0 · 暂停与自动暂停', () => {
  test('空格 / Esc / 暂停按钮均可暂停与继续，菜单态快捷键不生效', async ({ page }) => {
    await gotoGame(page);
    await clickMenuTarget(page, 'start_classic');

    // 空格暂停 -> 继续
    await page.keyboard.press('Space');
    await waitForState(page, 'paused');
    await expect(page.locator('#btn-pause')).toHaveText('▶️');
    await page.keyboard.press('Space');
    await waitForState(page, 'playing');

    // Esc 暂停 -> 继续
    await page.keyboard.press('Escape');
    await waitForState(page, 'paused');
    await page.keyboard.press('Escape');
    await waitForState(page, 'playing');

    // 右上角按钮暂停 -> 继续
    await page.locator('#btn-pause').click();
    await waitForState(page, 'paused');
    await expect(page.locator('#btn-pause')).toHaveText('▶️');
    await page.locator('#btn-pause').click();
    await waitForState(page, 'playing');

    // 主菜单按空格不改变状态
    await endGame(page);
    await clickMenuTarget(page, 'back_menu', 'menu');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    expect((await getSnapshot(page)).state).toBe('menu');
  });

  test('对局中打开设置/战绩/技巧弹窗自动暂停，Esc 关闭弹窗不会误恢复', async ({ page }) => {
    await gotoGame(page);
    await clickMenuTarget(page, 'start_classic');

    for (const [trigger, modal] of [
      ['#btn-settings', 'settings-modal'],
      ['#btn-profile', 'profile-modal'],
      ['#btn-help', 'help-modal'],
    ] as const) {
      await page.locator(trigger).click();
      await waitForState(page, 'paused');
      await expect(page.locator(`#${modal}`)).not.toHaveClass(/hidden/);

      // Esc 仅关闭弹窗，保持暂停（避免弹窗关闭后突然恢复导致漏切）
      await page.keyboard.press('Escape');
      await expect(page.locator(`#${modal}`)).toHaveClass(/hidden/);
      expect((await getSnapshot(page)).state).toBe('paused');
    }

    await page.keyboard.press('Space');
    await waitForState(page, 'playing');
  });

  test('浏览器切换标签页自动暂停，且暂停期间倒计时不推进', async ({ page }) => {
    await gotoGame(page);
    await clickMenuTarget(page, 'start_arcade');

    const before = (await getSnapshot(page)).timeLeft;
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitForState(page, 'paused');

    await page.waitForTimeout(500);
    const paused1 = (await getSnapshot(page)).timeLeft;
    await page.waitForTimeout(500);
    const paused2 = (await getSnapshot(page)).timeLeft;
    expect(paused1).toBe(paused2);
    expect(paused1).toBeLessThanOrEqual(before);

    // 恢复可见后仍保持暂停，需用户显式继续
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    });
    expect((await getSnapshot(page)).state).toBe('paused');
    await page.keyboard.press('Space');
    await waitForState(page, 'playing');
  });

  test('街机模式倒计时归零自动进入结算', async ({ page }) => {
    await gotoGame(page);
    await startGame(page, 'arcade');
    await page.evaluate(() => window.__fruitDojo!.setTimeLeft(0.15));
    await waitForState(page, 'gameover', 5_000);
    expect((await getSnapshot(page)).timeLeft).toBe(0);
  });
});
