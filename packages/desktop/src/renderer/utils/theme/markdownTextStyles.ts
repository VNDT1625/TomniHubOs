/**
 * Optional Markdown typography transformations. Defaults preserve standard Markdown:
 * headings and strong text are not forced into all-caps, italics, or underlining.
 */
export const MARKDOWN_STYLE_OPTIONS = ['normal', 'uppercase', 'italic', 'underline', 'italic-underline'] as const;
export type MarkdownStyleOption = (typeof MARKDOWN_STYLE_OPTIONS)[number];
export type MarkdownTextStyles = Partial<Record<'heading' | 'bold', MarkdownStyleOption>>;
const allowed = new Set<string>(MARKDOWN_STYLE_OPTIONS);

export const sanitizeMarkdownTextStyles = (input: unknown): MarkdownTextStyles => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const source = input as Record<string, unknown>;
  const result: MarkdownTextStyles = {};
  for (const key of ['heading', 'bold'] as const) {
    const value = source[key];
    if (typeof value === 'string' && allowed.has(value) && value !== 'normal') {
      result[key] = value as MarkdownStyleOption;
    }
  }
  return result;
};
const cssOf = (value: MarkdownStyleOption | undefined) => ({
  transform: value === 'uppercase' ? 'uppercase' : 'none',
  style: value === 'italic' || value === 'italic-underline' ? 'italic' : 'normal',
  decoration: value === 'underline' || value === 'italic-underline' ? 'underline' : 'none',
});
export const applyMarkdownTextStyles = (input: unknown, root: HTMLElement = document.documentElement): void => {
  const values = sanitizeMarkdownTextStyles(input);
  for (const key of ['heading', 'bold'] as const) {
    const style = cssOf(values[key]);
    for (const [name, value] of Object.entries({
      ['--md-' + key + '-transform']: style.transform,
      ['--md-' + key + '-style']: style.style,
      ['--md-' + key + '-decoration']: style.decoration,
    })) {
      if (values[key]) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
  }
};
