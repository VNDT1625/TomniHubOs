#!/usr/bin/env node
/**
 * One-command, idempotent background launcher for the existing Omni Gateway
 * and Tomny desktop (hidden in its system tray). No new Agent or MCP runtime.
 *
 * bun run omni:shadow [--no-desktop]    bun run omni:shadow status
 * bun run omni:shadow stop [--force]    # only Shadow-owned desktop launcher
 * Prefer the desktop tray's Quit (graceful). --force interrupts running Agent work.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, '.omni-sidecar');
const statePath = path.join(dir, 'omni-shadow.json');
const legacyGateway = path.join(dir, 'omni-mcp-sidecar.json');
const logDir = path.join(root, '.tomni', 'logs');

const read = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
};
const alive = (pid) => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const plan = (options = {}) => ({
  gateway: {
    command: process.execPath,
    args: [path.join(root, 'scripts', 'omni-mcp-sidecar.cjs'), 'rescue', '--external', '--tunnel'],
  },
  desktop: { command: options.bun || 'bun', args: ['run', 'dev'] },
});
/**
 * A saved PID is insufficient proof that a process still belongs to Shadow:
 * status/stop must never take ownership of a pre-existing Tomny desktop.
 */
const mayStopDesktop = (state, gatewayPid, isAlive = alive) =>
  state?.desktopOwned === true &&
  Number.isSafeInteger(state.desktopPid) &&
  state.desktopPid > 0 &&
  state.desktopPid !== process.pid &&
  state.desktopPid !== process.ppid &&
  state.desktopPid !== gatewayPid &&
  isAlive(state.desktopPid);

/**
 * Reject recycled PIDs. The Windows process creation time must match the time
 * Shadow recorded before launching its own Bun desktop process.
 */
const matchesLauncherStart = (state, inspect = spawnSync) => {
  if (!Number.isFinite(state?.desktopLaunchedAt) || state.desktopLaunchedAt <= 0) return false;
  const pid = state.desktopPid;
  const command = `$p = Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'; if ($p) { $p.CreationDate.ToUniversalTime().ToString('o') }`;
  const response = inspect('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (response.error || response.status !== 0) return false;
  const startedAt = Date.parse((response.stdout || '').trim());
  return (
    Number.isFinite(startedAt) &&
    startedAt >= state.desktopLaunchedAt - 5_000 &&
    startedAt <= state.desktopLaunchedAt + 90_000
  );
};

/** Never stop the Gateway or another user-launched Tomny process. */
const stopDesktop = (state, gatewayPid, args, isAlive = alive, terminate = spawnSync, inspect = spawnSync) => {
  if (!mayStopDesktop(state, gatewayPid, isAlive)) {
    console.error(
      '[Omni Shadow] Desktop is not verified as Shadow-owned. Use the Tomny tray Quit menu or Task Manager.'
    );
    return false;
  }
  if (!args.includes('--force')) {
    console.log('[Omni Shadow] Prefer tray → Quit for a graceful shutdown.');
    console.log('[Omni Shadow] To forcibly stop only the Shadow-owned desktop launcher and its children:');
    console.log('  bun run omni:shadow stop --force');
    console.log('[Omni Shadow] Warning: this may interrupt Agent tasks. Gateway is not affected.');
    return false;
  }
  if (process.platform !== 'win32') {
    console.error('[Omni Shadow] Forced tree shutdown is currently supported only on Windows.');
    return false;
  }
  if (!matchesLauncherStart(state, inspect)) {
    console.error('[Omni Shadow] Desktop PID identity could not be verified; refusing to terminate it.');
    return false;
  }
  const targetPid = state.desktopPid;
  const result = terminate('taskkill', ['/PID', String(targetPid), '/T', '/F'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (result.error || result.status !== 0) {
    console.error(
      '[Omni Shadow] Unable to stop tracked desktop launcher:',
      result.error?.message || result.stderr?.trim() || 'taskkill failed'
    );
    return false;
  }
  console.log('[Omni Shadow] Stopped tracked desktop launcher and its children. Gateway continues separately.');
  return true;
};

const launch = (config, filename, environment = {}) => {
  const log = fs.openSync(path.join(logDir, filename), 'a', 0o600);
  try {
    const child = spawn(config.command, config.args, {
      cwd: root,
      env: { ...process.env, OMNI_REPO_PATH: root, ...environment },
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
    });
    // A synchronous spawn error is surfaced on the returned ChildProcess.
    child.on('error', (error) => console.error('[Omni Shadow] launch failed:', error.message));
    child.unref();
    return child.pid;
  } finally {
    fs.closeSync(log);
  }
};
const main = () => {
  const args = process.argv.slice(2);
  const statusMode = args.includes('status') || args.includes('--status');
  const stopMode = args.includes('stop') || args.includes('--stop');
  const noDesktop = args.includes('--no-desktop');
  if (args.includes('--dry-run')) {
    const commands = plan();
    console.log(
      '[Omni Shadow] Gateway:',
      path.relative(root, commands.gateway.args[0]),
      commands.gateway.args.slice(1).join(' ')
    );
    console.log(
      '[Omni Shadow] Desktop:',
      commands.desktop.command,
      commands.desktop.args.join(' '),
      'TOMNY_START_IN_TRAY=1'
    );
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  const prior = read(statePath);
  const gatewayState = read(legacyGateway);
  const desktopSnapshot = read(path.join(dir, 'omni-active-activity.json'));
  const existingDesktop =
    alive(desktopSnapshot.pid) &&
    Number.isFinite(desktopSnapshot.updatedAt) &&
    Date.now() - desktopSnapshot.updatedAt < 30_000;
  if (stopMode) {
    if (stopDesktop(prior, gatewayState.pid || prior.gatewayPid, args)) {
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          ...prior,
          desktopPid: null,
          desktopOwned: false,
        }) + '\n',
        { mode: 0o600 }
      );
    } else {
      process.exitCode = 1;
    }
    return;
  }
  if (statusMode) {
    console.log('OMNI SHADOW  /  LOCAL BACKGROUND STATUS');
    console.log('Gateway:', alive(gatewayState.pid) || alive(prior.gatewayPid) ? 'running' : 'not detected');
    console.log(
      'Desktop:',
      existingDesktop
        ? 'running (Active snapshot fresh)'
        : alive(prior.desktopPid)
          ? 'launcher running, waiting for app snapshot'
          : 'not detected'
    );
    console.log('Active monitor:', path.join(dir, 'omni-active-activity.json'));
    return;
  }
  const commands = plan();
  const gatewayPid = alive(gatewayState.pid)
    ? gatewayState.pid
    : alive(prior.gatewayPid)
      ? prior.gatewayPid
      : launch(commands.gateway, 'omni-shadow-gateway.log', { OMNI_SHADOW: '1' });
  // Never launch a second dev server when the user already has Tomny open.
  const attachLauncher = noDesktop || existingDesktop || alive(prior.desktopPid);
  const desktopLaunchedAt = attachLauncher ? prior.desktopLaunchedAt : Date.now();
  const desktopPid = attachLauncher
    ? prior.desktopPid
    : launch(commands.desktop, 'omni-shadow-desktop.log', { TOMNY_START_IN_TRAY: '1' });
  // Legacy launchers were not ownership-tracked and must never be taken over.
  const desktopOwned = Boolean(
    desktopPid && (attachLauncher ? prior.desktopOwned === true && alive(desktopPid) : true)
  );
  fs.writeFileSync(
    statePath,
    JSON.stringify({
      version: 2,
      startedAt: Date.now(),
      gatewayPid,
      desktopPid,
      desktopOwned,
      desktopLaunchedAt,
    }) + '\n',
    { mode: 0o600 }
  );
  console.log('[Omni Shadow] Gateway:', gatewayPid ? 'started/attached' : 'launch failed');
  console.log(
    '[Omni Shadow] Desktop:',
    noDesktop
      ? 'skipped (--no-desktop)'
      : existingDesktop
        ? 'already running; use its Close to Tray toggle and X to hide it'
        : desktopPid
          ? 'launched in tray / launcher already running'
          : 'launch failed'
  );
  console.log('[Omni Shadow] Monitor: bun run omni:monitor');
  console.log('[Omni Shadow] Status:  bun run omni:shadow status');
  console.log(
    '[Omni Shadow] Quit from system tray; fallback: bun run omni:shadow stop --force (tracked Shadow launcher only).'
  );
  console.log('[Omni Shadow] Logs: .tomni/logs/omni-shadow-{gateway,desktop}.log');
  if (!gatewayPid || (!noDesktop && !desktopPid && !existingDesktop)) process.exitCode = 1;
};

module.exports = { plan, alive, mayStopDesktop, matchesLauncherStart, stopDesktop };
if (require.main === module) main();
