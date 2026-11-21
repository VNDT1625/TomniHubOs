// Child-process fixture for mainThreadWatchdog.test.ts. It starts the watchdog and then blocks its own main thread:
// "busy" spins in a JavaScript loop (the inspector can pause it), "atomics" sleeps in Atomics.wait (a synchronous block
// that cannot be paused). The test reads the report file while this process is still blocked.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [, , modulePath, reportFile, mode] = process.argv;
const { setWatchdogBreadcrumb, startMainThreadWatchdog } = await import(pathToFileURL(modulePath).href);

const handle = startMainThreadWatchdog({
  isPackaged: false,
  env: { TOMNY_WATCHDOG: '1' },
  reportFile,
  warn: (message) => process.stderr.write(`${message}\n`),
});
setWatchdogBreadcrumb(`fixture:${mode}`);

const BLOCK_MS = 6_000;

function busyWait() {
  const end = Date.now() + BLOCK_MS;
  while (Date.now() < end) {
    // Spin: a synchronous JavaScript block of the main thread.
  }
}

function syncSleep() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, BLOCK_MS);
}

setTimeout(() => {
  if (mode === 'native') {
    // A native wait: the main thread is inside C++ (spawnSync) and runs no JavaScript, so a pause cannot be delivered.
    spawnSync(process.execPath, ['-e', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000)']);
  } else if (mode === 'atomics') syncSleep();
  else busyWait();
  handle.stop();
  process.exit(0);
}, 500);
