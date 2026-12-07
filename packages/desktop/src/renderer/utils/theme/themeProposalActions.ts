import { configService } from '@/common/config/configService';
import type { ICssTheme } from '@/common/config/storage';
import { compileUiTheme, validateUiTheme } from '@/common/ui/themeProposal';
import { DEFAULT_THEME_ID } from '@/renderer/pages/settings/DisplaySettings/presets';
import { uuid } from '@/common/utils';
import { resolveCssByActiveTheme } from './themeCssSync';

export type ThemeUndo = {
  previousId: string;
  previousCss: string;
  appliedId: string;
  appliedCss: string;
  previousTheme?: ICssTheme;
};
export type ThemeDraft = Pick<ICssTheme, 'name' | 'css' | 'cover'>;
export const MAX_THEME_REVISIONS = 10;
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(run: () => Promise<T>): Promise<T> => {
  const next = queue.then(run, run);
  queue = next.catch((): undefined => undefined);
  return next;
};
const snapshot = () => ({
  'css.themes': configService.get('css.themes') || [],
  'css.activeThemeId': configService.get('css.activeThemeId') || DEFAULT_THEME_ID,
  customCss: configService.get('customCss') || '',
});
type ThemeState = ReturnType<typeof snapshot>;
const notify = (customCss: string) => {
  window.dispatchEvent(new CustomEvent('custom-css-updated', { detail: { customCss } }));
  window.dispatchEvent(new Event('tomny-theme-proposal-applied'));
};
async function commit(before: ThemeState, after: ThemeState) {
  try {
    await configService.setBatch(after);
  } catch (error) {
    try {
      await configService.setBatch(before);
    } catch (rollbackError) {
      console.error('Theme rollback failed', rollbackError);
    }
    notify(configService.get('customCss') || '');
    throw error;
  }
  notify(after.customCss);
}
export function getEditableActiveTheme() {
  const state = snapshot();
  return state['css.themes'].find((t) => t.id === state['css.activeThemeId'] && !t.is_preset);
}
export function reviseTheme(theme: ICssTheme, draft: ThemeDraft): ICssTheme {
  if (theme.is_preset) throw new Error('Preset themes cannot be overwritten');
  const revision = { id: uuid(), name: theme.name, css: theme.css, cover: theme.cover, savedAt: Date.now() };
  return {
    ...theme,
    ...draft,
    updated_at: Date.now(),
    revisions: [revision, ...(theme.revisions || [])].slice(0, MAX_THEME_REVISIONS),
  };
}
export function saveThemeDraft(
  draft: ThemeDraft,
  options: { overwriteId?: string; expectedCss?: string; apply?: boolean } = {}
): Promise<ICssTheme> {
  return serial(async () => {
    const before = snapshot(),
      themes = before['css.themes'];
    const previous = options.overwriteId ? themes.find((t) => t.id === options.overwriteId && !t.is_preset) : undefined;
    if (options.overwriteId && (!previous || previous.css !== options.expectedCss))
      throw new Error('Theme has changed; reopen editor');
    const now = Date.now();
    const theme = previous
      ? reviseTheme(previous, draft)
      : { ...draft, id: uuid(), created_at: now, updated_at: now, is_preset: false };
    const next = previous ? themes.map((t) => (t.id === theme.id ? theme : t)) : [...themes, theme];
    const activate = options.apply || before['css.activeThemeId'] === theme.id;
    await commit(before, {
      'css.themes': next,
      'css.activeThemeId': activate ? theme.id : before['css.activeThemeId'],
      customCss: activate ? resolveCssByActiveTheme(theme.id, next) : before.customCss,
    });
    return theme;
  });
}
export function saveUiTheme(proposal: unknown, overwrite?: { id: string; expectedCss: string }): Promise<ThemeUndo> {
  return serial(async () => {
    const value = validateUiTheme(proposal);
    const before = snapshot(),
      themes = before['css.themes'];
    const previousId = before['css.activeThemeId'],
      previousCss = before.customCss;
    const previous = overwrite ? themes.find((t) => t.id === overwrite.id && !t.is_preset) : undefined;
    if (overwrite && (!previous || previous.id !== previousId || previous.css !== overwrite.expectedCss))
      throw new Error('Theme has changed; review again');
    const css = [previousCss, compileUiTheme(value)].filter(Boolean).join('\n\n');
    const now = Date.now();
    const theme = previous
      ? reviseTheme(previous, { name: previous.name, cover: previous.cover, css })
      : { id: uuid(), name: value.name, css, created_at: now, updated_at: now, is_preset: false };
    const next = previous ? themes.map((t) => (t.id === theme.id ? theme : t)) : [...themes, theme];
    await commit(before, { 'css.themes': next, 'css.activeThemeId': theme.id, customCss: css });
    return { previousId, previousCss, appliedId: theme.id, appliedCss: css, previousTheme: previous };
  });
}
export function undoUiTheme(undo: ThemeUndo): Promise<void> {
  return serial(async () => {
    const before = snapshot();
    if (before['css.activeThemeId'] !== undo.appliedId || before.customCss !== undo.appliedCss)
      throw new Error('Theme has changed since this proposal was applied');
    const themes = before['css.themes'];
    const current = themes.find((t) => t.id === undo.appliedId);
    if (undo.previousTheme && (!current || current.css !== undo.appliedCss)) throw new Error('Theme has changed');
    const next = undo.previousTheme
      ? themes.map((t) =>
          t.id === undo.appliedId
            ? reviseTheme(t, {
                name: undo.previousTheme!.name,
                css: undo.previousTheme!.css,
                cover: undo.previousTheme!.cover,
              })
            : t
        )
      : themes;
    await commit(before, { 'css.themes': next, 'css.activeThemeId': undo.previousId, customCss: undo.previousCss });
  });
}
export function restoreThemeRevision(themeId: string, revisionId: string, expectedCss: string): Promise<ICssTheme> {
  return serial(async () => {
    const before = snapshot(),
      themes = before['css.themes'];
    const theme = themes.find((t) => t.id === themeId && !t.is_preset);
    const revision = theme?.revisions?.find((r) => r.id === revisionId);
    if (!theme || !revision || theme.css !== expectedCss) throw new Error('Theme or revision changed');
    const restored = reviseTheme(theme, { name: revision.name, cover: revision.cover, css: revision.css });
    const next = themes.map((t) => (t.id === themeId ? restored : t));
    await commit(before, {
      'css.themes': next,
      'css.activeThemeId': before['css.activeThemeId'],
      customCss: before['css.activeThemeId'] === themeId ? resolveCssByActiveTheme(themeId, next) : before.customCss,
    });
    return restored;
  });
}
export function resetUiTheme(): Promise<void> {
  return serial(async () => {
    const before = snapshot();
    await commit(before, {
      ...before,
      'css.activeThemeId': DEFAULT_THEME_ID,
      customCss: resolveCssByActiveTheme(DEFAULT_THEME_ID, before['css.themes']),
    });
  });
}
