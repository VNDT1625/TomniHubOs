import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatPipelineDefinition } from '@/common/types/pipeline';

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
    PipelineStageList: ({ editor }: { editor: { toggle: (id: string, enabled: boolean) => void } }) => (
    <div data-testid='pipeline-stage-list'>
      <button type='button' onClick={() => editor.toggle('stage-1', true)}>Enable pipeline stage</button>
    </div>
  ),
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/PipelineStageInspector', () => ({
  PipelineStageInspector: () => <div data-testid='pipeline-stage-inspector' />,
}));
vi.mock('@/renderer/pages/conversation/components/pipeline/usePipelineEditor', () => ({
    usePipelineEditor: ({ draftDefinition, onDraftChange }: { draftDefinition: ChatPipelineDefinition; onDraftChange?: (definition: ChatPipelineDefinition) => void }) => ({
    loading: false,
    simulating: false,
    simulation: null,
    reset: mocks.resetPipeline,
    toggle: (id: string, enabled: boolean) => onDraftChange?.({
      ...draftDefinition,
            stages: draftDefinition.stages.map((stage) => stage.id === id ? { ...stage, enabled } : stage),
    }),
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
        const Select = ({ value, onChange, options, disabled, ...props }: any) => (
    <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} {...props}>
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
        stages: [{ id: 'stage-1', stageRegistryId: 'builtin:context-builder', phase: 'pre_model' as const, enabled: false }],
};
const contextMechanismId = 'harness-mechanism:' + 'a'.repeat(64);
const catalog = {
  toolsets: [{ id: 'custom.tools', title: 'Custom tools', description: 'Scoped tools' }],
  executions: [{ id: 'custom.logic', title: 'Custom logic', description: 'Custom execution' }],
  stages: [],
  mechanisms: [{ id: contextMechanismId, slot: 'builtin:context-builder', title: 'Custom context', description: 'Custom context builder' }],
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
  it('saves pipeline, toolset, execution and mechanism choices in one verified revision', async () => {
    render(<HarnessCenter defaultPipeline={pipeline} />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'settings.harnessCenter.version' })).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.version' }));

                expect(screen.getByTestId('harness-pipeline-editor')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enable pipeline stage' }));
    fireEvent.click(screen.getByRole('button', { name: 'toolset' }));
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom.tools' } });

    fireEvent.click(screen.getByRole('button', { name: 'execution' }));
                    fireEvent.change(screen.getByRole('combobox', { name: 'settings.harnessCenter.execution' }), { target: { value: 'custom.logic' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'settings.harnessCenter.contextBuilderMechanism' }), { target: { value: contextMechanismId } });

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
                                mechanismOverrides: { 'builtin:context-builder': contextMechanismId },
        pipeline: { ...pipeline, stages: [{ ...pipeline.stages[0], enabled: true }] },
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

        it('reloads the saved profile and selected options after the Settings surface remounts', async () => {
    const firstRender = render(<HarnessCenter defaultPipeline={pipeline} />);
    fireEvent.click(await screen.findByRole('button', { name: 'settings.harnessCenter.version' }));
    fireEvent.click(screen.getByRole('button', { name: 'toolset' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom.tools' } });
    fireEvent.click(screen.getByRole('button', { name: 'execution' }));
            fireEvent.change(screen.getByRole('combobox', { name: 'settings.harnessCenter.execution' }), { target: { value: 'custom.logic' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'settings.harnessCenter.contextBuilderMechanism' }), { target: { value: contextMechanismId } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledOnce());

    firstRender.unmount();
    render(<HarnessCenter defaultPipeline={pipeline} />);
    fireEvent.click(await screen.findByRole('button', { name: 'settings.harnessCenter.version' }));
    fireEvent.click(screen.getByRole('button', { name: 'toolset' }));
    expect(screen.getByRole('combobox')).toHaveValue('custom.tools');
    fireEvent.click(screen.getByRole('button', { name: 'execution' }));
    expect(screen.getByRole('combobox', { name: 'settings.harnessCenter.execution' })).toHaveValue('custom.logic');
    expect(screen.getByRole('combobox', { name: 'settings.harnessCenter.contextBuilderMechanism' })).toHaveValue(contextMechanismId);
  });

      it('shows the empty state only after a successful profile read', async () => {
    mocks.listProfiles.mockResolvedValueOnce([]);
    render(<HarnessCenter defaultPipeline={pipeline} />);
    expect(await screen.findByText('settings.harnessCenter.empty')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'settings.harnessCenter.create' })).toBeEnabled();
  });

  it('shows a load error and recovers through Retry without reporting a save', async () => {
    mocks.listProfiles.mockRejectedValueOnce(new Error('offline'));
    render(<HarnessCenter defaultPipeline={pipeline} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('settings.harnessCenter.empty')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'settings.harnessCenter.version' })).toBeInTheDocument());
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it('does not report success when backend readback fails and keeps the editable draft', async () => {
    render(<HarnessCenter defaultPipeline={pipeline} />);
    fireEvent.click(await screen.findByRole('button', { name: 'settings.harnessCenter.version' }));
    fireEvent.change(screen.getByLabelText('settings.harnessCenter.name'), { target: { value: 'Pending edit' } });
    mocks.listProfiles.mockRejectedValueOnce(new Error('readback offline'));
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
    expect(mocks.success).not.toHaveBeenCalled();
            expect(screen.getByLabelText('settings.harnessCenter.name')).toHaveValue('Pending edit');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
        expect(screen.getByLabelText('settings.harnessCenter.name')).toHaveValue('Pending edit');
  });

  it('recovers a failed package catalog load before allowing a harness save', async () => {
    mocks.listCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    render(<HarnessCenter defaultPipeline={pipeline} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'settings.harnessCenter.version' }));
    fireEvent.change(screen.getByLabelText('settings.harnessCenter.name'), { target: { value: 'Catalog retry' } });
    expect(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'settings.harnessCenter.retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'settings.harnessCenter.saveHarness' })).toBeEnabled();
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
