import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createNodeDataRootFs,
  platformOf,
  resolveDataFolder,
  validateDataFolderChoice,
  type DataRootPorts,
} from '@process/connectors/blender/policy/dataRoots';
import { buildDenyZones, resolveDenyZones } from '@process/connectors/blender/policy/denyZones';
import { checkPath, type PathGateConfig } from '@process/connectors/blender/policy/pathGate';
import { createFsResolver } from '@process/connectors/blender/policy/pathResolver';
import { createBlenderDataRootPorts } from '@process/connectors/blender/settings/dataFolderPorts';

/**
 * The same gate on the real disk. On Windows this is the "junction out of the root is refused" proof the design asks
 * for: a directory junction needs no privilege and is resolved by the operating system, exactly like in production.
 */
const WINDOWS = process.platform === 'win32';
const platform = platformOf(process.platform);

let temp = '';
let ports: DataRootPorts;
let dataRoot = '';
let outside = '';

const link = (target: string, at: string): boolean => {
  try {
    fs.symlinkSync(target, at, 'junction');
    return true;
  } catch {
    return false;
  }
};

beforeAll(async () => {
  temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tomni-blender-gate-')));
  const home = path.join(temp, 'home');
  const documents = path.join(home, 'Documents');
  const userData = path.join(temp, 'userData');
  outside = path.join(temp, 'outside');
  for (const dir of [documents, userData, outside]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(outside, 'ref.png'), 'png');
  const resolver = createFsResolver(platform);
  const zones = await resolveDenyZones(
    buildDenyZones({ os: process.platform, env: process.env, homeDir: home, userData }),
    resolver
  );
  ports = {
    os: process.platform,
    documentsDir: () => documents,
    homeDir: home,
    userData,
    zones,
    resolver,
    fs: createNodeDataRootFs(),
  };
  const resolved = await resolveDataFolder(undefined, ports);
  dataRoot = resolved?.status.path ?? '';
});

afterAll(() => {
  if (temp !== '') fs.rmSync(temp, { recursive: true, force: true });
});

const config = (): PathGateConfig => ({
  platform,
  roots: [{ kind: 'data', path: dataRoot }],
  zones: ports.zones,
  resolver: ports.resolver,
});

describe('data folder on the real disk', () => {
  it('is created under the redirected Documents folder, idempotently, without touching existing files', async () => {
    expect(dataRoot).toBe(path.join(temp, 'home', 'Documents', 'Tomni', 'Blender'));
    for (const name of ['exports', 'references', 'checkpoints', 'renders']) {
      expect(fs.statSync(path.join(dataRoot, name)).isDirectory()).toBe(true);
    }
    const keep = path.join(dataRoot, 'exports', 'keep.glb');
    fs.writeFileSync(keep, 'mine');
    const again = await resolveDataFolder(undefined, ports);
    expect(again?.status.path).toBe(dataRoot);
    expect(fs.readFileSync(keep, 'utf8')).toBe('mine');
  });

  it('accepts a normal folder from Settings and refuses a protected one, also through a junction', async () => {
    const chosen = path.join(temp, 'MyModels');
    fs.mkdirSync(chosen);
    expect(await validateDataFolderChoice(chosen, ports)).toEqual({ ok: true, path: chosen });
    expect(fs.statSync(path.join(chosen, 'renders')).isDirectory()).toBe(true);
    expect(await validateDataFolderChoice(ports.userData, ports)).toEqual({ ok: false, error: 'PROTECTED_LOCATION' });
    expect(await validateDataFolderChoice(path.join(temp, 'missing'), ports)).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
    expect(await validateDataFolderChoice(path.join(outside, 'ref.png'), ports)).toEqual({
      ok: false,
      error: 'NOT_A_DIRECTORY',
    });
    const toUserData = path.join(temp, 'looks-harmless');
    if (link(ports.userData, toUserData)) {
      expect(await validateDataFolderChoice(toUserData, ports)).toEqual({ ok: false, error: 'PROTECTED_LOCATION' });
    }
  });

  it.skipIf(!WINDOWS)('refuses a junction that points at the Windows folder', async () => {
    const systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows';
    const toWindows = path.join(temp, 'to-windows');
    expect(link(systemRoot, toWindows)).toBe(true);
    expect(await validateDataFolderChoice(toWindows, ports)).toEqual({ ok: false, error: 'PROTECTED_LOCATION' });
  });

  it('builds working ports from plain Electron values', async () => {
    const built = await createBlenderDataRootPorts({
      os: process.platform,
      env: process.env,
      homeDir: ports.homeDir,
      documentsDir: () => path.join(ports.homeDir, 'Documents'),
      userData: ports.userData,
    });
    expect((await resolveDataFolder(undefined, built))?.status.path).toBe(dataRoot);
    expect(built.zones.length).toBeGreaterThan(5);
  });
});

describe('path gate on the real disk', () => {
  it('allows new and existing files in the data folder and hands back the real spelling', async () => {
    const fresh = await checkPath(config(), { path: path.join(dataRoot, 'exports', 'fresh.glb'), action: 'write' });
    expect(fresh).toEqual({
      decision: 'allow',
      path: path.join(dataRoot, 'exports', 'fresh.glb'),
      root: 'data',
      minClass: 'write',
    });
    const existing = await checkPath(config(), { path: path.join(dataRoot, 'exports', 'keep.glb'), action: 'write' });
    expect(existing).toMatchObject({ decision: 'allow', minClass: 'destructive' });
    const relative = await checkPath(config(), {
      path: path.join('references', 'x.png'),
      action: 'read',
      base: dataRoot,
    });
    expect(relative).toMatchObject({ decision: 'allow', path: path.join(dataRoot, 'references', 'x.png') });
  });

  it.skipIf(!WINDOWS)('ignores case on Windows', async () => {
    const shouting = `${dataRoot.toUpperCase()}\\EXPORTS\\KEEP.GLB`;
    const verdict = await checkPath(config(), { path: shouting, action: 'read' });
    expect(verdict).toEqual({
      decision: 'allow',
      path: path.join(dataRoot, 'exports', 'keep.glb'),
      root: 'data',
      minClass: 'read',
    });
  });

  it('refuses a junction or symlink that leads out of the data folder', async () => {
    const escape = path.join(dataRoot, 'references', 'escape');
    expect(link(outside, escape)).toBe(true);
    expect(await checkPath(config(), { path: path.join(escape, 'ref.png'), action: 'read' })).toEqual({
      decision: 'deny',
      code: 'PATH_DENIED',
      reason: 'link-escape',
    });
    expect(await checkPath(config(), { path: path.join(escape, 'planted.png'), action: 'write' })).toMatchObject({
      decision: 'deny',
      reason: 'link-escape',
    });
  });

  it('allows a link from outside that leads into the data folder, as the real path', async () => {
    const inward = path.join(outside, 'inward');
    expect(link(path.join(dataRoot, 'exports'), inward)).toBe(true);
    expect(await checkPath(config(), { path: path.join(inward, 'keep.glb'), action: 'read' })).toEqual({
      decision: 'allow',
      path: path.join(dataRoot, 'exports', 'keep.glb'),
      root: 'data',
      minClass: 'read',
    });
  });

  it('refuses a link whose target is missing instead of writing through it', async () => {
    const dangling = path.join(dataRoot, 'exports', 'dangling');
    if (!link(path.join(temp, 'does-not-exist'), dangling)) return; // the platform would not create a dangling junction
    expect(await checkPath(config(), { path: path.join(dangling, 'x.glb'), action: 'write' })).toMatchObject({
      decision: 'deny',
      reason: 'unresolvable',
    });
  });

  it('asks about files outside every root, refuses them in automation, and refuses zones and scripts outright', async () => {
    const picture = path.join(outside, 'ref.png');
    expect(await checkPath(config(), { path: picture, action: 'read' })).toEqual({
      decision: 'ask',
      path: picture,
      action: 'read',
      minClass: 'read',
    });
    expect(await checkPath(config(), { path: picture, action: 'write' })).toMatchObject({
      decision: 'ask',
      action: 'overwrite',
      minClass: 'destructive',
    });
    expect(await checkPath(config(), { path: picture, action: 'read', automation: true })).toEqual({
      decision: 'deny',
      code: 'AUTOMATION_REFUSED',
      reason: 'outside-root',
    });
    expect(await checkPath(config(), { path: path.join(ports.userData, 'secrets.db'), action: 'read' })).toMatchObject({
      decision: 'deny',
      reason: 'zone',
    });
    expect(await checkPath(config(), { path: path.join(dataRoot, 'exports', 'x.py'), action: 'write' })).toMatchObject({
      decision: 'deny',
      reason: 'script-extension',
    });
    expect(await checkPath(config(), { path: path.join(outside, 'ref.png'), action: 'link' })).toMatchObject({
      decision: 'deny',
      reason: 'link-outside-root',
    });
  });

  it('refuses a path through a file, and never creates anything while checking', async () => {
    const before = fs.readdirSync(path.join(dataRoot, 'exports')).toSorted();
    expect(
      await checkPath(config(), { path: path.join(dataRoot, 'exports', 'keep.glb', 'x'), action: 'write' })
    ).toMatchObject({
      decision: 'deny',
      reason: 'unresolvable',
    });
    await checkPath(config(), { path: path.join(dataRoot, 'exports', 'deep', 'deeper', 'new.glb'), action: 'write' });
    expect(fs.readdirSync(path.join(dataRoot, 'exports')).toSorted()).toEqual(before);
  });

  it.skipIf(!WINDOWS)('refuses UNC, extended-length, device and stream spellings of a real path', async () => {
    const real = path.join(dataRoot, 'exports', 'keep.glb');
    const unc = `\\\\localhost\\${real.slice(0, 1)}$\\${real.slice(3)}`;
    for (const [spelling, reason] of [
      [unc, 'unc'],
      [`\\\\?\\${real}`, 'device-namespace'],
      [path.join(dataRoot, 'exports', 'CON'), 'device-name'],
      [`${real}:hidden`, 'stream'],
    ] as const) {
      expect(await checkPath(config(), { path: spelling, action: 'read' })).toEqual({
        decision: 'deny',
        code: 'PATH_DENIED',
        reason,
      });
    }
  });
});
