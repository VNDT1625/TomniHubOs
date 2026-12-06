vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));
import { ConfigProvider } from '@arco-design/web-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GuidActionRow from '@/renderer/pages/guid/components/GuidActionRow';
import ExecutionTargetSwitch from '@/renderer/components/chat/ExecutionTargetSwitch';

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const renderActionRow = (agentSwitcherItems: React.ComponentProps<typeof GuidActionRow>['agentSwitcherItems'], executionTargetNode?:React.ReactNode, variant:'hub'|'default'='hub', harnessSelectorNode?:React.ReactNode, workspacePickerInFooter=false) => {
  const onAgentSwitch = vi.fn();
  render(
    <ConfigProvider>
      <GuidActionRow
                variant={variant}
                executionTargetNode={executionTargetNode}
                harnessSelectorNode={harnessSelectorNode}
        workspacePickerInFooter={workspacePickerInFooter}
        files={[]}
        onFilesUploaded={vi.fn()}
        modelSelectorNode={null}
        selectedAgent='tomnyagentic'
        selectedMode='default'
        onModeSelect={vi.fn()}
        is_presetAgent={false}
        selectedAgentInfo={undefined}
        assistants={[]}
        localeKey='en-US'
        onClosePresetTag={vi.fn()}
        agentSwitcherItems={agentSwitcherItems}
        onAgentSwitch={onAgentSwitch}
        allSkills={[]}
        disabledBuiltinSkills={[]}
        enabledSkills={[]}
        onToggleSkill={vi.fn()}
        mcpServers={[]}
        selectedMcpServerIds={[]}
        onToggleMcpServer={vi.fn()}
        loading={false}
        isButtonDisabled={false}
        onSend={vi.fn()}
      />
    </ConfigProvider>
  );
  return onAgentSwitch;
};

afterEach(cleanup);

describe('GuidActionRow CLI agent selector', () => {
  it.each(['hub','default'] as const)('shows Local / Cloud directly in %s composer',variant=>{
    const change=vi.fn();
    renderActionRow([{key:'tomnyagentic',label:'Tomny',isCurrent:true}],<ExecutionTargetSwitch value='local' onChange={change}/>,variant);
    expect(screen.getByTestId('chat-execution-local')).toHaveAttribute('aria-pressed','true');
    expect(screen.getByTestId('chat-execution-workspace')).toBeVisible();
    expect(screen.getByTestId('chat-execution-workspace')).toHaveTextContent('Cloud');
    fireEvent.click(screen.getByTestId('chat-execution-workspace'));
    expect(change).toHaveBeenCalledWith('workspace');
  });
    it('keeps the Harness selector inside the combined agent menu, not on the toolbar', async()=>{
    const change=vi.fn();
    renderActionRow([{key:'tomnyagentic',label:'Tomny',isCurrent:true}],undefined,'hub',
      <button onClick={change} data-testid='test-harness-control'>Choose Harness</button>);
    expect(screen.queryByTestId('test-harness-control')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'guid.agentSwitcherLabel'}));
    const section=await screen.findByTestId('guid-agent-harness-section');
    const control=section.querySelector<HTMLButtonElement>('[data-testid=test-harness-control]')!;
    expect(control).toBeVisible();
    fireEvent.click(control);
    expect(change).toHaveBeenCalledOnce();
  });
    it('removes the duplicate folder button only when the footer owns the picker', ()=>{
    renderActionRow([{key:'tomnyagentic',label:'Tomny',isCurrent:true}],undefined,'hub',undefined,true);
    expect(screen.queryByRole('button',{name:'guid.workspace.specifyWorkspace'})).toBeNull();
    expect(screen.getByRole('button',{name:'guid.agentSwitcherLabel'})).toBeVisible();
  });
  it('switches the active CLI agent from the Hub composer', async () => {
    const onAgentSwitch = renderActionRow([
      { key: 'tomnyagentic', label: 'Tomny', isCurrent: true },
      { key: 'claude', label: 'Claude', isCurrent: false },
    ]);

    fireEvent.click(screen.getByText('Tomny').closest('button')!);
    fireEvent.click(await screen.findByText('Claude'));

    expect(onAgentSwitch.mock.calls[0]?.[0]).toBe('claude');
  });

  it('provides a stable DOM tooltip target for the composite agent selector', () => {
    renderActionRow([{ key: 'tomnyagentic', label: 'Tomny', isCurrent: true }]);

    const agentButton = screen.getByRole('button', { name: 'guid.agentSwitcherLabel' });

    expect(agentButton.closest('[data-agent-switcher-tooltip-target]')).toBeInstanceOf(HTMLElement);
  });

    it('shows the attachment inventory control before More and toggles it', () => {
    const onToggleAttachments = vi.fn();
    render(
      <ConfigProvider>
        <GuidActionRow
          variant='hub' files={[]} onFilesUploaded={vi.fn()}
          selectedAgent='tomnyagentic' selectedMode='default' onModeSelect={vi.fn()}
          is_presetAgent={false} selectedAgentInfo={undefined} assistants={[]}
          localeKey='en-US' onClosePresetTag={vi.fn()}
          allSkills={[]} disabledBuiltinSkills={[]} enabledSkills={[]}
          onToggleSkill={vi.fn()} mcpServers={[]} selectedMcpServerIds={[]}
          attachmentCount={2} attachmentExpanded={false}
          onToggleAttachments={onToggleAttachments}
          loading={false} isButtonDisabled={false} onSend={vi.fn()}
        />
      </ConfigProvider>
    );
    const toggle = screen.getByRole('button', { name: 'common.attachmentQuickView.showAttachments' });
    expect(toggle).toHaveAttribute('aria-controls', 'attachment-inventory-rail');
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const more = screen.getByRole('button', { name: 'guid.hubHome.shell.more' });
    const send = screen.getByTestId('guid-send-btn');
    expect(toggle.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(more.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(onToggleAttachments).toHaveBeenCalledOnce();
  });

  it('does not render an empty selector when no CLI agent is available', () => {
    renderActionRow([]);

    expect(screen.queryByText('Tomny')).not.toBeInTheDocument();
  });
});

describe('Hub agent/model inline reasoning slider', () => {
  const renderWithModel = (
    reasoningEfforts: Array<'low' | 'medium' | 'high' | 'max'>,
    selectedEffort?: 'low' | 'medium' | 'high' | 'max'
  ) => {
    const onEffortChange = vi.fn();
    const props: React.ComponentProps<typeof GuidActionRow> = {
      variant: 'hub',
      files: [],
      onFilesUploaded: vi.fn(),
      modelSelectorNode: <button type='button'>Gateway Model</button>,
      selectedAgent: 'tomnyagentic',
      selectedMode: 'default',
      onModeSelect: vi.fn(),
      is_presetAgent: false,
      selectedAgentInfo: undefined,
      assistants: [],
      localeKey: 'vi-VN',
      onClosePresetTag: vi.fn(),
      agentSwitcherItems: [{ key: 'tomnyagentic', label: 'Tomny', isCurrent: true }],
      onAgentSwitch: vi.fn(),
      allSkills: [],
      disabledBuiltinSkills: [],
      enabledSkills: [],
      onToggleSkill: vi.fn(),
      mcpServers: [],
      selectedMcpServerIds: [],
      onToggleMcpServer: vi.fn(),
      reasoningEfforts,
      reasoningEffort: selectedEffort,
      onReasoningEffortChange: onEffortChange,
      loading: false,
      isButtonDisabled: false,
      onSend: vi.fn(),
    };
    const view = render(
      <ConfigProvider>
        <GuidActionRow {...props} />
      </ConfigProvider>
    );
    return { onEffortChange, props, ...view };
  };

  it('always shows the discrete slider and current effort directly below Default Model', async () => {
    const { onEffortChange } = renderWithModel(['low', 'medium', 'high'], 'medium');
    expect(screen.queryByTestId('guid-effort-btn')).not.toBeInTheDocument();
    const folder = screen.getByRole('button', { name: 'guid.workspace.specifyWorkspace' });
    const more = screen.getByRole('button', { name: 'guid.hubHome.shell.more' });
    const send = screen.getByTestId('guid-send-btn');
    expect(folder.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(more.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'guid.agentSwitcherLabel' }));
    const current = await screen.findByTestId('guid-effort-current');
    const slider = screen.getByTestId('guid-effort-slider');
    expect(current).toHaveTextContent('settings.router9.reasoning.medium');
    expect(screen.getByText('common.defaultModel').compareDocumentPosition(slider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slider).toHaveValue('2');
    expect(slider).toHaveAttribute('min', '0');
    expect(slider).toHaveAttribute('max', '3');
    expect(slider).toHaveAttribute('step', '1');
    expect(slider).toHaveAttribute('aria-valuetext', 'settings.router9.reasoning.medium');
        expect(screen.getByTestId('guid-effort-option-high')).toBeVisible();
    expect(screen.queryByTestId('guid-effort-auto-only')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guid-effort-option-max')).not.toBeInTheDocument();

    fireEvent.change(slider, { target: { value: '3' } });
    expect(onEffortChange).toHaveBeenCalledWith('high');
    fireEvent.change(slider, { target: { value: '0' } });
    expect(onEffortChange).toHaveBeenCalledWith(undefined);
    fireEvent.click(screen.getByTestId('guid-effort-option-low'));
    expect(onEffortChange).toHaveBeenCalledWith('low');
    expect(screen.getByTestId('guid-effort-slider')).toBeInTheDocument();
  });

  it('uses the full Sonnet 4.6 range and reflects a changed model without reopening a dropdown', async () => {
    const { onEffortChange, props, rerender } = renderWithModel(['low', 'medium', 'high', 'max']);
    fireEvent.click(screen.getByRole('button', { name: 'guid.agentSwitcherLabel' }));
    const slider = await screen.findByTestId('guid-effort-slider');
    expect(slider).toHaveValue('0');
    expect(slider).toHaveAttribute('max', '4');
    expect(screen.getByTestId('guid-effort-option-max')).toBeVisible();
    fireEvent.change(slider, { target: { value: '4' } });
    expect(onEffortChange).toHaveBeenCalledWith('max');

    rerender(<ConfigProvider><GuidActionRow {...props} reasoningEfforts={['low', 'high']} reasoningEffort='high' /></ConfigProvider>);
    expect(screen.getByTestId('guid-effort-slider')).toHaveAttribute('max', '2');
    expect(screen.getByTestId('guid-effort-slider')).toHaveValue('2');
    expect(screen.getByTestId('guid-effort-current')).toHaveTextContent('settings.router9.reasoning.high');
    expect(screen.queryByTestId('guid-effort-option-medium')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guid-effort-option-max')).not.toBeInTheDocument();
  });

    it('shows compact Auto status instead of a misleading one-dot slider', async () => {
    const { onEffortChange } = renderWithModel([]);
    fireEvent.click(screen.getByRole('button', { name: 'guid.agentSwitcherLabel' }));
    expect(await screen.findByTestId('guid-effort-current')).toHaveTextContent('settings.router9.reasoning.auto');
    expect(screen.getByTestId('guid-effort-auto-only')).toHaveTextContent('settings.router9.reasoningAutoHint');
    expect(screen.queryByTestId('guid-effort-slider')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guid-effort-option-auto')).not.toBeInTheDocument();
    expect(screen.queryByText('conversation.welcome.modelSwitchNotSupported')).not.toBeInTheDocument();
    expect(onEffortChange).not.toHaveBeenCalled();
  });
});





describe('Hub composer toolbar without duplicate navigation shortcuts', () => {
  it('keeps the More menu and workspace picker, but removes Super, Company, Products and IDE navigation', () => {
    renderActionRow([{ key: 'tomnyagentic', label: 'Tomny', isCurrent: true }]);

    expect(screen.getByRole('button', { name: 'guid.hubHome.shell.more' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'guid.workspace.specifyWorkspace' })).toBeInTheDocument();
    expect(screen.getByTestId('guid-send-btn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'workspace.super.label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'guid.hubHome.shell.nav.company' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'guid.hubHome.shell.nav.products' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'guid.hubHome.apps.ide.title' })).not.toBeInTheDocument();
  });
});

describe('GuidActionRow permission mode selector', () => {
  const renderHubRow = (onModeSelect: (mode: string) => void) =>
    render(
      <ConfigProvider>
        <GuidActionRow
          variant='hub'
          files={[]}
          onFilesUploaded={vi.fn()}
          modelSelectorNode={null}
          selectedAgent='tomnyagentic'
          selectedMode='default'
          onModeSelect={onModeSelect}
          is_presetAgent={false}
          selectedAgentInfo={undefined}
          assistants={[]}
          localeKey='en-US'
          onClosePresetTag={vi.fn()}
          allSkills={[]}
          disabledBuiltinSkills={[]}
          enabledSkills={[]}
          onToggleSkill={vi.fn()}
          mcpServers={[]}
          selectedMcpServerIds={[]}
          onToggleMcpServer={vi.fn()}
          loading={false}
          isButtonDisabled={false}
          onSend={vi.fn()}
        />
      </ConfigProvider>
    );

  it('renders the permission pill in the Home toolbar before the send button', () => {
    renderHubRow(vi.fn());

    const pill = screen.getByTestId('agent-mode-selector-tomnyagentic');
    expect(pill).toHaveTextContent('agentMode.permission');
    expect(pill).toHaveTextContent('agentMode.default');
    const send = screen.getByTestId('guid-send-btn');
    expect(pill.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('reports the chosen permission mode to the Home send state', async () => {
    const onModeSelect = vi.fn();
    renderHubRow(onModeSelect);

    fireEvent.click(screen.getByTestId('agent-mode-selector-tomnyagentic'));
    fireEvent.click(await screen.findByTestId('tomnyagentic-mode-option-auto_edit'));

    expect(onModeSelect).toHaveBeenCalledOnce();
    expect(onModeSelect).toHaveBeenCalledWith('auto_edit');
  });
});
