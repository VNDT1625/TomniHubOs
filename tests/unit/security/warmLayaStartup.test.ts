import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: { isPackaged: false, getPath: vi.fn(() => 'test-profile') },
  installed: vi.fn(() => true),
  configure: vi.fn(),
  warmup: vi.fn(),
  payload: { state: { body: 'test' }, questions: {} },
}));

vi.mock('electron', () => ({ app: mocks.app }));
vi.mock('@process/services/chatPipeline/decisionTasks', () => ({ LAYA_WARMUP: mocks.payload }));
vi.mock('@process/services/security/layaSidecarClient', () => ({
  configurePackagedLaya: mocks.configure,
  startLayaWarmup: mocks.warmup,
}));
vi.mock('@process/system/optionalAiPaths', () => ({ optionalAiInstalled: mocks.installed }));

const startup = async () => {
  vi.resetModules();
  await import('@process/utils/warmLaya');
};

describe('Laya startup entry', () => {
  const originalArgs = process.argv;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.app.isPackaged = false;
    mocks.installed.mockReturnValue(true);
    process.argv = ['electron', 'app'];
    vi.stubEnv('TOMNY_LAYA_EAGER', '1');
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => {
    process.argv = originalArgs;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('starts again on each fresh app module evaluation in Dev', async () => {
    await startup();
    await startup();
    expect(mocks.warmup).toHaveBeenCalledTimes(2);
    expect(mocks.warmup).toHaveBeenCalledWith(mocks.payload);
    expect(console.info).toHaveBeenCalledWith('[LayaSidecar] startup warm-up requested');
  });

  it('configures the packaged profile before starting its verified installation', async () => {
    mocks.app.isPackaged = true;
    await startup();
    expect(mocks.configure).toHaveBeenCalledWith('test-profile');
    expect(mocks.installed).toHaveBeenCalledWith('test-profile', 'laya');
    expect(mocks.configure.mock.invocationCallOrder[0]).toBeLessThan(mocks.warmup.mock.invocationCallOrder[0]);
  });

  it('reports setup required without spawning an unverified packaged sidecar', async () => {
    mocks.app.isPackaged = true;
    mocks.installed.mockReturnValue(false);
    await startup();
    expect(mocks.warmup).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith('[LayaSidecar] startup warm-up skipped: setup_required');
    mocks.installed.mockReturnValue(true);
    await startup();
    expect(mocks.warmup).toHaveBeenCalledTimes(1);
  });

  it('reports explicit eager opt-out without starting the sidecar', async () => {
    vi.stubEnv('TOMNY_LAYA_EAGER', '0');
    await startup();
    expect(mocks.warmup).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith('[LayaSidecar] startup warm-up skipped: eager_disabled');
  });

  it('keeps non-interactive CLI output unchanged without starting the sidecar', async () => {
    process.argv = ['electron', 'app', '--version'];
    await startup();
    expect(mocks.warmup).not.toHaveBeenCalled();
    expect(console.info).not.toHaveBeenCalled();
  });
});
