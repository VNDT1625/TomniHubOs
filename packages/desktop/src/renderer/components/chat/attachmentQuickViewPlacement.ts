import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';

type Kind = AttachmentQuickView['kind'];
type AnchorRect = Readonly<Pick<DOMRect, 'left' | 'top' | 'width'>>;
type LayoutArgs = Readonly<{
  viewportWidth: number;
  viewportHeight: number;
  anchor: AnchorRect;
  kind?: Kind;
  format?: 'pdf' | 'docx' | 'pptx';
  markdown?: boolean;
  aspectRatio?: number;
}>;
export type QuickViewPlacement = Readonly<{
  width: number;
  left: number;
  bottom: number;
  height?: number;
}>;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

/**
 * Text stays composer-sized; media and documents can use spare viewport space.
 * For video, dimensions are additionally capped by the available height above
 * the composer, keeping the entire player (including controls) in view.
 */
export const attachmentQuickViewPlacement = ({
  viewportWidth, viewportHeight, anchor, kind, format, markdown, aspectRatio,
}: LayoutArgs): QuickViewPlacement => {
  const margin = 12;
  const viewportRoom = Math.max(160, viewportWidth - 2 * margin);
  const composerTop = clamp(anchor.top, margin + 90, viewportHeight - margin);
  const bottom = Math.max(margin, viewportHeight - composerTop + 8);
  const heightRoom = Math.max(90, Math.min(740, viewportHeight * 0.86, composerTop - margin - 8));
  const composerWidth = Math.min(viewportRoom, Math.max(240, Math.min(980, anchor.width * 0.9)));
  const isMedia = kind === 'video' || kind === 'image';
    const isDocument = kind === 'document' || kind === 'office-page';
  const ratio = clamp(Number.isFinite(aspectRatio) && aspectRatio ? aspectRatio : 16 / 9, 0.4, 3.5);
  let width = composerWidth;
  let height: number | undefined;

  if (kind === 'video') {
    // 46px reserved for the file header; the browser's native media controls
    // occupy the video element and never force the popup past the top edge.
    const maxVideoWidth = Math.max(140, ratio * Math.max(80, heightRoom - 46));
    width = Math.min(viewportRoom, 1240, Math.max(240, viewportWidth * 0.78), maxVideoWidth);
    height = Math.min(heightRoom, width / ratio + 46);
  } else if (kind === 'image') {
    const intrinsicWidth = aspectRatio ? Math.max(160, Math.min(1400, ratio * Math.max(120, heightRoom - 46))) : 860;
    width = Math.min(viewportRoom, Math.max(composerWidth, Math.min(intrinsicWidth, viewportWidth * 0.72)));
    height = undefined; // Small images keep their natural content height.
  } else if (isDocument) {
    width = Math.min(viewportRoom, format === 'docx' ? 1050 : 1220,
      Math.max(composerWidth, viewportWidth * (format === 'docx' ? 0.66 : 0.78)));
    height = heightRoom;
  } else if (kind === 'text' && markdown) {
    height = Math.min(700, viewportHeight * 0.82, Math.max(120, composerTop - 24));
  }

  // Large previews bias toward the whole workspace, avoiding the left sidebar
  // while retaining a visual relationship with the originating composer.
  const anchorCenter = anchor.left + anchor.width / 2;
  const desiredCenter = anchorCenter + (viewportWidth / 2 - anchorCenter) * (isMedia || isDocument ? 0.78 : 0);
  const left = clamp(desiredCenter - width / 2, margin, Math.max(margin, viewportWidth - width - margin));
  return { width: Math.round(width), left: Math.round(left), bottom: Math.round(bottom),
        ...(height !== undefined ? { height } : {}) };
};
