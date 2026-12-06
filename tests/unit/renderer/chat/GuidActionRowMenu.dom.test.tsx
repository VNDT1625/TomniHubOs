/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));
import { ConfigProvider } from '@arco-design/web-react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GuidActionRow from '@/renderer/pages/guid/components/GuidActionRow';
import { ATTACH_MENU_TRIGGER } from '@/renderer/components/media/attachMenu/attachMenuModel';

const mocks = vi.hoisted(() => ({
  listAvailableSkills: vi.fn(),
  packageList: vi.fn(),
}));

vi.mock('@/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common')>();
  return {
    ...actual,
    ipcBridge: {
      ...actual.ipcBridge,
      fs: { ...actual.ipcBridge.fs, listAvailableSkills: { invoke: mocks.listAvailableSkills } },
      packagePlatform: { ...actual.ipcBridge.packagePlatform, list: { invoke: mocks.packageList } },
    },
  };
});

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
}));

vi.mock('@/renderer/components/Markdown', () => ({
  default: ({ children }: { children: string }) => <div data-testid='markdown-body'>{children}</div>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const base = typeof options?.defaultValue === 'string' ? options.defaultValue : key;
      return base.replace('{{count}}', String(options?.count ?? '')).replace('{{name}}', String(options?.name ?? ''));
    },
    i18n: { language: 'en-US' },
  }),
}));

type ActionRowProps = React.ComponentProps<typeof GuidActionRow>;

const SKILL_DOC = '---\nname: ctx-skill\ndescription: Package skill\n---\n# Package body';

const skillIndex = [
  {
    name: 'ctx-skill',
    description: 'Package skill',
    location: '/x',
    is_custom: false,
    source: 'package',
    packageId: 'context-mode',
  },
  { name: 'my-skill', description: 'Standalone skill', location: '/y', is_custom: true, source: 'custom' },
];
const packageRows = [
  { state: 'installed', manifest: { id: 'context-mode', name: 'Context Mode' } },
  { state: 'installed', manifest: { id: 'connector-blender', name: 'Blender' } },
];
const packageConnectionsList = vi.fn(async ({ packageId }: { packageId: string }) => ({
  ok: true,
  data:
    packageId === 'context-mode'
      ? [{ key: 'mcp:main', kind: 'mcp', title: 'Context MCP', enabled: true }]
      : [{ key: 'mcp:blender', kind: 'mcp', title: 'Blender link', enabled: false }],
}));
const setPackageEnabled = vi.fn(async () => ({ ok: true, data: { enabled: [], stayedOff: [] } }));

const allSkills: ActionRowProps['allSkills'] = [
  { name: 'ctx-skill', description: 'Package skill', isAuto: false },
  { name: 'my-skill', description: 'Standalone skill', isAuto: false },
];

const mcpServers = [
  {
    id: 'pkgconn:context-mode:main',
    name: 'Context Mode MCP',
    extension: { name: 'package:context-mode' },
  },
  { id: 'my-mcp-id', name: 'My MCP' },
] as unknown as ActionRowProps['mcpServers'];

const renderRow = (overrides: Partial<ActionRowProps> = {}) => {
  const onToggleSkill = vi.fn();
  const onToggleMcpServer = vi.fn();
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ConfigProvider>
        <GuidActionRow
          variant='default'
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
          allSkills={allSkills}
          disabledBuiltinSkills={[]}
          enabledSkills={['my-skill']}
          onToggleSkill={onToggleSkill}
          mcpServers={mcpServers}
          selectedMcpServerIds={['my-mcp-id']}
          onToggleMcpServer={onToggleMcpServer}
          loading={false}
          isButtonDisabled={false}
          onSend={vi.fn()}
          {...overrides}
        />
      </ConfigProvider>
    </SWRConfig>
  );
  return { onToggleSkill, onToggleMcpServer };
};

const openFromPlus = async (): Promise<HTMLElement> => {
  fireEvent.click(screen.getByTestId('file-upload-btn'));
  return screen.findByTestId('attach-menu');
};

const readDocument = (): ReturnType<typeof vi.fn> =>
  (window as unknown as { electronAPI: { skillDocuments: { read: ReturnType<typeof vi.fn> } } }).electronAPI
    .skillDocuments.read;

beforeEach(() => {
  mocks.listAvailableSkills.mockResolvedValue(skillIndex);
  mocks.packageList.mockResolvedValue(packageRows);
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    packageConnections: { list: packageConnectionsList, setPackageEnabled },
    skillDocuments: {
      read: vi.fn(async () => ({
        ok: true,
        data: { name: 'ctx-skill', description: 'Package skill', packageId: 'context-mode', content: SKILL_DOC },
      })),
    },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('GuidActionRow shared + menu', () => {
  it('opens with one capabilities row instead of separate skill, plugin, hook and connector rows', async () => {
    expect(ATTACH_MENU_TRIGGER).toMatchObject({ position: 'tl', trigger: 'click', clickToClose: true, autoFitPosition: true });
    renderRow();
    fireEvent.mouseEnter(screen.getByTestId('file-upload-btn'));
    expect(screen.queryByTestId('attach-menu')).toBeNull();
    await openFromPlus();
    expect(screen.getByTestId('attach-add-files')).toBeTruthy();
    expect(screen.getByTestId('attach-slash-commands')).toBeTruthy();
        expect(screen.getByTestId('attach-category-capabilities')).toBeTruthy();
    expect(screen.queryByTestId('attach-category-plugins')).toBeNull();
    expect(screen.getByTestId('attach-category-connectors')).toBeTruthy();
    expect(screen.queryByTestId('attach-category-skills')).toBeNull();
    expect(screen.queryByTestId('attach-category-hooks')).toBeNull();
    expect(screen.queryByTestId('attach-add-folder')).toBeNull();
        expect(screen.queryByTestId('attach-menu-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    for (const name of ['skills', 'plugins', 'hooks']) expect(screen.getByTestId(`attach-category-${name}`)).toBeTruthy();
  });

    it('selects standalone skills and skills inside a package collection without changing package activation', async () => {
    const { onToggleSkill } = renderRow();
    await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-skills'));
    const group = await screen.findByTestId('attach-skill-collection-context-mode');
    if (!within(group).queryByTestId('attach-skill-ctx-skill')) fireEvent.click(within(group).getByTestId('attach-skill-collection-context-mode-toggle'));
    fireEvent.click(within(group).getByRole('checkbox', { name: 'ctx-skill' }));
    expect(onToggleSkill).toHaveBeenCalledWith('ctx-skill', false);
    fireEvent.click(within(screen.getByTestId('attach-skill-my-skill')).getByRole('checkbox'));
    expect(onToggleSkill).toHaveBeenCalledWith('my-skill', false);
    expect(setPackageEnabled).not.toHaveBeenCalled();
  });

  it('opens the same menu from the hub more button', async () => {
    renderRow({ variant: 'hub' });
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.shell.more' }));
    expect(await screen.findByTestId('attach-menu')).toBeTruthy();
        expect(screen.getByTestId('attach-category-capabilities')).toBeTruthy();
  });

  it('switches between the Plugin and Connectors columns on click', async () => {
    renderRow();
    await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-plugins'));
        expect((await screen.findByTestId('attach-menu-panel')).getAttribute('data-category')).toBe('plugins');
    fireEvent.click(screen.getByTestId('attach-capabilities-back'));
    fireEvent.click(screen.getByTestId('attach-category-connectors'));
    expect(screen.getByTestId('attach-menu-panel').getAttribute('data-category')).toBe('connectors');
  });

  it('lists a plugin with its skills and connection, and its switch turns the whole plugin off', async () => {
    renderRow();
    await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-plugins'));
    const group = await screen.findByTestId('attach-plugin-context-mode');
    expect(within(group).getByText('Context Mode')).toBeTruthy();
    // The connector-only package is not a plugin.
    expect(screen.queryByTestId('attach-plugin-connector-blender')).toBeNull();
    if (!within(group).queryByTestId('attach-plugin-skill-ctx-skill')) {
      fireEvent.click(screen.getByTestId('attach-plugin-context-mode-toggle'));
    }
    expect(within(group).getByTestId('attach-plugin-skill-ctx-skill')).toBeTruthy();
    expect(within(group).getByTestId('attach-plugin-connector-mcp:main')).toBeTruthy();
    fireEvent.click(within(group).getByRole('checkbox'));
    await waitFor(() => expect(setPackageEnabled).toHaveBeenCalledWith({ packageId: 'context-mode', enabled: false }));
  });

  it('lists a connector-only package under Connectors with a switch that turns it on', async () => {
    renderRow();
        await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-connectors'));
    const row = await screen.findByTestId('attach-connector-package-connector-blender');
    expect(row.textContent).toContain('Blender');
    fireEvent.click(row);
    await waitFor(() => expect(setPackageEnabled).toHaveBeenCalledWith({ packageId: 'connector-blender', enabled: true }));
  });

  it('switches a standalone connector for this chat', async () => {
    const { onToggleMcpServer } = renderRow();
        await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-connectors'));
    fireEvent.click(await screen.findByTestId('attach-connector-my-mcp-id'));
    expect(onToggleMcpServer).toHaveBeenCalledWith('my-mcp-id');
  });

  it('renders the Auto switch only when its toggle is provided', async () => {
    renderRow();
    await openFromPlus();
    expect(screen.queryByTestId('attach-auto-select')).toBeNull();
  });

  it('forwards the Auto switch click and hides Plugin and Connectors when autoSelect is on', async () => {
    const onToggleAutoSelect = vi.fn();
    renderRow({ onToggleAutoSelect });
    await openFromPlus();
    fireEvent.click(screen.getByTestId('attach-auto-select'));
    expect(onToggleAutoSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('attach-auto-hint')).toHaveTextContent('Turn on to let Laya choose');
    cleanup();

    renderRow({ onToggleAutoSelect, autoSelect: true });
    await openFromPlus();
        expect(screen.getByTestId('attach-auto-hint').textContent).toContain('Laya will pick');
    expect(screen.queryByTestId('attach-category-capabilities')).toBeNull();
        expect(screen.queryByTestId('attach-category-skills')).toBeNull();
    expect(screen.queryByTestId('attach-category-plugins')).toBeNull();
    expect(screen.getByTestId('attach-category-connectors')).toBeTruthy();
    expect(screen.getByTestId('attach-add-files')).toBeTruthy();
  });

  it('opens the read-only viewer from a plugin skill without inserting the command', async () => {
    renderRow();
    await openFromPlus();
        fireEvent.click(screen.getByTestId('attach-category-capabilities'));
    fireEvent.click(screen.getByTestId('attach-category-plugins'));
    const group = await screen.findByTestId('attach-plugin-context-mode');
    if (!within(group).queryByTestId('attach-plugin-skill-view-ctx-skill')) {
      fireEvent.click(screen.getByTestId('attach-plugin-context-mode-toggle'));
    }
    await act(async () => {
      fireEvent.click(await within(group).findByTestId('attach-plugin-skill-view-ctx-skill'));
    });
    expect(readDocument()).toHaveBeenCalledWith({ name: 'ctx-skill', packageId: 'context-mode' });
    const modal = await screen.findByTestId('skill-document-modal');
    expect(modal.textContent).toContain('Package: Context Mode');
    await waitFor(() => expect(screen.getByTestId('markdown-body').textContent).toContain('# Package body'));
  });
});
