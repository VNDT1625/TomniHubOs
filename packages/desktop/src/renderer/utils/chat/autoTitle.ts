import type { TMessage } from '@/common/chat/chatLib';
import { stripTokenWatermarkNotice } from '@/common/chat/chatLib';
import { readMessageContent } from '@/renderer/utils/chat/conversationExport';
import { hasThinkTags, stripThinkTags } from '@/renderer/utils/chat/thinkTagFilter';

export const buildAutoTitleFromContent = (content: string): string | null => {
  let cleaned = stripTokenWatermarkNotice(content).trim();
  cleaned = hasThinkTags(cleaned) ? stripThinkTags(cleaned) : cleaned;
  const lines = cleaned
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && line !== '```');

  const firstLine = lines[0] ?? '';
  const normalized = firstLine
    .replace(/^[#>*\-\d.\s]+/u, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);

  return normalized || null;
};

/**
 * Pick the very first user prompt from conversation history.
 * Falls back to the current send-box content when history has no user prompt yet.
 */
/** Local metadata fallback: never sends conversation content to a model. */
export const buildContextualTitle = (content: string): string | null => {
  const title = buildAutoTitleFromContent(content);
  if (!title) return null;
  const cleaned = title
    .replace(/^(?:please\s+|can you\s+|could you\s+|hãy\s+|giúp tôi\s+|tôi muốn\s+|cho tôi biết\s+|tại sao\s+|vì sao\s+|why (?:does|is|are)\s+)/iu, '')
    .replace(/[?!.]+$/u, '').trim();
  if (!cleaned) return title;
  return cleaned.charAt(0).toLocaleUpperCase() + cleaned.slice(1);
};

export const deriveAutoTitleFromMessages = (messages: TMessage[], fallbackContent?: string): string | null => {
  for (const message of messages) {
    if (message.type !== 'text' || message.position !== 'right') {
      continue;
    }

    const title = buildAutoTitleFromContent(readMessageContent(message));
    if (title) {
      return title;
    }
  }

  if (fallbackContent) {
    return buildAutoTitleFromContent(fallbackContent);
  }

  return null;
};
