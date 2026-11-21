/** Lightweight ATX/Setext heading outline for already-admitted Markdown excerpts.
 *  Fenced code and indented code never become navigation headings. */
export type ReaderSection = Readonly<{
  id: string;
  title: string;
  level: number;
  start: number;
  heading: string;
  body: string;
  parentId?: string;
}>;

const headingLabel = (raw: string): string => raw
  .replace(/\\([\\`*_{}[\]()#+.!>~-])/g, '$1')
  .replace(/!?(?:\[([^\]]*)\])\([^)]*\)/g, '$1')
  .replace(/[\\`*_~]/g, '')
  .trim();

export const buildDocumentSections = (source: string): ReaderSection[] => {
  const lines = source.match(/[^\n]*(?:\n|$)/g)?.filter(Boolean) ?? [];
  const headings: Array<{ title: string; level: number; start: number; end: number; heading: string }> = [];
  let offset = 0;
  let fence: { marker: string; length: number } | undefined;
  let inFrontmatter = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const plain = line.replace(/\r?\n$/, '');
    if (index === 0 && plain.trim() === '---') { inFrontmatter = true; offset += line.length; continue; }
    if (inFrontmatter) {
      if (plain.trim() === '---' || plain.trim() === '...') inFrontmatter = false;
      offset += line.length;
      continue;
    }
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(plain);
    if (delimiter) {
      const marker = delimiter[1][0];
      if (!fence) fence = { marker, length: delimiter[1].length };
      else if (marker === fence.marker && delimiter[1].length >= fence.length &&
        !plain.slice(delimiter[0].length).trim()) fence = undefined;
      offset += line.length;
      continue;
    }
    if (!fence && !/^ {4}|^\t/.test(plain)) {
      const atx = /^ {0,3}(#{1,6})(?:\s+|$)(.*)$/.exec(plain);
      if (atx) {
        const title = headingLabel(atx[2].replace(/\s+#+\s*$/, ''));
        if (title) headings.push({ title, level: atx[1].length, start: offset,
          end: offset + line.length, heading: line.trimEnd() });
      } else if (index + 1 < lines.length && plain.trim() &&
        !/^(?:\s*[-*+]\s|\s*\d+[.)]\s|\s*>)/.test(plain)) {
        const next = lines[index + 1].trim();
        if (/^={3,}$/.test(next) || /^-{3,}$/.test(next)) {
          headings.push({ title: headingLabel(plain.trim()), level: next[0] === '=' ? 1 : 2,
            start: offset, end: offset + line.length + lines[index + 1].length,
            heading: line.trimEnd() + '\n' + lines[index + 1].trimEnd() });
          offset += lines[++index].length;
        }
      }
    }
    offset += line.length;
  }
  if (!headings.length) return [{ id: 'section-intro', title: '', level: 0,
    start: 0, heading: '', body: source }];
  const sections: ReaderSection[] = [];
  if (headings[0].start) sections.push({ id: 'section-intro', title: '', level: 0,
    start: 0, heading: '', body: source.slice(0, headings[0].start) });
  const stack: Array<{ id: string; level: number }> = [];
  headings.forEach((heading, index) => {
    while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
    const id = `section-${index + 1}`;
    sections.push({ id, title: heading.title, level: heading.level, start: heading.start,
      heading: heading.heading, body: source.slice(heading.end, headings[index + 1]?.start ?? source.length),
      ...(stack.length ? { parentId: stack[stack.length - 1].id } : {}) });
    stack.push({ id, level: heading.level });
  });
  return sections;
};

export const findDocumentMatches = (source: string, query: string, limit = 500): number[] => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const haystack = source.toLocaleLowerCase();
  const matches: number[] = [];
  let at = 0;
  while (matches.length < limit) {
    const found = haystack.indexOf(needle, at);
    if (found === -1) break;
    matches.push(found);
    at = found + Math.max(1, needle.length);
  }
  return matches;
};
