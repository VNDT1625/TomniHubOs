/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IProvider, TProviderWithModel } from '@/common/config/storage';
import { TOMNI_GATEWAY_PROVIDER_ID } from '@/common/router9';
import { useGuidModelSelection } from '@/renderer/pages/guid/hooks/useGuidModelSelection';
import { getGuidReasoningEfforts } from '@/renderer/pages/guid/utils/modelUtils';

const { configGet, configSet, providers } = vi.hoisted(() => ({
  configGet: vi.fn(),
  configSet: vi.fn(),
  providers: [
    {
      id: 'tomni-model-gateway',
      name: 'Tomny Gateway',
      platform: 'openai',
                  models: ['gateway-model', 'plain-model', 'ag/claude-sonnet-4-6'],
      model_reasoning_efforts: { 'gateway-model': ['low', 'medium', 'high', 'max'] },
    },
  ] as IProvider[],
}));

vi.mock('@/common/config/configService', () => ({ configService: { get: configGet, set: configSet } }));
vi.mock('@/renderer/hooks/agent/useGoogleAuthModels', () => ({ useGoogleAuthModels: () => ({ isGoogleAuth: false }) }));
vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({ useProvidersQuery: () => ({ data: providers }) }));

describe('useGuidModelSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configGet.mockReturnValue({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'gateway-model', reasoning_effort: 'high' });
    configSet.mockResolvedValue(undefined);
  });

    it('derives different effort options from the selected model, with Auto for unknown models', () => {
    expect(getGuidReasoningEfforts({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'gateway-model', model_reasoning_efforts: providers[0].model_reasoning_efforts })).toEqual(['low', 'medium', 'high', 'max']);
    expect(getGuidReasoningEfforts({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'plain-model' })).toEqual([]);
        expect(getGuidReasoningEfforts({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'o3' })).toEqual(['low', 'medium', 'high']);
    expect(getGuidReasoningEfforts({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'ag/claude-sonnet-4-6' })).toEqual(['low', 'medium', 'high', 'max']);
    expect(getGuidReasoningEfforts({ id: TOMNI_GATEWAY_PROVIDER_ID, use_model: 'ag/claude-sonnet-4-6', model_reasoning_efforts: { 'ag/claude-sonnet-4-6': ['medium'] } })).toEqual(['medium']);
    expect(getGuidReasoningEfforts({ id: 'auto', use_model: 'auto' })).toEqual([]);
  });

    it('persists Claude Sonnet 4.6 effort through the managed Gateway route', async () => {
    const { result } = renderHook(() => useGuidModelSelection());
    await waitFor(() => expect(result.current.current_model?.id).toBe(TOMNI_GATEWAY_PROVIDER_ID));
    await act(async () => {
      await result.current.setCurrentModel({ ...providers[0], use_model: 'ag/claude-sonnet-4-6' } as TProviderWithModel);
    });
    await act(async () => { await result.current.setReasoningEffort('max'); });
    expect(result.current.current_model).toMatchObject({
      use_model: 'ag/claude-sonnet-4-6', reasoning_effort: 'max',
    });
    expect(configSet).toHaveBeenLastCalledWith('tomnyagentic.defaultModel', {
      id: TOMNI_GATEWAY_PROVIDER_ID,
      use_model: 'ag/claude-sonnet-4-6',
      reasoning_effort: 'max',
    });
  });

  it('restores and persists the managed gateway reasoning effort', async () => {
    const { result } = renderHook(() => useGuidModelSelection());
    await waitFor(() => expect(result.current.current_model).toMatchObject({
      id: TOMNI_GATEWAY_PROVIDER_ID,
      use_model: 'gateway-model',
      reasoning_effort: 'high',
    }));

    await act(async () => {
      await (result.current as unknown as { setReasoningEffort: (effort: 'max') => Promise<void> }).setReasoningEffort('max');
    });

    expect(configSet).toHaveBeenLastCalledWith('tomnyagentic.defaultModel', {
      id: TOMNI_GATEWAY_PROVIDER_ID,
      use_model: 'gateway-model',
      reasoning_effort: 'max',
        } satisfies Pick<TProviderWithModel, 'id' | 'use_model' | 'reasoning_effort'>);
    await act(async () => {
      await result.current.setReasoningEffort(undefined);
    });
    expect(result.current.current_model?.reasoning_effort).toBeUndefined();
        expect(configSet).toHaveBeenLastCalledWith('tomnyagentic.defaultModel', {
      id: TOMNI_GATEWAY_PROVIDER_ID,
      use_model: 'gateway-model',
    });
    await act(async () => {
      await result.current.setCurrentModel({
        ...providers[0], use_model: 'plain-model', reasoning_effort: 'high',
      } as TProviderWithModel);
    });
    expect(result.current.current_model?.reasoning_effort).toBeUndefined();
    expect(configSet).toHaveBeenLastCalledWith('tomnyagentic.defaultModel', {
      id: TOMNI_GATEWAY_PROVIDER_ID,
      use_model: 'plain-model',
    });
    await act(async () => {
      await result.current.setReasoningEffort('max');
    });
    expect(result.current.current_model?.reasoning_effort).toBeUndefined();
  });
});
