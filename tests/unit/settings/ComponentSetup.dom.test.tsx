import React from 'react';
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ComponentSetupSnapshot } from '@/common/types/platform/componentSetup';

const calls = vi.hoisted(() => ({ inspect: vi.fn(), pull: vi.fn(), cancel: vi.fn(), external: vi.fn(), chromium: vi.fn() }));
vi.mock('@/common', () => ({ ipcBridge: { systemSettings: {
    getComponentSetup: { invoke: calls.inspect },
  changeOptionalChromium: { invoke: calls.chromium },
  pullSetupOllamaModel: { invoke: calls.pull },
  cancelSetupOllamaPull: { invoke: calls.cancel },
} } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => true, openExternalUrl: calls.external }));
import { ComponentCenter } from '@/renderer/components/settings/ComponentSetup';

const snapshot: ComponentSetupSnapshot = {
  components: [
    { id: 'core', required: true, state: 'present' },
    { id: 'laya', required: false, state: 'missing' },
    { id: 'local-llm', required: false, state: 'missing' },
        { id: 'tts', required: false, state: 'missing' },
    { id: 'chromium', required: false, state: 'missing' },
  ],
  packaged: true, ramBytes: 8 * 1024 ** 3, cpuCount: 4, freeDiskBytes: null,
    ollama: { reachable: true, installed: [], active: null },
  chromium: { version:'147.0.7727.15', state:'missing', operation:null, canInstall:true, canRemove:false },
};

beforeEach(() => { vi.clearAllMocks(); window.localStorage.clear(); calls.inspect.mockResolvedValue(snapshot); });
afterEach(cleanup);
describe('component setup screens', () => {
  it('shows missing models with explicit download choices, without downloading on mount', async () => {
    render(<ComponentCenter />);
    await screen.findByText('Local LLM');
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2);
    expect(screen.getByText(/Rule-based protection/)).toBeTruthy();
    expect(calls.pull).not.toHaveBeenCalled();
    expect(calls.external).not.toHaveBeenCalled();
  });
    it('shows Chromium as optional and requires explicit actions in full setup', async () => {
    const {rerender}=render(<ComponentCenter compact />);
    await screen.findByText('Chromium Runtime');
    expect(screen.queryByRole('button',{name:'Download Chromium'})).toBeNull();
    expect(calls.chromium).not.toHaveBeenCalled();
    rerender(<ComponentCenter />);
    const download=await screen.findByRole('button',{name:'Download Chromium'});
    expect(calls.chromium).not.toHaveBeenCalled();
    calls.chromium.mockResolvedValueOnce(undefined);
    fireEvent.click(download);
    await waitFor(()=>expect(calls.chromium).toHaveBeenCalledExactlyOnceWith({action:'install'}));
  });
  it('reports failed inspection without claiming readiness', async () => {
    calls.inspect.mockRejectedValueOnce(new Error('unavailable'));
    render(<ComponentCenter />);
    await screen.findByText(/Unable to inspect the device/);
    expect(screen.queryByText('Local LLM')).toBeNull();
  });
    it('shows a read-only inventory in Quick Setup and explicit controls in Custom Setup', async () => {
    const { rerender } = render(<ComponentCenter compact />);
    await screen.findByText('Local LLM');
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    rerender(<ComponentCenter />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2));
    expect(calls.pull).not.toHaveBeenCalled();
  });
});
