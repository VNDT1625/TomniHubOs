import { describe, expect, it } from 'vitest';
import { compileUiTheme, parseUiTheme, validateUiTheme } from '@/common/ui/themeProposal';
import { expandSlashModes } from '@/common/chat/slash/modes';
import { processCustomCss } from '@/renderer/utils/theme/customCssProcessor';

const example = {
  version: 1,
  name: 'Test',
  font: 'Inter',
  fontSize: 14,
  chatFontSize: 16,
  radius: 8,
  padding: 10,
  rowHeight: 36,
};
describe('Shared UI theme contract', () => {
  it('compiles scalar values into shared CSS variables', () => {
    expect(parseUiTheme(JSON.stringify(example))).toEqual(example);
    const css = compileUiTheme(example);
    expect(css).toContain('--tomny-ui-font-size:14px');
    expect(css).toContain('--tomny-ui-chat-size:16px');
    expect(css).toContain('--tomny-ui-radius:8px');
  });
  it('rejects arbitrary CSS, external fonts and unsafe layout values', () => {
    for (const patch of [
      { css: 'body{display:none}' },
      { font: 'url(https://example.com)' },
      { fontSize: 3 },
      { padding: 0 },
      { radius: -1 },
      { rowHeight: 400 },
    ]) {
      expect(() => validateUiTheme({ ...example, ...patch })).toThrow();
    }
  });
  it('requires readable and complete palette', () => {
    const palette = {
      background: '#14171D',
      surface: '#20242D',
      text: '#F5F7FA',
      muted: '#C3CBD7',
      accent: '#8DC2F5',
      accentText: '#102033',
      border: '#485262',
    };
    expect(compileUiTheme({ ...example, palette })).toContain('--g-panel: var(--tomny-ui-surface)');
    expect(() => validateUiTheme({ ...example, palette: { ...palette, text: '#14171D' } })).toThrow(
      'Insufficient contrast'
    );
    expect(() => validateUiTheme({ ...example, palette: { ...palette, accent: 'url()' } })).toThrow();
  });
  it('expands /theme to proposal-only instructions', () => {
    const result = expandSlashModes('/theme chữ to hơn');
    expect(result.applied).toEqual(['theme']);
    expect(result.text).toContain('Never edit application source');
    expect(result.text).toContain('tomny-theme');
  });
  it('keeps nested-card insets and native card-grid spacing even without a custom theme', () => {
    const defaults = processCustomCss('');
    expect(defaults).toContain('padding: max(12px, var(--tomny-ui-padding, 16px)) !important');
    expect(defaults).toContain('.arco-card:not(.settings-flat-section)');
    expect(defaults).toContain(":not([data-testid='package-app-host'] *)");
    expect(defaults).toContain('gap: max(8px, var(--tomny-ui-padding, 12px)) !important');
    const themed = processCustomCss('.arco-card-body { padding: 0 !important; }');
    expect(themed.indexOf('padding: 0 !important')).toBeLessThan(themed.indexOf('padding: max(12px'));
  });
  it('keeps native switch states, select borders and button focus visible across themes', () => {
    const css = processCustomCss('.arco-switch { background: transparent !important; }');
    expect(css).toContain('--tomny-control-off: #475569');
    expect(css).toContain('--tomny-control-accent: var(--tomny-ui-accent, #2563eb)');
    expect(css).toContain(".arco-switch[aria-checked='true']");
    expect(css).toContain('.arco-switch-dot, .arco-switch-handle');
    expect(css).toContain('.arco-select-view-arrow-icon');
    expect(css).toContain('.arco-btn-primary');
    expect(css).toContain('.arco-btn-disabled');
    expect(css).toContain(':focus-visible');
    expect(css.indexOf('background: transparent !important')).toBeLessThan(css.indexOf('--tomny-control-off'));
    expect(processCustomCss('')).toContain('--tomny-control-off');
  });
  it('adds a targeted nested-input guard after legacy custom CSS', () => {
    const css = processCustomCss('input{border:2px solid blue}');
    expect(css.indexOf('input{border:2px solid blue}')).toBeLessThan(css.indexOf('html body .super-search-bar'));
    expect(css).toContain('border: 0 !important');
    expect(css).toContain('.settings-page-nav__search > input');
  });
});
