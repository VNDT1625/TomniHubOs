/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import QuickViewCopyMenu from '@/renderer/components/chat/QuickViewCopyMenu';
import AttachmentPagedText from '@/renderer/components/chat/AttachmentPagedText';
import QuickViewRichMarkdown from '@/renderer/components/chat/QuickViewRichMarkdown';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => ({
  'common.attachmentQuickView.copy': 'Copy',
  'common.attachmentQuickView.copySelection': 'Copy selection',
  'common.attachmentQuickView.copyVisible': 'Copy loaded',
  'common.attachmentQuickView.copyAll': 'Copy entire file',
  'common.attachmentQuickView.copyCode': 'Copy code',
  'common.attachmentQuickView.copied': 'Copied',
  'common.attachmentQuickView.copyFailed': 'Unable to copy',
}[key] ?? key) }) }));
vi.mock('@/renderer/components/Markdown/MermaidBlock', () => ({
  default: ({ code }: { code: string }) => <div data-testid='mermaid-preview'>{code}</div>,
}));

const selectText = (node: Node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
};

describe('Quick View clipboard controls', () => {
  const writeText = vi.fn(async (_text: string) => {});
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    writeText.mockClear();
    window.getSelection()?.removeAllRanges();
  });
  afterEach(() => window.getSelection()?.removeAllRanges());

    it('copies only selected text inside this Quick View (not elsewhere in the app)', async () => {
    const root = document.createElement('div');
    const inside = document.createTextNode('selected text');
    root.appendChild(inside);
    document.body.appendChild(root);
    const outside = document.createElement('p');
    outside.textContent = 'outside';
    document.body.appendChild(outside);
    const view = render(<QuickViewCopyMenu getRoot={() => root} getVisibleText={() => 'entire visible text'} />);
        selectText(outside);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(screen.getByRole('button', { name: 'Copy selection' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        selectText(inside);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy selection' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('selected text'));
    view.unmount();
    root.remove();
    outside.remove();
  });

  it('copies the source excerpt and delegates copy-all to Main without reading beyond the current page', async () => {
    const mainCopy = vi.fn(async () => ({ kind: 'copy-result' as const, copiedBytes: 100_000 }));
    const markdown = '# README\n\n```js\nconst answer = 42\n```';
    render(<AttachmentPagedText markdown
      initial={{ kind: 'text', content: markdown, truncated: true, nextOffset: 200 }}
      onCopyAll={mainCopy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy loaded' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdown));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy entire file' }));
    await waitFor(() => expect(mainCopy).toHaveBeenCalledOnce());
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('copies code source without fenced backticks, including Mermaid source', async () => {
    render(<QuickViewRichMarkdown source={'```ts\nconst value = 7;\n```\n\n```mermaid\ngraph TD; A-->B\n```'} />);
    const buttons = screen.getAllByRole('button', { name: 'Copy code' });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const value = 7;\n'));
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('graph TD; A-->B\n'));
    expect(writeText.mock.calls.every(([text]) => !text.includes('```'))).toBe(true);
  });

  it('shows a failed-copy state rather than pretending success', async () => {
    const error = vi.fn(async () => { throw new Error('too large'); });
    render(<QuickViewCopyMenu getRoot={() => null} getVisibleText={() => 'text'} onCopyAll={error} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy entire file' }));
    expect(await screen.findByText('Unable to copy')).toBeDefined();
  });
});
