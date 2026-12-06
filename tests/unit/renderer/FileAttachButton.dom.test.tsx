/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';

const mocks = vi.hoisted(() => ({
  listAvailableSkills: vi.fn(),
  packageList: vi.fn(),
  listServers: vi.fn(),
  packageConnections: vi.fn(),
  setPackageEnabled: vi.fn(),
    emit: vi.fn(),
  context: undefined as {conversation_id:string}|undefined,
  getConversation:vi.fn(),
  updateConversation:vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: { listAvailableSkills: { invoke: mocks.listAvailableSkills } },
        packagePlatform: { list: { invoke: mocks.packageList } },
    conversation:{get:{invoke:mocks.getConversation},update:{invoke:mocks.updateConversation}},
  },
}));
vi.mock('@/common/adapter/ipcBridge', () => ({
  mcpService: { listServers: { invoke: mocks.listServers } },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      typeof options?.defaultValue === 'string'
        ? options.defaultValue.replace('{{count}}', String(options.count ?? ''))
        : key,
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/renderer/hooks/context/ConversationContext', () => ({ useConversationContextSafe: () => mocks.context }));
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => true }));
vi.mock('@/renderer/services/FileService', () => ({ FileService: { processDroppedFiles: vi.fn() } }));
vi.mock('@/renderer/utils/emitter', () => ({ emitter: { emit: mocks.emit } }));
vi.mock('@/renderer/components/skills/SkillDocumentModal', () => ({ SkillDocumentModal: () => null }));

import FileAttachButton, {
  ATTACH_MENU_TRIGGER,
  buildAttachMenuModel,
  packageIdOfMcp,
} from '@/renderer/components/media/FileAttachButton';

const PACKAGE = 'context-mode';
const pluginConnections = [
  { key: 'mcp:main', kind: 'mcp', title: 'Context Mode MCP', enabled: true, status: 'on', runsCode: true },
  { key: 'hook:after', kind: 'hook', title: 'Post action', enabled: true, status: 'on', runsCode: true },
];
const skillIndex = [
  {
    name: 'ctx-skill',
    description: 'Package skill',
    location: '/x',
    is_custom: false,
    source: 'package',
    packageId: PACKAGE,
  },
  { name: 'my-skill', description: 'Standalone skill', location: '/y', is_custom: true, source: 'custom' },
];
const servers = [
  { id: 'pkgconn:context-mode:main', name: 'Context Mode MCP', extension: { name: 'package:context-mode' } },
  { id: 'my-mcp-id', name: 'My MCP' },
];

const renderButton = (props: Partial<React.ComponentProps<typeof FileAttachButton>> = {}) => {
  const openFileSelector = vi.fn();
  const onToggleMcpServer = vi.fn();
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <FileAttachButton
        openFileSelector={openFileSelector}
        loadedMcpStatuses={[
          { id: 'pkgconn:context-mode:main', name: 'Context Mode MCP', status: 'loaded' },
          { id: 'my-mcp-id', name: 'My MCP', status: 'loaded' },
        ]}
        {...props}
      />
    </SWRConfig>
  );
  return { openFileSelector, onToggleMcpServer };
};

const openMenu = async (): Promise<void> => {
  fireEvent.click(screen.getByTestId('tomnyagentic-attach-folder-btn'));
  await screen.findByTestId('attach-menu');
};

beforeEach(() => {
    mocks.context=undefined;
  mocks.listAvailableSkills.mockResolvedValue(skillIndex);
  mocks.packageList.mockResolvedValue([{ manifest: { id: PACKAGE, name: 'Context Mode' }, state: 'installed' }]);
  mocks.listServers.mockResolvedValue(servers);
  mocks.packageConnections.mockResolvedValue({ ok: true, data: pluginConnections });
  mocks.setPackageEnabled.mockResolvedValue({ ok: true, data: { enabled: [], stayedOff: [] } });
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    packageConnections: { list: mocks.packageConnections, setPackageEnabled: mocks.setPackageEnabled },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe('FileAttachButton menu placement and interaction (2026-10 design)', () => {
  it('opens upward only on click and provides files, slash, Plugin and Connectors', async () => {
    expect(ATTACH_MENU_TRIGGER).toMatchObject({
      position: 'tl',
      trigger: 'click',
      clickToClose: true,
      autoFitPosition: true,
    });
    const { openFileSelector } = renderButton();
    fireEvent.mouseEnter(screen.getByTestId('tomnyagentic-attach-folder-btn'));
    expect(screen.queryByTestId('attach-menu')).toBeNull();
    await openMenu();
    expect(screen.getByTestId('attach-add-files')).toBeTruthy();
    expect(screen.getByTestId('attach-slash-commands')).toBeTruthy();
        expect(screen.getByTestId('attach-category-capabilities')).toBeTruthy();
    expect(screen.queryByTestId('attach-category-plugins')).toBeNull();
    expect(screen.getByTestId('attach-category-connectors')).toBeTruthy();
    expect(screen.queryByTestId('attach-category-skills')).toBeNull();
    expect(screen.queryByTestId('attach-category-hooks')).toBeNull();
    expect(screen.queryByTestId('attach-add-folder')).toBeNull();
    expect(openFileSelector).not.toHaveBeenCalled();
  });

  it('keeps a package skill, hook and MCP connector inside one plugin, not separate root menus', async () => {
    renderButton();
    await openMenu();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-plugins'));
    const group = await screen.findByTestId('attach-plugin-context-mode-toggle');
    fireEvent.click(group);
    expect(screen.getByTestId('attach-plugin-skill-ctx-skill')).toBeTruthy();
    expect(screen.getByTestId('attach-plugin-hook-hook:after')).toBeTruthy();
    expect(screen.getByTestId('attach-plugin-connector-mcp:main')).toBeTruthy();
    expect(screen.queryByTestId('attach-plugin-skill-my-skill')).toBeNull();
  });

  it('lists standalone connectors in their separate column', async () => {
    renderButton();
    await openMenu();
            fireEvent.click(screen.getByTestId('attach-category-connectors'));
    expect(await screen.findByTestId('attach-connector-my-mcp-id')).toBeTruthy();
    expect(screen.queryByTestId('attach-connector-pkgconn:context-mode:main')).toBeNull();
  });

    it('attaches an already connected Gmail to an existing manual chat without reconnecting',async()=>{
    const gmail={id:'gmail-test',name:'connector-gmail',enabled:true,last_test_status:'connected',transport:{type:'http',url:'https://gmailmcp.googleapis.com/mcp/v1'}};
    const draft={...gmail,id:'draft-test',name:'connector-google-drive',enabled:false};
    mocks.context={conversation_id:'chat-test'};
    mocks.listServers.mockResolvedValue([gmail,draft]);
    const extra:Record<string,unknown>={capabilityMode:'manual',selected_session_mcp_servers:[],session_mcp_servers:[],selected_mcp_server_ids:[]};
    mocks.getConversation.mockImplementation(async()=>({extra}));
    mocks.updateConversation.mockImplementation(async(input)=>{Object.assign(extra,input.updates);return true;});
    renderButton({loadedMcpStatuses:[]});
    await openMenu();
    fireEvent.click(screen.getByTestId('attach-category-connectors'));
    const row=await screen.findByTestId('attach-connector-gmail-test');
    expect(row.textContent).toContain('Not selected for chat');
    expect(screen.queryByTestId('attach-connector-draft-test')).toBeNull();
    fireEvent.click(row);
    await waitFor(()=>expect(extra.selected_mcp_server_ids).toEqual(['gmail-test']));
    expect(extra.selected_session_mcp_servers).toEqual([{id:gmail.id,name:gmail.name,transport:gmail.transport}]);
    await waitFor(()=>expect(screen.getByTestId('attach-connector-gmail-test').textContent).toContain('Selected for chat'));
    fireEvent.click(screen.getByTestId('attach-connector-gmail-test'));
    await waitFor(()=>expect(extra.selected_mcp_server_ids).toEqual([]));
    expect(extra.selected_session_mcp_servers).toEqual([]);
    expect(mocks.updateConversation).toHaveBeenCalledTimes(2);
  });

  it('inserts the slash prefix and opens the file selector only on its explicit row', async () => {
    const { openFileSelector } = renderButton();
    await openMenu();
    fireEvent.click(screen.getByTestId('attach-slash-commands'));
    expect(mocks.emit).toHaveBeenCalledWith('sendbox.fill', '/');
    expect(openFileSelector).not.toHaveBeenCalled();
    await openMenu();
    fireEvent.click(screen.getByTestId('attach-add-files'));
    expect(openFileSelector).toHaveBeenCalledTimes(1);
  });

  it('keeps plugin groups hidden while Auto is selected', async () => {
    renderButton({ autoSelect: true, onToggleAutoSelect: vi.fn() });
    await openMenu();
    expect(screen.queryByTestId('attach-category-plugins')).toBeNull();
    expect(screen.getByTestId('attach-category-connectors')).toBeTruthy();
    expect(screen.getByTestId('attach-auto-select')).toBeTruthy();
  });

  it('switches a plugin through the package-level switch', async () => {
    renderButton();
    await openMenu();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-plugins'));
    await screen.findByTestId('attach-plugin-switch-context-mode');
    fireEvent.click(screen.getByTestId('attach-plugin-switch-context-mode'));
    await waitFor(() =>
      expect(mocks.setPackageEnabled).toHaveBeenCalledWith({
        packageId: PACKAGE,
        enabled: false,
      })
    );
  });
});

describe('FileAttachButton model helpers', () => {
  it('reads owning package from connection ids and extension provenance only', () => {
    expect(packageIdOfMcp({ id: 'pkgconn:context-mode:main', name: 'x', status: 'loaded' })).toBe('context-mode');
    expect(
      packageIdOfMcp({ id: 'legacy', name: 'Legacy', status: 'loaded' }, [
        { id: 'legacy', name: 'Legacy', extension: { name: 'package:tool-pack' } } as never,
      ])
    ).toBe('tool-pack');
    expect(packageIdOfMcp({ id: 'user-made', name: 'User made', status: 'loaded' }, [])).toBeUndefined();
  });

  it('keeps standalone entries out of package clusters', () => {
    const model = buildAttachMenuModel(
      [{ item: { id: 'a', name: 'A', status: 'loaded' } }],
      [{ name: 'solo' }, { name: 'packed', packageId: 'pk' }],
      new Map([['pk', 'Pack']])
    );
    expect(model.standalone.skills.map((skill) => skill.name)).toEqual(['solo']);
    expect(model.standalone.mcp).toHaveLength(1);
    expect(model.packages).toEqual([
      { packageId: 'pk', name: 'Pack', mcp: [], skills: [{ name: 'packed', packageId: 'pk' }] },
    ]);
  });
});
