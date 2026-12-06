/** Optional same-response UI metadata. Never interpreted as a command or tool call. */
export type ChatIntelligenceRequest = { titleIfNamed?: string; followUps?: boolean };
export type ChatTurnMetadata = { title?: string; followUps?: string[] };
export type ChatMetadataContract = { marker: string; titleIfNamed?: string; followUps: boolean };

export function metadataInstruction(c: ChatMetadataContract): string {
  const fields = [c.titleIfNamed ? '"title":"3-6 words"' : '', c.followUps ? '"followUps":["short prompt","short prompt"]' : ''].filter(Boolean);
    return 'Answer normally. On the final line append '+c.marker+' followed by compact JSON {'+fields.join(',')+'}. Match user language; no secrets.'+(c.followUps ? ' Give 0-3 useful short prompts ([] if unnecessary).' : '')+' Omit metadata if a strict output format is required.';
}

const plain = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text && text.length <= max && !/[\r\n<>{}\u0000-\u001f]/u.test(text) && !text.startsWith('/') ? text : undefined;
};

/** Hold a split marker during streaming without holding the answer itself. */
export function splitChatMetadata(raw: string, c: ChatMetadataContract, complete = false): { text: string; metadata?: ChatTurnMetadata } {
  const marker = '\n'+c.marker;
  const index = raw.indexOf(marker);
  if (index < 0) {
    if (!complete) {
      for (let n = Math.min(marker.length - 1, raw.length); n > 0; n--) {
        if (raw.endsWith(marker.slice(0,n))) return { text: raw.slice(0,-n) };
      }
    }
    return { text: raw };
  }
  const text = raw.slice(0,index).trimEnd();
  if (!complete) return { text };
  const tail = raw.slice(index+marker.length).trim();
  if (tail.length > 2048) return { text };
  try {
    const data: unknown = JSON.parse(tail);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { text };
    const fields = data as Record<string,unknown>;
    const title = c.titleIfNamed ? plain(fields.title, 80) : undefined;
    const followUps = c.followUps && Array.isArray(fields.followUps)
      ? [...new Set(fields.followUps.slice(0,3).flatMap(v => { const p = plain(v, 100); return p ? [p] : []; }))] : undefined;
    return { text, metadata: { ...(title ? { title } : {}), ...(followUps !== undefined ? { followUps } : {}) } };
  } catch { return { text }; }
}
