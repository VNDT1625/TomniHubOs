import { describe, expect, it } from 'vitest';
import { attachmentQuickViewPlacement } from '@/renderer/components/chat/attachmentQuickViewPlacement';

describe('responsive attachment Quick View placement', () => {
  const desktop = {
    viewportWidth: 1680, viewportHeight: 896,
    anchor: { left: 402, top: 700, width: 554 },
  };

  it('keeps text and Markdown nearly composer-width as requested', () => {
    const text = attachmentQuickViewPlacement({ ...desktop, kind: 'text' });
    const markdown = attachmentQuickViewPlacement({ ...desktop, kind: 'text', markdown: true });
    expect(text.width).toBe(499);
    expect(text.height).toBeUndefined();
    expect(markdown.width).toBe(text.width);
    expect(markdown.height).toBeGreaterThan(500);
    expect(markdown.left).toBeGreaterThanOrEqual(12);
  });

  it('lets a landscape video use the available viewport without going offscreen', () => {
    const preview = attachmentQuickViewPlacement({ ...desktop, kind: 'video', aspectRatio: 16 / 9 });
    expect(preview.width).toBeGreaterThan(1000);
    expect(preview.width).toBeLessThan(1241);
    expect(preview.height).toBeGreaterThan(550);
    expect(preview.height! + preview.bottom).toBeLessThanOrEqual(desktop.viewportHeight - 12);
    expect(preview.left).toBeGreaterThanOrEqual(12);
    expect(preview.left + preview.width).toBeLessThanOrEqual(desktop.viewportWidth - 12);
  });

  it('automatically gets narrower for portrait video metadata, with no wasted height', () => {
    const portrait = attachmentQuickViewPlacement({ ...desktop, kind: 'video', aspectRatio: 9 / 16 });
    const landscape = attachmentQuickViewPlacement({ ...desktop, kind: 'video', aspectRatio: 16 / 9 });
    expect(portrait.width).toBeLessThan(landscape.width * 0.5);
    expect(portrait.height).toBeGreaterThan(500);
  });

  it('gives PDFs, Word and PowerPoint more room than the input without leaving the viewport', () => {
    for (const format of ['pdf', 'docx', 'pptx'] as const) {
      const placement = attachmentQuickViewPlacement({ ...desktop, kind: 'document', format });
      expect(placement.width).toBeGreaterThan(900);
      expect(placement.height).toBeGreaterThan(500);
      expect(placement.height! + placement.bottom).toBeLessThanOrEqual(desktop.viewportHeight - 12);
      expect(placement.left + placement.width).toBeLessThanOrEqual(desktop.viewportWidth - 12);
    }
  });

  it('adapts to small windows and composers close to the viewport sides', () => {
    const args = {
      viewportWidth: 360, viewportHeight: 640,
      anchor: { left: 210, top: 490, width: 140 },
    };
    for (const kind of ['text', 'document', 'video', 'image'] as const) {
      const placement = attachmentQuickViewPlacement({ ...args, kind, aspectRatio: 1 });
      expect(placement.width).toBeLessThanOrEqual(336);
      expect(placement.left).toBeGreaterThanOrEqual(12);
      expect(placement.left + placement.width).toBeLessThanOrEqual(348);
      if (placement.height) expect(placement.height + placement.bottom).toBeLessThanOrEqual(628);
    }
  });
});
