import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listProfiles: vi.fn(),
  listCatalog: vi.fn(),
  createProfile: vi.fn(),
  updateProfile: vi.fn(),
  archiveProfile: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  navigate: vi.fn(),
  mutate: vi.fn(),
  resetPipeline: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      listHarnessProfiles: { invoke: mocks.listProfiles },
      listHarnessCatalog: { invoke: mocks.listCatalog },
      createHarnessProfile: { invoke: mocks.createProfile },
      updateHarnessProfile: { invoke: mocks.updateProfile },
      archiveHarnessProfile: { invoke: mocks.archiveProfile },
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('swr', () => ({ mutate: mocks.mutate }));
vi.mock('@/renderer/pages/integrations/store/StoreControls', () => ({
  StoreControls: () => <div data-testid='store-controls' />,
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/PipelineStageList', () => ({
  PipelineStageList: () => <div data-testid='pipeline-stage-list' />,
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/PipelineStageInspector', () => ({
  PipelineStageInspector: () => <div data-testid='pipeline-stage-inspector' />,
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/usePipelineEditor', () => ({
  usePipelineEditor: () => ({
    loading: false,
    simulating: false,
    simulation: null,
    reset: mocks.resetPipeline,
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const ReactModule = await import('react');
  const Button = ({ children, onClick, disabled, loading, ...props }: any) => (
    <button type='button' disabled={disabled || loading} onClick={onClick} {...props}>
      {children}
    </button>
  );
  const Input = Object.assign(
    ({ value, onChange, disabled, ...props }: any) => (
      <input value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} {...props} />
    ),
    {
      TextArea: ({ value, onChange, disabled, ...props }: any) => (
        <textarea value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} {...props} />
      ),
    }
  );
  const Tabs = Object.assign(
    ({ activeTab, onChange, children }: any) => (
      <div>
        <nav>
          {['pipeline', 'toolset', 'execution'].map((key) => (
            <button type='button' key={key} onClick={() => onChange(key)}>
              {key}
            </button>
          ))}
        </nav>
        {ReactModule.Children.toArray(children).find((child: any) => String(child.key).endsWith(activeTab)) ?? null}
      </div>
    ),
    { TabPane: ({ children, title }: any) => <section aria-label={String(title)}>{children}</section> }
  );
  const Select = ({ value, onChange, options, disabled }: any) => (
    <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {options.map((option: any) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
  const Modal = ({ visible, title, children, onOk, onCancel }: any) =>
    visible ? (
      <div role='dialog' aria-label={String(title)}>
        {children}
        {onOk && (
          <button type='button' onClick={onOk}>
            confirm
          </button>
        )}
        {onCancel && (
          <button type='button' onClick={onCancel}>
            cancel
          </button>
        )}
      </div>
    ) : null;
  return {
    Button,
    Card: ({ children, title, extra }: any) => (
      <section>
        <h2>{title}</h2>
        {extra}
        {children}
      </section>
    ),
    Input,
    Message: { success: mocks.success, error: mocks.error },
    Modal,
    Select,
    Spin: ({ children }: any) => <div>{children}</div>,
    Tabs,
    Tag: ({ children }: any) => <span>{children}</span>,
  };
});

import HarnessCenter from '@/renderer/pages/settings/components/HarnessCenter';
import { DEFAULT_HARNESS_EXECUTION, DEFAULT_HARNESS_TOOLSET } from '@/common/types/harness';

const pipeline = {
  schemaVersion: 1 as const,
  id: 'default-pipeline',
  name: 'Default',
  enabled: true,
  stages: [],
};
const catalog = {
  toolsets: [{ id: 'custom.tools', title: 'Custom tools', description: 'Scoped tools' }],
  executions: [{ id: 'custom.logic', title: 'Custom logic', description: 'Custom execution' }],
  stages: [],
  mechanisms: [],
};
const savedProfile = {
  schemaVersion: 1 as const,
  id: 'harness-1',
  name: 'Code',
  description: 'Code tasks',
  revision: 3,
  pipeline,
  toolsetId: DEFAULT_HARNESS_TOOLSET,
  executionId: DEFAULT_HARNESS_EXECUTION,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listProfiles.mockResolvedValue([savedProfile]);
  mocks.listCatalog.mockResolvedValue(catalog);
    mocks.createProfile.mockImplementation(async (draft: any) => {
    const result = { schemaVersion: 1, id: 'harness-new', revision: 1, ...draft };
    mocks.listProfiles.mockResolvedValue([savedProfile, result]);
    return result;
  });
  mocks.updateProfile.mockImplementation(async ({ id, revision, draft }: any) => {
    const result = { schemaVersion: 1, id, revision: revision + 1, ...draft };
    mocks.listProfiles.mockResolvedValue([result]);
    return result;
  });
  mocks.archiveProfile.mockResolvedValue(undefined);
  mocks.mutate.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('Harness Custom settings', () => {
  it('loads saved profiles and edits pipeline, toolset and execution in one saved revision', async () => {
    render(<HarnessCenter defaultPipeline={pipeline} />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'settings.harnessCenter.version' })).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.version' }));

    expect(screen.getByTestId('harness-pipeline-editor')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'toolset' }));
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom.tools' } });

    fireEvent.click(screen.getByRole('button', { name: 'execution' }));
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'custom.logic' } });

    fireEvent.change(screen.getByLabelText('settings.harnessCenter.name'), { target: { value: 'Research harness' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));

    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledOnce());
    expect(mocks.updateProfile).toHaveBeenCalledWith({
      id: 'harness-1',
      revision: 3,
      draft: expect.objectContaining({
        name: 'Research harness',
        toolsetId: 'custom.tools',
        executionId: 'custom.logic',
        pipeline,
      }),
    });
    await waitFor(() => expect(mocks.success).toHaveBeenCalledOnce());
  });

    it('does not claim a successful save when readback disagrees and allows discarding the draft', async () => {
    mocks.updateProfile.mockImplementationOnce(async ({ id, revision, draft }) => ({ schemaVersion: 1, id, revision: revision + 1, ...draft }));
    render(<HarnessCenter defaultPipeline={pipeline} />);
    fireEvent.click(await screen.findByRole('button', { name: 'settings.harnessCenter.version' }));
    fireEvent.change(screen.getByLabelText('settings.harnessCenter.name'), { target: { value: 'Unsaved change' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
    expect(mocks.success).not.toHaveBeenCalled();
    expect(screen.getByLabelText('settings.harnessCenter.name')).toHaveValue('Unsaved change');
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.discard' }));
    expect(screen.getByLabelText('settings.harnessCenter.name')).toHaveValue('Code');
  });

  it('imports a schema-v1 harness as a draft and does not persist until Save', async () => {
    render(<HarnessCenter defaultPipeline={pipeline} />);
    await waitFor(() => expect(mocks.listProfiles).toHaveBeenCalled());
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const imported = new File(
      [
        JSON.stringify({
          schemaVersion: 1,
          name: 'Imported',
          description: 'Imported draft',
          pipeline,
          toolsetId: DEFAULT_HARNESS_TOOLSET,
          executionId: DEFAULT_HARNESS_EXECUTION,
        }),
      ],
      'import.harness.json',
      { type: 'application/json' }
    );
    fireEvent.change(input, { target: { files: [imported] } });

    await waitFor(() => expect(screen.getByLabelText('settings.harnessCenter.name')).toHaveValue('Imported'));
    expect(mocks.createProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));
    await waitFor(() =>
      expect(mocks.createProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Imported' }))
    );
  });
});
