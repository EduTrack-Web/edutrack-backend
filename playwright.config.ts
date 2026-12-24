import { defineConfig, devices } from '@playwright/test'

/**
 * E2E trên trình duyệt thật: frontend build thật → API thật → MongoDB cục bộ cô lập (xem e2e/stack.ts).
 * Không thử lại test thất bại, để kết quả phản ánh đúng lần chạy.
 */
export default defineConfig({
  testDir: 'e2e/specs',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  outputDir: 'reports/playwright/artifacts',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'reports/playwright/html', open: 'never' }],
    ['json', { outputFile: 'reports/playwright/results.json' }],
    ['junit', { outputFile: 'reports/playwright/junit.xml' }],
  ],
  use: {
    baseURL: 'http://localhost:5199',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  globalTeardown: './e2e/global-teardown.ts',
  webServer: {
    command: 'npx tsx e2e/stack.ts',
    url: 'http://127.0.0.1:5194/health',
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
