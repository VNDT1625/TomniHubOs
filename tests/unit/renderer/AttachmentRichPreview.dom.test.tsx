/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AttachmentRichPreview from '@/renderer/components/chat/AttachmentRichPreview';

const mock = vi.hoisted(() => ({
  renderDocx: vi.fn(async () => {}),
  pptPreview: vi.fn(async () => {}),
  pptRender: vi.fn(),
  pptDestroy: vi.fn(),
  pptInit: vi.fn(),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/renderer/components/chat/attachmentOfficeRenderers', () => ({
  renderWordQuickView: mock.renderDocx,
  renderPowerPointQuickView: mock.pptInit,
}));

describe('attachment Rich Quick View', () => {
  let create: ReturnType<typeof vi.fn>;
  let revoke: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    mock.renderDocx.mockClear();
    mock.pptPreview.mockClear();
    mock.pptRender.mockClear();
    mock.pptDestroy.mockClear();
        mock.pptInit.mockReset().mockImplementation(async () => ({
      slideCount: 3, currentIndex: 0,
      renderSingleSlide: mock.pptRender, destroy: mock.pptDestroy,
    }));
    create = vi.fn(() => 'blob:mock-snapshot');
    revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('provides a revocable PDF Blob URL to the Chromium viewer, never file://', async () => {
    const view = render(<AttachmentRichPreview result={{
      kind: 'document', format: 'pdf', base64: 'JVBERi0xLjQ=',
    }} label='notes.pdf' />);
    await waitFor(() => expect(screen.getByLabelText('notes.pdf').tagName).toBe('EMBED'));
    expect(create).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('notes.pdf').getAttribute('src')).toBe('blob:mock-snapshot');
    expect(screen.getByLabelText('notes.pdf').getAttribute('type')).toBe('application/pdf');
    view.unmount();
    expect(revoke).toHaveBeenCalledWith('blob:mock-snapshot');
  });

  it('passes a bounded local DOCX buffer to docx-preview without HTML injection', async () => {
    render(<AttachmentRichPreview result={{
      kind: 'document', format: 'docx', base64: 'UEsDBA==',
    }} label='notes.docx' />);
    await waitFor(() => expect(mock.renderDocx).toHaveBeenCalledOnce());
    expect(mock.renderDocx.mock.calls[0][0]).toBeInstanceOf(ArrayBuffer);
        expect(mock.renderDocx.mock.calls[0][1]).toBeInstanceOf(HTMLElement);
  });

  it('previews slides with built-in controls and destroys the renderer on close', async () => {
    const view = render(<AttachmentRichPreview result={{
      kind: 'document', format: 'pptx', base64: 'UEsDBA==',
    }} label='slides.pptx' />);
        await waitFor(() => expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1'));
    expect(mock.pptInit).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.any(HTMLElement));
    fireEvent.click(screen.getByLabelText('preview.ppt.nextSlide'));
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('2');
    expect(mock.pptRender).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByLabelText('preview.ppt.previousSlide'));
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1');
    view.unmount();
    expect(mock.pptDestroy).toHaveBeenCalledOnce();
  });

      it('uses the bounded native Range stream URL directly without creating an in-memory blob', () => {
        const createStreamBlob = vi.fn(URL.createObjectURL);
    URL.createObjectURL = createStreamBlob;
    try {
      render(<AttachmentRichPreview result={{
        kind: 'video', mime: 'video/mp4', streamUrl: 'tomny-preview://media/12345678-aaaa-bbbb-cccc-000000000000',
      }} label='long-recording.mp4' />);
      const video = screen.getByLabelText('long-recording.mp4');
      expect(video.getAttribute('src')).toBe('tomny-preview://media/12345678-aaaa-bbbb-cccc-000000000000');
            expect(createStreamBlob).not.toHaveBeenCalled();
    } finally {
            URL.createObjectURL = createStreamBlob.getMockImplementation()!;
    }
  });

  it('reports real video aspect ratio once metadata is available', async () => {
    const onMediaAspectRatio = vi.fn();
    render(<AttachmentRichPreview result={{
      kind: 'video', mime: 'video/mp4', base64: 'AAAAHGZ0eXA=',
    }} label='portrait.mp4' onMediaAspectRatio={onMediaAspectRatio} />);
    const video = await screen.findByLabelText('portrait.mp4') as HTMLVideoElement;
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    fireEvent.loadedMetadata(video);
    expect(onMediaAspectRatio).toHaveBeenCalledWith(9 / 16);
  });

  it('keeps video controls and disallows autoplay, releasing its Blob URL on close', async () => {
    const view = render(<AttachmentRichPreview result={{
      kind: 'video', mime: 'video/mp4', base64: 'AAAAHGZ0eXA=',
    }} label='clip.mp4' />);
    const video = await screen.findByLabelText('clip.mp4') as HTMLVideoElement;
    expect(video.hasAttribute('controls')).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.getAttribute('preload')).toBe('metadata');
    expect(video.getAttribute('src')).toBe('blob:mock-snapshot');
    view.unmount();
    expect(revoke).toHaveBeenCalledWith('blob:mock-snapshot');
  });
});
