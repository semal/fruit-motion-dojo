import { test as base, expect } from '@playwright/test';
import { collectPageErrors } from './game';

/**
 * 全局夹具：任何用例出现未捕获异常或 console.error 都视为失败。
 * 对应验收标准「零未捕获 console error」。
 */
export const test = base.extend<{ consoleGuard: void }>({
  consoleGuard: [
    async ({ page }, use) => {
      const errors = collectPageErrors(page);
      await use();
      expect(errors, '页面出现未捕获异常 / console.error').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
