import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:26036',
    browserName: (process.env.BROWSER || 'chromium') as 'chromium' | 'firefox' | 'webkit',
    channel: process.env.CHANNEL || undefined,
    locale: 'ru-RU',
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
  },
})
