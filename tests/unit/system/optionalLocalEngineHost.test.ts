import { describe, expect, it, vi } from 'vitest';
import { OptionalLocalEngineHost, type LocalAiModel } from '../../../packages/desktop/src/process/system/optionalLocalEngineHost';

const model: LocalAiModel = { id: 'example/model', format: 'gguf', capability: 'chat' };
const signal = () => new AbortController().signal;

function setup() {
  const host = new OptionalLocalEngineHost();
  const engine = { start: vi.fn(async () => {}), stop: vi.fn(async () => {}) };
  const create = vi.fn(() => engine);
  host.registerInstalled({ id: 'test-engine', version: '1.0.0', formats: ['gguf'], capabilities: ['chat'], create });
  const run = (execute = vi.fn(async () => 'ok')) => host.run('test-engine', model, signal(), execute);
  return { host, engine, create, run };
}

describe('optional local AI engine host', () => {
  it('is disabled by default and discovery and registration never instantiate an engine', async () => {
    const { host, create, run } = setup();
    expect(host.listCompatible(model)).toEqual([{ id: 'test-engine', version: '1.0.0' }]);
    await expect(run()).rejects.toThrow('LOCAL_AI_DISABLED');
    host.setEnabled(true);
    expect(create).not.toHaveBeenCalled();
  });
  it('starts only on explicit execution and stops even after successful work', async () => {
    const { host, engine, create, run } = setup();
    host.setEnabled(true);
    expect(await run()).toBe('ok');
    expect(create).toHaveBeenCalledTimes(1);
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.stop).toHaveBeenCalledTimes(1);
  });
  it('does not download or launch missing or incompatible adapters', async () => {
    const { host, create } = setup();
    host.setEnabled(true);
    const execute = vi.fn(async () => 'ok');
    await expect(host.run('unknown', model, signal(), execute)).rejects.toThrow('LOCAL_AI_ENGINE_NOT_INSTALLED');
    await expect(host.run('test-engine', { ...model, format: 'other' }, signal(), execute)).rejects.toThrow('LOCAL_AI_MODEL_INCOMPATIBLE');
    expect(create).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it('allows new independently registered engines without changing host logic', async () => {
    const { host, create } = setup();
    const newer = { start: vi.fn(async () => {}), stop: vi.fn(async () => {}) };
    host.registerInstalled({ id: 'future-engine', version: '2', formats: ['gguf'], capabilities: ['chat', 'vision'], create: () => newer });
    expect(host.listCompatible(model)).toHaveLength(2);
    host.setEnabled(true);
    await host.run('future-engine', model, signal(), async () => 'new');
    expect(create).not.toHaveBeenCalled();
    expect(newer.stop).toHaveBeenCalledTimes(1);
  });
  it('cleans up on execution failure or failed startup', async () => {
    const { host, engine, run } = setup();
    host.setEnabled(true);
    await expect(run(vi.fn(async () => { throw new Error('execution failed'); }))).rejects.toThrow('execution failed');
    engine.start.mockRejectedValueOnce(new Error('startup failed'));
    await expect(run()).rejects.toThrow('startup failed');
    expect(engine.stop).toHaveBeenCalledTimes(2);
  });
  it('blocks overlapping runs and rejects new work after disabling', async () => {
    const { host, engine, run } = setup();
    host.setEnabled(true);
    let finish!: (value: string) => void;
    const active = run(vi.fn(() => new Promise<string>(resolve => { finish = resolve; })));
    await Promise.resolve();
    await expect(run()).rejects.toThrow('LOCAL_AI_BUSY');
    host.setEnabled(false);
    await expect(run()).rejects.toThrow('LOCAL_AI_DISABLED');
    finish('ok');
    await expect(active).resolves.toBe('ok');
    expect(engine.stop).toHaveBeenCalledTimes(1);
  });
  it('does not launch a pre-cancelled request', async () => {
    const { host, create } = setup();
    host.setEnabled(true);
    const controller = new AbortController();
    controller.abort();
    await expect(host.run('test-engine', model, controller.signal, async () => 'ok')).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
  it('blocks another launch if cleanup fails until cleanup is retried', async () => {
    const { host, engine, create, run } = setup();
    host.setEnabled(true);
    engine.stop.mockRejectedValueOnce(new Error('stop failed'));
    await expect(run()).rejects.toThrow('stop failed');
    await expect(run()).rejects.toThrow('LOCAL_AI_CLEANUP_REQUIRED');
    expect(create).toHaveBeenCalledTimes(1);
    await host.retryCleanup();
    await expect(run()).resolves.toBe('ok');
  });
});
