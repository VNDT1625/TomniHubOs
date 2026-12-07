import { bridge } from '@office-ai/platform';

export type TomnyHostedModelDto = Readonly<{
  id: string;
  name: string;
  capabilities: Readonly<{ thinking: boolean; vision: boolean; tools: boolean }>;
  pricing: Readonly<{ unit: 'TOM/1K_TOTAL_TOKENS'; priceTOM: number }>;
}>;
export type TomnyHostedCatalogDto = Readonly<{
  version: number;
  currency: 'TOM';
  pricingUnit: 'TOM/1K_TOTAL_TOKENS';
  rounding: 'CEIL_TO_0.000001_TOM';
  models: readonly TomnyHostedModelDto[];
}>;
export type TomnyHostedBalanceDto = Readonly<{ balanceTOM: number; currency: 'TOM'; updatedAt: string }>;
export type TomnyHostedBalanceUpdate =
  | Readonly<{ status: 'refreshed'; balance: TomnyHostedBalanceDto }>
  | Readonly<{ status: 'unavailable'; error: Readonly<{ code: string }> }>;
export type TomnyHostedBridgeError = Readonly<{ code: string }>;
export type TomnyHostedBridgeResult<T> =
  | Readonly<{ ok: true; data: T }>
  | Readonly<{ ok: false; error: TomnyHostedBridgeError }>;

export type TomnyHostedCatalogSnapshot = Readonly<{
  catalog: TomnyHostedCatalogDto;
  availability: 'available' | 'no-approved-models';
  balance?: TomnyHostedBalanceDto;
  balanceError?: string;
  selectedModelId?: string;
}>;

export type TomnyHostedSelection = Readonly<{ modelId?: string; updatedAt?: string }>;
export const TOMNY_HOSTED_MODEL_CHANNELS = {
  catalog: 'tomny-hosted-model.catalog',
  selection: 'tomny-hosted-model.selection',
  select: 'tomny-hosted-model.select',
  balanceUpdated: 'tomny-hosted-model.balance-updated',
} as const;

const balanceUpdatedEmitter = bridge.buildEmitter<unknown>(TOMNY_HOSTED_MODEL_CHANNELS.balanceUpdated);

export const tomnyHostedModelChannels = {
  catalog: bridge.buildProvider<TomnyHostedBridgeResult<TomnyHostedCatalogSnapshot>, void>(
    TOMNY_HOSTED_MODEL_CHANNELS.catalog
  ),
  selection: bridge.buildProvider<TomnyHostedBridgeResult<TomnyHostedSelection>, void>(
    TOMNY_HOSTED_MODEL_CHANNELS.selection
  ),
  select: bridge.buildProvider<TomnyHostedBridgeResult<TomnyHostedSelection>, { modelId: string }>(
    TOMNY_HOSTED_MODEL_CHANNELS.select
  ),
  balanceUpdated: {
    on(callback: (update: TomnyHostedBalanceUpdate) => void): () => void {
      return balanceUpdatedEmitter.on((payload) => callback(payload as TomnyHostedBalanceUpdate));
    },
    emit(update: TomnyHostedBalanceUpdate): void {
      balanceUpdatedEmitter.emit(update);
    },
  },
};
