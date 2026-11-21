/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { AdaptivePresentation } from './richUi/RichUiBlock';
import type { AdaptiveSource } from './richUi/adaptivePresentation';

/** Strict HAST shape from react-markdown. We never parse a Markdown table with
 * a regex, interpret HTML, or convert a linked/formatted cell to plain text.
 */
export type MarkdownTableNode = {
  type?: string;
  tagName?: string;
  value?: string;
  children?: MarkdownTableNode[];
  properties?: Record<string, unknown>;
};

const elements = (node: MarkdownTableNode, tag: string): MarkdownTableNode[] | null => {
  const children = node.children ?? [];
  // Whitespace-only text between structural elements is harmless.
  if (children.some((entry) =>
    entry.type !== 'element' && !(entry.type === 'text' && !(entry.value ?? '').trim()))) return null;
  const found = children.filter((entry) => entry.type === 'element');
  return found.every((entry) => entry.tagName === tag) ? found : null;
};

const plainCell = (cell: MarkdownTableNode): string | null => {
  // Links, inline code, strong/em, math, images, raw HTML or spans should
  // continue to render through the existing safe ReactMarkdown components.
    if (cell.properties?.colSpan !== undefined || cell.properties?.rowSpan !== undefined ||
    (cell.properties?.align !== undefined && cell.properties.align !== 'left') ||
    (cell.properties?.style !== undefined && cell.properties.style !== 'text-align: left;')) return null;
  if (!cell.children || cell.children.some((entry) => entry.type !== 'text')) return null;
  return cell.children.map((entry) => entry.value ?? '').join('').trim();
};

/** Lossless extraction for simple GFM tables only. No guesswork for arbitrary
 * HTML table layout. Empty values are preserved as empty table cells. */
export const projectMarkdownTable = (node: MarkdownTableNode | null | undefined): AdaptiveSource | null => {
  if (!node || node.type !== 'element' || node.tagName !== 'table') return null;
    if ((node.children ?? []).some((entry) => entry.type !== 'element' &&
    !(entry.type === 'text' && !(entry.value ?? '').trim()))) return null;
  const sections = (node.children ?? []).filter((entry) => entry.type === 'element');
  if (sections.length !== 2 || sections[0].tagName !== 'thead' || sections[1].tagName !== 'tbody') return null;
  const heads = elements(sections[0], 'tr');
  const bodies = elements(sections[1], 'tr');
  if (!heads || heads.length !== 1 || !bodies || bodies.length < 1 || bodies.length > 16) return null;
  const headers = elements(heads[0], 'th');
  if (!headers || headers.length < 2 || headers.length > 6) return null;
  const columns = headers.map(plainCell);
  if (columns.some((value) => value === null || !value || value.length > 80)) return null;

  const rows: string[][] = [];
  for (const row of bodies) {
    const cells = elements(row, 'td');
    if (!cells || cells.length !== headers.length) return null;
    const values = cells.map(plainCell);
    if (values.some((value) => value === null || value.length > 160)) return null;
    rows.push(values as string[]);
  }
  return { type: 'table', columns: columns as string[], rows };
};

type AdaptiveMarkdownTableProps = React.TableHTMLAttributes<HTMLTableElement> & {
  node?: MarkdownTableNode;
  children?: React.ReactNode;
};

/** Reuse the same adaptive renderer as native Rich UI. Fall back to the original
 * semantic table whenever extraction could lose styling, links or cell data. */
const AdaptiveMarkdownTable: React.FC<AdaptiveMarkdownTableProps> = ({ node, children, style, ...rest }) => {
  const projected = React.useMemo(() => projectMarkdownTable(node), [node]);
  if (projected) return <AdaptivePresentation block={projected} />;
  return <div className='tomni-markdown-table-scroll'>
    <table {...rest} style={style}>{children}</table>
  </div>;
};

export default AdaptiveMarkdownTable;
