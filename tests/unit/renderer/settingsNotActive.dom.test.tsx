import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATION_RULES, type NotificationRules } from '@/common/types/platform/notificationHub';

const ipc = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  stages: vi.fn(),
    definition: vi.fn(),
  harnessList: vi.fn(),
    harnessCreate: vi.fn(),
  harnessUpdate: vi.fn(),
  simulate: vi.fn(),
}));
const hub = vi.hoisted(() => ({ saveRules: vi.fn(), rules: undefined as unknown }));
const config = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  return {
    store,
    whenReady: vi.fn(async () => undefined),
    refresh: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
        get: vi.fn((key: string) => store.get(key)),
    setLocal: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    systemSettings: {
      getNotificationEnabled: { invoke: ipc.get },
      setNotificationEnabled: { invoke: ipc.set },
    },
    conversation: {
      getPipelineAvailableStages: { invoke: ipc.stages },
            getPipelineDefinition: { invoke: ipc.definition },
      listHarnessProfiles: { invoke: ipc.harnessList },
            createHarnessProfile: { invoke: ipc.harnessCreate },
      updateHarnessProfile: { invoke: ipc.harnessUpdate },
      simulatePipeline: { invoke: ipc.simulate },
    },
  },
}));
vi.mock('@/common/types/platform/notificationHub', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/common/types/platform/notificationHub')>()),
  notificationHubChannels: { saveRules: { invoke: hub.saveRules } },
}));
vi.mock('@/common/config/configService', () => ({ configService: config }));
vi.mock('@/renderer/services/notificationService', () => ({
  useNotificationHub: () => ({ settings: { connectors: [], rules: hub.rules } }),
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/ChatPipelineModal', () => ({
  ChatPipelineModal: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid='pipeline-editor'>editor</div> : null,
}));
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AiConfigSettings from '@/renderer/pages/settings/AiConfigSettings';
import NotificationSettings from '@/renderer/pages/settings/NotificationSettings';
import PipelineChatSettings from '@/renderer/pages/settings/PipelineChatSettings';
import PrivacySecuritySettings from '@/renderer/pages/settings/PrivacySecuritySettings';

const rules = (patch: Partial<NotificationRules> = {}): NotificationRules => ({
  ...DEFAULT_NOTIFICATION_RULES,
  ...patch,
});

beforeEach(() => {
  ipc.get.mockReset().mockResolvedValue(true);
  ipc.set.mockReset().mockResolvedValue(undefined);
    ipc.stages.mockReset().mockResolvedValue([]);
  ipc.harnessList.mockReset().mockResolvedValue([]);
    ipc.harnessCreate.mockReset();
  ipc.harnessUpdate.mockReset();
  ipc.simulate.mockReset().mockResolvedValue({ success: true, totalDurationMs: 1, stageMetrics: [], initialContextBytes: 0, finalContextBytes: 0, addedContextBytes: 0, finalQuery: 'probe' });
  ipc.definition.mockReset().mockResolvedValue({
    schemaVersion: 1,
    id: 'default',
    name: 'Default',
    enabled: true,
    stages: [
      { id: 's1', stageRegistryId: 'builtin:tool-schema', phase: 'pre_model', enabled: true },
      { id: 's2', stageRegistryId: 'plugin:custom', phase: 'post_model', enabled: false },
    ],
  });
  hub.saveRules.mockReset().mockImplementation(async (next: unknown) => next);
  hub.rules = rules();
});

describe('settings pages that are not connected yet', () => {
    it('say so and leave every planned switch off the table on the pipeline page', () => {
    render(<PipelineChatSettings />);
    expect(screen.getByTestId('settings-not-active').textContent).toContain('settings.notActive.title');
    const disclosure = screen.getByTestId('settings-not-active').closest('details');
    expect(disclosure).not.toBeNull();
    expect(disclosure?.hasAttribute('open')).toBe(false);
    expect(disclosure?.querySelector('summary')?.textContent).toBe('settings.pipelineSettings.plannedNotice');
    expect(disclosure?.querySelectorAll('button, input, select').length).toBe(0);
  });

  it('privacy and security is connected: policy switches enable after load', async () => {
    render(<PrivacySecuritySettings />);
    expect(screen.queryByTestId('settings-not-active')).toBeNull();
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(3);
    await waitFor(() => expect((switches[0] as HTMLButtonElement).disabled).toBe(false));
  });

    it('presents provider-scoped inference and timeout settings without fake global knobs', () => {
    render(<AiConfigSettings />);
    expect(screen.getByTestId('local-inference-settings')).toHaveTextContent('Direct local OpenAI-compatible engine only');
    expect(screen.getByTestId('tomny-idle-timeout')).toBeInTheDocument();
    expect(screen.queryByText('settings.aiConfigSettings.contextWindowTitle')).toBeNull();
  });
});

describe('device-local security audit',()=>{
  it('reads the bounded summary only on request and renders the counts',async()=>{
    const summary=vi.fn().mockResolvedValue({allow:3,rewrite:1,block:2,sampleSize:6,truncated:false});
    const previous=Object.getOwnPropertyDescriptor(window,'electronAPI');
    Object.defineProperty(window,'electronAPI',{configurable:true,value:{securityAudit:{summary}}});
    try{
      render(<PrivacySecuritySettings/>);
      expect(summary).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('settings.privacySecuritySettings.viewAuditLog'));
      await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('settings.privacySecuritySettings.auditSample: 6'));
      expect(summary).toHaveBeenCalledTimes(1);
    }finally{
      if(previous)Object.defineProperty(window,'electronAPI',previous);
      else Reflect.deleteProperty(window,'electronAPI');
    }
  });
});

describe('the pipeline page', () => {
    it('creates a separate harness from the actual default pipeline', async () => {
    const { Message } = await import('@arco-design/web-react');
    const toast = vi.spyOn(Message, 'success').mockReturnValue({ close: vi.fn() });
    ipc.harnessCreate.mockImplementation(async (draft) => {
      const profile = { ...draft, schemaVersion: 1, id: 'h1', revision: 1 };
      ipc.harnessList.mockResolvedValue([profile]);
      return profile;
    });
    render(<PipelineChatSettings />);
    await screen.findByTestId('pipeline-default-chain');
        fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.create' }));
    const editor = await screen.findByTestId('harness-pipeline-editor');
    expect(ipc.harnessCreate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('settings.harnessCenter.name'), { target: { value: 'Tomny Research' } });
    fireEvent.change(screen.getByLabelText('settings.harnessCenter.purpose'), { target: { value: 'Research with sources' } });
    fireEvent.click(within(editor).getAllByRole('switch')[0]);
    fireEvent.click(screen.getByRole('tab', { name: 'settings.harnessCenter.toolset' }));
    fireEvent.click(screen.getByRole('tab', { name: 'settings.harnessCenter.execution' }));
    expect(ipc.harnessCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));
    await screen.findByRole('button', { name: 'settings.harnessCenter.version' });
    expect(ipc.harnessCreate).toHaveBeenCalledTimes(1);
    expect(ipc.harnessCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Tomny Research', description: 'Research with sources', toolsetId: 'builtin:chat-default', executionId: 'builtin:tomny', pipeline: expect.objectContaining({ id: 'default', stages: expect.arrayContaining([expect.objectContaining({ id: 's1', enabled: false })]) }) }));
    toast.mockRestore();
  });

  it('shows the real default chain and opens the editor for it', async () => {
    render(<PipelineChatSettings />);
    const chain = await screen.findByTestId('pipeline-default-chain');
    expect(ipc.definition).toHaveBeenCalledWith({});
    expect(within(chain).getByText('settings.pipelineSettings.stageOn')).toBeTruthy();
    expect(within(chain).getByText('settings.pipelineSettings.stageOff')).toBeTruthy();
    expect(chain.textContent).toContain('plugin:custom');
    fireEvent.click(screen.getByText('settings.pipelineSettings.editDefault'));
    expect(screen.getByTestId('pipeline-editor')).toBeTruthy();
  });

    it('preserves original stage numbering while grouping input and output', async () => {
    render(<PipelineChatSettings />);
    const chain = await screen.findByTestId('pipeline-default-chain');
    const groups = chain.querySelectorAll('section');
    expect(groups).toHaveLength(2);
    expect(groups[0]?.textContent).toContain('1.');
    expect(groups[0]?.textContent).toContain('settings.pipelineSettings.stageOn');
    expect(groups[1]?.textContent).toContain('2.');
    expect(groups[1]?.textContent).toContain('settings.pipelineSettings.stageOff');
  });

  it('retries loading the actual definition after a transient failure', async () => {
    ipc.definition.mockRejectedValueOnce(new Error('offline'));
    render(<PipelineChatSettings />);
    expect(await screen.findByText('settings.pipelineSettings.loadFailed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(ipc.definition).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('pipeline-default-chain')).toBeTruthy();
    expect(screen.queryByText('settings.pipelineSettings.loadFailed')).toBeNull();
  });
});

describe('the notification page', () => {
  it('retains confirmed banner value and reports a write failure', async()=>{
    ipc.get.mockResolvedValue(false);
    ipc.set.mockRejectedValueOnce(Error('fixture failure'));
    render(<NotificationSettings/>);
    const banner=screen.getByTestId('notification-banner');
    await waitFor(()=>expect(banner).not.toBeDisabled());
    fireEvent.click(banner);
    await screen.findByText('settings.notificationSettings.saveBannerFailed');
    expect(banner).toHaveAttribute('aria-checked','false');
    expect(banner).not.toBeDisabled();
  });
  it('reports rejected rule saves and permits retry without a false success',async()=>{
    hub.saveRules.mockResolvedValueOnce(null);
    render(<NotificationSettings/>);
    const sound=screen.getByTestId('notification-sound');
    await waitFor(()=>expect(sound).not.toBeDisabled());
    fireEvent.click(sound);
    await screen.findByText('settings.notificationSettings.saveRulesFailed');
    expect(sound).toHaveAttribute('aria-checked','true');
    fireEvent.click(sound);
    await waitFor(()=>expect(sound).toHaveAttribute('aria-checked','false'));
  });
  it('reads the real banner setting and writes it back', async () => {
    ipc.get.mockResolvedValueOnce(false).mockResolvedValue(true);
    render(<NotificationSettings />);
    const [banner] = screen.getAllByRole('switch') as HTMLButtonElement[];
    await waitFor(() => expect(banner.getAttribute('aria-checked')).toBe('false'));
    expect((screen.getByTestId('notification-sound') as HTMLButtonElement).disabled).toBe(true);
        await waitFor(() => expect(banner.disabled).toBe(false));
    fireEvent.click(banner);
    expect(ipc.set).toHaveBeenCalledWith({ enabled: true });
    await waitFor(() => expect(banner.getAttribute('aria-checked')).toBe('true'));
    expect(screen.queryByTestId('settings-not-active')).toBeNull();
  });

  it('saves sound, attention, RAM and quiet-hours rules to the notification hub', async () => {
    render(<NotificationSettings />);
    await waitFor(() => expect(ipc.get).toHaveBeenCalled());
        await waitFor(()=>expect(screen.getByTestId('notification-sound')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('notification-sound'));
    expect(hub.saveRules).toHaveBeenLastCalledWith(rules({ sound: false }));
        await waitFor(()=>expect(screen.getByTestId('notification-attention')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('notification-attention'));
    expect(hub.saveRules).toHaveBeenLastCalledWith(rules({ sound:false, bringToFrontOnInput: false }));
        await waitFor(()=>expect(screen.getByTestId('notification-ram')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('notification-ram'));
    expect(hub.saveRules).toHaveBeenLastCalledWith(rules({ sound:false, bringToFrontOnInput:false, ramAlert: false }));
        await waitFor(()=>expect(screen.getByTestId('notification-quiet')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('notification-quiet'));
    expect(hub.saveRules).toHaveBeenLastCalledWith(
      rules({sound:false,bringToFrontOnInput:false,ramAlert:false, quietHours: { ...DEFAULT_NOTIFICATION_RULES.quietHours, enabled: true } })
    );
  });

  it('disables an unknown banner state and retries the read', async () => {
    ipc.get.mockRejectedValue(new Error('offline'));
    render(<NotificationSettings />);
    const [banner] = screen.getAllByRole('switch') as HTMLButtonElement[];
    await waitFor(() => expect(ipc.get).toHaveBeenCalled());
    await screen.findByText('settings.notificationSettings.saveBannerFailed');
    expect(banner.disabled).toBe(true);
    ipc.get.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button',{name:'common.retry'}));
    await waitFor(()=>expect(banner.disabled).toBe(false));
  });
});
