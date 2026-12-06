/**
 * Bounded local MCP tool I/O previews. Never persist raw args/results.
 * Secret firewall and key denylist are applied before snippets are stored.
 */
import { redactSecretText } from '@process/agentRuntime/agentMesh/security';

const FORBIDDEN_KEY = /(?:token|password|passphrase|secret|credential|authorization|cookie|privatekey|api[_-]?key|otp|bearer|sessionid|headers|environment|env|private[_-]?data)/iu;
const SAFE_INPUT_KEYS = new Set([
  'rootPath', 'filePath', 'dir', 'path', 'relPath', 'from', 'to', 'maxLines',
  'maxBytes', 'maxResults', 'query', 'intent', 'scope', 'target', 'pattern',
  'symbol', 'name', 'glob', 'all', 'agentId', 'limit', 'tool', 'fileCount',
  'timeoutMs', 'command', 'chatName',
]);
const excerpt = (raw: string, cap: number): string => {
  const clipped = raw.slice(0, Math.max(cap * 3, cap));
    const escaped = Array.from(clipped, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 && code !== 10 && code !== 9 || code === 127 ? ' ' : char;
  }).join('');
  const redacted = redactSecretText(escaped).text
    .replace(/(?:\b\d{5,6}\b)/gu, '[CODE REDACTED]')
    .replace(/(?:\b(?:sk|ghp|gho|github_pat|glpat|xox[baprs])-)[A-Za-z0-9_-]{6,}/gu, '[TOKEN REDACTED]');
  return redacted.length > cap ? redacted.slice(0, cap) + '… [truncated]' : redacted;
};

export type OmniToolPreview = {
  preview: string;
  truncated: boolean;
  omitted?: string[];
};

const stringify = (value: unknown, max: number): OmniToolPreview => {
  let raw: string;
  try {
    raw = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  } catch {
    raw = '[unserializable]';
  }
  return { preview: excerpt(raw, max), truncated: raw.length > max };
};

/** Only explicitly reviewed argument fields may be retained. */
export const previewOmniToolInput = (args: unknown): OmniToolPreview => {
  if (!args || typeof args !== 'object' || Array.isArray(args))
    return { preview: '{}', truncated: false };
  const result: Record<string, string | number | boolean | null> = {};
  const omitted: string[] = [];
  for (const [key, value] of Object.entries(args as Record<string, unknown>).slice(0, 80)) {
    if (FORBIDDEN_KEY.test(key) || !SAFE_INPUT_KEYS.has(key)) {
      omitted.push(key);
      continue;
    }
    if (typeof value === 'string') result[key] = excerpt(value, key === 'command' ? 160 : 210);
    else if (typeof value === 'number' || typeof value === 'boolean') result[key] = value;
    else if (value === null) result[key] = null;
    else omitted.push(key);
  }
  const view = stringify(result, 1800);
  return { ...view, omitted: omitted.slice(0, 18) };
};

/** MCP content is untrusted; keep only redacted short text previews, never image/binary data. */
export const previewOmniToolOutput = (result: unknown): OmniToolPreview => {
  if (!result || typeof result !== 'object') return stringify(result ?? '[empty]', 1800);
  const record = result as { content?: unknown; isError?: unknown };
  if (Array.isArray(record.content)) {
    const texts: string[] = [];
    for (const block of record.content.slice(0, 3)) {
      if (!block || typeof block !== 'object') continue;
      const part = block as { type?: unknown; text?: unknown };
      if (part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
    }
    const raw = texts.join('\n').slice(0, 4500);
    const output = stringify(raw, 1800);
    return { ...output, truncated: output.truncated || texts.join('\n').length > 4500 };
  }
  // Never serialize unknown nested outputs: they may contain secret values.
  return stringify({ resultType: 'structured', isError: record.isError === true }, 1800);
};
