import { fromBuffer, type Entry, type ZipFile } from 'yauzl';

export type OfficePreviewFormat = 'docx' | 'xlsx' | 'pptx';
export type OfficeTextSection = { title: string; text: string };
export type OfficeTextPreview = { sections: OfficeTextSection[]; truncated: boolean };
export const OFFICE_INPUT_LIMIT = 48 * 1024 * 1024;
const ENTRY_LIMIT = 4 * 1024 * 1024;
const EXPANDED_LIMIT = 64 * 1024 * 1024;
const MAX_ENTRIES = 1200;
const MAX_SECTIONS = 100;
const MAX_TEXT = 160_000;
const MAX_SECTION_TEXT = 32_000;
const MAX_ROWS = 200;
const MAX_CELLS = 40;

const decodeXml = (value: string): string =>
  value.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (entity, code?: string, named?: string) => {
    if (named) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[named.toLowerCase()] ?? entity;
    const point = code?.toLowerCase().startsWith('x') ? Number.parseInt(code.slice(1), 16) : Number(code);
    return Number.isInteger(point) && point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '';
  });
const nodes = (xml: string, tag: string): string[] =>
  Array.from(xml.matchAll(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'g')), match => match[1]);
const textNodes = (xml: string, tag: string): string =>
  nodes(xml, tag).map(decodeXml).join('');

const wanted = (name: string, format: OfficePreviewFormat): boolean =>
  name === '[Content_Types].xml' ||
  (format === 'docx' && name === 'word/document.xml') ||
  (format === 'pptx' && (name === 'ppt/presentation.xml' || /^ppt\/slides\/slide\d+\.xml$/.test(name))) ||
  (format === 'xlsx' && (name === 'xl/workbook.xml' || name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name)));

/** Read only selected XML entries from an admitted immutable byte snapshot.
 * No archive extraction to disk, relationship resolution, XML entity expansion, HTML, formula evaluation or network.
 * Validate actual decompression length, not merely ZIP metadata. */
const readXmlParts = (bytes: Buffer, format: OfficePreviewFormat): Promise<Map<string, string>> =>
  new Promise((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, zip: ZipFile | undefined) => {
      if (error || !zip) { reject(error ?? new Error('Invalid Office archive')); return; }
      const parts = new Map<string, string>();
      const names = new Set<string>();
      let declared = 0;
      let actual = 0;
      let finished = false;
      const fail = (cause: unknown): void => {
        if (finished) return;
        finished = true;
        zip.close();
        reject(cause);
      };
      zip.on('error', fail);
      zip.on('entry', (entry: Entry) => {
        if (finished) return;
        const name = entry.fileName;
        declared += entry.uncompressedSize;
        if (names.has(name) || names.size >= MAX_ENTRIES || !Number.isSafeInteger(declared) ||
          declared > EXPANDED_LIMIT || (entry.generalPurposeBitFlag & 1) !== 0) {
          fail(new Error('Office archive exceeds safe limits')); return;
        }
        names.add(name);
        if (!wanted(name, format)) { zip.readEntry(); return; }
        if (entry.uncompressedSize > ENTRY_LIMIT) { fail(new Error('Office XML exceeds safe limits')); return; }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) { fail(streamError ?? new Error('Office entry unavailable')); return; }
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on('error', fail);
          stream.on('data', (chunk: Buffer) => {
            size += chunk.length;
            actual += chunk.length;
            if (size > ENTRY_LIMIT || actual > EXPANDED_LIMIT) {
              stream.destroy();
              fail(new Error('Office decompression exceeds safe limits'));
              return;
            }
            chunks.push(chunk);
          });
          stream.on('end', () => {
            if (finished) return;
            const xml = Buffer.concat(chunks, size).toString('utf8');
            if (/<!DOCTYPE|<!ENTITY/i.test(xml)) { fail(new Error('Office XML declarations are unsupported')); return; }
            parts.set(name, xml);
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => {
        if (finished) return;
        finished = true;
        zip.close();
        resolve(parts);
      });
      if (zip.entryCount > MAX_ENTRIES) { fail(new Error('Too many Office archive entries')); return; }
      zip.readEntry();
    });
  });

const numberOf = (name: string): number => Number(name.match(/(\d+)\.xml$/)?.[1] ?? 0);

export async function readOfficeText(bytes: Buffer, format: OfficePreviewFormat, layout: 'hub' | 'attachment' = 'hub'): Promise<OfficeTextPreview | undefined> {
  if (bytes.length > OFFICE_INPUT_LIMIT || bytes.subarray(0, 4).toString('hex') !== '504b0304') return undefined;
  try {
    const parts = await readXmlParts(bytes, format);
    if (!parts.has('[Content_Types].xml')) return undefined;
    const sections: OfficeTextSection[] = [];
        const textLimit = layout === 'attachment' ? 500_000 : MAX_TEXT;
    const sectionLimit = layout === 'attachment' ? 300 : MAX_SECTIONS;
    const sectionChars = layout === 'attachment' ? 12_000 : MAX_SECTION_TEXT;
    let remaining = textLimit;
    let truncated = false;
    const add = (title: string, text: string): void => {
      if (sections.length >= sectionLimit || remaining <= 0) { truncated = true; return; }
      const visible = text.slice(0, Math.min(remaining, sectionChars));
      if (visible.length < text.length) truncated = true;
      remaining -= visible.length;
      sections.push({ title, text: visible });
    };
    if (format === 'docx') {
      const xml = parts.get('word/document.xml');
      if (xml === undefined) return undefined;
      const paragraphs = nodes(xml, 'w:p').map(p => textNodes(p, 'w:t'));
      const text = paragraphs.join('\n');
      for (let start = 0; start < text.length && remaining > 0; start += sectionChars) {
        add(String(sections.length + 1), text.slice(start, start + sectionChars));
      }
      truncated ||= text.length > textLimit;
      if (!sections.length) add('1', '');
    } else if (format === 'pptx') {
      if (!parts.has('ppt/presentation.xml')) return undefined;
      const slides = [...parts.keys()].filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => numberOf(a) - numberOf(b));
      for (const name of slides) {
        const xml = parts.get(name) ?? '';
        const paragraphs = nodes(xml, 'a:p');
        add(String(numberOf(name)), paragraphs.length ? paragraphs.map(p => textNodes(p, 'a:t')).join('\n') : textNodes(xml, 'a:t'));
      }
    } else {
      if (!parts.has('xl/workbook.xml')) return undefined;
      const strings = nodes(parts.get('xl/sharedStrings.xml') ?? '', 'si').map(si => textNodes(si, 't'));
      const sheets = [...parts.keys()].filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a, b) => numberOf(a) - numberOf(b));
      for (const name of sheets) {
        if (remaining <= 0 || sections.length >= sectionLimit) { truncated = true; break; }
        const rows = nodes(parts.get(name) ?? '', 'row');
        truncated ||= rows.length > MAX_ROWS;
        const lines: string[] = [];
        for (const row of rows.slice(0, MAX_ROWS)) {
          const cells = [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)];
          truncated ||= cells.length > MAX_CELLS;
          lines.push(cells.slice(0, MAX_CELLS).map(cell => {
            const attrs = cell[1] ?? '';
            const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? '';
                        const xml = cell[2] ?? '';
            const value = textNodes(xml, 'v');
            const kind = /\bt="([^"]+)"/.exec(attrs)?.[1];
            const display = kind === 's' && /^\d+$/.test(value) ? strings[Number(value)] ?? '' :
              kind === 'inlineStr' ? textNodes(xml, 't') : value;
            truncated ||= display.length > 500;
            return ref ? ref + ': ' + display.slice(0, 500) : display.slice(0, 500);
          }).join('\t'));
        }
        add(String(numberOf(name)), lines.join('\n'));
      }
    }
    return sections.length ? { sections, truncated } : undefined;
  } catch {
    return undefined;
  }
}
