// Compatibility entry point: run synthetic tests only; never read live deployment values.
// Use verify-deploy-manifests.mjs directly for approved environment/manifest validation.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const result = spawnSync(process.execPath, [fileURLToPath(new URL('./verify-deploy-manifests.mjs', import.meta.url)), '--self-test'], { stdio: 'inherit' });
process.exitCode = result.status ?? 1;
