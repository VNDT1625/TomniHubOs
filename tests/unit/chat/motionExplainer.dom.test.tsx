/** @vitest-environment jsdom */
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRichUiSpec } from '@/renderer/components/Markdown/richUi/richUiSpec';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';
import QuickViewRichMarkdown from '@/renderer/components/chat/QuickViewRichMarkdown';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

const motion = {
  type: 'motion',
  tokens: [
    { id: 'whole', text: 'abc' },
    { id: 'a', text: 'a', tone: 'success' },
    { id: 'b', text: 'b' },
    { id: 'c', text: 'c' },
  ],
  frames: [
    { title: 'Chuỗi đầu vào', description: 'Bộ tokenizer nhận abc', slots: ['whole', null, null] },
    { title: 'Tách thành token', description: 'a, b, c', slots: ['a', 'b', 'c'] },
    { title: 'Dịch token', slots: [null, 'a', 'b'] },
  ],
};
const source = (part: unknown) =>
  JSON.stringify({
    version: 1,
    title: 'Sự dịch chuyển token',
    fallbackText: 'abc tách thành a, b, c rồi a dịch sang ô 2.',
    blocks: [part],
  });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('native token motion safety and playback', () => {
  it('accepts bounded token frames while stripping arbitrary executable fields', () => {
    const result = parseRichUiSpec(
      source({
        ...motion,
        onClick: 'alert(1)',
        tokens: [
          ...motion.tokens.slice(0, 1),
          { id: 'a', text: 'a', html: '<img onerror=alert(1)>', css: 'position:fixed' },
          ...motion.tokens.slice(2),
        ],
      })
    );
    expect(result.ok).toBe(true);
    if (result.ok && result.spec.blocks[0].type === 'motion') {
      const block = result.spec.blocks[0];
      expect(block.tokens).toHaveLength(4);
      expect(block.tokens[1]).toEqual({ id: 'a', text: 'a' });
      expect(block).not.toHaveProperty('onClick');
      expect(block.frames[0].slots).toEqual(['whole', null, null]);
    }
  });

  it('rejects duplicate/unknown ids, oversized frames and malformed layouts', () => {
    const bad = [
      {
        ...motion,
        tokens: [
          { id: 'a', text: 'a' },
          { id: 'a', text: 'x' },
        ],
      },
      { ...motion, tokens: [{ id: '../secret', text: 'a' }] },
      { ...motion, frames: [motion.frames[0]] },
      { ...motion, frames: [...motion.frames, { title: 'Lệch', slots: ['a', 'b'] }] },
      { ...motion, frames: [{ title: 'Sai', slots: ['a', 'a', null] }, motion.frames[1]] },
      { ...motion, frames: [{ title: 'Lạ', slots: ['xx', null, null] }, motion.frames[1]] },
      { ...motion, frames: [{ title: 'Trống', slots: [null, null, null] }, motion.frames[1]] },
      { ...motion, tokens: [...motion.tokens, { id: 'never_used', text: 'x' }] },
    ];
    for (const entry of bad) expect(parseRichUiSpec(source(entry)).ok).toBe(false);
  });

  it('moves stable token DOM nodes, steps in both directions, scrubs and keeps a text equivalent', () => {
    const { container } = render(<RichUiBlock source={source(motion)} />);
    const block = screen.getByTestId('tomni-motion');
    expect(screen.getByText('Chuỗi đầu vào')).toBeInTheDocument();
    expect(block.querySelector('[data-token="whole"]')).toHaveAttribute('data-active', 'true');
    const tokenA = block.querySelector<HTMLElement>('[data-token="a"]')!;
    expect(tokenA).toHaveAttribute('data-active', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp' }));
    expect(screen.getByText('Tách thành token')).toBeInTheDocument();
    expect(tokenA).toHaveAttribute('data-active', 'true');
    expect(block.querySelector('[data-token="a"]')).toBe(tokenA);
    const firstPosition = tokenA.style.left;
    fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp' }));
    expect(tokenA).toBe(block.querySelector('[data-token="a"]'));
    expect(tokenA.style.left).not.toBe(firstPosition);
    expect(block.querySelector('[role="status"]')?.textContent).toContain('Ô trống · a · b');
    fireEvent.change(screen.getByRole('slider', { name: 'Chọn bước chuyển động' }), { target: { value: '0' } });
    expect(screen.getByText('Chuỗi đầu vào')).toBeInTheDocument();
    expect(container.querySelector('iframe, script')).toBeNull();
    expect(screen.getByText(/abc tách thành a, b, c rồi a dịch sang ô 2/)).toBeInTheDocument();
  });

  it('renders through the same QuickView schema, with trusted native CSS and reduced-motion support', () => {
    const markdown = ['```tomni-ui', source(motion), '```'].join('\n');
    const { container } = render(<QuickViewRichMarkdown source={markdown} />);
    expect(screen.getByTestId('tomni-motion')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp' }));
    expect(screen.getByText('Tách thành token')).toBeInTheDocument();
    expect(container.querySelector('iframe')).toBeNull();
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../packages/desktop/src/renderer/styles/tomni-ui.css'),
      'utf8'
    );
    expect(css).toContain('.tomni-rich-ui-motion-token');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toMatch(/\.tomni-rich-ui-motion-token \{\s*transition: none !important;\s*\}/);
  });

  it('starts only after user action, pauses, and stops after the final frame', () => {
    vi.useFakeTimers();
    render(<RichUiBlock source={source(motion)} />);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('Chuỗi đầu vào')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Phát chuyển động' }));
    act(() => vi.advanceTimersByTime(1650));
    expect(screen.getByText('Tách thành token')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng chuyển động' }));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('Tách thành token')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Phát chuyển động' }));
    act(() => vi.advanceTimersByTime(1650));
    expect(screen.getByText('Dịch token')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Phát chuyển động' })).toBeInTheDocument();
  });
});
