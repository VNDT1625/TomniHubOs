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
    expect(getDefaultMarkdownTextColor('h3', 'dark')).toBe('#a79ab4');
    expect(getDefaultMarkdownTextColor('h3', 'light')).toBe('#6c5d7a');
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
    expect(css).toContain('--md-border: #454545');
    expect(css).toContain('.tomni-rich-ui-tile,');
    expect(css).toContain('.tomni-rich-ui-table th');
    expect(css).toContain('text-decoration: underline;');
    expect(css).toContain('background: var(--md-surface);');
  });

    it('styles list hierarchy separately from the bold accent in both Markdown and lessons', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toContain('.tomni-md-body :is(ul, ol) li strong {\n  color: color-mix(in srgb, var(--md-h2) 90%, var(--md-card));');
    expect(css).toContain('.tomni-md-body :is(ul, ol) :is(ul, ol) li strong {\n  color: color-mix(in srgb, var(--md-h3) 90%, var(--md-card));');
    expect(css).toContain('.tomni-rich-ui-lesson-slide > strong { color: var(--md-h1); }');
    expect(css).toContain('.tomni-rich-ui-lesson-copy strong { color: var(--md-bold); }');
    expect(css).toContain('.tomni-rich-ui-lesson-copy :is(ul, ol) li strong { color: color-mix(in srgb, var(--md-h2) 90%, var(--md-card)); }');
    expect(css).toContain('.tomni-rich-ui-lesson-copy :is(ul, ol) :is(ul, ol) li strong { color: color-mix(in srgb, var(--md-h3) 90%, var(--md-card)); }');
    expect(css).toContain('.tomni-rich-ui-parallel li strong { color: var(--md-h3); }');
  });

    it('indents the H3/H4 hierarchy and its first block without clipping narrow agent tiles', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toMatch(/\.tomni-md-body h3 \{[^}]*font-weight: 600;[^}]*margin-inline-start: 14px;/s);
    expect(css).toContain('.tomni-md-body > h3 + :is(p, ul, ol, pre, blockquote, div) {\n  margin-inline-start: 14px;\n  max-width: calc(100% - 14px);');
    expect(css).toContain('.tomni-md-body > :is(h4, h5, h6) {\n  margin-inline-start: 22px;');
    expect(css).toContain('.tomni-md-body > h3 + :is(p, ul, ol, pre, blockquote, div) { margin-inline-start: 8px; max-width: calc(100% - 8px); }');
    expect(css).toContain('.tomni-md-body > h3 + :is(p, ul, ol, pre, blockquote, div) { margin-inline-start: 4px; max-width: calc(100% - 4px); }');
  });

    it('colors H4/H5 as subdued subsection headings rather than inheriting white body text', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toContain('.tomni-md-body h4 { color: color-mix(in srgb, var(--md-h3) 76%, var(--md-muted)); }');
    expect(css).toContain('.tomni-md-body :is(h5, h6) { color: color-mix(in srgb, var(--md-h3) 46%, var(--md-muted)); }');
    expect(css).toContain('.tomni-md-body :is(h1, h2, h3, h4, h5, h6) strong { color: inherit; }');
    // Editorial titles and their rows must share one inset inside one card.
    expect(css).toContain('padding: 16px 20px 10px;');
    expect(css).toContain('padding: 0 20px 8px; gap: 0;');
    expect(css).toContain('.tomni-rich-ui--feature-list > .tomni-rich-ui-header > strong {');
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
});
