import { describe, expect, it } from 'vitest';
import {
  presentationRegistry,
  projectAdaptiveContent,
  selectAutomaticPresentation,
  supportedAdaptiveViews,
} from '@/renderer/components/Markdown/richUi/adaptivePresentation';

describe('adaptive presentation projection and policy', () => {
  it('preserves every table cell, column name and row order through the shared view model', () => {
    const model = projectAdaptiveContent({
      type: 'table',
      columns: ['Tên', 'Chiều cao', 'Sứ mệnh', 'Tái sử dụng'],
      rows: [
        ['Saturn V', '111 m', 'Apollo', 'Không'],
        ['Falcon 9', '70 m', 'ISS', 'Tầng 1'],
      ],
    });
    expect(model.columns).toEqual(['Tên', 'Chiều cao', 'Sứ mệnh', 'Tái sử dụng']);
    expect(model.rows.map((row) => [row.title, ...row.fields.map((field) => field.value)])).toEqual([
      ['Saturn V', '111 m', 'Apollo', 'Không'],
      ['Falcon 9', '70 m', 'ISS', 'Tầng 1'],
    ]);
    expect(model.rows[0].fields.map((field) => field.label)).toEqual(['Chiều cao', 'Sứ mệnh', 'Tái sử dụng']);
  });

  it('preserves card descriptions, badges and semantic tones without inventing values', () => {
    const cards = projectAdaptiveContent({
      type: 'cards',
      items: [
        { title: 'Falcon 9', description: 'Tái sử dụng tầng một', tag: 'Thương mại', tone: 'success' },
        { title: 'Saturn V', description: 'Chương trình Apollo' },
      ],
    });
    expect(cards.columns).toEqual(['Tên', 'Mô tả', 'Nhãn']);
    expect(cards.rows[0]).toEqual({
      title: 'Falcon 9',
      fields: [{ label: 'Mô tả', value: 'Tái sử dụng tầng một' }, { label: 'Nhãn', value: 'Thương mại' }],
      tone: 'success',
    });
    expect(cards.rows[1].fields[1].value).toBe('');
    const list = projectAdaptiveContent({
      type: 'feature-list',
      items: [
        { title: 'Bước 1', description: 'Kiểm tra', icon: 'check', badge: 'Hoàn thành', tone: 'success' },
        { title: 'Bước 2', description: 'Xây dựng', icon: 'workflow' },
      ],
    });
    expect(list.rows[0].icon).toBe('check');
    expect(list.rows[0].fields[1].value).toBe('Hoàn thành');
    expect(list.rows[1].fields[1].value).toBe('');
  });

  it('chooses a readable layout from the actual tile width, not the overall screen', () => {
    expect(selectAutomaticPresentation('table', null)).toBe('table');
    expect(selectAutomaticPresentation('table', 800)).toBe('table');
    expect(selectAutomaticPresentation('table', 500)).toBe('cards');
    expect(selectAutomaticPresentation('table', 320)).toBe('read');
    expect(selectAutomaticPresentation('cards', 600)).toBe('cards');
    expect(selectAutomaticPresentation('cards', 300)).toBe('read');
    expect(selectAutomaticPresentation('feature-list', 450)).toBe('editorial');
    expect(selectAutomaticPresentation('feature-list', 280)).toBe('read');
    expect(selectAutomaticPresentation('feature-list', 0)).toBe('editorial');
    expect(supportedAdaptiveViews('feature-list')).toContain('editorial');
    expect(supportedAdaptiveViews('table')).not.toContain('editorial');
        expect(Object.keys(presentationRegistry).toSorted()).toEqual([
      'accordion', 'callouts', 'cards', 'chart', 'diagram', 'feature-list', 'floor-plan', 'flow', 'form',
      'gallery', 'interactive', 'knowledge', 'layout', 'lesson', 'metrics', 'microsim', 'motion',
      'motion-scene', 'package-widget', 'practice', 'scene3d', 'system-snapshot', 'table', 'tabs', 'text',
      'timeline',
    ]);
  });
});
