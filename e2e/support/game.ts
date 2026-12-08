import { expect, Page } from '@playwright/test';
import type { FruitKind, GameMode } from '../../src/game/types';
import type { TestSnapshot } from '../../src/game/testBridge';

export const APP_URL = '/?e2e=1';

/** 打开游戏并等待测试桥就绪 */
export async function gotoGame(page: Page): Promise<void> {
  await page.goto(APP_URL);
  await expect(page.locator('#game-canvas')).toBeVisible();
  await page.waitForFunction(() => window.__fruitDojo?.ready === true, undefined, {
    timeout: 20_000,
  });
}

export async function getSnapshot(page: Page): Promise<TestSnapshot> {
  return page.evaluate(() => window.__fruitDojo!.getSnapshot());
}

export async function waitForState(
  page: Page,
  state: TestSnapshot['state'],
  timeout = 15_000,
): Promise<void> {
  await page.waitForFunction(
    (expected) => window.__fruitDojo?.getSnapshot().state === expected,
    state,
    { timeout },
  );
}

export async function startGame(page: Page, mode: GameMode): Promise<void> {
  await page.evaluate((m) => window.__fruitDojo!.startGame(m), mode);
  await waitForState(page, 'playing');
}

export async function endGame(page: Page): Promise<void> {
  await page.evaluate(() => window.__fruitDojo!.endGame());
  await waitForState(page, 'gameover');
}

export async function returnToMenu(page: Page): Promise<void> {
  await page.evaluate(() => window.__fruitDojo!.returnToMenu());
  await waitForState(page, 'menu');
}

export async function seedFruit(
  page: Page,
  kind: FruitKind,
  x: number,
  y: number,
): Promise<number> {
  return page.evaluate(
    ({ fruitKind, px, py }) => window.__fruitDojo!.seedFruit(fruitKind, px, py),
    { fruitKind: kind, px: x, py: y },
  );
}

/** 点击主菜单/结算页上的 Canvas 水果目标，并等待进入指定状态 */
export async function clickMenuTarget(
  page: Page,
  id: TestSnapshot['menuTargets'][number]['id'],
  expectedState: TestSnapshot['state'] = 'playing',
): Promise<void> {
  const snap = await getSnapshot(page);
  const target = snap.menuTargets.find((t) => t.id === id);
  expect(target, `未找到菜单目标 ${id}`).toBeTruthy();
  await page.mouse.click(target!.x, target!.y);
  await waitForState(page, expectedState);
}

/** 等待下一帧，确保每次鼠标位移都被游戏主循环消费，避免坐标跳变触发防穿模重置 */
async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

/**
 * 鼠标横向挥砍：分步移动并逐帧等待。
 * 每一步位移 < 屏幕宽度的 48%（BladeManager 防穿模重置阈值），
 * 同时速度远高于鼠标 220px/s 出刀阈值。
 */
export async function swipeHorizontal(
  page: Page,
  y: number,
  fromX = 80,
  toX = 1200,
  steps = 6,
): Promise<void> {
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await nextFrame(page);
  for (let i = 1; i <= steps; i++) {
    const x = fromX + ((toX - fromX) * i) / steps;
    await page.mouse.move(x, y);
    await nextFrame(page);
  }
  await page.mouse.up();
}

/** 打开设置面板并断言可见 */
export async function openSettings(page: Page): Promise<void> {
  await page.locator('#btn-settings').click();
  await expect(page.locator('#settings-modal')).not.toHaveClass(/hidden/);
}

export async function closeModal(page: Page, id: string): Promise<void> {
  await page.locator(`#${id} [data-close="${id}"]`).last().click();
  await expect(page.locator(`#${id}`)).toHaveClass(/hidden/);
}

export async function readSettingsStorage(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('fruit_dojo_settings_v1');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
}

export async function readProfileStorage(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('fruit_dojo_profile_v1');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
}

/** 收集页面未捕获异常与 console.error，供用例结束统一断言 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  return errors;
}
