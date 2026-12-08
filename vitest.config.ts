import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 单元测试只扫描 src；Playwright E2E 用例由 `npm run test:e2e` 单独运行
    include: ['src/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
