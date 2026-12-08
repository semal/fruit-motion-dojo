import { test, expect } from './support/fixtures';
import { getSnapshot, gotoGame } from './support/game';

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
