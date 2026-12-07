import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import type { AccountSessionService } from './security/accountSession/accountSessionService';
import type { AccountModelSelectionVault } from './security/accountSession/accountModelSelectionVault';
import type { TomnyHostedModelSource } from './tomnyHostedModelSource';
import {
  TOMNY_HOSTED_MODEL_CHANNELS,
  type TomnyHostedBridgeResult,
  type TomnyHostedCatalogSnapshot,
  type TomnyHostedSelection,
} from '@/common/types/provider/tomnyHostedModelChannels';

export type TomnyHostedModelBridgeOptions = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  accountSession: AccountSessionService;
  selectionVault: AccountModelSelectionVault;
  source?: TomnyHostedModelSource;
  verifySender(event: IpcMainInvokeEvent): boolean;
  now?: () => Date;
}>;

const bounded = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/\p{Cc}/u.test(value);

const safeFailure = <T>(code: string): TomnyHostedBridgeResult<T> => ({
  ok: false,
  error: { code },
});

const errorCode = (error: unknown): string => {
  const record = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {};
  return typeof record.code === 'string' ? record.code : 'TOMNY_HOSTED_REQUEST_FAILED';
};

export const registerTomnyHostedModelBridge = (options: TomnyHostedModelBridgeOptions): (() => void) => {
  const now = options.now ?? (() => new Date());
  const resolveAccount = (event: IpcMainInvokeEvent): string | undefined => {
    if (!options.verifySender(event)) return undefined;
    try {
      return options.accountSession.requireOnlineSession().accountId;
    } catch {
      return undefined;
    }
  };
  const requireSource = (): TomnyHostedModelSource => {
    if (!options.source) throw Object.assign(new Error('Hosted models are not configured.'), {
      code: 'TOMNY_HOSTED_CONFIGURATION_INVALID',
    });
    return options.source;
  };
  const readSelection = async (accountId: string): Promise<TomnyHostedSelection> => {
    const saved = await options.selectionVault.load(accountId);
    return saved?.targetId === 'tomny-hosted'
      ? { modelId: saved.modelKey, updatedAt: saved.updatedAt }
      : {};
  };

  options.ipcMain.handle(TOMNY_HOSTED_MODEL_CHANNELS.catalog, async (event) => {
    const accountId = resolveAccount(event);
    if (!accountId) return safeFailure<TomnyHostedCatalogSnapshot>(
      options.verifySender(event) ? 'TOMNY_HOSTED_AUTH_REQUIRED' : 'TOMNY_HOSTED_SENDER_UNTRUSTED'
    );
    try {
      const source = requireSource();
      const [catalogResult, balanceResult, selectionResult] = await Promise.allSettled([
        source.listModels(),
        source.getBalance(),
        readSelection(accountId),
      ]);
      if (catalogResult.status === 'rejected') return safeFailure<TomnyHostedCatalogSnapshot>(errorCode(catalogResult.reason));
      return {
        ok: true,
        data: {
          catalog: catalogResult.value,
          availability: catalogResult.value.models.length > 0 ? 'available' : 'no-approved-models',
          ...(balanceResult.status === 'fulfilled' ? { balance: balanceResult.value } : { balanceError: errorCode(balanceResult.reason) }),
          ...(selectionResult.status === 'fulfilled' && selectionResult.value.modelId
            ? { selectedModelId: selectionResult.value.modelId }
            : {}),
        },
      };
    } catch (error) {
      return safeFailure<TomnyHostedCatalogSnapshot>(errorCode(error));
    }
  });

  options.ipcMain.handle(TOMNY_HOSTED_MODEL_CHANNELS.selection, async (event) => {
    const accountId = resolveAccount(event);
    if (!accountId) return safeFailure<TomnyHostedSelection>(
      options.verifySender(event) ? 'TOMNY_HOSTED_AUTH_REQUIRED' : 'TOMNY_HOSTED_SENDER_UNTRUSTED'
    );
    try {
      return { ok: true, data: await readSelection(accountId) };
    } catch (error) {
      return safeFailure<TomnyHostedSelection>(errorCode(error));
    }
  });

  options.ipcMain.handle(TOMNY_HOSTED_MODEL_CHANNELS.select, async (event, raw: unknown) => {
    const accountId = resolveAccount(event);
    if (!accountId) return safeFailure<TomnyHostedSelection>(
      options.verifySender(event) ? 'TOMNY_HOSTED_AUTH_REQUIRED' : 'TOMNY_HOSTED_SENDER_UNTRUSTED'
    );
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).length !== 1 || !bounded((raw as Record<string, unknown>).modelId, 80)) {
      return safeFailure<TomnyHostedSelection>('TOMNY_HOSTED_REQUEST_INVALID');
    }
    const modelId = (raw as { modelId: string }).modelId;
    try {
      const catalog = await requireSource().listModels();
      if (!catalog.models.some((model) => model.id === modelId)) {
        return safeFailure<TomnyHostedSelection>('TOMNY_HOSTED_MODEL_NOT_FOUND');
      }
      const updatedAt = now().toISOString();
      await options.selectionVault.save({
        schemaVersion: 1,
        accountId,
        targetId: 'tomny-hosted',
        modelKey: modelId,
        updatedAt,
      });
      return { ok: true, data: { modelId, updatedAt } };
    } catch (error) {
      return safeFailure<TomnyHostedSelection>(errorCode(error));
    }
  });

  return () => {
    Object.values(TOMNY_HOSTED_MODEL_CHANNELS).forEach((channel) => options.ipcMain.removeHandler(channel));
  };
};
