import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ATTACHMENT_QUICK_VIEW_METADATA_REASONS,
  type AttachmentQuickView,
  type AttachmentQuickViewMetadataReason,
} from '@/common/chat/attachmentQuickView';

describe('AttachmentQuickView', () => {
  it('defines renderer-safe bounded preview variants in common', () => {
    expect(ATTACHMENT_QUICK_VIEW_METADATA_REASONS).toEqual(['unsupported', 'directory', 'too-large', 'unavailable']);
    expectTypeOf<AttachmentQuickViewMetadataReason>().toEqualTypeOf<
      'unsupported' | 'directory' | 'too-large' | 'unavailable'
    >();
    expectTypeOf<AttachmentQuickView>().toEqualTypeOf<
            | { kind: 'text'; content: string; truncated: boolean; nextOffset?: number }
            | { kind: 'image'; dataUrl: string; width: number; height: number }
            | { kind: 'document'; format: 'pdf' | 'docx' | 'pptx'; base64?: string; streamUrl?: string }
            | { kind: 'office-page'; format: 'docx' | 'pptx'; page: number; pageCount: number; content: string }
      | { kind: 'search-results'; query: string; matches: readonly Readonly<{ offset: number; excerpt: string }>[]; complete: boolean; scannedBytes: number }
            | { kind: 'video'; mime: 'video/mp4' | 'video/webm' | 'video/ogg'; base64?: string; streamUrl?: string }
      | { kind: 'metadata'; name: string; size: number; reason: AttachmentQuickViewMetadataReason }
    >();
  });
});
