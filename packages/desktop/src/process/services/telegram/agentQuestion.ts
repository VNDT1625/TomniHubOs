/**
 * Agent-to-Telegram question protocol.
 *
 * The model can ask a bounded, explicit question, never authorize a tool action
 * or choose an option on the user's behalf. The sender/chat/turn binding is
 * enforced in TelegramChannelService; this module only validates presentation.
 */
export type TelegramAgentQuestion = Readonly<{
  prompt: string;
  options: readonly string[];
  placeholder?: string;
}>;

const QUESTION = /^\[\[TOMNY_QUESTION\]\]\s*(\{[\s\S]*\})\s*\[\[\/TOMNY_QUESTION\]\]\s*$/u;
const hasControls = (value: string): boolean => Array.from(value).some((char) => char.charCodeAt(0) < 32);

export const parseTelegramAgentQuestion = (text: string): TelegramAgentQuestion | undefined => {
  if (text.length > 2500) return undefined;
  const match = QUESTION.exec(text.trim());
  if (!match) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(match[1]); } catch { return undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const raw = parsed as Record<string, unknown>;
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  if (!prompt || prompt.length > 400 || hasControls(prompt)) return undefined;
  const options = raw.options === undefined ? [] : raw.options;
  if (!Array.isArray(options) || options.length > 5 || options.some((value) =>
    typeof value !== 'string' || value.trim().length < 1 || value.trim().length > 56
    || hasControls(value))) return undefined;
  const names = options.map((value: string) => value.trim());
  if (new Set(names).size !== names.length) return undefined;
  const placeholder = typeof raw.placeholder === 'string' && raw.placeholder.trim().length <= 64
    ? raw.placeholder.trim() : undefined;
  return { prompt, options: names, placeholder };
};
