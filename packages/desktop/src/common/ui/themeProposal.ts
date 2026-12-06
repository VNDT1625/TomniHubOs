/**
 * Shared theme proposal contract. Data only: no arbitrary selectors, URLs, CSS or JS
 * are accepted from an agent. Both the MCP tool and the renderer use this validator.
 */
export const UI_THEME_FONTS = ['system', 'Segoe UI', 'Inter', 'Be Vietnam Pro', 'Arial', 'Georgia'] as const;
export type UiThemeProposal = {
  version: 1;
  name: string;
  font?: (typeof UI_THEME_FONTS)[number];
  fontSize?: number;
  chatFontSize?: number;
  radius?: number;
  padding?: number;
  rowHeight?: number;
  palette?: {
    background: string;
    surface: string;
    text: string;
    muted: string;
    accent: string;
    accentText: string;
    border: string;
  };
};
const PALETTE_KEYS = ['background', 'surface', 'text', 'muted', 'accent', 'accentText', 'border'] as const;
const BOUNDS = {
  fontSize: [12, 18],
  chatFontSize: [12, 22],
  radius: [0, 20],
  padding: [6, 20],
  rowHeight: [30, 52],
} as const;
const keys = new Set(['version', 'name', 'font', 'palette', ...Object.keys(BOUNDS)]);
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const luminance = (hex: string) => {
  const rgb = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
};
export const contrast = (a: string, b: string) => {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
export function validateUiTheme(value: unknown): UiThemeProposal {
  if (
    !record(value) ||
    Object.keys(value).some((k) => !keys.has(k)) ||
    value.version !== 1 ||
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 80
  )
    throw new Error('Invalid theme name, version or fields');
  const result: UiThemeProposal = { version: 1, name: value.name.trim() };
  if (value.font !== undefined) {
    if (!UI_THEME_FONTS.includes(value.font as UiThemeProposal['font'] & string)) throw new Error('Unsupported font');
    result.font = value.font as UiThemeProposal['font'];
  }
  for (const key of Object.keys(BOUNDS) as (keyof typeof BOUNDS)[]) {
    const v = value[key];
    const [min, max] = BOUNDS[key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
      throw new Error(key + ' must be an integer between ' + min + ' and ' + max);
    result[key] = v;
  }
  if (value.palette !== undefined) {
    const candidate = value.palette;
    if (
      !record(candidate) ||
      Object.keys(candidate).length !== PALETTE_KEYS.length ||
      PALETTE_KEYS.some((k) => typeof candidate[k] !== 'string')
    )
      throw new Error('Palette requires all seven colors');
    const palette = candidate as NonNullable<UiThemeProposal['palette']>;
    if (PALETTE_KEYS.some((k) => !/^#[0-9a-f]{6}$/i.test(palette[k]))) throw new Error('Use six-digit hex colors only');
    for (const [a, b] of [
      ['text', 'background'],
      ['text', 'surface'],
      ['muted', 'background'],
      ['muted', 'surface'],
      ['accentText', 'accent'],
    ] as const) {
      if (contrast(palette[a], palette[b]) < 4.5) throw new Error('Insufficient contrast: ' + a + ' / ' + b);
    }
    result.palette = { ...palette };
  }
  if (Object.keys(result).length === 2) throw new Error('Theme contains no changes');
  return result;
}
export function parseUiTheme(source: string) {
  if (source.length > 8192) throw new Error('Theme proposal too large');
  return validateUiTheme(JSON.parse(source));
}
export function compileUiTheme(value: unknown): string {
  const p = validateUiTheme(value);
  const root: string[] = [];
  if (p.font)
    root.push(
      '--tomny-ui-font:' +
        (p.font === 'system' ? 'system-ui, sans-serif' : JSON.stringify(p.font) + ', system-ui, sans-serif')
    );
  if (p.fontSize !== undefined) root.push('--tomny-ui-font-size:' + p.fontSize + 'px');
  if (p.chatFontSize !== undefined) root.push('--tomny-ui-chat-size:' + p.chatFontSize + 'px');
  if (p.radius !== undefined) root.push('--tomny-ui-radius:' + p.radius + 'px');
  if (p.padding !== undefined) root.push('--tomny-ui-padding:' + p.padding + 'px');
  if (p.rowHeight !== undefined) root.push('--tomny-ui-row-height:' + p.rowHeight + 'px');
  if (p.palette) {
    for (const k of PALETTE_KEYS)
      root.push('--tomny-ui-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ':' + p.palette[k]);
  }
  const css = [':root {\n' + root.map((x) => '  ' + x + ';').join('\n') + '\n}'];
  // Rules are generated from validated scalar values, never from agent CSS.
  if (p.palette)
    css.push(`
html[data-theme] .hub-shell, html[data-theme] .app-titlebar {
  --g-panel: var(--tomny-ui-surface);
  --g-card: var(--tomny-ui-surface);
  --g-inner: var(--tomny-ui-surface);
  --g-input: var(--tomny-ui-surface);
  --g-chip: var(--tomny-ui-surface);
  --g-pop: var(--tomny-ui-surface);
  --g-center: var(--tomny-ui-background);
  --g-center-end: var(--tomny-ui-background);
  --g-text: var(--tomny-ui-text);
  --g-text-2: var(--tomny-ui-text);
  --g-text-3: var(--tomny-ui-muted);
  --g-line: var(--tomny-ui-border);
  --g-card-line: var(--tomny-ui-border);
  --g-panel-line: var(--tomny-ui-border);
  --g-line-strong: var(--tomny-ui-border);
  --g-accent-bg: var(--tomny-ui-accent);
  --g-accent-tx: var(--tomny-ui-accent-text);
}
html[data-theme] .hub-shell .arco-card { background: var(--tomny-ui-surface); color: var(--tomny-ui-text); border-color: var(--tomny-ui-border); }
html[data-theme] .hub-shell .arco-card.settings-flat-section { background: transparent; border: 0; }
html[data-theme] .hub-shell .arco-btn-primary:not(.arco-btn-status-danger) { background: var(--tomny-ui-accent); color: var(--tomny-ui-accent-text); }
html[data-theme] .hub-shell :is(.arco-input-wrapper, .arco-input-inner-wrapper, .arco-select-view, .arco-textarea) { background-color: var(--tomny-ui-surface); color: var(--tomny-ui-text); border-color: var(--tomny-ui-border); }
html[data-theme] .hub-shell .arco-input { color: var(--tomny-ui-text); }
html[data-theme] .super-search-bar { background: var(--tomny-ui-surface); color: var(--tomny-ui-text); border-color: var(--tomny-ui-border); }
html[data-theme] .super-search-bar__input::placeholder { color: var(--tomny-ui-muted); }
`);
  if (p.radius !== undefined)
    css.push(
      `html[data-theme] .hub-shell :is(.arco-card:not(.settings-flat-section), .arco-btn:not(.arco-btn-shape-circle):not(.arco-btn-icon-only), .arco-input-wrapper, .arco-input-inner-wrapper, .arco-select-view, .settings-metric-card, .settings-page-nav__search, .settings-sider__item), html[data-theme] .super-search-bar { border-radius: var(--tomny-ui-radius); }`
    );
  if (p.fontSize !== undefined)
    css.push(
      `html[data-theme] .hub-shell :is(.settings-preference-row__label, .settings-sider__item, .arco-btn:not(.arco-btn-icon-only), .arco-input, .arco-select-view), html[data-theme] .super-search-bar { font-size: var(--tomny-ui-font-size); }`
    );
  if (p.font)
    css.push(
      `html[data-theme] .hub-shell :is(button,input,textarea,select), html[data-theme] .super-search-bar { font-family: var(--tomny-ui-font); }`
    );
  if (p.rowHeight !== undefined)
    css.push(
      `html[data-theme] .hub-shell :is(.settings-sider__item,.settings-preference-row) { min-height: var(--tomny-ui-row-height); }`
    );
  return css.join('\n');
}
export const UI_THEME_GUIDE =
  'Tomny UI theme v1. Produce one fenced tomny-theme JSON block with version:1, name (1-80 chars), optional font (' +
  UI_THEME_FONTS.join(', ') +
  '), fontSize 12-18, chatFontSize 12-22, radius 0-20, padding 6-20, rowHeight 30-52 (all integer px). Optional palette requires background, surface, text, muted, accent, accentText, border as #RRGGBB; text and muted need contrast >=4.5 against background and surface, accentText >=4.5 against accent. Include only requested changes. No CSS, selectors, URLs, scripts, HTML or commands. User must explicitly preview/apply; never claim applied based on generated output. Fonts fall back to system when not installed.';
