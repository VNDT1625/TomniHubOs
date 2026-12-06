/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import type { RichUiPart, RichUiTone, RichUiFeatureIcon } from './richUiSpec';

/** A lossless, display-only projection of the validated rich content.
 * It never runs model-authored functions or reparses untrusted JSON.
 * All semantic labels, descriptions and badge text survive mode changes.
 */
export type AdaptiveSource = Extract<RichUiPart, { type: 'cards' | 'table' | 'feature-list' }>;
export type AdaptiveView = 'auto' | 'cards' | 'table' | 'read' | 'editorial';
export type AdaptiveRow = Readonly<{
  title: string;
  fields: readonly Readonly<{ label: string; value: string }>[];
  tone?: RichUiTone;
  icon?: RichUiFeatureIcon;
}>;
export type AdaptiveDataset = Readonly<{
  sourceType: AdaptiveSource['type'];
  columns: readonly string[];
  rows: readonly AdaptiveRow[];
}>;

export const projectAdaptiveContent = (block: AdaptiveSource): AdaptiveDataset => {
  if (block.type === 'table') {
    return {
      sourceType: 'table',
      columns: [...block.columns],
      rows: block.rows.map((cells) => ({
        title: cells[0],
        fields: block.columns.slice(1).map((column, i) => ({ label: column, value: cells[i + 1] })),
      })),
    };
  }
  if (block.type === 'cards') {
    const includeTag = block.items.some((item) => item.tag);
    return {
      sourceType: 'cards',
      columns: includeTag ? ['Tên', 'Mô tả', 'Nhãn'] : ['Tên', 'Mô tả'],
      rows: block.items.map((item) => ({
        title: item.title,
        fields: [
          { label: 'Mô tả', value: item.description },
          ...(includeTag ? [{ label: 'Nhãn', value: item.tag ?? '' }] : []),
        ],
        ...(item.tone ? { tone: item.tone } : {}),
      })),
    };
  }
  const includeBadge = block.items.some((item) => item.badge);
  return {
    sourceType: 'feature-list',
    columns: includeBadge ? ['Tên', 'Mô tả', 'Nhãn'] : ['Tên', 'Mô tả'],
    rows: block.items.map((item) => ({
      title: item.title,
      fields: [
        { label: 'Mô tả', value: item.description },
        ...(includeBadge ? [{ label: 'Nhãn', value: item.badge ?? '' }] : []),
      ],
      ...(item.tone ? { tone: item.tone } : {}),
      ...(item.icon ? { icon: item.icon } : {}),
    })),
  };
};

/** Presentation policy: keep authored presentation until a tile is genuinely
 * constrained, then prioritize readability instead of forcing a wide table.
 * Unknown width (SSR/tests/older WebViews) retains the original representation.
 */
export const selectAutomaticPresentation = (
  sourceType: AdaptiveDataset['sourceType'],
  width: number | null
): Exclude<AdaptiveView, 'auto'> => {
  if (width !== null && width > 0 && width < 330) return 'read';
  if (sourceType === 'table') return width !== null && width > 0 && width < 540 ? 'cards' : 'table';
  if (sourceType === 'feature-list') return 'editorial';
  return 'cards';
};

export const presentationRegistry = Object.freeze({
  cards: { label: 'Thẻ', transformable: true },
  table: { label: 'Bảng', transformable: true },
  'feature-list': { label: 'Danh sách', transformable: true },
    metrics: { label: 'Chỉ số', transformable: false },
  interactive: { label: 'Tương tác', transformable: false },
    layout: { label: 'Bố cục', transformable: false },
    'package-widget': { label: 'Widget gói', transformable: false },
      form: { label: 'Biểu mẫu', transformable: false },
  'system-snapshot': { label: 'Thông số máy', transformable: false },
  chart: { label: 'Biểu đồ', transformable: false },
  text: { label: 'Văn bản', transformable: false },
  flow: { label: 'Quy trình', transformable: false },
  callouts: { label: 'Ghi chú', transformable: false },
  timeline: { label: 'Dòng thời gian', transformable: false },
  accordion: { label: 'Thu gọn', transformable: false },
  tabs: { label: 'Tab', transformable: false },
  gallery: { label: 'Thư viện ảnh', transformable: false },
  lesson: { label: 'Bài học', transformable: false },
  motion: { label: 'Chuyển động', transformable: false },
  'motion-scene': { label: 'Cảnh chuyển động', transformable: false },
  scene3d: { label: 'Không gian 3D', transformable: false },
  diagram: { label: 'Sơ đồ giải thích', transformable: false },
  'floor-plan': { label: 'Mặt bằng', transformable: false },
  microsim: { label: 'Mô phỏng tương tác', transformable: false },
  practice: { label: 'Luyện tập', transformable: false },
  knowledge: { label: 'Khám phá', transformable: false },
} as const satisfies Record<RichUiPart['type'], { label: string; transformable: boolean }>);

export const supportedAdaptiveViews = (sourceType: AdaptiveDataset['sourceType']): readonly AdaptiveView[] =>
  sourceType === 'feature-list' ? ['auto', 'editorial', 'cards', 'table', 'read'] : ['auto', 'cards', 'table', 'read'];
