/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 自定义 CSS 处理工具
 * 统一处理自定义 CSS 的包装和格式化；用户优先级由声明本身控制，Tomny glass contract 由主题层统一控制
 */

/**
 * 自动为所有 CSS 属性添加 !important
 * @param css - 原始 CSS 字符串
 * @returns 处理后的 CSS 字符串（所有属性都带 !important）
 */
export const addImportantToAll = (css: string): string => {
  if (!css || !css.trim()) {
    return '';
  }

  return css.replace(/([a-zA-Z-]+)\s*:\s*([^;!}]+);/g, (match, property, value) => {
    const trimmedValue = value.trim();
    // 如果已经包含 !important，不再添加
    if (trimmedValue.endsWith('!important')) {
      return match;
    }
    // 添加 !important
    return `${property}: ${trimmedValue} !important;`;
  });
};

/**
 * 包装自定义 CSS，添加注释说明
 * @param css - 原始 CSS 字符串
 * @returns 带注释的 CSS 字符串
 */
export const wrapCustomCss = (css: string): string => {
  if (!css || !css.trim()) {
    return '';
  }

  return `
/* 用户自定义样式 - 保留用户声明的优先级；Tomny glass contract 由主题层统一控制 */
/* User Custom Styles - Preserve declared priority; Tomny glass contract is owned by the theme layer */
${css}
  `.trim();
};

/**
 * 完整处理自定义 CSS
 * @param css - 原始 CSS 字符串
 * @returns 处理后并包装的 CSS 字符串
 */
/** The outer search shell owns its border; themes must not draw a second one inside it. */
export const UI_THEME_COMPATIBILITY_CSS = `
html body .super-search-bar > input.super-search-bar__input,
html body .settings-page-nav__search > input,
html body .arco-input-inner-wrapper > input.arco-input {
  min-width: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  outline: none !important;
  background: transparent !important;
  padding: 0 !important;
  color: inherit !important;
  font: inherit !important;
}
html body .super-search-bar:focus-within,
html body .settings-page-nav__search:focus-within {
  outline: 2px solid var(--tomny-ui-accent, var(--color-primary-light-4, #6d8ef0)) !important;
  outline-offset: 1px;
}
html body .arco-input-inner-wrapper:focus-within {
  outline: 2px solid var(--tomny-ui-accent, var(--color-primary-light-4, #6d8ef0));
  outline-offset: 1px;
}

/* Shared native control contract. Keep states legible across light, dark and
   legacy themes. Preserve component geometry and exclude embedded apps. */
html body :is(.hub-shell, .arco-modal, .settings-modal) {
  --tomny-control-text: var(--tomny-ui-text, var(--g-text, var(--color-text-1, #1f2937)));
  --tomny-control-line: color-mix(in srgb, var(--tomny-control-text) 48%, transparent);
  --tomny-control-accent: var(--tomny-ui-accent, #2563eb);
  --tomny-control-accent-text: var(--tomny-ui-accent-text, #ffffff);
  --tomny-control-off: #475569;
  --tomny-control-thumb: #ffffff;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-switch:not([data-testid='package-app-host'] *) {
  flex-shrink: 0;
  background: var(--tomny-control-off) !important;
  color: var(--tomny-control-thumb) !important;
  border-radius: 999px !important;
  box-shadow: inset 0 0 0 1px #94a3b8 !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-switch.arco-switch-checked:not([data-testid='package-app-host'] *),
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-switch[aria-checked='true']:not([data-testid='package-app-host'] *) {
  background: var(--tomny-control-accent) !important;
  color: var(--tomny-control-accent-text) !important;
  box-shadow: inset 0 0 0 1px var(--tomny-control-line) !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-switch:not([data-testid='package-app-host'] *) :is(.arco-switch-dot, .arco-switch-handle) {
  background: var(--tomny-control-thumb) !important;
  border-radius: 50% !important;
  box-shadow: 0 1px 3px rgba(0,0,0,.32) !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-switch:is(.arco-switch-checked, [aria-checked='true']):not([data-testid='package-app-host'] *) :is(.arco-switch-dot, .arco-switch-handle) {
  background: var(--tomny-control-accent-text) !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-select-view:not([data-testid='package-app-host'] *) {
  border: 1px solid var(--tomny-control-line) !important;
  color: var(--tomny-control-text) !important;
  background-color: var(--tomny-ui-surface, var(--g-input, var(--color-bg-2))) !important;
  min-width: 0;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-select-view:not([data-testid='package-app-host'] *) :is(.arco-select-view-value, .arco-select-view-arrow-icon) {
  color: var(--tomny-control-text) !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-btn-primary:not([class*='arco-btn-status-']):not([data-testid='package-app-host'] *) {
  background: var(--tomny-control-accent) !important;
  color: var(--tomny-control-accent-text) !important;
  border: 1px solid transparent !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-btn-secondary:not([class*='arco-btn-status-']):not([data-testid='package-app-host'] *) {
  border: 1px solid var(--tomny-control-line) !important;
  color: var(--tomny-control-text) !important;
  background-color: var(--tomny-ui-surface, var(--g-chip, var(--color-bg-2))) !important;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) :is(.arco-btn, .arco-switch):not([data-testid='package-app-host'] *):focus-visible,
html body :is(.hub-shell, .arco-modal, .settings-modal) .arco-select-view:not([data-testid='package-app-host'] *):focus-within {
  outline: 2px solid var(--tomny-control-text) !important;
  outline-offset: 2px;
}
html body :is(.hub-shell, .arco-modal, .settings-modal) :is(.arco-btn-disabled, .arco-switch-disabled, .arco-select-view-disabled, .arco-switch[disabled]):not([data-testid='package-app-host'] *) {
  opacity: .55 !important;
  cursor: not-allowed !important;
}
/* Only real nested cards need an inset. Flat sections, segmented
   summaries and embedded package apps keep their own layout. */
html body :is(.hub-shell, .settings-modal) .arco-card:not(.settings-flat-section):not([data-testid='package-app-host'] *) > .arco-card-body:has(:is(.arco-card:not(.settings-flat-section), .hub-tile, .settings-summary-strip)) {
  padding: max(12px, var(--tomny-ui-padding, 16px)) !important;
  box-sizing: border-box;
  min-width: 0;
}
html body .hub-shell .hub-tile-body:not([data-testid='package-app-host'] *):has(.arco-card:not(.settings-flat-section)) {
  padding: max(12px, var(--tomny-ui-padding, 12px)) !important;
}
html body .hub-shell :is(.hub-agent-grid, .hub-company-grid, .settings-detail-grid):not([data-testid='package-app-host'] *) {
  gap: max(8px, var(--tomny-ui-padding, 12px)) !important;
}
html body .hub-shell .hub-app-grid:not([data-testid='package-app-host'] *) {
  gap: max(8px, var(--tomny-ui-padding, 10px)) !important;
}
html body .hub-shell .hub-launcher-grid:not([data-testid='package-app-host'] *) {
  gap: max(8px, var(--tomny-ui-padding, 14px)) !important;
}
`;
export const processCustomCss = (css: string): string => {
  return [wrapCustomCss(css), UI_THEME_COMPATIBILITY_CSS].filter(Boolean).join('\n');
};

/**
 * 验证 CSS 语法（简单验证）
 * @param css - CSS 字符串
 * @returns 是否为有效的 CSS
 */
export const validateCss = (css: string): { valid: boolean; error?: string } => {
  if (!css || !css.trim()) {
    return { valid: true };
  }

  try {
    // 简单验证：检查大括号是否配对
    const openBraces = (css.match(/\{/g) || []).length;
    const closeBraces = (css.match(/\}/g) || []).length;

    if (openBraces !== closeBraces) {
      return {
        valid: false,
        error: 'Unmatched braces: { and } count does not match',
      };
    }

    // 检查是否有基本的 CSS 结构
    if (openBraces > 0 && !css.includes(':')) {
      return {
        valid: false,
        error: 'Invalid CSS: no property declarations found',
      };
    }

    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
};
