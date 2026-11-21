import { describe, expect, it, vi } from 'vitest';
import type { ConnectorRunState } from '@/common/packages/adapter/connectorSetup';
import { sha256Hex } from '@process/connectors/addonIntegrity';
import { createConnectService } from '@process/connectors/connect/service';
import type { ConnectAuditEvent, ConnectPorts, IdentityResult } from '@process/connectors/connect/types';
import type { ConnectInputs } from '@process/connectors/setup';

/**
 * The connect flow with fake ports: no Blender, no uv, no network. It proves the order (check -> one confirmation ->
 * automatic run), that the check changes nothing, that a plan is live and single use, that every failure stops with a
 * stable code, and that cancel stops the run.
 */

const ADDON = Buffer.from('fake add-on bytes');
const BLENDER = 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe';
const FOLDER = 'C:\\Users\\u\\AppData\\Roaming\\Blender Foundation\\Blender\\4.2\\scripts\\addons';

const inputsOf = (over: Partial<ConnectInputs> = {}): ConnectInputs => ({
  packageId: 'com.tomni.connector.blender',
  connectionId: 'blender-mcp',
  title: 'MCP for Blender',
  command: 'uvx',
  commandFound: true,
  args: ['mcp-for-blender@2.1.9'],
  fixedEnv: [{ name: 'DISABLE_TELEMETRY', value: 'true' }],
  port: 9876,
  addon: { file: 'source/addon/blender_mcp.py', sha256: sha256Hex(ADDON), version: '1.8+7a0373e' },
  readAddon: async () => ADDON,
  appExecutable: 'blender.exe',
  linkedPath: undefined,
  candidates: [BLENDER],
  ...over,
});

type World = {
  portOpen: boolean;
  running: boolean;
  identity: IdentityResult;
  exposedOn: string[];
  versionText: string | undefined;
};

const rig = (
  options: { world?: Partial<World>; ports?: Partial<ConnectPorts>; inputs?: Partial<ConnectInputs> } = {}
) => {
  const world: World = {
    portOpen: false,
    running: false,
    identity: { kind: 'ours', blenderVersion: '4.2.3' },
    exposedOn: [],
    versionText: 'Blender 4.2.3 LTS\n\tbuild date: 2026-01-01',
    ...options.world,
  };
  let inputs = inputsOf(options.inputs);
  const audit: ConnectAuditEvent[] = [];
  const ports = {
    blenderVersionText: vi.fn(async () => world.versionText),
    isBlenderRunning: vi.fn(async () => world.running),
    addonInstallState: vi.fn(async () => ({ state: 'missing' as const, folder: FOLDER })),
    installAndEnable: vi.fn(async () => ({ ok: true as const, alreadyEnabled: false })),
    launchApp: vi.fn(async () => {
      world.portOpen = true;
      return true;
    }),
    warmRunner: vi.fn(async () => true),
    listener: vi.fn(async (port: number) => ({
      port,
      reachable: world.portOpen,
      exposedOn: world.exposedOn,
      identity: 'unchecked' as const,
    })),
    identity: vi.fn(async () => world.identity),
    sleep: vi.fn(async () => undefined),
    ...options.ports,
  } satisfies ConnectPorts;
  const service = createConnectService({
    inputs: async () => inputs,
    ports,
    audit: (event) => audit.push(event),
    timing: { startWaitMs: 40, startPollMs: 1, verifyAttempts: 3, verifyPollMs: 1 },
  });
  return { service, ports, world, audit, setInputs: (next: ConnectInputs) => (inputs = next) };
};

const IDS = ['com.tomni.connector.blender', 'blender-mcp'] as const;

const settle = async (service: ReturnType<typeof rig>['service'], runId: string): Promise<ConnectorRunState> => {
  for (let i = 0; i < 400; i += 1) {
    const state = service.progress(runId);
    if (state !== undefined && state.status !== 'running') return state;
    // oxlint-disable-next-line no-await-in-loop -- polling a fake run
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('run did not settle');
};

const confirmed = async (r: ReturnType<typeof rig>) => {
  const plan = await r.service.check(...IDS);
  if (typeof plan === 'string') throw new Error(plan);
  const started = await r.service.start(...IDS, plan.planId);
  if (!started.ok) throw new Error(started.error);
  return { plan, state: await settle(r.service, started.runId) };
};

describe('connect flow: environment check', () => {
  it('only reads: no install, no launch, no download, no version run, no identity request', async () => {
    const r = rig();
    const plan = await r.service.check(...IDS);
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan).toMatchObject({
      blockers: [],
      runner: { command: 'uvx', found: true },
      serverPackage: 'mcp-for-blender@2.1.9',
      blender: { path: BLENDER, version: '4.2' },
      blenderRunning: false,
      addon: { version: '1.8+7a0373e', state: 'missing', folder: FOLDER },
      port: { number: 9876, busy: false },
    });
    expect(plan.planId.length).toBeGreaterThan(8);
    for (const forbidden of [
      'installAndEnable',
      'launchApp',
      'warmRunner',
      'blenderVersionText',
      'identity',
    ] as const) {
      expect(r.ports[forbidden], forbidden).not.toHaveBeenCalled();
    }
  });

  it('names every reason the person cannot continue', async () => {
    const missingRunner = rig({ inputs: { commandFound: false } });
    expect(((await missingRunner.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual([
      'runner-missing',
    ]);

    const noBlender = rig({ inputs: { candidates: [] } });
    expect(((await noBlender.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['blender-not-found']);

    const old = rig({ inputs: { candidates: ['C:\\Program Files\\Blender Foundation\\Blender 3.0\\blender.exe'] } });
    expect(((await old.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['blender-too-old']);

    const tampered = rig({ inputs: { readAddon: async () => Buffer.from('tampered') } });
    expect(((await tampered.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['addon-unverified']);

    const unreadable = rig({
      inputs: {
        readAddon: async () => {
          throw new Error('ENOENT');
        },
      },
    });
    expect(((await unreadable.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['addon-unverified']);

    const unpinned = rig({
      inputs: { addon: { file: 'source/addon/blender_mcp.py', sha256: '0'.repeat(64), version: '0.0.0' } },
    });
    expect(((await unpinned.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['addon-unverified']);
  });

  it('blocks on an open Blender only when nothing answers on the port yet', async () => {
    const closed = rig({ world: { running: true } });
    expect(((await closed.service.check(...IDS)) as { blockers: string[] }).blockers).toEqual(['blender-running']);
    const serving = rig({ world: { running: true, portOpen: true } });
    const plan = (await serving.service.check(...IDS)) as { blockers: string[]; port: { busy: boolean } };
    expect(plan.blockers).toEqual([]);
    expect(plan.port.busy).toBe(true);
  });

  it('prefers the linked executable, then the newest installation', async () => {
    const newest = rig({
      inputs: {
        candidates: [
          'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
          'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
        ],
      },
    });
    expect(((await newest.service.check(...IDS)) as { blender: { version: string } }).blender.version).toBe('5.0');
    const linked = rig({ inputs: { linkedPath: 'D:\\tools\\blender\\blender.exe', candidates: [BLENDER] } });
    expect(((await linked.service.check(...IDS)) as { blender: { path: string } }).blender.path).toBe(
      'D:\\tools\\blender\\blender.exe'
    );
  });

  it('answers not-found and not-connector without a plan', async () => {
    const service = createConnectService({
      inputs: async (packageId) => (packageId === 'x' ? 'not-found' : 'not-connector'),
      ports: rig().ports,
    });
    expect(await service.check('x', 'y')).toBe('not-found');
    expect(await service.check('z', 'y')).toBe('not-connector');
    expect(await service.start('z', 'y', 'abcdefgh')).toEqual({ ok: false, error: 'plan-expired' });
  });
});

describe('connect flow: confirmation is required to run', () => {
  it('refuses an unknown, foreign, consumed or stale plan and runs nothing', async () => {
    const r = rig();
    expect(await r.service.start(...IDS, 'does-not-exist')).toEqual({ ok: false, error: 'plan-expired' });

    const plan = (await r.service.check(...IDS)) as { planId: string };
    expect(await r.service.start('com.other', 'blender-mcp', plan.planId)).toEqual({
      ok: false,
      error: 'plan-expired',
    });
    // The foreign attempt consumed the plan: it is single use whatever happens.
    expect(await r.service.start(...IDS, plan.planId)).toEqual({ ok: false, error: 'plan-expired' });

    const stale = (await r.service.check(...IDS)) as { planId: string };
    r.setInputs(inputsOf({ candidates: ['C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe'] }));
    expect(await r.service.start(...IDS, stale.planId)).toEqual({ ok: false, error: 'plan-expired' });

    for (const name of ['installAndEnable', 'launchApp', 'warmRunner', 'blenderVersionText', 'identity'] as const) {
      expect(r.ports[name], name).not.toHaveBeenCalled();
    }
  });

  it('expires a plan after its time to live', async () => {
    let clock = 1_000;
    const base = rig();
    const service = createConnectService({
      inputs: async () => inputsOf(),
      ports: base.ports,
      now: () => clock,
      timing: { planTtlMs: 5_000 },
    });
    const plan = (await service.check(...IDS)) as { planId: string };
    clock += 5_001;
    expect(await service.start(...IDS, plan.planId)).toEqual({ ok: false, error: 'plan-expired' });
    expect(base.ports.installAndEnable).not.toHaveBeenCalled();
  });

  it('does not start when a blocker appeared after the person confirmed', async () => {
    const r = rig();
    const plan = (await r.service.check(...IDS)) as { planId: string };
    r.world.running = true;
    expect(await r.service.start(...IDS, plan.planId)).toEqual({ ok: false, error: 'plan-expired' });
    expect(r.ports.launchApp).not.toHaveBeenCalled();
  });
});

describe('connect flow: automatic run', () => {
  it('runs pin check, fetch, install, enable, start and verify in order, then succeeds', async () => {
    const r = rig();
    const { state } = await confirmed(r);
    expect(state.status).toBe('succeeded');
    expect(state.steps).toEqual([
      { id: 'check', state: 'done' },
      { id: 'download', state: 'done' },
      { id: 'install-addon', state: 'done' },
      { id: 'enable-addon', state: 'done' },
      { id: 'start-server', state: 'done' },
      { id: 'verify', state: 'done' },
    ]);
    expect(state.blenderVersion).toBe('4.2.3');
    expect(state.failure).toBeUndefined();

    expect(r.ports.warmRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'uvx',
        args: ['mcp-for-blender@2.1.9'],
        fixedEnv: { DISABLE_TELEMETRY: 'true' },
      })
    );
    expect(r.ports.installAndEnable).toHaveBeenCalledWith(
      expect.objectContaining({
        executable: BLENDER,
        addon: ADDON,
        sha256: sha256Hex(ADDON),
        module: 'blender_mcp',
        version: { major: 4, minor: 2 },
      })
    );
    const order = [
      r.ports.warmRunner.mock.invocationCallOrder[0] ?? 0,
      r.ports.installAndEnable.mock.invocationCallOrder[0] ?? 0,
      r.ports.launchApp.mock.invocationCallOrder[0] ?? 0,
      r.ports.identity.mock.invocationCallOrder[0] ?? 0,
    ];
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(r.ports.launchApp).toHaveBeenCalledWith(BLENDER);
  });

  it('writes content-free receipts: step, outcome and code only', async () => {
    const r = rig({ ports: { warmRunner: vi.fn(async () => false) } });
    const { state } = await confirmed(r);
    expect(state.failure).toEqual({ step: 'download', code: 'download-failed' });
    const text = JSON.stringify(r.audit);
    for (const secret of ['Program Files', sha256Hex(ADDON), 'uvx', 'mcp-for-blender', 'AppData']) {
      expect(text).not.toContain(secret);
    }
    expect(r.audit.at(-1)).toMatchObject({ step: 'download', outcome: 'failed', code: 'download-failed' });
    expect(r.audit.every((event) => event.packageId === IDS[0] && event.connectionId === IDS[1])).toBe(true);
  });

  it('reuses a server that already answers as the pinned add-on: no install, no launch', async () => {
    const r = rig({ world: { portOpen: true, running: true } });
    const { state } = await confirmed(r);
    expect(state.status).toBe('succeeded');
    expect(state.steps.map((step) => step.state)).toEqual(['done', 'done', 'skipped', 'skipped', 'skipped', 'done']);
    expect(r.ports.installAndEnable).not.toHaveBeenCalled();
    expect(r.ports.launchApp).not.toHaveBeenCalled();
    expect(r.ports.identity).toHaveBeenCalled();
  });

  it('stops on a port held by something that is not the pinned add-on', async () => {
    for (const identity of [{ kind: 'not-ours' }, { kind: 'no-answer' }] as const) {
      const r = rig({ world: { portOpen: true, identity } });
      const { state } = await confirmed(r);
      expect(state.status).toBe('failed');
      expect(state.failure).toEqual({ step: 'check', code: 'port-busy' });
      expect(r.ports.warmRunner).not.toHaveBeenCalled();
      expect(r.ports.installAndEnable).not.toHaveBeenCalled();
    }
  });

  it('maps each failure to a stable code at the right step and runs nothing after it', async () => {
    const cases: Array<[string, Parameters<typeof rig>[0], { step: string; code: string }]> = [
      ['version unreadable', { world: { versionText: undefined } }, { step: 'check', code: 'blender-not-found' }],
      ['too old at run time', { world: { versionText: 'Blender 3.0.1' } }, { step: 'check', code: 'blender-too-old' }],
      [
        'download fails',
        { ports: { warmRunner: vi.fn(async () => false) } },
        { step: 'download', code: 'download-failed' },
      ],
      [
        'install fails',
        {
          ports: {
            installAndEnable: vi.fn(async () => ({ ok: false as const, stage: 'install' as const, installed: false })),
          },
        },
        { step: 'install-addon', code: 'install-failed' },
      ],
      [
        'preferences cannot be saved',
        {
          ports: {
            installAndEnable: vi.fn(async () => ({ ok: false as const, stage: 'enable' as const, installed: false })),
          },
        },
        { step: 'install-addon', code: 'enable-failed' },
      ],
      [
        'enable fails after install',
        {
          ports: {
            installAndEnable: vi.fn(async () => ({ ok: false as const, stage: 'enable' as const, installed: true })),
          },
        },
        { step: 'enable-addon', code: 'enable-failed' },
      ],
      [
        'app does not launch',
        { ports: { launchApp: vi.fn(async () => false) } },
        { step: 'start-server', code: 'start-failed' },
      ],
      [
        'port never opens',
        { ports: { launchApp: vi.fn(async () => true) } },
        { step: 'start-server', code: 'start-failed' },
      ],
      [
        'nobody answers the identity request',
        { world: { identity: { kind: 'no-answer' } } },
        { step: 'verify', code: 'identity-failed' },
      ],
      [
        'another add-on answers',
        { world: { identity: { kind: 'not-ours' } } },
        { step: 'verify', code: 'identity-failed' },
      ],
      [
        'the port is reachable from the network',
        { world: { exposedOn: ['192.168.1.20'] } },
        { step: 'verify', code: 'port-exposed' },
      ],
      [
        'a port throws',
        {
          ports: {
            warmRunner: vi.fn(async () => {
              throw new Error('boom');
            }),
          },
        },
        { step: 'download', code: 'unexpected' },
      ],
    ];
    for (const [name, options, expected] of cases) {
      const r = rig(options);
      // "port never opens": the fake launch reports success without opening the port.
      if (name === 'port never opens') r.ports.launchApp.mockImplementation(async () => true);
      const { state } = await confirmed(r);
      expect(state.status, name).toBe('failed');
      expect(state.failure, name).toEqual(expected);
      const failedIndex = state.steps.findIndex((step) => step.id === expected.step);
      expect(state.steps[failedIndex]?.state, name).toBe('failed');
      expect(
        state.steps.slice(failedIndex + 1).every((step) => step.state === 'pending'),
        name
      ).toBe(true);
    }
  });

  it('fails on a running Blender found only at run time', async () => {
    const r = rig();
    const plan = (await r.service.check(...IDS)) as { planId: string };
    // Blender is opened after the plan was read and before the run: the plan no longer matches.
    r.world.running = true;
    expect(await r.service.start(...IDS, plan.planId)).toEqual({ ok: false, error: 'plan-expired' });

    const late = rig({
      ports: {
        isBlenderRunning: vi
          .fn<() => Promise<boolean>>()
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(false)
          .mockResolvedValue(true),
      },
    });
    const { state } = await confirmed(late);
    expect(state.failure).toEqual({ step: 'check', code: 'blender-running' });
    expect(late.ports.installAndEnable).not.toHaveBeenCalled();
  });

  it('cancel stops the run before anything is written and reports it as cancelled', async () => {
    let release: () => void = () => undefined;
    const r = rig({
      ports: {
        warmRunner: vi.fn(
          ({ signal }) =>
            new Promise<boolean>((resolve) => {
              release = () => resolve(true);
              signal.addEventListener('abort', () => resolve(false), { once: true });
            })
        ),
      },
    });
    const plan = (await r.service.check(...IDS)) as { planId: string };
    const started = await r.service.start(...IDS, plan.planId);
    if (!started.ok) throw new Error(started.error);
    for (let i = 0; i < 100 && r.ports.warmRunner.mock.calls.length === 0; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- waiting for the fake to be entered
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(r.service.cancel(started.runId)).toBe(true);
    release();
    const state = await settle(r.service, started.runId);
    expect(state.status).toBe('cancelled');
    expect(state.failure).toEqual({ step: 'download', code: 'cancelled' });
    expect(r.ports.installAndEnable).not.toHaveBeenCalled();
    expect(r.ports.launchApp).not.toHaveBeenCalled();
    expect(r.service.cancel(started.runId)).toBe(false);
    expect(r.service.cancel('unknown-run')).toBe(false);
  });

  it('allows one live run per connection', async () => {
    let finishWarm: () => void = () => undefined;
    const r = rig({
      ports: {
        warmRunner: vi.fn(
          () =>
            new Promise<boolean>((resolve) => {
              finishWarm = () => resolve(true);
            })
        ),
      },
    });
    const first = (await r.service.check(...IDS)) as { planId: string };
    const second = (await r.service.check(...IDS)) as { planId: string };
    const started = await r.service.start(...IDS, first.planId);
    expect(started.ok).toBe(true);
    for (let i = 0; i < 100 && r.ports.warmRunner.mock.calls.length === 0; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- waiting for the fake to be entered
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(await r.service.start(...IDS, second.planId)).toEqual({ ok: false, error: 'busy' });
    finishWarm();
    if (started.ok) await settle(r.service, started.runId);
  });

  it('dispose aborts live runs', async () => {
    const r = rig({
      ports: {
        warmRunner: vi.fn(
          ({ signal }) =>
            new Promise<boolean>((resolve) => {
              signal.addEventListener('abort', () => resolve(false), { once: true });
            })
        ),
      },
    });
    const plan = (await r.service.check(...IDS)) as { planId: string };
    const started = await r.service.start(...IDS, plan.planId);
    if (!started.ok) throw new Error(started.error);
    for (let i = 0; i < 100 && r.ports.warmRunner.mock.calls.length === 0; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- waiting for the fake to be entered
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    r.service.dispose();
    expect((await settle(r.service, started.runId)).status).toBe('cancelled');
  });
});
