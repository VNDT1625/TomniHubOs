import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigProvider } from '@arco-design/web-react';
import FileAttachButton from '@/renderer/components/media/FileAttachButton';
import { ConnectorsMenuPanel } from '@/renderer/components/media/attachMenu/ConnectorsMenuPanel';
import { PluginsMenuPanel } from '@/renderer/components/media/attachMenu/PluginsMenuPanel';
import type { InstalledPackageView } from '@/renderer/components/media/attachMenu/useInstalledPlugins';
import type { AssistantPickerButtonProps } from '@/renderer/components/agent/AssistantPickerButton';
import type { IMcpServer } from '@/common/config/storage';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: { listAvailableSkills: { invoke: vi.fn(async () => []) } },
    packagePlatform: { list: { invoke: vi.fn(async () => []) } },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  mcpService: { listServers: { invoke: vi.fn(async () => []) } },
}));

vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => undefined,
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
}));

vi.mock('@/renderer/services/FileService', () => ({
  FileService: { processDroppedFiles: vi.fn(async () => []) },
}));

vi.mock('@/renderer/components/skills/SkillDocumentModal', () => ({
  SkillDocumentModal: () => null,
}));

// SWR has no cache in these tests: every key resolves to no data, so the menu lists only what props provide.
vi.mock('swr', () => ({
  default: () => ({ data: undefined, mutate: vi.fn() }),
}));

const plugin: InstalledPackageView = {
  packageId: 'pk1',
  name: 'Pack One',
  enabled: true,
  connections: [
    { key: 'hook:h1', kind: 'hook', title: 'Pre-edit hook' },
    { key: 'mcp:c1', kind: 'mcp', title: 'Calendar link' },
  ],
};

const renderWithArco = (ui: React.ReactElement) => render(<ConfigProvider>{ui}</ConfigProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('chat "+" menu', () => {
  it('lists files, slash commands and capabilities when no character picker is provided', async () => {
    renderWithArco(<FileAttachButton openFileSelector={vi.fn()} loadedMcpStatuses={[]} />);
    fireEvent.click(screen.getByTestId('tomnyagentic-attach-folder-btn'));
    const menu = await screen.findByTestId('attach-menu');
    const order = [...menu.querySelectorAll<HTMLElement>('.attach-menu__main [role="menuitem"]')].map(
      (node) => node.dataset.testid
    );
    expect(order).toEqual([
      'attach-add-files',
            'attach-slash-commands',
      'attach-category-connectors',
            'attach-category-capabilities',
    ]);
    expect(screen.queryByTestId('attach-add-folder')).toBeNull();
  });

  it('lists connectors that belong to no plugin in their own column', async () => {
    renderWithArco(
      <FileAttachButton
        openFileSelector={vi.fn()}
        loadedMcpStatuses={[
          { id: 'c-standalone', name: 'Calendar', status: 'loaded' },
          { id: 'c-broken', name: 'Mail', status: 'failed' },
        ]}
      />
    );
    fireEvent.click(screen.getByTestId('tomnyagentic-attach-folder-btn'));
            fireEvent.click(await screen.findByTestId('attach-category-connectors'));
    expect(await screen.findByTestId('attach-connector-c-standalone')).toBeInTheDocument();
    expect(screen.getByTestId('attach-connector-c-broken')).toBeInTheDocument();
    expect(screen.getByTestId('attach-connectors-manage')).toBeInTheDocument();
    expect(screen.getByTestId('attach-connectors-add')).toBeInTheDocument();
  });
});

describe('PluginsMenuPanel', () => {
  it('groups a plugin into skills, hooks and connectors and toggles the whole plugin', async () => {
    const onToggle = vi.fn();
    renderWithArco(
      <PluginsMenuPanel
        packages={[plugin]}
        skills={[{ name: 'deploy-skill', packageId: 'pk1' }]}
        statuses={[{ id: 'pkgconn:pk1:c1', name: 'Calendar link', status: 'loaded' }]}
        onToggle={onToggle}
        onPickSkill={vi.fn()}
        onViewSkill={vi.fn()}
        onManage={vi.fn()}
        onBrowse={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('attach-plugin-pk1-toggle'));
    expect(await screen.findByTestId('attach-plugin-skill-deploy-skill')).toBeInTheDocument();
        expect(screen.getByTestId('attach-plugin-hook-hook:h1')).toBeInTheDocument();
    expect(screen.getByTestId('attach-plugin-connector-mcp:c1')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('attach-plugin-switch-pk1'));
    await waitFor(() => expect(onToggle).toHaveBeenCalledWith('pk1', false));
  });

  it('sends Manage plugins and Browse plugins to their handlers', () => {
    const onManage = vi.fn();
    const onBrowse = vi.fn();
    renderWithArco(
      <PluginsMenuPanel
        packages={[]}
        skills={[]}
        statuses={[]}
        onToggle={vi.fn()}
        onPickSkill={vi.fn()}
        onViewSkill={vi.fn()}
        onManage={onManage}
        onBrowse={onBrowse}
      />
    );
    fireEvent.click(screen.getByTestId('attach-plugins-manage'));
    fireEvent.click(screen.getByTestId('attach-plugins-browse'));
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(onBrowse).toHaveBeenCalledTimes(1);
  });
});

describe('shared send-box "+" menu (FileAttachButton with the home props)', () => {
  const makePicker = (): AssistantPickerButtonProps => ({
    assistants: [{ id: 'a1', name: 'Tomny Agentic', enabled: true }] as unknown as AssistantPickerButtonProps['assistants'],
    selectedAssistantId: undefined,
    localeKey: 'en-US',
    onSelectAssistant: vi.fn(),
    onCreateAssistant: vi.fn(),
    onClearAssistant: vi.fn(),
  });

  const renderHome = (overrides: Partial<React.ComponentProps<typeof FileAttachButton>> = {}) =>
    renderWithArco(
      <FileAttachButton
        openFileSelector={vi.fn()}
        mcpServers={[]}
        selectedMcpServerIds={[]}
        onToggleMcpServer={vi.fn()}
        trigger={<button type='button' data-testid='home-trigger'>+</button>}
        {...overrides}
      />
    );

  it('shows files, slash commands, direct connector discovery, capabilities and character', async () => {
    renderHome({ assistantPicker: makePicker() });
    fireEvent.click(screen.getByTestId('home-trigger'));
    const menu = await screen.findByTestId('attach-menu');
    const order = [...menu.querySelectorAll<HTMLElement>('.attach-menu__main [role="menuitem"]')].map(
      (node) => node.dataset.testid
    );
    expect(order).toEqual([
      'attach-add-files',
            'attach-slash-commands',
      'attach-category-connectors',
            'attach-category-capabilities',
      'attach-category-characters',
    ]);
    expect(screen.queryByTestId('attach-add-folder')).toBeNull();
    expect(screen.queryByTestId('attach-category-hooks')).toBeNull();
    expect(screen.queryByTestId('attach-category-skills')).toBeNull();
  });

  it('omits the Character row when the host offers no picker', async () => {
    renderHome();
    fireEvent.click(screen.getByTestId('home-trigger'));
    await screen.findByTestId('attach-menu');
    expect(screen.queryByTestId('attach-category-characters')).toBeNull();
        expect(screen.getByTestId('attach-category-capabilities')).toBeInTheDocument();
  });

  it('selects a character through the picker callback', async () => {
    const picker = makePicker();
    renderHome({ assistantPicker: picker });
    fireEvent.click(screen.getByTestId('home-trigger'));
    fireEvent.click(await screen.findByTestId('attach-category-characters'));
    fireEvent.click(await screen.findByTestId('attach-character-a1'));
    expect(picker.onSelectAssistant).toHaveBeenCalledWith('a1');
  });

    it('separates verified Gmail from internal MCP and hides unverified account drafts',async()=>{
    const servers=[
      {id:'sys',name:'tomny-system',builtin:true,enabled:true,transport:{type:'stdio',command:'x'}},
      {id:'gmail',name:'connector-gmail',enabled:true,last_test_status:'connected',transport:{type:'http',url:'https://gmailmcp.googleapis.com/mcp/v1'}},
      {id:'drive',name:'connector-google-drive',enabled:false,last_test_status:'failed',transport:{type:'http',url:'https://drivemcp.googleapis.com/mcp/v1'}}
    ] as unknown as IMcpServer[];
    renderHome({mcpServers:servers,selectedMcpServerIds:['gmail']});
    fireEvent.click(screen.getByTestId('home-trigger'));
    fireEvent.click(await screen.findByTestId('attach-category-connectors'));
    expect(await screen.findByTestId('attach-connector-gmail')).toHaveTextContent('Gmail');
    expect(screen.getByTestId('attach-connector-gmail')).toHaveTextContent('Selected for chat');
    expect(screen.queryByTestId('attach-connector-sys')).toBeNull();
    expect(screen.queryByTestId('attach-connector-drive')).toBeNull();
    expect(screen.getAllByTestId('attach-connectors-add')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-mcp'));
    expect(await screen.findByTestId('attach-connector-sys')).toBeInTheDocument();
    expect(screen.queryByTestId('attach-connector-gmail')).toBeNull();
    expect(screen.queryByTestId('attach-connectors-add')).toBeNull();
  });
  it('switches a connector that belongs to no plugin for this chat', async () => {
    const onToggleMcpServer = vi.fn();
    const servers = [{ id: 'c1', name: 'Calendar', transport: { type: 'stdio', command: 'x' } }] as unknown as IMcpServer[];
    renderHome({ mcpServers: servers, onToggleMcpServer });
    fireEvent.click(screen.getByTestId('home-trigger'));
            fireEvent.click(await screen.findByTestId('attach-category-connectors'));
    fireEvent.click(await screen.findByTestId('attach-connector-c1'));
    expect(onToggleMcpServer).toHaveBeenCalledWith('c1');
  });
});

describe('ConnectorsMenuPanel', () => {
  it('calls the manage and add handlers from its footer', () => {
    const onManage = vi.fn();
    const onAdd = vi.fn();
    renderWithArco(<ConnectorsMenuPanel connectors={[]} onManage={onManage} onAdd={onAdd} />);
    fireEvent.click(screen.getByTestId('attach-connectors-manage'));
    fireEvent.click(screen.getByTestId('attach-connectors-add'));
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
