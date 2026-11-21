/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRichUiSpec, isSafeExternalReference } from '@/renderer/components/Markdown/richUi/richUiSpec';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';
import { emitter } from '@/renderer/utils/emitter';
import { CHARACTER_CATALOG, CHARACTER_PROVIDERS } from '@/renderer/components/Markdown/richUi/characterCatalog';
import { normalizeVideoResults, parseVideoSearchLink } from '@/process/resources/builtinMcp/videoSourceSearch';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));
afterEach(() => cleanup());

const scene = {
  type: 'motion-scene', template: 'flow',
  objects: [
    { id: 'user', label: 'Người dùng', kind: 'node' },
    { id: 'robot', label: 'Tomi', kind: 'character', characterId: 'tomi-robot', description: 'Trợ lý' },
  ],
  connections: [{ from: 'user', to: 'robot', activeIn: [1] }],
  frames: [
    { title: 'Nhận yêu cầu', objects: [{ id: 'user', x: 20, y: 50 }, { id: 'robot', x: 80, y: 50, action: 'idle' }] },
    { title: 'Truyền nội dung', description: 'Đầu vào sang trợ lý', objects: [{ id: 'user', x: 35, y: 50 }, { id: 'robot', x: 65, y: 50, highlight: true, action: 'point' }] },
  ],
};
const knowledge = {
  type: 'knowledge',
  intro: 'Một [[token]] là đơn vị xử lý văn bản.',
  concepts: [{ term: 'token', definition: 'Đơn vị văn bản được tokenizer sử dụng.', body: 'Đơn vị token thay đổi theo bộ tokenizer.\n\nĐây là giải thích mở rộng.' }],
  videos: [{ provider: 'youtube', id: 'M7lc1UVf-VE', title: 'Ví dụ video YouTube' }],
  sources: [{ title: 'Wikipedia token', url: 'https://en.wikipedia.org/wiki/Tokenization', supports: 'Định nghĩa tokenization' }],
  followUps: ['Tokenizer khác embedding như thế nào?'],
};
const source = (block: unknown) => JSON.stringify({
  version: 1, title: 'Trình bày kiến thức', fallbackText: 'Giải thích bằng văn bản', blocks: [block],
});
describe('unified scene and knowledge schema', () => {
  it('accepts bounded host-owned 2D scenes with character IDs and strips model actions', () => {
    const result = parseRichUiSpec(source({ ...scene, html: '<script>bad</script>' }));
    expect(result.ok).toBe(true);
    if (result.ok && result.spec.blocks[0].type === 'motion-scene') {
      expect(result.spec.blocks[0].objects[1].characterId).toBe('tomi-robot');
      expect(result.spec.blocks[0]).not.toHaveProperty('html');
      expect(result.spec.blocks[0].frames[1].objects[1].action).toBe('point');
    }
    expect(CHARACTER_CATALOG['tomi-robot'].name).toBe('Tomi');
    expect(CHARACTER_PROVIDERS.every((item) => item.available === false)).toBe(true);
  });

  it('keeps allowlisted scene icons and narration while dropping unknown icons', () => {
    const withMeta = {
      ...scene,
      objects: [
        { ...scene.objects[0], icon: 'server' },
        { ...scene.objects[1], icon: '<svg onload=alert(1)>' },
      ],
      frames: [
        { ...scene.frames[0], narration: 'Robot nhận yêu cầu từ người dùng.' },
        scene.frames[1],
      ],
    };
    const result = parseRichUiSpec(source(withMeta));
    expect(result.ok).toBe(true);
    if (result.ok && result.spec.blocks[0].type === 'motion-scene') {
      expect(result.spec.blocks[0].objects[0].icon).toBe('server');
      expect(result.spec.blocks[0].objects[1].icon).toBeUndefined();
      expect(result.spec.blocks[0].frames[0].narration).toBe('Robot nhận yêu cầu từ người dùng.');
      expect(result.spec.blocks[0].frames[1].narration).toBeUndefined();
    }
    const tooLong = { ...withMeta, frames: [{ ...withMeta.frames[0], narration: 'x'.repeat(701) }, withMeta.frames[1]] };
    expect(parseRichUiSpec(source(tooLong)).ok).toBe(false);
  });

  it('rejects arbitrary character assets, unapproved actions, invalid positions and broken edges', () => {
    const bad = [
      { ...scene, objects: [{ id: 'u', label: 'A', kind: 'character', characterId: 'custom-url', url: 'https://evil.test/a.riv' }] },
      { ...scene, connections: [{ from: 'missing', to: 'robot' }] },
      { ...scene, frames: [{ title: 'Invalid', objects: [{ id: 'user', x: 999, y: 50 }] }, scene.frames[1]] },
      { ...scene, frames: [{ title: 'Invalid', objects: [{ id: 'robot', x: 25, y: 50, action: 'eval' }] }, scene.frames[1]] },
    ];
    for (const part of bad) expect(parseRichUiSpec(source(part)).ok).toBe(false);
  });

  it('renders Scene Graph with play, step, seek, reverse, speed and object inspection', () => {
    const { container } = render(<RichUiBlock source={source(scene)} />);
    expect(screen.getByTestId('tomni-motion-scene')).toBeInTheDocument();
    const robot = container.querySelector<HTMLElement>('[data-scene-object="robot"]')!;
    expect(robot.style.left).toBe('80%');
    fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp' }));
    expect(robot.style.left).toBe('65%');
    expect(screen.getByText('Truyền nội dung')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tomi:/ }));
    expect(screen.getByText('Trợ lý')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Tốc độ chuyển động' }), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Tua chuyển động' }), { target: { value: '0' } });
    expect(robot.style.left).toBe('80%');
    expect(container.querySelector('iframe, script')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mở rộng mô phỏng' }));
    expect(screen.getByTestId('tomni-motion-scene')).toHaveClass('tomni-scene--expanded');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('tomni-motion-scene')).not.toHaveClass('tomni-scene--expanded');
  });

  it('validates knowledge links and known provider videos, rejecting injection', () => {
    expect(parseRichUiSpec(source(knowledge)).ok).toBe(true);
    expect(isSafeExternalReference('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalReference('https://localhost/secrets')).toBe(false);
    expect(isSafeExternalReference('https://127.0.0.1/admin')).toBe(false);
    expect(isSafeExternalReference('https://en.wikipedia.org/wiki/Tokenization')).toBe(true);
    expect(parseRichUiSpec(source({ ...knowledge, sources: [{ title: 'Oops', url: 'file:///etc/passwd' }] })).ok).toBe(false);
    expect(parseRichUiSpec(source({ ...knowledge, videos: [{ provider: 'youtube', id: 'javascript:alert(1)', title: 'Bad' }] })).ok).toBe(false);
  });

  it('opens video iframe only after click, closes with Escape, provides inline concept and sources', () => {
    const { container } = render(<RichUiBlock source={source(knowledge)} />);
    expect(container.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'token', expanded: false })[0]);
    expect(screen.getByTestId('knowledge-concept').textContent).toContain('Đơn vị văn bản');
    expect(screen.getByTestId('knowledge-concept').textContent).toContain('giải thích mở rộng');
    fireEvent.click(screen.getByRole('button', { name: 'Xem nhanh: Ví dụ video YouTube' }));
    expect(screen.getByTestId('knowledge-video-dialog')).toBeInTheDocument();
    const iframe = container.querySelector('iframe')!;
    expect(iframe.src).toContain('youtube-nocookie.com/embed/M7lc1UVf-VE');
    expect(iframe.src).not.toContain('autoplay=1');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByText('Nguồn tham khảo (1)'));
    expect(container.querySelector('a[href="https://en.wikipedia.org/wiki/Tokenization"]')).toBeInTheDocument();
    expect(screen.getByText('Tokenizer khác embedding như thế nào?')).toBeInTheDocument();
    const filling = vi.spyOn(emitter, 'emit');
    fireEvent.click(screen.getByText('Tokenizer khác embedding như thế nào?'));
    expect(filling).toHaveBeenCalledWith('sendbox.fill', 'Tokenizer khác embedding như thế nào?');
    filling.mockRestore();
  });

  it('extracts canonical video metadata from safe search links only', () => {
    expect(parseVideoSearchLink('https://youtube.com/watch?v=M7lc1UVf-VE')).toEqual({ provider: 'youtube', id: 'M7lc1UVf-VE' });
    expect(parseVideoSearchLink('https://vimeo.com/123456789')).toEqual({ provider: 'vimeo', id: '123456789' });
    expect(parseVideoSearchLink('http://youtube.com/watch?v=M7lc1UVf-VE')).toBeNull();
    expect(parseVideoSearchLink('https://youtube.com.evil.test/watch?v=M7lc1UVf-VE')).toBeNull();
    const result = normalizeVideoResults([
      { url: 'https://youtube.com/watch?v=M7lc1UVf-VE', title: 'Demo', snippet: 'Indexed metadata' },
      { url: 'https://youtu.be/M7lc1UVf-VE', title: 'Duplicate', snippet: 'Other' },
    ], 5);
    expect(result).toHaveLength(1);
    expect(result[0].watchUrl).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
  });
});
