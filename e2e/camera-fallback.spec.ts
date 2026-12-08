import { test, expect } from './support/fixtures';
import {
  clickMenuTarget,
  getSnapshot,
  gotoGame,
  seedFruit,
  swipeHorizontal,
} from './support/game';

test.describe('P0 · 摄像头异常降级（鼠标兜底可玩）', () => {
  test('权限被拒绝：提示清晰、无未捕获异常、鼠标仍可得分', async ({ page }) => {
    await page.addInitScript(
      ({ name, msg }: { name: string; msg: string }) => {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: () => Promise.reject(new DOMException(msg, name)),
          },
        });
      },
      { name: 'NotAllowedError', msg: 'Permission denied' },
    );

    await gotoGame(page);
    await page.locator('#btn-enable-camera').click();

    await expect(page.locator('#status-text')).toContainText('摄像头权限被拒绝，已保持鼠标模式');
    await expect(page.locator('#camera-btn-label')).toHaveText('重试体感');
    await expect(page.locator('#status-dot')).toHaveClass(/error/);

    // 降级后鼠标流程完整可玩
    await page.locator('#btn-dismiss-banner').click();
    await clickMenuTarget(page, 'start_classic');
    await seedFruit(page, 'strawberry', 640, 400);
    await swipeHorizontal(page, 400);
    await page.waitForFunction(() => window.__fruitDojo!.getSnapshot().score === 2);
    expect((await getSnapshot(page)).state).toBe('playing');
  });

  test('浏览器不支持 mediaDevices：给予兼容性提示且不崩溃', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: undefined,
      });
    });

    await gotoGame(page);
    await page.locator('#btn-enable-camera').click();

    await expect(page.locator('#status-text')).toContainText('当前浏览器不支持摄像头');
    await expect(page.locator('#camera-btn-label')).toHaveText('重试体感');
    expect((await getSnapshot(page)).state).toBe('menu');
  });

  test('无可用摄像头（NotFoundError）：通用错误兜底并保持鼠标模式', async ({ page }) => {
    await page.addInitScript(
      ({ name, msg }: { name: string; msg: string }) => {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: () => Promise.reject(new DOMException(msg, name)),
          },
        });
      },
      { name: 'NotFoundError', msg: 'Requested device not found' },
    );

    await gotoGame(page);
    await page.locator('#btn-enable-camera').click();

    await expect(page.locator('#status-text')).toContainText('体感启动失败（可继续鼠标畅玩）');
    await expect(page.locator('#status-text')).toContainText('Requested device not found');
    await expect(page.locator('#camera-btn-label')).toHaveText('重试体感');
  });
});
