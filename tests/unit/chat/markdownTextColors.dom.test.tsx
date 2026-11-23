/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MARKDOWN_TEXT_TOKENS,
  applyMarkdownTextColors,
  getDefaultMarkdownTextColor,
  sanitizeMarkdownTextColors,
} from '@/renderer/utils/theme/markdownTextColors';

const CSS_PATH = path.resolve(__dirname, '../../../packages/desktop/src/renderer/styles/tomni-ui.css');
const SHADOW_VIEW_PATH = path.resolve(
  __dirname,
  '../../../packages/desktop/src/renderer/components/Markdown/ShadowView.tsx'
);

/** Returns the declared default of a token from the light or dark block of the Markdown token section. */
const readCssDefault = (css: string, theme: 'light' | 'dark', cssVar: string): string | undefined => {
  const start = css.indexOf('---- 1b. Markdown text tokens');
  const end = css.indexOf('/* Rules below are copied');
  const section = css.slice(start, end);
  const darkStart = section.indexOf("[data-theme='dark'] {");
  const block = theme === 'light' ? section.slice(0, darkStart) : section.slice(darkStart);
  const match = new RegExp(`${cssVar}:\\s*([^;]+);`).exec(block);
  return match?.[1].trim().toLowerCase();
};

describe('markdown text color tokens', () => {
  afterEach(() => {
    applyMarkdownTextColors({});
  });

  it('applies valid overrides as root --md-* properties and clears them on reset', () => {
    const root = document.documentElement;
    applyMarkdownTextColors({ h1: '#ABCDEF', link: '#123456' });
    expect(root.style.getPropertyValue('--md-h1')).toBe('#abcdef');
    expect(root.style.getPropertyValue('--md-link')).toBe('#123456');
    expect(root.style.getPropertyValue('--md-quote')).toBe('');

    applyMarkdownTextColors({});
    expect(root.style.getPropertyValue('--md-h1')).toBe('');
    expect(root.style.getPropertyValue('--md-link')).toBe('');
  });

  it('ignores invalid stored values and unknown tokens', () => {
    const root = document.documentElement;
    applyMarkdownTextColors({ h1: 'red', h2: '#12345', bold: 'url(x)', unknown: '#000000' });
    expect(root.style.getPropertyValue('--md-h1')).toBe('');
    expect(root.style.getPropertyValue('--md-h2')).toBe('');
    expect(root.style.getPropertyValue('--md-bold')).toBe('');
    expect(sanitizeMarkdownTextColors('not-an-object')).toEqual({});
  });

  it('keeps only valid entries when sanitizing', () => {
    expect(sanitizeMarkdownTextColors({ h1: '#AABBCC', path: 'blue', quote: '#000000' })).toEqual({
      h1: '#aabbcc',
      quote: '#000000',
    });
  });

  it('matches tomni-ui.css defaults with the TypeScript defaults table', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    for (const token of MARKDOWN_TEXT_TOKENS) {
      expect(readCssDefault(css, 'light', token.cssVar), token.cssVar).toBe(token.light);
      expect(readCssDefault(css, 'dark', token.cssVar), token.cssVar).toBe(token.dark);
      expect(getDefaultMarkdownTextColor(token.id, 'dark')).toBe(token.dark);
    }
  });

        it('uses the agreed coordinated dark and light palettes (champagne/jade/blue bold)', () => {
    expect(getDefaultMarkdownTextColor('h1', 'dark')).toBe('#e6c992');
    expect(getDefaultMarkdownTextColor('h2', 'dark')).toBe('#a3d2be');
    expect(getDefaultMarkdownTextColor('h3', 'dark')).toBe('#b896df');
    expect(getDefaultMarkdownTextColor('h3', 'light')).toBe('#704093');
    expect(getDefaultMarkdownTextColor('h3', 'dark')).not.toBe(getDefaultMarkdownTextColor('text', 'dark'));
    expect(getDefaultMarkdownTextColor('h1', 'light')).toBe('#79541c');
    expect(getDefaultMarkdownTextColor('text', 'light')).toBe('#232323');
    expect(getDefaultMarkdownTextColor('link', 'dark')).toBe('#8fc4d8');
    expect(getDefaultMarkdownTextColor('bold', 'light')).toBe('#315d7a');
  });

  it('makes dark-mode bold text visibly distinct from ordinary white-gray text', () => {
    expect(getDefaultMarkdownTextColor('text', 'dark')).toBe('#e7e7e7');
    expect(getDefaultMarkdownTextColor('bold', 'dark')).toBe('#b9d4ea');
    expect(getDefaultMarkdownTextColor('bold', 'dark')).not.toBe(getDefaultMarkdownTextColor('text', 'dark'));
  });

    it('keeps neutral Rich UI surfaces, Mermaid and clickable links on the same palette', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toContain('--md-surface: #141414');
    expect(css).toContain('--md-card: #242424');
    expect(css).toContain('--md-border: #646464');
    expect(css).toContain('.tomni-rich-ui-tile,');
    expect(css).toContain('.tomni-rich-ui-table th');
    expect(css).toContain('text-decoration: underline;');
    expect(css).toContain('background: var(--md-surface);');
  });

  it('styles list hierarchy separately from the bold accent in both Markdown and lessons', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toMatch(/\.tomni-md-body\s+:is\(ul,\s*ol\)\s+li\s+strong\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h2\)\s+90%,\s*var\(--md-card\)\)/s);
    expect(css).toMatch(/\.tomni-md-body\s+:is\(ul,\s*ol\)\s+:is\(ul,\s*ol\)\s+li\s+strong\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h3\)\s+90%,\s*var\(--md-card\)\)/s);
    expect(css).toMatch(/\.tomni-rich-ui-lesson-slide\s*>\s*strong\s*\{[^}]*color:\s*var\(--md-h1\)/s);
    expect(css).toMatch(/\.tomni-rich-ui-lesson-copy\s+strong\s*\{[^}]*color:\s*var\(--md-bold\)/s);
    expect(css).toMatch(/\.tomni-rich-ui-lesson-copy\s+:is\(ul,\s*ol\)\s+li\s+strong\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h2\)\s+90%,\s*var\(--md-card\)\)/s);
    expect(css).toMatch(/\.tomni-rich-ui-lesson-copy\s+:is\(ul,\s*ol\)\s+:is\(ul,\s*ol\)\s+li\s+strong\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h3\)\s+90%,\s*var\(--md-card\)\)/s);
    expect(css).toMatch(/\.tomni-rich-ui-parallel\s+li\s+strong\s*\{[^}]*color:\s*var\(--md-h3\)/s);
  });

    it('indents the H3/H4 hierarchy and its first block without clipping narrow agent tiles', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toMatch(/\.tomni-md-body h3 \{[^}]*font-weight: 600;[^}]*margin-inline-start: 14px;/s);
    expect(css).toMatch(/\.tomni-md-body\s*>\s*h3\s*\+\s*:is\(p,\s*ul,\s*ol,\s*pre,\s*blockquote,\s*div\)\s*\{[^}]*margin-inline-start:\s*14px;[^}]*max-width:\s*calc\(100%\s*-\s*14px\)/s);
    expect(css).toMatch(/\.tomni-md-body\s*>\s*:is\(h4,\s*h5,\s*h6\)\s*\{[^}]*margin-inline-start:\s*22px;/s);
    expect(css).toMatch(/\.tomni-md-body\s*>\s*h3\s*\+\s*:is\(p,\s*ul,\s*ol,\s*pre,\s*blockquote,\s*div\)\s*\{[^}]*margin-inline-start:\s*8px;[^}]*max-width:\s*calc\(100%\s*-\s*8px\)/s);
    expect(css).toMatch(/\.tomni-md-body\s*>\s*h3\s*\+\s*:is\(p,\s*ul,\s*ol,\s*pre,\s*blockquote,\s*div\)\s*\{[^}]*margin-inline-start:\s*4px;[^}]*max-width:\s*calc\(100%\s*-\s*4px\)/s);
  });

    it('colors H4/H5 as subdued subsection headings rather than inheriting white body text', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toMatch(/\.tomni-md-body\s+h4\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h3\)\s+76%,\s*var\(--md-muted\)\)/s);
    expect(css).toMatch(/\.tomni-md-body\s+:is\(h5,\s*h6\)\s*\{[^}]*color:\s*color-mix\(in srgb,\s*var\(--md-h3\)\s+46%,\s*var\(--md-muted\)\)/s);
    expect(css).toMatch(/\.tomni-md-body\s+:is\(h1,\s*h2,\s*h3,\s*h4,\s*h5,\s*h6\)\s+strong\s*\{[^}]*color:\s*inherit/s);
    // Editorial titles and their rows must share one inset inside one card.
    expect(css).toMatch(/padding:\s*16px\s+20px\s+10px;/);
    expect(css).toMatch(/padding:\s*0\s+20px\s+8px;\s*gap:\s*0;/);
    expect(css).toMatch(/\.tomni-rich-ui--feature-list\s*>\s*\.tomni-rich-ui-header\s*>\s*strong\s*\{/);
  });

  it('defines token-classed rules for headings, links, strong text and inline code chips', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    for (const selector of [
      '.tomni-md-body h1',
      '.tomni-md-body h2',
      '.tomni-md-body h3',
      '.tomni-md-body strong',
      '.tomni-md-body a',
      '.tomni-md-body code.tomni-md-chip',
      '.tomni-md-body code.tomni-md-chip--path',
    ]) {
      expect(css).toContain(`${selector} {`);
    }
  });

  it('keeps Markdown and Rich UI table grids clearly visible in both themes', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(readCssDefault(css, 'light', '--md-table-border')).toBe('#737782');
    expect(readCssDefault(css, 'dark', '--md-table-border')).toBe('#a0a0a0');
    expect(css).toMatch(/\.tomni-md-body\s+table\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(css).toMatch(/\.tomni-md-body\s+table\s+:is\(th,\s*td\)\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(css).toMatch(/\.tomni-rich-ui-table\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(css).toMatch(/\.tomni-rich-ui-table\s+th,\s*\.tomni-rich-ui-table\s+td\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(css).toMatch(/\.attachment-quick-view__markdown\s+table\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(css).toMatch(/\.attachment-quick-view__markdown\s+:is\(td,\s*th\)\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    const shadowView = fs.readFileSync(SHADOW_VIEW_PATH, 'utf8');
    expect(shadowView).toMatch(/table\s*\{[^}]*border:\s*2px solid var\(--md-table-border/s);
    expect(shadowView.match(/border:\s*2px solid var\(--md-table-border, var\(--bg-3\)\);/g)).toHaveLength(3);
  });
});
