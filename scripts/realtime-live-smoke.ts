import { spawnSync } from 'node:child_process';

/** Explicitly opt in to external network tests without changing the default test suite. */
const result = spawnSync(
  'node',
  ['node_modules/vitest/vitest.mjs', 'run', 'tests/integration/realtimePublicProviders.live.test.ts'],
  {
    cwd: process.cwd(),
    env: { ...process.env, TOMNI_REALTIME_LIVE: '1' },
    stdio: 'inherit',
    windowsHide: true,
  }
);
if (result.error) {
  console.error('Realtime live smoke could not start:', result.error.message);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
