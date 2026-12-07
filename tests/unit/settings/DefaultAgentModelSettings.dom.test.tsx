import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DefaultAgentModelSettings from '@/renderer/pages/settings/components/DefaultAgentModelSettings';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(), set: vi.fn(), remove: vi.fn(), setLocal: vi.fn(), subscribe: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock('@/common/config/configService', () => ({ configService: mocks }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' } }) }));
vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useProvidersQuery: () => ({
    data: [
      { id: 'p1', name: 'Provider one', models: ['model-a', 'model-b', 'disabled-model'], model_enabled: { 'disabled-model': false } },
      { id: 'p2', name: 'Disabled provider', models: ['excluded'], enabled: false },
    ],
    mutate: mocks.mutate,
  }),
}));
vi.mock('@/renderer/pages/guid/utils/modelUtils', () => ({
  getAvailableModels: (provider: { models: string[]; model_enabled?: Record<string, boolean> }) =>
    provider.models.filter((model) => provider.model_enabled?.[model] !== false),
}));

const first = { id: 'p1', use_model: 'model-a' };
const second = { id: 'p1', use_model: 'model-b' };
const key = (selection: typeof first) => JSON.stringify([selection.id, selection.use_model]);
const select = () => screen.getByRole('combobox', { name: 'Default conversation model' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.refresh.mockResolvedValue(first);
  mocks.set.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
  mocks.subscribe.mockReturnValue(() => undefined);
  mocks.mutate.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('Default model Settings', () => {
  it('reads the saved model and writes only an available model, then verifies persistence', async () => {
    render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(first)));
    expect(screen.queryByRole('option', { name: /disabled-model|excluded/ })).not.toBeInTheDocument();
    expect(select()).toHaveAttribute('data-tomny-guide', 'settings.model.defaultModel');
    mocks.refresh.mockResolvedValue(second);
    fireEvent.change(select(), { target: { value: key(second) } });
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('tomnyagentic.defaultModel', second));
    await waitFor(() => expect(select()).toHaveValue(key(second)));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('restores the actual readback when the backend does not save the requested model', async () => {
    render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(first)));
    fireEvent.change(select(), { target: { value: key(second) } });
    await screen.findByRole('alert');
    expect(select()).toHaveValue(key(first));
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });
    it('reloads the persisted default model after the Settings surface remounts', async () => {
    const firstRender = render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(first)));
    mocks.refresh.mockResolvedValue(second);
    fireEvent.change(select(), { target: { value: key(second) } });
    await waitFor(() => expect(select()).toHaveValue(key(second)));

    firstRender.unmount();
    render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(second)));
  });

  it('restores the previous model when the save request fails', async () => {
    mocks.set.mockRejectedValueOnce(new Error('write denied'));
    render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(first)));
    fireEvent.change(select(), { target: { value: key(second) } });
    await screen.findByRole('alert');
    expect(select()).toHaveValue(key(first));
    expect(mocks.set).toHaveBeenCalledWith('tomnyagentic.defaultModel', second);
  });

  it('disables writes on failed initial read and supports a retry', async () => {
    mocks.refresh.mockRejectedValueOnce(new Error('offline'));
    render(<DefaultAgentModelSettings />);
    await screen.findByRole('alert');
    expect(select()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh model settings' }));
    await waitFor(() => expect(select()).toHaveValue(key(first)));
    expect(select()).toBeEnabled();
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('keeps unavailable saved selections visible and can clear the preference without selecting another model', async () => {
    const missing = { id: 'offline-provider', use_model: 'old-model' };
    mocks.refresh.mockResolvedValueOnce(missing).mockResolvedValueOnce(undefined);
    render(<DefaultAgentModelSettings />);
    await waitFor(() => expect(select()).toHaveValue(key(missing)));
    expect(screen.getByRole('option', { name: /old-model/ })).toBeDisabled();
    await act(async () => fireEvent.change(select(), { target: { value: '' } }));
    expect(mocks.remove).toHaveBeenCalledWith('tomnyagentic.defaultModel');
    expect(select()).toHaveValue('');
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
