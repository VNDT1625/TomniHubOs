import path from 'node:path';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';

const MAX_OFFICE_INPUT = 48 * 1024 * 1024;
const MAX_OFFICE_UNCOMPRESSED = 64 * 1024 * 1024;
const MAX_ENTRIES = 1200;
const MAX_EXTRACTED_TEXT = 500_000;
const PAGE_CHARS = 12_000;
const MAX_SLIDES = 300;
type Format = 'docx' | 'pptx';
type Outline = { pages: string[]; lastUsed: number };
const cache = new Map<string, Outline>();

const fallback = (filePath: string, size: number, reason: 'too-large' | 'unsupported'): AttachmentQuickView =>
  ({ kind: 'metadata', name: path.basename(filePath), size, reason });

/** Only the recognized Word/PowerPoint text nodes are extracted. No XML scripts, HTML or macros execute. */
const decodeXml = (s: string): string =>
  s.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (entity, code: string | undefined, named: string | undefined) => {
    if (named) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[named.toLowerCase()] ?? entity;
    const codepoint = code?.toLowerCase().startsWith('x')
      ? Number.parseInt(code.slice(1), 16) : Number(code);
    return codepoint !== undefined && Number.isInteger(codepoint) &&
      codepoint > 0 && codepoint <= 0x10ffff && !(codepoint >= 0xd800 && codepoint <= 0xdfff)
      ? String.fromCodePoint(codepoint) : '';
  });

const xmlText = (xml: string, element: 'w:t' | 'a:t'): string => {
  const matches = xml.matchAll(new RegExp(`<${element}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${element}>`, 'g'));
  let text = '';
  for (const match of matches) {
    text += decodeXml(match[1]);
    if (text.length >= MAX_EXTRACTED_TEXT) break;
  }
  return text.slice(0, MAX_EXTRACTED_TEXT);
};

const splitPages = (text: string): string[] => {
  const pages: string[] = [];
  for (let offset = 0; offset < text.length; offset += PAGE_CHARS) {
    pages.push(text.slice(offset, offset + PAGE_CHARS));
  }
  return pages.length ? pages : ['(Không có văn bản để xem trước)'];
};

const parseOutline = async (filePath: string, format: Format, size: number): Promise<Outline | undefined> => {
  if (size > MAX_OFFICE_INPUT) return undefined;
  const bytes = await readFile(filePath);
  if (bytes.length < 4 || bytes.subarray(0, 4).toString('hex') !== '504b0304') return undefined;
  const archive = await JSZip.loadAsync(bytes, { checkCRC32: false });
  const entries = Object.values(archive.files);
  if (entries.length > MAX_ENTRIES) return undefined;
  let expanded = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    const length = (entry as typeof entry & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    if (!Number.isSafeInteger(length) || length! < 0 || length! > MAX_OFFICE_UNCOMPRESSED) return undefined;
    expanded += length!;
    if (expanded > MAX_OFFICE_UNCOMPRESSED) return undefined;
  }
  if (!archive.file('[Content_Types].xml')) return undefined;
  if (format === 'docx') {
    const xmlFile = archive.file('word/document.xml');
    if (!xmlFile) return undefined;
    const xml = await xmlFile.async('string');
    // Keep paragraph boundaries to make the fallback readable even when rich
    // Word rendering would require loading many embedded pictures.
    const paragraphs: string[] = [];
    let consumed = 0;
    for (const match of xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)) {
      const text = xmlText(match[1], 'w:t');
      if (!text) continue;
      paragraphs.push(text);
      consumed += text.length + 1;
      if (consumed >= MAX_EXTRACTED_TEXT) break;
    }
    return { pages: splitPages(paragraphs.join('\n').slice(0, MAX_EXTRACTED_TEXT)), lastUsed: Date.now() };
  }

  if (!archive.file('ppt/presentation.xml')) return undefined;
  const slides = entries.filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.name))
    .sort((a, b) => Number(a.name.match(/slide(\d+)/)?.[1]) - Number(b.name.match(/slide(\d+)/)?.[1]))
    .slice(0, MAX_SLIDES);
  const pages: string[] = [];
  for (const slide of slides) {
    const xml = await slide.async('string');
    const words = xmlText(xml, 'a:t').slice(0, PAGE_CHARS);
    pages.push(words || '(Slide không có văn bản)');
  }
  return { pages: pages.length ? pages : ['(Không có slide để xem trước)'], lastUsed: Date.now() };
};

/** Read-only, paged text fallback for large Office documents; short docs stay rich-rendered. */
export const previewLargeOfficePage = async (
  filePath: string, format: Format, size: number, modified: number, page = 0
): Promise<AttachmentQuickView> => {
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Invalid Office preview page');
  if (size > MAX_OFFICE_INPUT) return fallback(filePath, size, 'too-large');
  const identity = `${filePath}: ${size}:${modified}`;
  const now = Date.now();
  for (const [key, item] of cache) if (now - item.lastUsed > 120_000) cache.delete(key);
  let item = cache.get(identity);
  if (!item) {
    try { item = await parseOutline(filePath, format, size); } catch { /* invalid or corrupt Office ZIP */ }
    if (!item) return fallback(filePath, size, 'unsupported');
    while (cache.size >= 3) cache.delete(cache.keys().next().value!);
    cache.set(identity, item);
  }
  item.lastUsed = now;
  if (page >= item.pages.length) throw new Error('Invalid Office preview page');
  return { kind: 'office-page', format, page, pageCount: item.pages.length, content: item.pages[page] };
};
