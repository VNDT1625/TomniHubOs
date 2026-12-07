/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ search: '' }));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(router.search)],
}));

vi.mock('@/renderer/components/settings/SettingsModal/contents/WebuiModalContent', () => ({
  default: ({ initialTab }: { initialTab: string }) => <div data-testid='webui-modal-content' data-initial-tab={initialTab} />,
}));

vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid='settings-page-wrapper'>{children}</div>,
}));

import WebuiSettings from '@/renderer/pages/settings/WebuiSettings';

describe('WebuiSettings', () => {
  beforeEach(() => {
    router.search = '';
  });

  afterEach(cleanup);

  it('opens the MCP tab when the tab search param is mcp', () => {
    router.search = 'tab=mcp';
    render(<WebuiSettings />);

    expect(screen.getByTestId('webui-modal-content')).toHaveAttribute('data-initial-tab', 'mcp');
  });

  it('opens the WebUI tab by default without a tab param', () => {
    render(<WebuiSettings />);

    expect(screen.getByTestId('webui-modal-content')).toHaveAttribute('data-initial-tab', 'webui');
  });

  it('falls back to the WebUI tab for unknown tab values', () => {
    router.search = 'tab=unknown';
    render(<WebuiSettings />);

    expect(screen.getByTestId('webui-modal-content')).toHaveAttribute('data-initial-tab', 'webui');
  });

  it('wraps the content in SettingsPageWrapper', () => {
    render(<WebuiSettings />);

    expect(screen.getByTestId('settings-page-wrapper')).toContainElement(screen.getByTestId('webui-modal-content'));
  });
});
