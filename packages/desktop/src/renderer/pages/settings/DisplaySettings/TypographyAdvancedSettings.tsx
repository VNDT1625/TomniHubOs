import { configService } from '@/common/config/configService';
import { applyMarkdownTextStyles, MARKDOWN_STYLE_OPTIONS, sanitizeMarkdownTextStyles, type MarkdownTextStyles } from '@/renderer/utils/theme/markdownTextStyles';
import React from 'react';

const choices: Record<string, string> = {
  normal: 'Mặc định / Normal',
  uppercase: 'CHỮ HOA / Uppercase',
  italic: 'Chữ nghiêng / Italic',
  underline: 'Gạch chân / Underline',
  'italic-underline': 'Nghiêng + gạch chân',
};
const TypographyAdvancedSettings: React.FC = () => {
  const [styles, setStyles] = React.useState<MarkdownTextStyles>(() => sanitizeMarkdownTextStyles(configService.get('ui.markdownTextStyles')));
  React.useEffect(() => configService.subscribe('ui.markdownTextStyles', (value) => setStyles(sanitizeMarkdownTextStyles(value))), []);
  const change = (key: 'heading' | 'bold', value: string) => {
    const next = { ...styles };
    if (value === 'normal') delete next[key];
    else next[key] = value as MarkdownTextStyles[typeof key];
    setStyles(next);
    applyMarkdownTextStyles(next);
    const save = Object.keys(next).length
      ? configService.set('ui.markdownTextStyles', next)
      : configService.remove('ui.markdownTextStyles');
    void save.catch((error) => console.error('Failed to save Markdown typography:', error));
  };
  return (
    <details className='rounded-8px border border-solid border-border-2 p-10px' data-testid='markdown-advanced-typography'>
      <summary className='cursor-pointer text-t-primary font-600'>Kiểu chữ nâng cao · Italic / Underline / Uppercase</summary>
      <p className='text-12px text-t-secondary'>Tùy chọn. Mặc định giữ nguyên cách trình bày Markdown thông thường.</p>
      <div className='flex flex-col gap-10px'>
        {(['heading', 'bold'] as const).map((key) => (
          <label key={key} className='flex items-center justify-between gap-12px text-t-primary'>
            <span>{key === 'heading' ? 'Tiêu đề / Headings' : 'Chữ nhấn mạnh / Bold'}</span>
            <select
              aria-label={key === 'heading' ? 'Kiểu chữ tiêu đề' : 'Kiểu chữ nhấn mạnh'}
              className='bg-2 rd-6px px-8px py-6px max-w-220px'
              value={styles[key] ?? 'normal'}
              onChange={(event) => change(key, event.target.value)}
            >
              {MARKDOWN_STYLE_OPTIONS.map((option) => <option value={option} key={option}>{choices[option]}</option>)}
            </select>
          </label>
        ))}
      </div>
    </details>
  );
};
export default TypographyAdvancedSettings;
