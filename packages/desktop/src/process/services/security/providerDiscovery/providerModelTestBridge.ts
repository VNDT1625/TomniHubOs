import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  PROVIDER_MODEL_TEST_NATIVE_CHANNEL,
  type ProviderModelTestNativeResult,
} from '@/common/types/platform/electron';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import {publicProviderFailure,type PublicProviderFailure} from '@/common/models/providerExecutionError';
import type { AccountSessionService } from '../accountSession/accountSessionService';
import {ProviderExecutionBrokerError,type ProviderExecutionRequest,type ProviderExecutionResult} from '../providerExecution/providerExecutionBroker';

type Options = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  accountSession: AccountSessionService;
  verifySender(event: IpcMainInvokeEvent): boolean;
  execute(request: ProviderExecutionRequest): Promise<ProviderExecutionResult>;
}>;
const parse = (raw: unknown) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const p = raw as Record<string, unknown>;
  if (
    Object.keys(p).length !== 3 ||
    p.confirmed !== true ||
    typeof p.providerId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(p.providerId) ||
    typeof p.model !== 'string' ||
    !p.model.trim() ||
    p.model.trim() !== p.model ||
    p.model.length > 2048 ||
    /\p{Cc}/u.test(p.model)
  )
    return undefined;
  return { providerId: p.providerId, model: p.model };
};

/** A user-initiated, potentially billable smoke test. No raw response text,
 * provider secrets, custom prompts, arbitrary destinations or auto-retry. */
export const registerProviderModelTestBridge = (options: Options): (() => void) => {
  let pending = false;
  const lastStartByModel=new Map<string,number>();
  const currentActor = () => options.accountSession.requireOnlineSession()?.accountId;
  options.ipcMain.handle(
    PROVIDER_MODEL_TEST_NATIVE_CHANNEL,
    async (event, raw): Promise<ProviderModelTestNativeResult> => {
      if (!options.verifySender(event)) return { ok: false, code: 'MODEL_TEST_UNTRUSTED' };
      let owner: string | undefined;
      try {
        owner = currentActor();
      } catch {
        return { ok: false, code: 'MODEL_TEST_ACCOUNT_REQUIRED' };
      }
      if (!owner) return { ok: false, code: 'MODEL_TEST_ACCOUNT_REQUIRED' };
      const input = parse(raw);
      if (!input) return { ok: false, code: 'MODEL_TEST_INVALID_REQUEST' };
      const started=Date.now(),key=JSON.stringify([owner,input.providerId,input.model]);
      for(const [id,time] of lastStartByModel)if(started-time>=10000)lastStartByModel.delete(id);
      if(pending||lastStartByModel.has(key))return {ok:false,code:'MODEL_TEST_BUSY'};
      pending=true;
      lastStartByModel.set(key,started);
      const controller = new AbortController();
      const abort = () => controller.abort();
      let timedOut=false;
      const timeout = setTimeout(()=>{timedOut=true;abort();}, 30_000);
      let resolveAborted:()=>void=()=>{};
      const cancelled=new Promise<undefined>(resolve=>{resolveAborted=()=>resolve(undefined);});
      controller.signal.addEventListener('abort',resolveAborted,{once:true});
      event.sender.once('destroyed', abort);
      try {
        const execution = options.execute({
          model: formatGatewayModelId(input.providerId, input.model),
          requireExactModel: true,
          messages: [{ role: 'user', content: 'hi' }],
          modelTest:true,
          signal: controller.signal,
        });
        // Keep the admission lock until the underlying execution settles, even
        // if a non-cooperative executor ignores cancellation.
        void execution.then(()=>{pending=false;},()=>{pending=false;});
        const result=await Promise.race([execution,cancelled]);
        if(!result||timedOut)return {ok:false,code:timedOut?'PROVIDER_EXECUTION_TIMEOUT':'MODEL_TEST_CANCELLED'};
        if (controller.signal.aborted || currentActor() !== owner) return { ok: false, code: 'MODEL_TEST_CANCELLED' };
        if (result.providerId !== input.providerId || typeof result.content !== 'string' || !result.content.trim())
          return { ok: false, code: 'MODEL_TEST_NO_RESPONSE' };
        return { ok: true, latencyMs: Math.max(0, Date.now() - started) };
      } catch (error) {
        if (controller.signal.aborted) return { ok: false, code: timedOut?'PROVIDER_EXECUTION_TIMEOUT':'MODEL_TEST_CANCELLED' };
        if (error instanceof Error && error.message === 'PROVIDER_EXECUTION_DENIED')
          return { ok: false, code: 'MODEL_TEST_DENIED' };
        if (error instanceof Error && error.message === 'PROVIDER_EXECUTION_UNAVAILABLE')
          return { ok: false, code: 'MODEL_TEST_UNAVAILABLE' };
                const code=publicProviderFailure(error);
        if(code.startsWith('PROVIDER_EXECUTION_')){
          const status=error instanceof ProviderExecutionBrokerError?error.upstreamStatus:undefined;
          return {ok:false,code:code as Extract<PublicProviderFailure,`PROVIDER_EXECUTION_${string}`>,...(typeof status==='number'&&Number.isInteger(status)&&status>=100&&status<=599?{upstreamStatus:status}:{})};
        }
        return { ok: false, code: 'MODEL_TEST_FAILED' };
      } finally {
        clearTimeout(timeout);
        event.sender.removeListener('destroyed', abort);
                controller.signal.removeEventListener('abort',resolveAborted);
        if(!controller.signal.aborted)pending=false;
      }
    }
  );
  return () => options.ipcMain.removeHandler(PROVIDER_MODEL_TEST_NATIVE_CHANNEL);
};
