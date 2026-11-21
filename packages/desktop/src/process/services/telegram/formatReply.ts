/**
 * Render the small, well-supported Markdown subset as Telegram Bot API HTML.
 * Desktop chat retains its own full React Markdown renderer. Telegram's Bot API
 * deliberately supports fewer presentation features, so unsupported syntax
 * remains legible and code stays escaped.
 */
const escapeHtml = (raw: string): string =>
  raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const inlineHtml = (input: string, depth = 0): string => {
  if (depth >= 5) return escapeHtml(input);
  let remaining = input;
  let result = '';
  while (remaining) {
    const link = /^\[([^\]\n]{1,150})\]\((https?:\/\/[^\s<>()]{1,1000})\)/u.exec(remaining);
    if (link) {
      result += `<a href="${escapeHtml(link[2])}">${inlineHtml(link[1], depth + 1)}</a>`;
      remaining = remaining.slice(link[0].length);
      continue;
    }
    const code = /^(`+)([^`\n]+?)\1/u.exec(remaining);
    if (code) {
      result += `<code>${escapeHtml(code[2])}</code>`;
      remaining = remaining.slice(code[0].length);
      continue;
    }
    const bold = /^(?:\*\*([^*\n]+)\*\*|__([^_\n]+)__)/u.exec(remaining);
    if (bold) {
      result += `<b>${inlineHtml(bold[1] ?? bold[2], depth + 1)}</b>`;
      remaining = remaining.slice(bold[0].length);
      continue;
    }
    const strike = /^~~([^~\n]+)~~/u.exec(remaining);
    if (strike) {
      result += `<s>${inlineHtml(strike[1], depth + 1)}</s>`;
      remaining = remaining.slice(strike[0].length);
      continue;
    }
    const italic = /^(?:\*([^*\n]+)\*|_([^_\n]+)_)/u.exec(remaining);
    if (italic) {
      result += `<i>${inlineHtml(italic[1] ?? italic[2], depth + 1)}</i>`;
      remaining = remaining.slice(italic[0].length);
      continue;
    }
    // Escape text one scalar at a time: generated tags are never reparsed.
    const char = Array.from(remaining)[0];
    result += escapeHtml(char);
    remaining = remaining.slice(char.length);
  }
  return result;
};

export const renderTelegramReplyHtml = (markdown: string): string => {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const out: string[] = [];
  let code: string[] | undefined;
  let language = '';
  for (const line of lines) {
    const fence = /^\s*```([a-zA-Z0-9+#._-]*)\s*$/u.exec(line);
    if (fence) {
      if (code) {
        out.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
        code = undefined;
      } else {
        code = [];
        language = fence[1] ?? '';
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+)$/u.exec(line);
    if (heading) {
      out.push(`<b>${inlineHtml(heading[1])}</b>`);
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.+)$/u.exec(line);
    if (bullet) {
      out.push(`• ${inlineHtml(bullet[1])}`);
      continue;
    }
    const numeric = /^\s*(\d{1,3})[.)]\s+(.+)$/u.exec(line);
    if (numeric) {
      out.push(`${numeric[1]}. ${inlineHtml(numeric[2])}`);
      continue;
    }
    const quote = /^\s*>\s?(.+)$/u.exec(line);
    if (quote) {
      out.push(`│ ${inlineHtml(quote[1])}`);
      continue;
    }
    const rule = /^\s*(?:---+|\*\*\*+|___+)\s*$/u.exec(line);
    if (rule) {
      out.push('──────────');
      continue;
    }
    // Telegram has no tables. Preserve rows, but drop the alignment separator.
    if (/^\s*\|?\s*:?-{3,}:?\s*\|/u.test(line)) continue;
    if (/^\s*\|.+\|\s*$/u.test(line)) {
      out.push(
        line
          .trim()
          .replace(/^\||\|$/gu, '')
          .split('|')
          .map((cell) => inlineHtml(cell.trim()))
          .join(' │ ')
      );
      continue;
    }
    out.push(inlineHtml(line));
  }
  if (code) out.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
  void language;
  return out.join('\n');
};
