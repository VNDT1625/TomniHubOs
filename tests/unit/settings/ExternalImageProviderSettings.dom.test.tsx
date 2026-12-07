import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  whenReady: vi.fn(), refresh: vi.fn(), set: vi.fn(), setLocal: vi.fn(),
  success: vi.fn(), error: vi.fn(), revalidate: vi.fn(),
  agents: [
    { id: 'a', backend: 'claude', name: 'Claude', available: true, enabled: true },
    { id: 'b', backend: 'claude', name: 'Duplicate', available: true, enabled: true },
    { id: 'tomny', name: 'Tomny', available: true, enabled: true },
    { id: 'disabled', name: 'Disabled', available: true, enabled: false },
    { id: 'missing', name: 'Missing', available: false, enabled: true },
    { id: 'invalid id', name: 'Invalid', available: true, enabled: true },
  ],
}));
vi.mock('@/common/config/configService', () => ({ configService: mocks }));
vi.mock('@/renderer/hooks/agent/useAgents', () => ({
  useAgents: () => ({ agents: mocks.agents, isLoading: false, revalidate: mocks.revalidate }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@arco-design/web-react', () => ({
  Alert: ({ content }: any) => <p>{content}</p>,
  Card: ({ children }: any) => <section>{children}</section>,
  Button: ({ children, disabled, onClick }: any) => <button disabled={disabled} onClick={onClick}>{children}</button>,
  Message: { success: mocks.success, error: mocks.error },
  Switch: ({ checked, disabled, onChange }: any) => <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />,
  Select: ({ value, disabled, options, onChange }: any) => <select value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>{options.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>,
}));
import ExternalImageProviderSettings from '@/renderer/pages/settings/ExternalImageProviderSettings';

const KEY = 'tools.externalImageAgent';
const DEFAULT = { provider: 'external-cli', agentId: 'auto', autoReturn: true, fallback: true };
const save = () => screen.getByRole('button', { name: 'settings.externalImageProvider.save' });
const refresh = () => screen.getByRole('button', { name: 'settings.externalImageProvider.refresh' });
const switches = () => screen.getAllByRole('checkbox');
const ready = async () => waitFor(() => expect(save()).not.toBeDisabled());

describe('ExternalImageProviderSettings persistence', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.whenReady.mockResolvedValue(undefined);
    mocks.refresh.mockResolvedValue(undefined);
    mocks.set.mockResolvedValue(undefined);
    mocks.revalidate.mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it('defaults to auto with both flags on and filters unavailable, disabled and invalid CLI IDs', async () => {
    render(<ExternalImageProviderSettings />);
    await ready();
    expect(screen.getByRole('combobox')).toHaveValue('auto');
    expect(switches()[0]).toBeChecked();
    expect(switches()[1]).toBeChecked();
    expect(screen.getAllByRole('option').map(o => (o as HTMLOptionElement).value)).toEqual(['auto', 'claude']);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('saves exact draft, reads back persisted value, and restores it on remount', async () => {
    const next = { ...DEFAULT, agentId: 'claude', autoReturn: false, fallback: false };
    const view = render(<ExternalImageProviderSettings />);
    await ready();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'claude' } });
    switches().forEach(s => fireEvent.click(s));
    mocks.set.mockImplementationOnce(async () => { mocks.refresh.mockResolvedValue(next); });
    fireEvent.click(save());
    await waitFor(() => expect(mocks.success).toHaveBeenCalledOnce());
    expect(mocks.set).toHaveBeenCalledWith(KEY, next);
    view.unmount();
    render(<ExternalImageProviderSettings />);
    await ready();
    expect(screen.getByRole('combobox')).toHaveValue('claude');
    switches().forEach(s => expect(s).not.toBeChecked());
  });

  it('keeps previously saved unavailable CLI explicit instead of silently choosing auto', async () => {
    mocks.refresh.mockResolvedValue({ ...DEFAULT, agentId: 'old-cli' });
    render(<ExternalImageProviderSettings />);
    await ready();
    expect(screen.getByRole('combobox')).toHaveValue('old-cli');
    expect(screen.getByRole('option', { name: /old-cli.*unavailable/ })).toBeInTheDocument();
  });

  it('does not announce success when storage returns a different value', async () => {
    mocks.refresh.mockResolvedValue(DEFAULT);
    render(<ExternalImageProviderSettings />);
    await ready();
    fireEvent.click(switches()[0]);
    fireEvent.click(save());
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
    expect(mocks.success).not.toHaveBeenCalled();
    expect(switches()[0]).toBeChecked();
  });

  it('reverts optimistic cache and requires refresh if both save and readback fail', async () => {
    mocks.refresh.mockResolvedValueOnce(DEFAULT).mockRejectedValueOnce(Error('offline'));
    mocks.set.mockRejectedValueOnce(Error('write failed'));
    render(<ExternalImageProviderSettings />);
    await ready();
    fireEvent.click(switches()[1]);
    fireEvent.click(save());
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
    expect(mocks.setLocal).toHaveBeenCalledWith(KEY, DEFAULT);
    expect(save()).toBeDisabled();
    expect(switches()[1]).toBeChecked();
    mocks.refresh.mockResolvedValue(DEFAULT);
    fireEvent.click(refresh());
    await ready();
    expect(mocks.revalidate).toHaveBeenCalledOnce();
  });

  it('blocks writing on initial read failure and permits a retry', async () => {
    mocks.refresh.mockRejectedValueOnce(Error('read failed'));
    render(<ExternalImageProviderSettings />);
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
    expect(save()).toBeDisabled();
    expect(mocks.set).not.toHaveBeenCalled();
    fireEvent.click(refresh());
    await ready();
  });
});
