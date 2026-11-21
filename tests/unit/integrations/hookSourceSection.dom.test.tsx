/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Settings > Hooks: plugin hooks are listed only inside their plugin's group, never as top-level rows of the package
 * section; user hooks stay individual rows.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { HookSettingsRow } from '@/common/integrations/hooks/hookSettings';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; name?: string; count?: number }) =>
      key === 'settings.capabilitiesTab.fromPluginHooks'
        ? `${options?.name ?? ''} · ${options?.count ?? ''}`
        : (options?.defaultValue ?? key),
    i18n: { language: 'en' },
  }),
}));

vi.mock('@/renderer/pages/settings/ToolsSettings/CapabilityKindUi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/settings/ToolsSettings/CapabilityKindUi')>();
  return { ...actual, usePluginNames: () => ({ 'context-mode': 'Context Mode' }) };
});

import HookSourceSection from '@/renderer/pages/integrations/hooks/HookSourceSection';

const hook = (id: string, source: HookSettingsRow['source'], pluginId?: string): HookSettingsRow =>
  ({
    id,
    source,
    ...(pluginId === undefined ? {} : { pluginId }),
    event: 'PreToolUse',
    matcher: 'Bash',
    form: 'shell',
    command: `cmd ${id}`,
    timeoutSec: 10,
    status: 'ready',
    approved: true,
    active: true,
  }) as HookSettingsRow;

const noop = () => undefined;

const renderSection = (source: HookSettingsRow['source'], hooks: HookSettingsRow[]) =>
  render(
    <MemoryRouter>
      <HookSourceSection
        source={source}
        hooks={hooks}
        enabled
        busy={false}
        onToggleSource={noop}
        onReview={noop}
        onSetEnabled={noop}
        onRemove={noop}
      />
    </MemoryRouter>
  );

describe('HookSourceSection with package hooks', () => {
  afterEach(() => {
    cleanup();
  });

  it('lists no package hook as a top-level row, including one without a plugin id', () => {
    const { getByTestId, container } = renderSection('package', [
      hook('p1', 'package', 'context-mode'),
      hook('p2', 'package', 'context-mode'),
      hook('p3', 'package'),
    ]);

    const section = getByTestId('hook-source-package');
    expect(section.querySelector(':scope > .hooks-list')).toBeNull();
    expect(container.querySelectorAll('.hooks-section > .hooks-list').length).toBe(0);

    const contextGroup = getByTestId('hook-plugin-group-context-mode');
    expect(within(contextGroup).getAllByTestId('hook-row')).toHaveLength(2);

    const unknownGroup = getByTestId('hook-plugin-group-unknown-plugin');
    expect(within(unknownGroup).getAllByTestId('hook-row')).toHaveLength(1);
  });

  it('keeps every plugin group collapsed by default', () => {
    const { getByTestId } = renderSection('package', [hook('p1', 'package', 'context-mode')]);

    expect(getByTestId('hook-plugin-group-context-mode').hasAttribute('open')).toBe(false);
  });

  it('shows the plugin name in the group label', () => {
    const { getByTestId } = renderSection('package', [hook('p1', 'package', 'context-mode')]);

    expect(getByTestId('hook-plugin-group-context-mode').textContent).toContain('Context Mode');
  });
});

describe('HookSourceSection with user hooks', () => {
  afterEach(() => {
    cleanup();
  });

  it('lists standalone user hooks individually as top-level rows', () => {
    const { getByTestId } = renderSection('user', [hook('u1', 'user'), hook('u2', 'user')]);

    const section = getByTestId('hook-source-user');
    const topList = section.querySelector(':scope > .hooks-list');
    expect(topList).not.toBeNull();
    expect(within(topList as HTMLElement).getAllByTestId('hook-row')).toHaveLength(2);
  });
});
