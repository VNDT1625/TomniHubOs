/**
 * Renderer-safe result of a bounded Main-owned attachment quick view.
 * The result never grants filesystem access or carries an attachment path.
 */
export const ATTACHMENT_QUICK_VIEW_METADATA_REASONS = ['unsupported', 'directory', 'too-large', 'unavailable'] as const;

export type AttachmentQuickViewMetadataReason = (typeof ATTACHMENT_QUICK_VIEW_METADATA_REASONS)[number];

/** A Main-issued quick-view capability for admitted picker or staged clipboard files. */
export type AttachmentQuickViewSelection = Readonly<{ attachmentId: string; path: string }>;

/** Renderer request for a file already admitted by an Explorer session. */
export type ExplorerQuickViewSelectionRequest = Readonly<{
  sessionId: string;
  relativePath: string;
}>;

export type AttachmentQuickView =
    | Readonly<{ kind: 'text'; content: string; truncated: boolean; nextOffset?: number }>
    | Readonly<{ kind: 'image'; dataUrl: string; width: number; height: number }>
  /** An admitted bounded file snapshot, never a native path or fetch URL. */
      | Readonly<{ kind: 'document'; format: 'pdf' | 'docx' | 'pptx'; base64?: string; streamUrl?: string }>
    | Readonly<{ kind: 'office-page'; format: 'docx' | 'pptx' | 'xlsx'; page: number; pageCount: number; content: string; truncated?: boolean }>
    | Readonly<{ kind: 'search-results'; query: string; matches: readonly Readonly<{offset: number; excerpt: string}>[]; complete: boolean; scannedBytes: number }>
  /** Successful copy happens in Main; no full text body crosses IPC. */
  | Readonly<{ kind: 'copy-result'; copiedBytes: number }>
  /** Small, local and deliberately non-autoplaying media snapshot. */
    | Readonly<{ kind: 'video'; mime: 'video/mp4' | 'video/webm' | 'video/ogg'; base64?: string; streamUrl?: string }>
  | Readonly<{
      kind: 'metadata';
      name: string;
      size: number;
      reason: AttachmentQuickViewMetadataReason;
    }>;
