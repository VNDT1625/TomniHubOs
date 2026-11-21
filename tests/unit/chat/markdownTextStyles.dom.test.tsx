import { afterEach, describe, expect, it } from 'vitest';
import { applyMarkdownTextStyles, sanitizeMarkdownTextStyles } from '@/renderer/utils/theme/markdownTextStyles';

describe('optional Markdown typography transformations', () => {
  afterEach(() => applyMarkdownTextStyles({}));
  it('does not change standard Markdown when absent', () => {
    applyMarkdownTextStyles({});
    expect(document.documentElement.style.getPropertyValue('--md-heading-transform')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--md-bold-decoration')).toBe('');
  });
  it('enables uppercase headings and underlined/italic bold on opt-in', () => {
    applyMarkdownTextStyles({ heading: 'uppercase', bold: 'italic-underline' });
    const root = document.documentElement.style;
    expect(root.getPropertyValue('--md-heading-transform')).toBe('uppercase');
    expect(root.getPropertyValue('--md-bold-style')).toBe('italic');
    expect(root.getPropertyValue('--md-bold-decoration')).toBe('underline');
    applyMarkdownTextStyles({});
    expect(root.getPropertyValue('--md-bold-decoration')).toBe('');
  });
  it('removes unexpected/untrusted values', () => {
    expect(sanitizeMarkdownTextStyles({ heading: 'url(unsafe)', bold: 'underline', ignored: 'uppercase' })).toEqual({bold:'underline'});
  });
});
