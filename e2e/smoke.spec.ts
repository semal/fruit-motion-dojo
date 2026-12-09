import { test, expect } from './support/fixtures';
import { clickMenuTarget, endGame, getSnapshot, gotoGame } from './support/game';

test.describe('P0 · 启动与主菜单', () => {
  test('页面加载完成，进入主菜单且单人/双人模式入口齐全', async ({ page }) => {
    await gotoGame(page);

    await expect(page).toHaveTitle(/体感切水果/);
    await expect(page.locator('#game-canvas')).toBeVisible();
    await expect(page.locator('#score-value')).toHaveText('0');
    await expect(page.locator('#camera-banner')).not.toHaveClass(/hidden/);
    await expect(page.locator('#status-text')).toContainText('鼠标模式');

    const snap = await getSnapshot(page);
    expect(snap.state).toBe('menu');
    expect(snap.menuTargets.map((t) => t.id)).toEqual([
      'start_classic',
      'start_arcade',
      'start_zen',
      'start_daily',
      'start_duel_pk',
      'start_coop_guard',
    ]);
    for (const target of snap.menuTargets) {
      expect(target.x).toBeGreaterThan(0);
      expect(target.y).toBeGreaterThan(0);
      expect(target.sliced).toBe(false);
    }
  });

  test('先用鼠标玩：关闭引导横幅后横幅保持隐藏', async ({ page }) => {
    await gotoGame(page);
    await page.locator('#btn-dismiss-banner').click();
    await expect(page.locator('#camera-banner')).toHaveClass(/hidden/);
    await expect(page.locator('#status-text')).toContainText('鼠标模式');
  });
});

test.describe('P0 · 每日道场挑战入口', () => {
  test('每日挑战可从主菜单开局，HUD 为生命制且结算后可返回菜单', async ({ page }) => {
    await gotoGame(page);
    await clickMenuTarget(page, 'start_daily');

    await expect(page.locator('#mode-badge')).toHaveText('每日道场挑战');
    await expect(page.locator('#lives-display')).not.toHaveClass(/hidden/);
    await expect(page.locator('#timer-display')).toHaveClass(/hidden/);
    await expect(page.locator('#lives-display .life-mark.alive')).toHaveCount(3);

    let snap = await getSnapshot(page);
    expect(snap.state).toBe('playing');
    expect(snap.mode).toBe('daily');
    expect(snap.lives).toBe(3);

    await endGame(page);
    await clickMenuTarget(page, 'back_menu', 'menu');
    snap = await getSnapshot(page);
    expect(snap.menuTargets.map((t) => t.id)).toContain('start_daily');
  });
});
