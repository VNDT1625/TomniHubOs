/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import QuickViewRichMarkdown from '@/renderer/components/chat/QuickViewRichMarkdown';

vi.mock('@/renderer/components/Markdown/MermaidBlock', () => ({
  default: ({ code, showOpenInPanelButton }: { code: string; showOpenInPanelButton: boolean }) =>
    <div data-testid='quick-view-mermaid' data-open-panel={String(showOpenInPanelButton)}>{code}</div>,
}));

describe('QuickView rich Markdown rendering', () => {
  it('renders a Mermaid fenced diagram and math without enabling an external preview action', () => {
    const source = [
      'An inline formula \\(x^2 + y^2\\).',
      '',
            '\\[E = mc^2\\]',
      '',
      '$$',
      'a^2+b^2=c^2',
      '$$',
      '',
      '```mermaid',
      'sequenceDiagram',
      'Agent->>Guard: request',
      '```',
    ].join('\n');
    const { container } = render(<QuickViewRichMarkdown source={source} />);
    const diagram = screen.getByTestId('quick-view-mermaid');
    expect(diagram.textContent).toContain('sequenceDiagram');
    expect(diagram.getAttribute('data-open-panel')).toBe('false');
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(container.querySelectorAll('.katex').length).toBeGreaterThan(1);
  });

  it('preserves safe external-link/image behavior and ordinary fenced code', () => {
    const source = [
      '[external](https://example.com)',
      '![remote](https://example.com/remote.png)',
      '',
      '```ts',
      'const answer = 42;',
      '```',
    ].join('\n');
    const { container } = render(<QuickViewRichMarkdown source={source} />);
    expect(container.querySelector('a, img, iframe')).toBeNull();
    expect(container.textContent).toContain('external');
    expect(container.textContent).toContain('remote');
    expect(container.querySelector('pre code')?.textContent).toContain('const answer = 42;');
    expect(container.querySelector('.attachment-quick-view__diagram')).toBeNull();
  });

    it('renders a validated tomni-ui artifact using the same adaptive views as Chat', () => {
    const spec = JSON.stringify({
      version: 1, title: 'Tài liệu so sánh', fallbackText: 'Saturn V vs Falcon 9',
      blocks: [{ type: 'table', columns: ['Tên', 'Công dụng'], rows: [['Saturn V', 'Apollo'], ['Falcon 9', 'ISS']] }],
    });
    const { container } = render(<QuickViewRichMarkdown source={['```tomni-ui', spec, '```'].join('\n')} />);
    expect(screen.getByTestId('rich-ui-block')).toBeInTheDocument();
    expect(screen.getByTestId('tomni-adaptive-table').textContent).toContain('Saturn V');
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'cards' } });
    expect(screen.getByTestId('tomni-adaptive-cards').textContent).toContain('Apollo');
    expect(container.querySelector('.attachment-quick-view__code-wrap')).not.toBeNull();
  });

  it('detects Mermaid from parser source even when a search renderer strips code classes', () => {
    const { container } = render(<QuickViewRichMarkdown
      source={`\`\`\`mermaid\nflowchart TD\nA-->B\n\`\`\``}
      components={{ code: ({ children }) => <code><mark>{children}</mark></code> }}
    />);
    expect(container.querySelector('[data-testid="quick-view-mermaid"]')?.textContent).toContain('flowchart TD');
  });
});
