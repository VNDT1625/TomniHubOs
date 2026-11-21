import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RealtimeAgentAnswer } from '../../../packages/desktop/src/renderer/pages/realtime/article/RealtimeAgentAnswer';

afterEach(cleanup);
describe('Safe Realtime Agent answer rendering', () => {
  it('renders headings and clickable HTTPS citations via the supplied safe Browser callback', () => {
    const open = vi.fn();
    render(
      <RealtimeAgentAnswer
        content={'## Summary\nSource [Original](https://publisher.example/article).'}
        onOpenSource={open}
        allowedSources={['https://publisher.example/article']}
      />
    );
    expect(screen.getByRole('heading', { name: 'Summary' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Original ↗' }));
    expect(open).toHaveBeenCalledWith('https://publisher.example/article');
  });
  it('does not turn credentialed or javascript links into clickable buttons', () => {
    const open = vi.fn();
    render(
      <RealtimeAgentAnswer
        content={'[Unsafe](javascript:alert(1)) [Secret](https://user@host.test/a)'}
        onOpenSource={open}
        allowedSources={['https://user@host.test/a']}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
  it('does not promote invented model citations to approved publisher sources', () => {
    const open = vi.fn();
    render(
      <RealtimeAgentAnswer
        content={'[Made up](https://invented.example/report)'}
        allowedSources={['https://publisher.example/article']}
        onOpenSource={open}
      />
    );
    expect(screen.queryByRole('button', { name: /Made up/ })).toBeNull();
  });
});
