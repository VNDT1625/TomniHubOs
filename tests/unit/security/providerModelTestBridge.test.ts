import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { registerProviderModelTestBridge } from '@process/services/security/providerDiscovery/providerModelTestBridge';
import {ProviderExecutionBrokerError} from '@process/services/security/providerExecution/providerExecutionBroker';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';

const setup = (trusted = true) => {
  let actor: string | undefined = 'alice';
  let handler: (event: unknown, raw: unknown) => Promise<unknown>;
  const execute = vi.fn(async (_: unknown) => ({ providerId: 'provider-1', content: 'OK', evidenceRef: 'fixture' }));
  const ipcMain = {
    handle: (_channel: string, fn: typeof handler) => {
      handler = fn;
    },
    removeHandler: vi.fn(),
  } as never;
  registerProviderModelTestBridge({
    ipcMain,
    accountSession: { requireOnlineSession: () => (actor ? { accountId: actor } : undefined) } as never,
    verifySender: () => trusted,
    execute,
  });
  const sender = new EventEmitter();
  const payload = { providerId: 'provider-1', model: 'model-1', confirmed: true };
  return {
    execute,
    payload,
    invoke: (raw: unknown = payload) => handler!({ sender }, raw),
    sender,
    switchActor: (id: string | undefined) => {
      actor = id;
    },
  };
};
describe('explicit live model test', () => {
  it('requires a trusted authenticated caller and explicit confirmation, rejects prompt/endpoint overrides', async () => {
    const untrusted = setup(false);
    await expect(untrusted.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_UNTRUSTED' });
    expect(untrusted.execute).not.toHaveBeenCalled();
    const f = setup();
    await expect(f.invoke({ ...f.payload, confirmed: false })).resolves.toMatchObject({
      ok: false,
      code: 'MODEL_TEST_INVALID_REQUEST',
    });
    await expect(f.invoke({ ...f.payload, prompt: 'custom' })).resolves.toMatchObject({
      ok: false,
      code: 'MODEL_TEST_INVALID_REQUEST',
    });
    await expect(f.invoke({ ...f.payload, baseUrl: 'https://bad.test' })).resolves.toMatchObject({
      ok: false,
      code: 'MODEL_TEST_INVALID_REQUEST',
    });
    f.switchActor(undefined);
    await expect(f.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_ACCOUNT_REQUIRED' });
    expect(f.execute).not.toHaveBeenCalled();
  });
  it('executes exactly one qualified request, returns no provider content, and rate limits duplicates', async () => {
    const f = setup();
    await expect(f.invoke()).resolves.toEqual({ ok: true, latencyMs: expect.any(Number) });
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        model: formatGatewayModelId('provider-1', 'model-1'),
        requireExactModel: true,
        messages: [{ role: 'user', content: 'hi' }],
        modelTest:true,
      })
    );
    await expect(f.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_BUSY' });
    expect(f.execute).toHaveBeenCalledTimes(1);
    await expect(f.invoke({...f.payload,model:'another-model'})).resolves.toMatchObject({ok:true});
    expect(f.execute).toHaveBeenCalledTimes(2);
  });
  it('rejects wrong provider, empty result, and changed account', async () => {
    const f = setup();
    f.execute.mockResolvedValueOnce({ providerId: 'other', content: 'OK', evidenceRef: 'fixture' });
    await expect(f.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_NO_RESPONSE' });
    const empty = setup();
    empty.execute.mockResolvedValueOnce({ providerId: 'provider-1', content: ' ', evidenceRef: 'fixture' });
    await expect(empty.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_NO_RESPONSE' });
    const changed = setup();
    changed.execute.mockImplementationOnce(async () => {
      changed.switchActor('bob');
      return { providerId: 'provider-1', content: 'OK', evidenceRef: 'fixture' };
    });
    await expect(changed.invoke()).resolves.toMatchObject({ ok: false, code: 'MODEL_TEST_CANCELLED' });
  });
    it('preserves known safe API failure codes without exposing upstream content',async()=>{
    for(const code of ['PROVIDER_EXECUTION_AUTH_FAILED','PROVIDER_EXECUTION_NOT_FOUND','PROVIDER_EXECUTION_RATE_LIMITED','PROVIDER_EXECUTION_TIMEOUT']){
      const f=setup();f.execute.mockRejectedValueOnce(new Error(code));expect(await f.invoke()).toEqual({ok:false,code});
    }
  });
    it('returns a timeout even when the executor never resolves, without admitting overlapping requests',async()=>{
    vi.useFakeTimers();
    try{
      const f=setup();let release!:()=>void;
      f.execute.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({providerId:'provider-1',content:'OK',evidenceRef:'fixture'});}));
      const task=f.invoke();await vi.advanceTimersByTimeAsync(30000);
      expect(await task).toEqual({ok:false,code:'PROVIDER_EXECUTION_TIMEOUT'});
      expect(f.sender.listenerCount('destroyed')).toBe(0);
      await expect(f.invoke()).resolves.toMatchObject({ok:false,code:'MODEL_TEST_BUSY'});
      release();await Promise.resolve();
      expect(f.execute).toHaveBeenCalledTimes(1);
      await expect(f.invoke()).resolves.toMatchObject({ok:true});
    }finally{vi.useRealTimers();}
  });
    it('returns the actual numeric HTTP error without exposing an upstream body',async()=>{
    const f=setup();f.execute.mockRejectedValueOnce(new ProviderExecutionBrokerError('PROVIDER_EXECUTION_UPSTREAM_FAILED',503));
    await expect(f.invoke()).resolves.toEqual({ok:false,code:'PROVIDER_EXECUTION_UPSTREAM_FAILED',upstreamStatus:503});
  });
  it('does not expose upstream response or errors and releases the destroyed-listener', async () => {
    const f = setup();
    f.execute.mockRejectedValueOnce(new Error('private fixture'));
    await expect(f.invoke()).resolves.toEqual({ ok: false, code: 'MODEL_TEST_FAILED' });
    expect(f.sender.listenerCount('destroyed')).toBe(0);
  });
});
