import path from 'path';

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:8099',
    viewport: { width: 390, height: 844 },
  },
  webServer: {
    command: 'CI=1 EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_OWNER_V2_QA=1 EXPO_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co EXPO_PUBLIC_SUPABASE_ANON_KEY=placeholder-anon-key npx expo start --web --host localhost --port 8099',
    cwd: path.join(__dirname, '../..'),
    url: 'http://localhost:8099',
    timeout: 180_000,
    reuseExistingServer: true,
  },
});
