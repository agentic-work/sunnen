import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';

// Base URL: `wails dev` serves the UI with live Go bindings on :34115.
const baseURL = process.env.E2E_BASE_URL || 'http://localhost:34115';

// WebGL backend for MapLibre. Headless Chromium on macOS renders fine through
// ANGLE/Metal; E2E_GL=swiftshader forces the software rasteriser (CI / no GPU).
const gl = process.env.E2E_GL || (process.platform === 'darwin' ? 'metal' : 'swiftshader');
const glArgs = gl === 'swiftshader'
  ? ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader']
  : [`--use-angle=${gl}`];

// Browser: bundled Playwright Chromium by default; E2E_CHANNEL=chrome drives the
// system Google Chrome (fallback when the browser download is unavailable).
const channel = process.env.E2E_CHANNEL
  || (!fs.existsSync(`${process.env.HOME}/Library/Caches/ms-playwright`)
      && fs.existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined);

export default defineConfig({
  testDir: './tests',
  outputDir: './artifacts/test-results',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1, // one live backend + network geocoder: keep it serial and polite
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: './artifacts/report', open: 'never' }],
  ],
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        ...(channel ? { channel } : {}),
        launchOptions: {
          args: ['--ignore-gpu-blocklist', '--enable-webgl', '--enable-gpu-rasterization', ...glArgs],
        },
      },
    },
  ],
});
