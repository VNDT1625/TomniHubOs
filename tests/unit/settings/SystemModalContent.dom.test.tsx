import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type FormProps = { children?: React.ReactNode; onValuesChange?: React.FormEventHandler<HTMLFormElement> };
type FormItemProps = { children?: React.ReactNode; label?: React.ReactNode };
type ButtonProps = {
  children?: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
};
type InputNumberProps = {
  value?: number;
  onChange: (value: number | undefined) => void;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  suffix?: React.ReactNode;
  max?: number;
  step?: number;
};
type SwitchProps = { checked?: boolean; onChange: (checked: boolean) => void; disabled?: boolean };
type ContentProps = { content?: React.ReactNode };
type ChildrenProps = { children?: React.ReactNode };
type PreferenceRowProps = { label: string; children?: React.ReactNode };

const state = vi.hoisted(() => ({
  closeToTray: false,
  saveUploadToWorkspace: false,
  autoPreviewOfficeFiles: true,
  promptTimeout: 300,
  agentIdleTimeout: 5,
  startOnBoot: { supported: true, enabled: false, isPackaged: true, platform: 'win32' },
  gpuStatus: { userOverride: 'auto', autoDisabled: false, crashCount: 0, lastCrashAt: null },
}));
const ipc = vi.hoisted(() => ({
  application: {
    getStartOnBootStatus: { invoke: vi.fn() },
    getGpuStatus: { invoke: vi.fn() },
    systemInfo: { invoke: vi.fn() },
    updateSystemInfo: { invoke: vi.fn() },
    restart: { invoke: vi.fn() },
  },
  systemSettings: {
    getCloseToTray: { invoke: vi.fn() },
    setCloseToTray: { invoke: vi.fn() },
    closeToTrayChanged: { on: vi.fn(() => () => undefined) },
    getSaveUploadToWorkspace: { invoke: vi.fn() },
    setSaveUploadToWorkspace: { invoke: vi.fn() },
    getAutoPreviewOfficeFiles: { invoke: vi.fn() },
    setAutoPreviewOfficeFiles: { invoke: vi.fn() },
    getPromptTimeout: { invoke: vi.fn() },
    setPromptTimeout: { invoke: vi.fn() },
    getAgentIdleTimeout: { invoke: vi.fn() },
    setAgentIdleTimeout: { invoke: vi.fn() },
  },
  shell: { openFolderWith: { invoke: vi.fn() } },
}));
const messages = vi.hoisted(() => ({ error: vi.fn() }));
const modalConfirm = vi.fn();
const form = { setFieldsValue: vi.fn(), setFieldValue: vi.fn() };

vi.mock('@/common', () => ({ ipcBridge: ipc }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: String }) }));
vi.mock('swr', () => ({ default: () => ({ data: { workDir: 'C:/Work', cacheDir: 'C:/Cache', logDir: 'C:/Logs' } }) }));
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => true }));
vi.mock('../../settingsViewContext', () => ({ useSettingsViewMode: () => 'page' }));
vi.mock('@arco-design/web-react', () => {
  const Form = Object.assign(
    ({ children, onValuesChange }: FormProps) => <form onChange={onValuesChange}>{children}</form>,
    {
      Item: ({ children, label }: FormItemProps) => (
        <label>
          {label}
          {children}
        </label>
      ),
      useForm: () => [form],
    }
  );
  const Modal = { useModal: () => [{ confirm: modalConfirm }, null] };
  return {
    Alert: ({ content }: ContentProps) => <div role='alert'>{content}</div>,
    Button: ({ children, onClick, disabled }: ButtonProps) => (
      <button disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    Form,
    InputNumber: ({ value, onChange, onBlur, suffix, max, step }: InputNumberProps) => (
      <span>
        <input
          type='number'
          value={value}
          max={max}
          step={step}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
          onBlur={onBlur}
        />
        {suffix}
      </span>
    ),
    Message: messages,
    Modal,
    Switch: ({ checked, onChange, disabled }: SwitchProps) => (
      <input type='checkbox' checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    ),
    Tooltip: ({ children }: ChildrenProps) => <>{children}</>,
  };
});
vi.mock('@icon-park/react', () => ({ FolderSearch: () => <span /> }));
vi.mock('@/renderer/components/base/TomnyScrollArea', () => ({
  default: ({ children }: ChildrenProps) => <div>{children}</div>,
}));
vi.mock('@/renderer/components/base/FeedbackButton', () => ({ default: () => null }));
vi.mock('@/renderer/components/settings/LanguageSwitcher', () => ({
  default: () => <div data-testid='language-switcher' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/DevSettings', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/BackgroundServicesPanel', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/LocalVoicePanel', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/ComponentSetup', () => ({ ComponentCenter: () => null }));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/BlenderDataFolderPanel', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/DefaultWorkspacePanel', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/DirInputItem', () => ({
  default: () => <input aria-label='workDir' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/PreferenceRow', () => ({
  default: ({ label, children }: PreferenceRowProps) => (
    <div data-testid={'row-' + label}>
      <span>{label}</span>
      {children}
    </div>
  ),
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/StorageCenter', () => ({
  default: () => null,
}));

import SystemModalContent from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent';

const row = (key: string) => screen.getByTestId('row-settings.' + key);
const toggle = (key: string) => within(row(key)).getByRole('checkbox');
const numberInput = (key: string) => within(row(key)).getByRole('spinbutton');

describe('SystemModalContent persisted preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.closeToTray = false;
    state.saveUploadToWorkspace = false;
    state.autoPreviewOfficeFiles = true;
    state.promptTimeout = 300;
    state.agentIdleTimeout = 5;
    messages.error.mockReset();
    ipc.application.getStartOnBootStatus.invoke.mockResolvedValue(state.startOnBoot);
    ipc.application.getGpuStatus.invoke.mockResolvedValue(state.gpuStatus);
    ipc.application.systemInfo.invoke.mockResolvedValue({
      workDir: 'C:/Work',
      cacheDir: 'C:/Cache',
      logDir: 'C:/Logs',
    });
    ipc.systemSettings.getCloseToTray.invoke.mockImplementation(async () => state.closeToTray);
    ipc.systemSettings.getSaveUploadToWorkspace.invoke.mockImplementation(async () => state.saveUploadToWorkspace);
    ipc.systemSettings.getAutoPreviewOfficeFiles.invoke.mockImplementation(async () => state.autoPreviewOfficeFiles);
    ipc.systemSettings.getPromptTimeout.invoke.mockImplementation(async () => state.promptTimeout);
    ipc.systemSettings.getAgentIdleTimeout.invoke.mockImplementation(async () => state.agentIdleTimeout);
    ipc.systemSettings.setCloseToTray.invoke.mockImplementation(async ({ enabled }) => {
      state.closeToTray = enabled;
    });
    ipc.systemSettings.setSaveUploadToWorkspace.invoke.mockImplementation(async ({ enabled }) => {
      state.saveUploadToWorkspace = enabled;
    });
    ipc.systemSettings.setAutoPreviewOfficeFiles.invoke.mockImplementation(async ({ enabled }) => {
      state.autoPreviewOfficeFiles = enabled;
    });
    ipc.systemSettings.setPromptTimeout.invoke.mockImplementation(async ({ seconds }) => {
      state.promptTimeout = seconds;
    });
    ipc.systemSettings.setAgentIdleTimeout.invoke.mockImplementation(async ({ minutes }) => {
      state.agentIdleTimeout = minutes;
    });
  });
  afterEach(cleanup);

    it('renders one Guide anchor per supported system setting', async () => {
    const { container } = render(<SystemModalContent />);
    await waitFor(() => expect(ipc.systemSettings.getCloseToTray.invoke).toHaveBeenCalled());
    for (const target of ['settings.profile.language', 'settings.system.startOnBoot', 'settings.close_to_tray', 'settings.system.closeToTray', 'settings.system.promptTimeout', 'settings.system.agentIdleTimeout', 'settings.system.saveUploadToWorkspace', 'settings.system.autoPreviewOfficeFiles']) {
      expect(container.querySelectorAll(`[data-tomny-guide="${target}"]`)).toHaveLength(1);
    }
  });

  it('loads persisted values and defaults through the IPC read path', async () => {
    state.closeToTray = true;
    state.saveUploadToWorkspace = true;
    state.autoPreviewOfficeFiles = false;
    state.promptTimeout = 480;
    state.agentIdleTimeout = 12;
    render(<SystemModalContent />);
    await waitFor(() => expect(toggle('closeToTray')).toBeChecked());
    expect(toggle('saveUploadToWorkspace')).toBeChecked();
    expect(toggle('autoPreviewOfficeFiles')).not.toBeChecked();
    expect(numberInput('promptTimeout')).toHaveValue(480);
    expect(numberInput('agentIdleTimeout')).toHaveValue(12);
    expect(ipc.systemSettings.getCloseToTray.invoke).toHaveBeenCalledOnce();
    expect(ipc.systemSettings.getPromptTimeout.invoke).toHaveBeenCalledOnce();
  });

  it('persists all reversible switches and verifies the stored values on readback', async () => {
    render(<SystemModalContent />);
    await waitFor(() => expect(toggle('closeToTray')).toBeInTheDocument());
    fireEvent.click(toggle('closeToTray'));
    fireEvent.click(toggle('saveUploadToWorkspace'));
    fireEvent.click(toggle('autoPreviewOfficeFiles'));
    await waitFor(() => {
      expect(state.closeToTray).toBe(true);
      expect(state.saveUploadToWorkspace).toBe(true);
      expect(state.autoPreviewOfficeFiles).toBe(false);
    });
    expect(ipc.systemSettings.setCloseToTray.invoke).toHaveBeenCalledWith({ enabled: true });
    expect(ipc.systemSettings.setSaveUploadToWorkspace.invoke).toHaveBeenCalledWith({ enabled: true });
    expect(ipc.systemSettings.setAutoPreviewOfficeFiles.invoke).toHaveBeenCalledWith({ enabled: false });
  });

  it('clamps prompt and idle timeout to supported ranges before persisting', async () => {
    render(<SystemModalContent />);
    const prompt = numberInput('promptTimeout');
    const idle = numberInput('agentIdleTimeout');
    await waitFor(() => expect(prompt).toHaveValue(300));
    fireEvent.change(prompt, { target: { value: '5' } });
    fireEvent.blur(prompt);
    fireEvent.change(idle, { target: { value: '90' } });
    fireEvent.blur(idle);
    await waitFor(() => {
      expect(state.promptTimeout).toBe(30);
      expect(state.agentIdleTimeout).toBe(60);
    });
    expect(ipc.systemSettings.setPromptTimeout.invoke).toHaveBeenCalledWith({ seconds: 30 });
    expect(ipc.systemSettings.setAgentIdleTimeout.invoke).toHaveBeenCalledWith({ minutes: 60 });
  });

  it('restores the previous timeout values when persistence fails', async () => {
    ipc.systemSettings.setPromptTimeout.invoke.mockRejectedValueOnce(new Error('write failed'));
    ipc.systemSettings.setAgentIdleTimeout.invoke.mockRejectedValueOnce(new Error('write failed'));
    render(<SystemModalContent />);
    const prompt = numberInput('promptTimeout');
    const idle = numberInput('agentIdleTimeout');
    await waitFor(() => expect(prompt).toHaveValue(300));
    fireEvent.change(prompt, { target: { value: '600' } });
    fireEvent.blur(prompt);
    fireEvent.change(idle, { target: { value: '15' } });
    fireEvent.blur(idle);
    await waitFor(() => expect(prompt).toHaveValue(300));
    await waitFor(() => expect(idle).toHaveValue(5));
  });

  it('restores switch state and reports a readback mismatch', async () => {
    ipc.systemSettings.getAutoPreviewOfficeFiles.invoke.mockResolvedValue(true);
    render(<SystemModalContent />);
    const preview = toggle('autoPreviewOfficeFiles');
    await waitFor(() => expect(preview).toBeChecked());
    fireEvent.click(preview);
    await waitFor(() => expect(preview).toBeChecked());
    expect(messages.error).toHaveBeenCalledWith('settings.systemSettingUpdateFailed');
  });

  it('restores switch state and reports a write failure', async () => {
    ipc.systemSettings.setAutoPreviewOfficeFiles.invoke.mockRejectedValueOnce(new Error('write failed'));
    render(<SystemModalContent />);
    const preview = toggle('autoPreviewOfficeFiles');
    await waitFor(() => expect(preview).toBeChecked());
    fireEvent.click(preview);
    await waitFor(() => expect(preview).toBeChecked());
    expect(messages.error).toHaveBeenCalledWith('settings.systemSettingUpdateFailed');
  });

  it('shows a persistent load error and retries reading the saved values', async () => {
    ipc.systemSettings.getCloseToTray.invoke.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
    render(<SystemModalContent />);
    expect(await screen.findByRole('alert')).toHaveTextContent('settings.systemSettingsLoadFailed');
    fireEvent.click(screen.getByRole('button', { name: 'settings.systemSettingsRetry' }));
    await waitFor(() => expect(toggle('closeToTray')).toBeChecked());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(ipc.systemSettings.getCloseToTray.invoke).toHaveBeenCalledTimes(2);
  });
});
