/** @vitest-environment jsdom */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AttachmentQuickView from '@/renderer/components/chat/AttachmentQuickView';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('adaptive Quick View portal integration', () => {
  const anchor = document.createElement('div');

  beforeEach(() => {
    Object.defineProperty(anchor, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 402, top: 700, width: 554 }),
    });
    vi.stubGlobal('innerWidth', 1680);
    vi.stubGlobal('innerHeight', 896);
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:media-test'),
      revokeObjectURL: vi.fn(),
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens landscape video much wider than the composer and shrinks for portrait metadata', () => {
    render(<AttachmentQuickView
      label='recording.mp4'
      result={{ kind: 'video', mime: 'video/mp4', base64: 'AAAAHGZ0eXA=' }}
      loading={false}
      anchor={anchor}
    />);
    const panel = screen.getByRole('status');
    const landscape = Number.parseFloat(panel.style.width);
    expect(landscape).toBeGreaterThan(1000);
    expect(Number.parseFloat(panel.style.height)).toBeGreaterThan(500);
    expect(Number.parseFloat(panel.style.left) + landscape).toBeLessThan(1680);

    const video = screen.getByLabelText('recording.mp4') as HTMLVideoElement;
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    fireEvent.loadedMetadata(video);
    expect(Number.parseFloat(panel.style.width)).toBeLessThan(landscape / 2);
    expect(Number.parseFloat(panel.style.height)).toBeGreaterThan(500);
  });

  it('uses the larger viewport-responsive document pane while leaving text composer-sized', () => {
    const props = { label: 'report.pdf', anchor, loading: false };
    const view = render(<AttachmentQuickView {...props}
      result={{ kind: 'document', format: 'pdf', base64: 'JVBERi0xLjQ=' }} />);
    const panel = screen.getByRole('status');
    expect(Number.parseFloat(panel.style.width)).toBeGreaterThan(1000);
    expect(panel.querySelector('embed')?.getAttribute('type')).toBe('application/pdf');

    view.rerender(<AttachmentQuickView {...props} label='notes.txt'
      result={{ kind: 'text', content: 'hello', truncated: false }} />);
    expect(panel.style.width).toBe('499px');
    expect(panel.style.height).toBe('');
  });
});
