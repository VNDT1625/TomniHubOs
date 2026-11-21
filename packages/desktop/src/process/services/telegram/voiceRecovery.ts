/**
 * Bounds LLM-generated STT suggestions before displaying them in Telegram.
 * These are suggestions only. They are never execution authorizations.
 */
import { preservesSttAction } from './sttCorrection';
import { cleanTranscript } from './voice';

const SENSITIVE =
  /(?:password|mật\s*khẩu|otp|api[_ -]?key|secret|token|bearer|private[_ -]?key|https?:\/\/|@|\b\d{5,}\b)/iu;
const digitTokens = (text: string): string[] => text.match(/\d+/gu) ?? [];
const words = (text: string): string[] => text.toLocaleLowerCase('vi').match(/[\p{L}\p{M}\d]+/gu) ?? [];
const importantModifiers = ['ẩn danh', 'riêng tư', 'công việc', 'mới', 'cũ', 'trái', 'phải', 'tất cả', 'duy nhất'];
const dropsInformation = (heard: string, proposed: string): boolean => {
  const before = words(heard),
    after = words(proposed);
  // Significant compression is often a lost qualifier, not a faithful reconstruction.
  if (after.length < before.length - 1) return true;
  // Removing words to make a sentence sound natural is not STT recovery.
  if (after.length < before.length) {
    let cursor = 0;
    const isOnlyDeletion = after.every((word) => {
      while (cursor < before.length && before[cursor] !== word) cursor++;
      return cursor++ < before.length;
    });
    if (isOnlyDeletion) return true;
  }
  return importantModifiers.some(
    (term) => heard.toLocaleLowerCase('vi').includes(term) && !proposed.toLocaleLowerCase('vi').includes(term)
  );
};

/** Never send obvious private credentials, identifiers or long transcripts to a recovery model. */
export const canRequestVoiceRecovery = (heard: string): boolean =>
  Boolean(heard.trim()) && heard.length <= 160 && !SENSITIVE.test(heard);

export const safeVoiceRecoveryCandidates = (heard: string, output: unknown): string[] => {
  if (!heard || heard.length > 160 || SENSITIVE.test(heard)) return [];
  let raw: unknown = output;
  if (typeof raw === 'string') {
    const stripped = raw.trim().replace(/^```(?:json)?\s*|\s*```$/giu, '');
    try {
      raw = JSON.parse(stripped) as unknown;
    } catch {
      // A provider may return one short plain-text candidate instead of JSON.
      raw = [stripped];
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = (raw as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(raw)) return [];
  const answers: string[] = [];
  for (const item of raw.slice(0, 6)) {
    if (typeof item !== 'string') continue;
    const proposed = cleanTranscript(item.trim());
    if (
      !proposed ||
      proposed.length > 160 ||
      SENSITIVE.test(proposed) ||
      !preservesSttAction(heard, proposed) ||
      digitTokens(heard).join('|') !== digitTokens(proposed).join('|') ||
      dropsInformation(heard, proposed) ||
      proposed.toLocaleLowerCase('vi') === heard.toLocaleLowerCase('vi') ||
      proposed.split(/\s+/u).length > heard.split(/\s+/u).length + 4 ||
      answers.some((text) => text.toLocaleLowerCase('vi') === proposed.toLocaleLowerCase('vi'))
    )
      continue;
    answers.push(proposed);
    if (answers.length === 3) break;
  }
  return answers;
};
