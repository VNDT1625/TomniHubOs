/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import QuickViewRichMarkdown from '@/renderer/components/chat/QuickViewRichMarkdown';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => ({
      svg: '<svg viewBox="0 0 320 120" xmlns="http://www.w3.org/2000/svg"><text>Safe diagram</text></svg>',
    })),
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('QuickView Mermaid diagram/source without a PreviewProvider', () => {
  it('renders a diagram, permits source switching and keeps external panel action disabled', async () => {
    const source = ['```mermaid', 'sequenceDiagram', 'Model->>Guard: request', '```'].join('\n');
    render(<QuickViewRichMarkdown source={source} />);
    expect(await screen.findByTestId('mermaid-diagram', {}, { timeout: 2500 })).toBeDefined();
    expect(screen.getByText('Safe diagram')).toBeDefined();
    expect(screen.queryByTestId('mermaid-open-in-panel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'preview.source' }));
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();
    expect(screen.getByText(/sequenceDiagram/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'preview.preview' }));
    expect(screen.getByTestId('mermaid-diagram')).toBeDefined();
    fireEvent.click(screen.getByTestId('mermaid-zoom-toggle'));
    expect(screen.getByTestId('mermaid-zoom')).toBeDefined();
  });
});
