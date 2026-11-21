import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GeneratedMediaResult,
  MediaGenerationPending,
} from '@/renderer/pages/conversation/Messages/components/mediaGeneration/MediaGenerationCard';

const { getFileMetadata, getImageBase64, readFileBuffer, openExternalUrl } = vi.hoisted(() => ({
  getFileMetadata: vi.fn(),
  getImageBase64: vi.fn(),
  readFileBuffer: vi.fn(),
  openExternalUrl: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: { fs: {
    getFileMetadata: { invoke: getFileMetadata },
    getImageBase64: { invoke: getImageBase64 },
    readFileBuffer: { invoke: readFileBuffer },
  } },
}));
vi.mock('@/renderer/utils/platform', () => ({ openExternalUrl }));
vi.mock('@/renderer/components/Markdown/RemoteImageView', () => ({
  default: () => <span>remote image</span>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

describe('agent-generated media cards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a screen-reader status and shimmer preview while running', () => {
    render(<MediaGenerationPending kind='video' />);
    expect(screen.getByTestId('media-generation-video')).toHaveAttribute('role', 'status');
    expect(screen.getByText('Creating video')).toBeInTheDocument();
  });

  it('refuses to load local media from outside the workspace', () => {
    render(<GeneratedMediaResult item={{ kind: 'image', source: '/private/secrets.png', remote: false }} workspace='/project' />);
    expect(getFileMetadata).not.toHaveBeenCalled();
    expect(getImageBase64).not.toHaveBeenCalled();
    expect(screen.getByText('messages.mediaGeneration.unavailable')).toBeInTheDocument();
  });

  it('loads bounded images through the workspace-gated bridge', async () => {
    getFileMetadata.mockResolvedValue({ size: 128 });
    getImageBase64.mockResolvedValue('data:image/png;base64,AQID');
    render(<GeneratedMediaResult item={{ kind: 'image', source: '/project/images/cat.png', remote: false }} workspace='/project' />);
    await waitFor(() => expect(screen.getByAltText('messages.liveImage.alt')).toHaveAttribute('src', 'data:image/png;base64,AQID'));
    expect(getFileMetadata).toHaveBeenCalledWith({ path: '/project/images/cat.png', workspace: '/project' });
    expect(getImageBase64).toHaveBeenCalledWith({ path: '/project/images/cat.png', workspace: '/project' });
  });

  it('never auto-fetches external video; offers an explicit open action', () => {
    render(<GeneratedMediaResult item={{ kind: 'video', source: 'https://cdn.example.com/file.mp4', remote: true }} />);
    expect(screen.queryByRole('video')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open media' }));
    expect(openExternalUrl).toHaveBeenCalledWith('https://cdn.example.com/file.mp4');
    expect(readFileBuffer).not.toHaveBeenCalled();
  });
});
