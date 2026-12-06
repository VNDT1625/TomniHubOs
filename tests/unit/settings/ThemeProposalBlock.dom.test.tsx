import React from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const state = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  set: vi.fn(async (key: string, value: unknown) => {
    state.values.set(key, value);
  }),
}));
vi.mock('@/common/config/configService', () => ({
  configService: {
    get: (key: string) => state.values.get(key),
    set: state.set,
    setBatch: async (entries: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(entries)) await state.set(key, value);
    },
  },
}));
vi.mock('@/renderer/pages/settings/DisplaySettings/presets', () => ({ DEFAULT_THEME_ID: 'default-theme' }));
vi.mock('@/common/utils', () => ({ uuid: () => 'new-theme' }));
vi.mock('@/renderer/utils/theme/themeCssSync', () => ({
  resolveCssByActiveTheme: (id: string, themes: { id: string; css: string }[]) =>
    themes.find((t) => t.id === id)?.css || '',
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' } }) }));
import ThemeProposalBlock from '@/renderer/components/Markdown/ThemeProposalBlock';
import {
  saveUiTheme,
  undoUiTheme,
  saveThemeDraft,
  restoreThemeRevision,
  resetUiTheme,
} from '@/renderer/utils/theme/themeProposalActions';
const proposal = { version: 1, name: 'Compact', padding: 8 };
beforeEach(() => {
  state.values.clear();
  state.values.set('css.activeThemeId', 'old-theme');
  state.values.set('customCss', 'body { color: red; }');
  state.values.set('css.themes', []);
  state.set.mockClear();
});
afterEach(cleanup);
describe('Theme proposal approval', () => {
  it('only applies on explicit preview and save, preserves base and restores prior theme', async () => {
    render(<ThemeProposalBlock source={JSON.stringify(proposal)} />);
    expect(screen.getByRole('button', { name: 'Save & apply' })).toBeDisabled();
    expect(state.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Preview sample' }));
    expect(screen.getByTestId('theme-sample')).toBeVisible();
    expect(state.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save & apply' }));
    await waitFor(() => expect(screen.getByText('Theme saved and applied.')).toBeVisible());
    expect(state.values.get('css.activeThemeId')).toBe('new-theme');
    expect(state.values.get('customCss')).toContain('body { color: red; }');
    expect(state.values.get('customCss')).toContain('--tomny-ui-padding:8px');
    expect(state.values.get('css.themes')).toEqual([expect.objectContaining({ id: 'new-theme', name: 'Compact' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(state.values.get('css.activeThemeId')).toBe('old-theme'));
    expect(state.values.get('customCss')).toBe('body { color: red; }');
  });
  it('rejects streaming or invalid proposals without writes', () => {
    const view = render(<ThemeProposalBlock streaming source={JSON.stringify(proposal)} />);
    expect(screen.queryByRole('button', { name: 'Save & apply' })).toBeNull();
    view.rerender(<ThemeProposalBlock source={JSON.stringify({ ...proposal, css: 'body{}' })} />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(state.set).not.toHaveBeenCalled();
  });
  it('overwrites the active custom theme only after approval and keeps prior CSS', async () => {
    state.values.set('css.themes', [
      { id: 'old-theme', name: 'Original', css: 'body { color: red; }', created_at: 1, updated_at: 1 },
    ]);
    render(<ThemeProposalBlock source={JSON.stringify(proposal)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Update Original' }));
    await waitFor(() => expect(screen.getByText('Theme saved and applied.')).toBeVisible());
    expect(state.values.get('css.themes')).toEqual([
      expect.objectContaining({
        id: 'old-theme',
        name: 'Original',
        revisions: [expect.objectContaining({ css: 'body { color: red; }' })],
      }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByText('Previous theme restored.')).toBeVisible());
    expect(state.values.get('css.themes')).toEqual([
      expect.objectContaining({ id: 'old-theme', css: 'body { color: red; }' }),
    ]);
  });
  it('persists a manual revision and restores it without deleting saved themes on reset', async () => {
    state.values.set('css.themes', [
      { id: 'old-theme', name: 'Original', css: 'body { color: red; }', created_at: 1, updated_at: 1 },
    ]);
    const changed = await saveThemeDraft(
      { name: 'Renamed', css: 'body { color: blue; }' },
      { overwriteId: 'old-theme', expectedCss: 'body { color: red; }' }
    );
    expect(state.values.get('customCss')).toContain('blue');
    const restored = await restoreThemeRevision('old-theme', changed.revisions![0].id, changed.css);
    expect(restored.name).toBe('Original');
    expect(restored.css).toContain('red');
    expect(restored.revisions![0].css).toContain('blue');
    await resetUiTheme();
    expect(state.values.get('css.activeThemeId')).toBe('default-theme');
    expect(state.values.get('css.themes')).toEqual([restored]);
  });
  it('rejects stale and preset overwrite requests', async () => {
    state.values.set('css.themes', [{ id: 'old-theme', name: 'Preset', css: 'x', is_preset: true }]);
    await expect(saveUiTheme(proposal, { id: 'old-theme', expectedCss: 'x' })).rejects.toThrow('Theme has changed');
    expect(state.set).not.toHaveBeenCalled();
  });
  it('restores the original state when a batch save fails', async () => {
    const previous = { id: 'old-theme', name: 'Original', css: 'body { color: red; }', created_at: 1, updated_at: 1 };
    state.values.set('css.themes', [previous]);
    state.set.mockRejectedValueOnce(new Error('Storage unavailable'));
    await expect(saveUiTheme(proposal, { id: previous.id, expectedCss: previous.css })).rejects.toThrow(
      'Storage unavailable'
    );
    expect(state.values.get('css.themes')).toEqual([previous]);
    expect(state.values.get('css.activeThemeId')).toBe(previous.id);
    expect(state.values.get('customCss')).toBe(previous.css);
  });
  it('allows editing a valid proposal before preview but blocks invalid values', () => {
    render(<ThemeProposalBlock source={JSON.stringify(proposal)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit proposal' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Theme proposal JSON' }), {
      target: { value: JSON.stringify({ ...proposal, padding: 0 }) },
    });
    expect(screen.getByRole('button', { name: 'Finish editing' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Theme proposal JSON' }), {
      target: { value: JSON.stringify({ ...proposal, padding: 12 }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Finish editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview sample' }));
    expect(screen.getByTestId('theme-sample')).toBeVisible();
    expect(state.set).not.toHaveBeenCalled();
  });
  it('does not undo over a newer theme selection', async () => {
    const undo = await saveUiTheme(proposal);
    state.values.set('css.activeThemeId', 'another-theme');
    await expect(undoUiTheme(undo)).rejects.toThrow('Theme has changed');
    expect(state.values.get('css.activeThemeId')).toBe('another-theme');
  });
});
