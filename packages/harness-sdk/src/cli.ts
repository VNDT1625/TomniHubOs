import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runHarnessDev, type HarnessDevOptions } from './index';

/** Explicitly developer-local: only run a scenario file whose executable code you trust. */
async function main(): Promise<void> {
  const [scenarioPath] = process.argv.slice(2);
  if (!scenarioPath) {
    console.error('Usage: bun run packages/harness-sdk/src/cli.ts <trusted-scenario.ts>');
    process.exitCode = 2;
    return;
  }
  const module = await import(pathToFileURL(path.resolve(scenarioPath)).href);
  const options = module.scenario as HarnessDevOptions | undefined;
  if (!options) throw new Error('HARNESS_SCENARIO_EXPORT_REQUIRED');
  const result = await runHarnessDev(options);
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'completed') process.exitCode = 1;
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
