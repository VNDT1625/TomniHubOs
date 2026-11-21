/* oxlint-disable no-await-in-loop -- steps of one scenario must run in order */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAdapterDocument } from '@/common/packages/adapter';
import { createConnectionRegistry } from '@process/integrations/connections/core/registry';
import { createJsonConnectionStateStore } from '@process/integrations/connections/core/state';
import { createLauncherHost } from '@process/integrations/connections/hosts/exec/launcherHost';
import type { ProgramProbe } from '@process/integrations/connections/hosts/exec/webEmbedHost';
import { startComposeEndpoint } from '@process/integrations/runtime/launcherRun/composeEndpoint';
import { createPackageServiceControl, type PackageServiceControl } from '@process/integrations/runtime/packageServices';
import { createServiceSlots, type RepoProcessPorts } from '@process/integrations/runtime/repoProcessPorts';
import { makeHarness, settle } from '../../runtime/repoProcessHarness';

const PACKAGE_ID = 'com.community.compose-app';
const COMPOSE_KEY = 'launcher:stack';
const SOURCE_KEY = 'launcher:site';
const composeRef = { packageId: PACKAGE_ID, connectionId: 'stack', kind: 'launcher' } as const;
const sourceRef = { packageId: PACKAGE_ID, connectionId: 'site', kind: 'launcher' } as const;
const SAFE_COMPOSE = 'services:\n  web:\n    image: acme/web:1\n    ports:\n      - "127.0.0.1:8080:80"\n';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** What the fake `docker` does for one argument vector: an exit code, or `hang` until it is killed. */
type DockerScript = (args: readonly string[]) => number | null | 'hang';
const dockerWorks: DockerScript = () => 0;

type WorldOptions = { docker?: DockerScript; probe?: ProgramProbe; compose?: string; slots?: number };

const makeWorld = async (options: WorldOptions = {}) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-launcher-run-'));
  roots.push(root);
  const packageDirectory = path.join(root, 'pkg');
  await mkdir(path.join(packageDirectory, 'source'), { recursive: true });
  await writeFile(path.join(packageDirectory, 'source', 'docker-compose.yml'), options.compose ?? SAFE_COMPOSE);
  await writeFile(path.join(packageDirectory, 'source', 'server.js'), 'console.log(1)');
  await writeFile(path.join(packageDirectory, 'source', 'package.json'), '{"name":"site"}');
  const adapter = parseAdapterDocument({
    schemaVersion: 1,
    generatedBy: 'classifier',
    connections: [
      { kind: 'launcher', id: 'stack', title: 'Stack', target: { kind: 'compose', file: 'source/docker-compose.yml' } },
      { kind: 'launcher', id: 'site', title: 'Site', target: { kind: 'source', command: 'node', args: ['server.js'] } },
    ],
  });
  const harness = makeHarness();
  const script = options.docker ?? dockerWorks;
  const ports: RepoProcessPorts = {
    ...harness.ports,
    spawn: (request) => {
      const child = harness.ports.spawn(request);
      if (request.command === 'docker') {
        const record = harness.spawns.at(-1);
        const outcome = script(request.args);
        if (record !== undefined && outcome !== 'hang') queueMicrotask(() => record.exit(outcome));
      }
      return child;
    },
  };
  const slots = createServiceSlots(options.slots ?? 6);
  const store = createJsonConnectionStateStore(path.join(root, 'state.json'));
  await store.initialize();
  let services: PackageServiceControl | undefined;
  const probe = options.probe ?? (async () => ({ ok: true as const }));
  const host = createLauncherHost({
    programProbe: probe,
    control: {
      stop: (request) => services?.stop(request) ?? Promise.resolve(),
      reconcile: (keep) => services?.reconcile(keep) ?? Promise.resolve(),
    },
  });
  const registry = createConnectionRegistry({
    store,
    hosts: [host],
    loadPackage: async (packageId) =>
      packageId === PACKAGE_ID ? { packageId, packageVersion: '1.0.0', packageDirectory, adapter } : undefined,
    listInstalledPackageIds: async () => [PACKAGE_ID],
  });
  const evidence: string[] = [];
  services = createPackageServiceControl({
    registry,
    portsFor: () => ports,
    recordEvidence: async (entry) => {
      evidence.push(entry.phase);
    },
    slots,
  });
  await registry.syncPackage(PACKAGE_ID);
  const turnOn = async (key: string) => {
    const approval = await registry.describe(PACKAGE_ID, key);
    return registry.enable(PACKAGE_ID, key, approval.approvalHash);
  };
  const dockerSpawns = () => harness.spawns.filter((record) => record.req.command === 'docker');
  return { root, packageDirectory, harness, slots, registry, services, turnOn, evidence, dockerSpawns, ports };
};

const textOf = (subject: { lines: readonly { label: string; value: string }[] }): string =>
  subject.lines.map((line) => `${line.label}: ${line.value}`).join(' | ');

describe('launcher compose: what the person approves', () => {
  it('shows the exact commands, ports and images, and starts nothing when turned on', async () => {
    const world = await makeWorld();
    const { subject } = await world.registry.describe(PACKAGE_ID, COMPOSE_KEY);
    const text = textOf(subject);
    expect(text).toContain('docker compose -p tomny-');
    expect(text).toContain('docker-compose.yml up -d');
    expect(text).toContain('down --remove-orphans');
    expect(text).toContain('127.0.0.1:8080:80');
    expect(text).toContain('acme/web:1');
    expect(text).toContain('only when you press Start, never when the Hub starts');
    expect(text).toContain('not restricted');
    expect(subject.files).toEqual(['source/docker-compose.yml']);

    expect(await world.turnOn(COMPOSE_KEY)).toMatchObject({ enabled: true, status: 'on' });
    await world.registry.reconcile();
    expect(world.harness.spawns).toHaveLength(0);
    expect(world.services.list()).toEqual([]);
  });

  it('is unsupported with a readable reason when Docker is absent or the file asks for too much', async () => {
    const noDocker = await makeWorld({
      probe: async (program) =>
        program === 'docker' ? { ok: false, reason: '"docker" is not installed.' } : { ok: true },
    });
    const view = (await noDocker.registry.view(PACKAGE_ID)).find((item) => item.key === COMPOSE_KEY);
    expect(view?.state).toMatchObject({ status: 'unsupported' });
    expect(view?.state.reason).toContain('Docker is needed');
    await expect(noDocker.turnOn(COMPOSE_KEY)).rejects.toMatchObject({ code: 'RUNTIME_MISSING' });

    const open = await makeWorld({ compose: 'services:\n  web:\n    image: a\n    ports:\n      - "8080:80"\n' });
    const refused = (await open.registry.view(PACKAGE_ID)).find((item) => item.key === COMPOSE_KEY);
    expect(refused?.state).toMatchObject({ status: 'unsupported' });
    expect(refused?.state.reason).toContain('127.0.0.1:');
  });

  it('needs a new approval when the compose file changes after it was shown', async () => {
    const world = await makeWorld();
    const before = await world.registry.describe(PACKAGE_ID, COMPOSE_KEY);
    await writeFile(path.join(world.packageDirectory, 'source', 'docker-compose.yml'), `${SAFE_COMPOSE}# changed\n`);
    expect((await world.registry.describe(PACKAGE_ID, COMPOSE_KEY)).approvalHash).not.toBe(before.approvalHash);
    await expect(world.registry.enable(PACKAGE_ID, COMPOSE_KEY, before.approvalHash)).rejects.toMatchObject({
      code: 'APPROVAL_REQUIRED',
    });
  });
});

describe('launcher compose: lifecycle (fake docker)', () => {
  it('starts only on the explicit start, with no secret in the environment, and keeps masked logs', async () => {
    const world = await makeWorld();
    await world.turnOn(COMPOSE_KEY);
    const status = await world.services.start(composeRef);

    expect(status).toMatchObject({ kind: 'launcher', connectionId: 'stack', state: 'running' });
    expect(status.services).toEqual([{ id: 'compose', state: 'ready', restarts: 0 }]);
    const [version, up] = world.dockerSpawns();
    expect(version?.req.args).toEqual(['compose', 'version']);
    expect(up?.req.args.slice(0, 3)).toEqual(['compose', '-p', expect.stringMatching(/^tomny-[0-9a-f]{16}$/u)]);
    expect(up?.req.args.slice(-2)).toEqual(['up', '-d']);
    expect(up?.req.args).toContain(path.join(world.packageDirectory, 'source', 'docker-compose.yml'));
    expect(up?.req.cwd).toBe(path.join(world.packageDirectory, 'source'));
    for (const record of world.dockerSpawns()) {
      expect(record.req.env['GITHUB_TOKEN']).toBeUndefined();
      expect(record.req.env['OPENAI_API_KEY']).toBeUndefined();
      expect(record.req.env['DOCKER_HOST']).toBeUndefined();
    }
    expect(world.evidence).toEqual(['admitted', 'started']);

    up?.print('Container web  Started\npassword=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n');
    await settle();
    const text = JSON.stringify(world.services.logs(composeRef, 'compose'));
    expect(text).toContain('Container web');
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(world.services.logs(composeRef, 'other')).toEqual([]);
  });

  it('stops with compose down on Stop, when turned off, and on quit; the slot is released', async () => {
    const stopped = await makeWorld();
    await stopped.turnOn(COMPOSE_KEY);
    await stopped.services.start(composeRef);
    expect(stopped.slots.inUse()).toBe(1);
    await stopped.services.stop(composeRef);
    expect(stopped.dockerSpawns().at(-1)?.req.args.slice(-2)).toEqual(['down', '--remove-orphans']);
    expect(stopped.slots.inUse()).toBe(0);
    expect(stopped.services.list()).toEqual([]);

    const off = await makeWorld();
    await off.turnOn(COMPOSE_KEY);
    await off.services.start(composeRef);
    await off.registry.disable(PACKAGE_ID, COMPOSE_KEY);
    expect(off.dockerSpawns().at(-1)?.req.args).toContain('down');
    expect(off.services.list()).toEqual([]);

    const quit = await makeWorld();
    await quit.turnOn(COMPOSE_KEY);
    await quit.services.start(composeRef);
    await quit.services.dispose();
    expect(quit.dockerSpawns().at(-1)?.req.args).toContain('down');
    expect(quit.slots.inUse()).toBe(0);
  });
});

describe('launcher compose: failures (fake docker)', () => {
  it('reports an unsupported state, not a silent failure, when Docker Compose is not usable', async () => {
    const world = await makeWorld({ docker: (args) => (args[1] === 'version' ? 1 : 0) });
    await world.turnOn(COMPOSE_KEY);
    const error: unknown = await world.services.start(composeRef).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'UNSUPPORTED' });
    expect((error as Error).message).toContain('Docker Compose is not available');
    expect(world.dockerSpawns()).toHaveLength(1);
    expect(world.slots.inUse()).toBe(0);
    expect(world.services.list()[0]).toMatchObject({ state: 'error', error: { code: 'UNSUPPORTED' } });
  });

  it('cleans up with compose down when up fails, and refuses a start that is off or changed', async () => {
    const failing = await makeWorld({ docker: (args) => (args.includes('up') ? 1 : 0) });
    await failing.turnOn(COMPOSE_KEY);
    await expect(failing.services.start(composeRef)).rejects.toMatchObject({ code: 'START_FAILED' });
    expect(failing.dockerSpawns().at(-1)?.req.args).toContain('down');
    expect(failing.slots.inUse()).toBe(0);

    const off = await makeWorld();
    await expect(off.services.start(composeRef)).rejects.toMatchObject({ code: 'NOT_ENABLED' });
    await off.turnOn(COMPOSE_KEY);
    await writeFile(path.join(off.packageDirectory, 'source', 'docker-compose.yml'), `${SAFE_COMPOSE}# changed\n`);
    await expect(off.services.start(composeRef)).rejects.toMatchObject({ code: 'NEEDS_APPROVAL' });
    expect(off.harness.spawns).toHaveLength(0);
  });

  it('does not let a service with the same id answer for a launcher', async () => {
    const world = await makeWorld();
    await world.turnOn(COMPOSE_KEY);
    await expect(world.services.start({ packageId: PACKAGE_ID, connectionId: 'stack' })).rejects.toMatchObject({
      code: 'NOT_ENABLED',
    });
  });
});

const base = (directory: string) => ({ packageDirectory: directory, projectName: 'tomny-0123456789abcdef' });

describe('compose endpoint limits', () => {
  it('kills a start that runs past its time limit and cleans up', async () => {
    const world = await makeWorld({ docker: (args) => (args.includes('up') ? 'hang' : 0) });
    const spec = { ...base(world.packageDirectory), file: 'source/docker-compose.yml' };
    const error: unknown = await startComposeEndpoint({ ports: world.ports, upTimeoutMs: 1000 }, spec).catch(
      (caught: unknown) => caught
    );
    expect(error).toMatchObject({ code: 'READY_TIMEOUT' });
    expect(world.harness.kills.length).toBeGreaterThan(0);
    expect(world.dockerSpawns().at(-1)?.req.args).toContain('down');
  });

  it('cancels a start when its signal aborts', async () => {
    const world = await makeWorld({ docker: (args) => (args.includes('up') ? 'hang' : 0) });
    const controller = new AbortController();
    const spec = { ...base(world.packageDirectory), file: 'source/docker-compose.yml' };
    // A clock that never fires, so only the signal can end the start.
    const ports: RepoProcessPorts = {
      ...world.ports,
      clock: {
        ...world.ports.clock,
        sleep: (_ms, signal) =>
          new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
      },
    };
    const pending = startComposeEndpoint({ ports }, spec, controller.signal).catch((c: unknown) => c);
    await vi.waitFor(() => expect(world.dockerSpawns().some((record) => record.req.args.includes('up'))).toBe(true));
    controller.abort();
    expect(await pending).toMatchObject({ code: 'ABORTED' });
    expect(world.dockerSpawns().at(-1)?.req.args).toContain('down');
  });

  it('refuses a file outside the package or one the scan refuses, before running docker', async () => {
    const world = await makeWorld({ compose: 'services:\n  a:\n    privileged: true\n' });
    const dir = base(world.packageDirectory);
    await expect(
      startComposeEndpoint({ ports: world.ports }, { ...dir, file: 'source/docker-compose.yml' })
    ).rejects.toMatchObject({ code: 'SPEC_INVALID' });
    await expect(startComposeEndpoint({ ports: world.ports }, { ...dir, file: '../outside.yml' })).rejects.toMatchObject({
      code: 'CWD_FORBIDDEN',
    });
    expect(world.harness.spawns).toHaveLength(0);
  });
});

describe('launcher source (fake operating system)', () => {
  it('shows the command and folder, and refuses a program Tomny does not start', async () => {
    const world = await makeWorld();
    const { subject } = await world.registry.describe(PACKAGE_ID, SOURCE_KEY);
    const text = textOf(subject);
    expect(text).toContain('Command: node server.js');
    expect(text).toContain(path.join(world.packageDirectory, 'source'));
    expect(text).toContain('only when you press Start');
    expect(subject.files).toEqual(['source/package.json', 'source/server.js']);
    expect(await world.turnOn(SOURCE_KEY)).toMatchObject({ enabled: true, status: 'on' });
    expect(world.harness.spawns).toHaveLength(0);

    const missing = await makeWorld({
      probe: async () => ({ ok: false, reason: '"node" is not installed.' }),
    });
    // node is bundled with Electron, so a missing probe does not matter for it.
    expect((await missing.registry.view(PACKAGE_ID)).find((item) => item.key === SOURCE_KEY)?.state.status).not.toBe(
      'unsupported'
    );
  });

  it('starts the declared command from source/ with the minimal environment, and stops it', async () => {
    const world = await makeWorld();
    await world.turnOn(SOURCE_KEY);
    const status = await world.services.start(sourceRef);
    expect(status).toMatchObject({ kind: 'launcher', connectionId: 'site', state: 'running' });
    expect(status.services).toEqual([{ id: 'app', state: 'ready', restarts: 0 }]);
    expect(world.harness.spawns).toHaveLength(1);
    const request = world.harness.spawns[0]?.req;
    expect(request?.args).toEqual(['server.js']);
    expect(request?.cwd).toBe(path.join(world.packageDirectory, 'source'));
    expect(request?.env['GITHUB_TOKEN']).toBeUndefined();
    expect(world.services.list().map((entry) => entry.kind)).toEqual(['launcher']);

    await world.services.stop(sourceRef);
    expect(world.harness.kills).toHaveLength(1);
    expect(world.slots.inUse()).toBe(0);
  });

  it('refuses a start of an installed-app launcher through this control', async () => {
    const world = await makeWorld();
    await expect(world.services.start({ packageId: PACKAGE_ID, connectionId: 'nope', kind: 'launcher' })).rejects
      .toMatchObject({ code: 'NOT_ENABLED' });
  });
});




