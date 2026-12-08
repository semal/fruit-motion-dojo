import { test, expect } from './support/fixtures';
import {
  getSnapshot,
  gotoGame,
  openSettings,
  readSettingsStorage,
} from './support/game';

test.describe('P0 · 设置项与本地持久化', () => {
  test('刀光皮肤 / 灵敏度 / 映射 / 画质 / 诊断面板切换后刷新仍保留', async ({ page }) => {
    await gotoGame(page);
    await openSettings(page);

    await page.locator('#seg-sensitivity button[data-val="high"]').click();
    await page.locator('#seg-mapping button[data-val="ergonomic"]').click();
    await page.locator('#seg-quality button[data-val="hd"]').click();
    await page.locator('#seg-skin button[data-val="thunder"]').click();
    await page.locator('#chk-skeleton').check();
    await page.locator('#chk-diagnostics').check();
    await page.locator('#volume-slider').evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = '42';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await expect(page.locator('#seg-skin button[data-val="thunder"]')).toHaveClass(/selected/);
    await expect(page.locator('#seg-sensitivity button[data-val="high"]')).toHaveClass(/selected/);
    await expect(page.locator('#volume-label')).toHaveText('42%');
    await expect(page.locator('#diagnostics-panel')).not.toHaveClass(/hidden/);

    const stored = await readSettingsStorage(page);
    expect(stored).toMatchObject({
      bladeSkin: 'thunder',
      sensitivity: 'high',
      mappingMode: 'ergonomic',
      quality: 'hd',
      showSkeleton: true,
      showDiagnostics: true,
      volume: 0.42,
      muted: false,
    });

    // 刷新后设置应从 localStorage 恢复
    await gotoGame(page);
    const snap = await getSnapshot(page);
    expect(snap.settings).toMatchObject({
      bladeSkin: 'thunder',
      sensitivity: 'high',
      mappingMode: 'ergonomic',
      quality: 'hd',
      showSkeleton: true,
      showDiagnostics: true,
      volume: 0.42,
    });
    await expect(page.locator('#diagnostics-panel')).not.toHaveClass(/hidden/);

    await openSettings(page);
    for (const [seg, val] of [
      ['#seg-sensitivity', 'high'],
      ['#seg-mapping', 'ergonomic'],
      ['#seg-quality', 'hd'],
      ['#seg-skin', 'thunder'],
    ] as const) {
      await expect(page.locator(`${seg} button[data-val="${val}"]`)).toHaveClass(/selected/);
    }
    await expect(page.locator('#chk-skeleton')).toBeChecked();
    await expect(page.locator('#chk-diagnostics')).toBeChecked();
    await expect(page.locator('#volume-label')).toHaveText('42%');
  });

  test('画面融合模式循环切换并持久化', async ({ page }) => {
    await gotoGame(page);
    await expect(page.locator('#bg-mode-label')).toHaveText('木板混合');

    await page.locator('#btn-bg-mode').click();
    await expect(page.locator('#bg-mode-label')).toHaveText('纯经典木板');
    expect(await readSettingsStorage(page)).toMatchObject({ bgMode: 'wood' });

    await page.locator('#btn-bg-mode').click();
    await expect(page.locator('#bg-mode-label')).toHaveText('清晰实景');
    expect(await readSettingsStorage(page)).toMatchObject({ bgMode: 'camera' });

    await page.locator('#btn-bg-mode').click();
    await expect(page.locator('#bg-mode-label')).toHaveText('木板混合');

    await page.locator('#btn-bg-mode').click();
    await gotoGame(page);
    await expect(page.locator('#bg-mode-label')).toHaveText('纯经典木板');
  });

  test('静音开关持久化，且音量归零自动静音', async ({ page }) => {
    await gotoGame(page);
    await openSettings(page);

    await page.locator('#btn-mute-toggle').click();
    await expect(page.locator('#btn-mute-toggle')).toHaveText('🔇 静音');
    await expect(page.locator('#volume-label')).toHaveText('已静音');
    expect(await readSettingsStorage(page)).toMatchObject({ muted: true });

    await page.locator('#volume-slider').evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = '0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await readSettingsStorage(page)).toMatchObject({ volume: 0, muted: true });

    await gotoGame(page);
    await expect(page.locator('#volume-label')).toHaveText('已静音');
    await expect(page.locator('#btn-mute-toggle')).toHaveText('🔇 静音');
  });

  test('设置存档损坏时回退默认值且不产生未捕获报错', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('fruit_dojo_settings_v1', '{broken json');
    });
    await gotoGame(page);

    const snap = await getSnapshot(page);
    expect(snap.settings).toMatchObject({
      bladeSkin: 'steel',
      sensitivity: 'medium',
      mappingMode: 'exact',
      quality: 'balanced',
      showDiagnostics: false,
    });

    await openSettings(page);
    await expect(page.locator('#seg-skin button[data-val="steel"]')).toHaveClass(/selected/);
    await expect(page.locator('#chk-diagnostics')).not.toBeChecked();
  });
});
