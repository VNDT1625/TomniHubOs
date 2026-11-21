/**
 * Per-speaker, on-device STT adaptation. Nothing from this store is sent to an STT provider.
 * Learned text is a transcription hint, never an authorization or a tool command.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  traceSttCorrection,
  type SttCorrection,
  type SttCorrectionTrace,
  type VerifiedMishearing,
  normalizeStt,
} from './sttCorrection';
import {
  applyFusion,
  emptyFusionMemory,
  learnFusion,
  recordFusionAnswer,
  suggestFusion,
  type FusionEntry,
  type FusionMemory,
  type FusionSuggestion,
} from './sttFusion';

export const COMMON_ENGLISH_STT_TERMS = [
  'browser',
  'Chrome',
  'Firefox',
  'Edge',
  'Google',
  'GitHub',
  'GitLab',
  'Visual Studio Code',
  'VS Code',
  'terminal',
  'PowerShell',
  'Telegram',
  'YouTube',
  'Spotify',
  'Facebook',
  'Microsoft Teams',
  'Excel',
  'Word',
  'PDF',
  'file',
  'folder',
  'workspace',
  'project',
  'repository',
  'commit',
  'branch',
  'pull request',
  'deploy',
  'build',
  'npm install',
  'Python',
  'API',
  'localhost',
  'database',
  'Docker',
  'server',
  'Zalo',
  'Tomny',
] as const;

const STOP_WORDS = new Set([
  'của',
  'được',
  'cho',
  'trong',
  'này',
  'đang',
  'những',
  'bạn',
  'mình',
  'tôi',
  'làm',
  'cái',
  'với',
  'vào',
  'một',
  'là',
  'và',
  'các',
  'khi',
  'thì',
  'the',
  'and',
  'for',
  'that',
  'this',
  'you',
  'are',
  'your',
  'from',
]);
const DANGEROUS_CHANGES = /^(?:không|đừng|hủy|xóa|xoá|gửi|chuyển|mở|đóng|tắt|bật|stop|delete|send|open|close)\b/iu;
const SENSITIVE =
  /(?:password|mật\s*khẩu|otp|api[_ -]?key|secret|token|bearer|private[_ -]?key|https?:\/\/|@|\b\d{5,}\b)/iu;
const TOKEN = /[\p{L}][\p{L}\p{M}\d_-]{1,38}/gu;
const MAX_WORDS = 100;
const MAX_COMMANDS = 32;
const MAX_CORRECTIONS = 48;
const MAX_FUSION_ENTRIES = 200;
const MAX_FUSION_KEPT = 300;
const clean = (value: string): string => value.normalize('NFC').trim().replace(/\s+/gu, ' ');
const words = (value: string): string[] => clean(value).toLowerCase().match(TOKEN) ?? [];

export type PersonalSttProfile = {
  vocabulary: Record<string, number>;
  english: Record<string, number>;
  verifiedCommands: string[];
  confirmedMishearings: VerifiedMishearing[];
  /** CM: per-speaker context word memory (heard word + neighbours -> corrected word). */
  fusion: FusionMemory;
};
const empty = (): PersonalSttProfile => ({
  vocabulary: {},
  english: {},
  verifiedCommands: [],
  confirmedMishearings: [],
  fusion: emptyFusionMemory(),
});

const shortText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 80;
const optionalWord = (v: unknown): boolean => v === undefined || shortText(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000;
/** Backward compatible: profiles saved before CM have no `fusion`; malformed parts are dropped, never trusted. */
function sanitizeFusion(raw: unknown): FusionMemory {
  const memory = emptyFusionMemory();
  const source = raw as { entries?: unknown; kept?: unknown } | null | undefined;
  if (!source || typeof source !== 'object') return memory;
  if (Array.isArray(source.entries)) {
    for (const e of source.entries as Partial<FusionEntry>[]) {
      if (
        e && shortText(e.heard) && shortText(e.corrected) && optionalWord(e.before) && optionalWord(e.after) &&
        isCount(e.accepted) && isCount(e.rejected) &&
        !SENSITIVE.test(e.heard) && !SENSITIVE.test(e.corrected)
      ) {
        memory.entries.push({ heard: e.heard, corrected: e.corrected, before: e.before, after: e.after, accepted: e.accepted, rejected: e.rejected });
      }
    }
    memory.entries = memory.entries.slice(-MAX_FUSION_ENTRIES);
  }
  if (source.kept && typeof source.kept === 'object') {
    for (const [word, n] of Object.entries(source.kept as Record<string, unknown>)) {
      if (word.length <= 40 && isCount(n) && n > 0) memory.kept[word] = n;
    }
    memory.kept = boundKept(memory.kept);
  }
  return memory;
}
function boundKept(kept: Record<string, number>): Record<string, number> {
  const keys = Object.keys(kept);
  if (keys.length <= MAX_FUSION_KEPT) return kept;
  return Object.fromEntries(Object.entries(kept).toSorted((a, b) => b[1] - a[1]).slice(0, MAX_FUSION_KEPT));
}
const boundFusion = (memory: FusionMemory): void => {
  if (memory.entries.length > MAX_FUSION_ENTRIES) {
    // Drop the least-evidenced entries first (newest evidence is kept by the sort being stable on ties).
    memory.entries = memory.entries
      .map((entry, index) => ({ entry, index }))
      .toSorted((a, b) => b.entry.accepted - a.entry.accepted || b.index - a.index)
      .slice(0, MAX_FUSION_ENTRIES)
      .toSorted((a, b) => a.index - b.index)
      .map(({ entry }) => entry);
  }
  memory.kept = boundKept(memory.kept);
};
const knownEnglish = new Set(COMMON_ENGLISH_STT_TERMS.flatMap((term) => words(term)));

export function collectSttTerms(text: string): { vocabulary: string[]; english: string[] } {
  if (!text || text.length > 4000 || SENSITIVE.test(text)) return { vocabulary: [], english: [] };
  const tokens = words(text);
  const vocabulary = Array.from(new Set(tokens.filter((token) => token.length >= 3 && !STOP_WORDS.has(token)))).slice(
    0,
    48
  );
  const english = vocabulary.filter((token) => knownEnglish.has(token) || /^[a-z][a-z0-9_-]{2,}$/u.test(token));
  return { vocabulary, english };
}

const editDistance = (a: readonly string[], b: readonly string[]): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])));
    }
    row = next;
  }
  return row[b.length];
};

export function suggestVerifiedCommand(heard: string, commands: readonly string[]): string | undefined {
  const base = words(heard);
  if (base.length < 3 || base.length > 22 || SENSITIVE.test(heard)) return undefined;
  let candidate: string | undefined;
  let best = 0;
  for (const command of commands.slice(-MAX_COMMANDS)) {
    const target = words(command);
    if (target.length < 3 || target.length > 22 || SENSITIVE.test(command)) continue;
    // Reject changes to the action (especially open/close, cancel/delete, negation).
    if (base[0] !== target[0] || (DANGEROUS_CHANGES.test(heard) && base[0] !== target[0])) continue;
    const score = 1 - editDistance(base, target) / Math.max(base.length, target.length);
    if (score >= 0.8 && score < 1 && score > best) {
      best = score;
      candidate = command;
    }
  }
  return candidate;
}

export class PersonalSttStore {
  private readonly profiles = new Map<string, PersonalSttProfile>();
    private ready: Promise<void>;
  /** Serialize disk writes; two voice approvals must not race on the same .tmp file. */
  private saveChain: Promise<void> = Promise.resolve();
  constructor(private readonly filePath: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as {
        version?: number;
        profiles?: Record<string, PersonalSttProfile>;
      };
      if (parsed.version !== 1 || !parsed.profiles) return;
      for (const [id, profile] of Object.entries(parsed.profiles)) {
        if (!/^\d{1,20}$/u.test(id) || !profile || !Array.isArray(profile.verifiedCommands)) continue;
        const safe = empty();
        for (const key of ['vocabulary', 'english'] as const) {
          for (const [term, count] of Object.entries(profile[key] ?? {})) {
            if (term.length <= 40 && words(term).length === 1 && Number.isInteger(count) && count > 0) {
              safe[key][term] = Math.min(100, count);
            }
          }
        }
        safe.verifiedCommands = profile.verifiedCommands
          .filter((v) => typeof v === 'string' && v.length <= 160 && !SENSITIVE.test(v))
          .slice(-MAX_COMMANDS);
        safe.confirmedMishearings = (Array.isArray(profile.confirmedMishearings) ? profile.confirmedMishearings : [])
          .filter((v): v is VerifiedMishearing =>
            Boolean(
              v &&
              typeof v.heard === 'string' &&
              typeof v.corrected === 'string' &&
              v.heard.length <= 160 &&
              v.corrected.length <= 160 &&
              !SENSITIVE.test(v.heard) &&
              !SENSITIVE.test(v.corrected)
            )
          )
          .slice(-MAX_CORRECTIONS);
        safe.fusion = sanitizeFusion(profile.fusion);
        this.profiles.set(id, safe);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

    private async save(): Promise<void> {
    // Capture the snapshot before queuing it, so the last write contains all
    // earlier approved voices even when multiple callbacks finish concurrently.
    const snapshot = JSON.stringify({ version: 1, profiles: Object.fromEntries(this.profiles) });
    const operation = this.saveChain.catch((): void => undefined).then(async () => {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      const temp = this.filePath + '.tmp';
      await writeFile(temp, snapshot, { encoding: 'utf8', mode: 0o600 });
      await rename(temp, this.filePath);
    });
    this.saveChain = operation;
    await operation;
  }

  /** Read the persisted profile from disk, not merely the in-memory counts.
   * Safe to show to the paired speaker; never returns raw commands or corrections.
   */
  async auditFor(userId: string): Promise<{
    saved: boolean;
    vocabularyCount: number;
    englishCount: number;
    commandCount: number;
    correctionCount: number;
    topVocabulary: string[];
  }> {
    await this.ready;
    await this.saveChain.catch((): void => undefined);
    const none = { saved: false, vocabularyCount: 0, englishCount: 0, commandCount: 0, correctionCount: 0, topVocabulary: [] as string[] };
    if (!/^\d{1,20}$/u.test(userId)) return none;
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as {
        version?: number;
        profiles?: Record<string, PersonalSttProfile>;
      };
      const profile = parsed.version === 1 ? parsed.profiles?.[userId] : undefined;
      if (!profile) return none;
      const vocabulary = Object.entries(profile.vocabulary ?? {})
        .filter(([term, count]) => term.length <= 40 && Number.isFinite(count))
        .toSorted((a, b) => b[1] - a[1]);
      return {
        saved: true,
        vocabularyCount: vocabulary.length,
        englishCount: Object.keys(profile.english ?? {}).length,
        commandCount: (profile.verifiedCommands ?? []).length,
        correctionCount: (profile.confirmedMishearings ?? []).length,
        topVocabulary: vocabulary.slice(0, 12).map(([term]) => term),
      };
    } catch {
      return none;
    }
  }

  /** A learns vocabulary from the final speaker-approved text, never the raw STT error. */
  private addVocabulary(profile: PersonalSttProfile, text: string): boolean {
    const terms = collectSttTerms(text);
    if (!terms.vocabulary.length) return false;
    for (const key of ['vocabulary', 'english'] as const) {
      for (const term of terms[key]) profile[key][term] = Math.min(100, (profile[key][term] ?? 0) + 1);
      profile[key] = Object.fromEntries(
        Object.entries(profile[key])
          .toSorted((a, b) => b[1] - a[1])
          .slice(0, MAX_WORDS)
      );
    }
    return true;
  }

  async observeChat(userId: string, text: string): Promise<void> {
    await this.ready;
    if (!/^\d{1,20}$/u.test(userId)) return;
    const profile = this.profiles.get(userId) ?? empty();
    if (!this.addVocabulary(profile, text)) return;
    this.profiles.set(userId, profile);
    await this.save();
  }

  /**
   * Exactly one learning transaction for one confirmed Telegram voice:
   * A gets terms, B gets the complete approved command, C gets a mapping only
   * when the approved text differs from what STT actually recognized.
   * This records the speaker's wording, NOT whether Agent execution succeeded.
   * Preserve the existing privacy gates for secrets and oversized phrases.
   */
  async confirmApprovedVoice(
    userId: string,
    heard: string,
    approved: string,
    /** CM suggestion shown for this voice (if any): the speaker's final text decides accepted vs rejected. */
    fusionAsked?: { suggestions: readonly FusionSuggestion[]; applied: string }
  ): Promise<{ A: boolean; B: boolean; C: boolean }> {
    await this.ready;
    const result = { A: false, B: false, C: false };
    if (!/^\d{1,20}$/u.test(userId) || !approved.trim() || SENSITIVE.test(approved) || SENSITIVE.test(heard)) {
      return result;
    }
    const text = clean(approved);
    const profile = this.profiles.get(userId) ?? empty();
    result.A = this.addVocabulary(profile, text);
    if (text.length <= 160) {
      profile.verifiedCommands = [
        ...profile.verifiedCommands.filter((v) => normalizeStt(v) !== normalizeStt(text)),
        text,
      ].slice(-MAX_COMMANDS);
      result.B = true;
    }
    if (heard && heard.length <= 160 && text.length <= 160 && normalizeStt(heard) !== normalizeStt(text)) {
      const former = profile.confirmedMishearings.find((v) => normalizeStt(v.heard) === normalizeStt(heard));
      // A contradictory correction is ambiguous; remove the former mapping rather than guessing.
      if (former && normalizeStt(former.corrected) !== normalizeStt(text)) {
        profile.confirmedMishearings = profile.confirmedMishearings.filter(
          (v) => normalizeStt(v.heard) !== normalizeStt(heard)
        );
      } else {
        profile.confirmedMishearings = [
          ...profile.confirmedMishearings.filter((v) => normalizeStt(v.heard) !== normalizeStt(heard)),
          { heard: clean(heard), corrected: text },
        ].slice(-MAX_CORRECTIONS);
        result.C = true;
      }
    }
    // CM learns the word fix together with its neighbours; unchanged words count as evidence they were right.
    let fusionChanged = false;
    if (heard && heard.length <= 160 && text.length <= 160) {
      if (fusionAsked?.suggestions.length) {
        const accepted = normalizeStt(fusionAsked.applied) === normalizeStt(text);
        for (const s of fusionAsked.suggestions) recordFusionAnswer(profile.fusion, s, accepted);
      }
      learnFusion(profile.fusion, heard, text);
      boundFusion(profile.fusion);
      fusionChanged = true;
    }
    if (result.A || result.B || result.C || fusionChanged) {
      this.profiles.set(userId, profile);
      await this.save();
    }
    return result;
  }

  /** Compatibility for callers explicitly importing confirmed command vocabulary. */
  async confirmCommand(userId: string, text: string): Promise<void> {
    await this.confirmApprovedVoice(userId, text, text);
  }

  async promptFor(userId: string, manual = ''): Promise<string> {
    await this.ready;
    const profile = this.profiles.get(userId);
    const terms = [
      ...COMMON_ENGLISH_STT_TERMS,
      ...(profile
        ? Object.entries(profile.english)
            .toSorted((a, b) => b[1] - a[1])
            .map(([t]) => t)
        : []),
      ...(profile
        ? Object.entries(profile.vocabulary)
            .toSorted((a, b) => b[1] - a[1])
            .map(([t]) => t)
        : []),
      ...collectSttTerms(manual).vocabulary,
    ];
    // Small context to avoid Whisper hallucinating familiar phrases.
    return Array.from(new Set(terms)).slice(0, 55).join(', ').slice(0, 500);
  }

  /** Record C only after the speaker explicitly approves the corrected text.
   * A conflicting correction for the same mishearing removes the old mapping.
   */
  async confirmCorrection(userId: string, heard: string, corrected: string): Promise<void> {
    await this.ready;
    if (
      !/^[0-9]{1,20}$/u.test(userId) ||
      !heard ||
      !corrected ||
      heard.length > 160 ||
      corrected.length > 160 ||
      SENSITIVE.test(heard) ||
      SENSITIVE.test(corrected) ||
      normalizeStt(heard) === normalizeStt(corrected)
    )
      return;
    const profile = this.profiles.get(userId) ?? empty();
    const existing = profile.confirmedMishearings.find((v) => normalizeStt(v.heard) === normalizeStt(heard));
    // Ambiguous speaker history is not a reliable exact replay.
    if (existing && normalizeStt(existing.corrected) !== normalizeStt(corrected)) {
      profile.confirmedMishearings = profile.confirmedMishearings.filter(
        (v) => normalizeStt(v.heard) !== normalizeStt(heard)
      );
    } else {
      profile.confirmedMishearings = [
        ...profile.confirmedMishearings.filter((v) => normalizeStt(v.heard) !== normalizeStt(heard)),
        { heard: clean(heard), corrected: clean(corrected) },
      ].slice(-MAX_CORRECTIONS);
    }
    this.profiles.set(userId, profile);
    await this.save();
  }

  /** Live chain is CM only (A/B/C retired, reported as skipped); no LLM or automatic execution. */
  async proposeWithTrace(userId: string, transcript: string): Promise<SttCorrectionTrace> {
    await this.ready;
    const profile = this.profiles.get(userId);
    const trace = traceSttCorrection(transcript, {
      vocabulary: [...COMMON_ENGLISH_STT_TERMS, ...Object.keys(profile?.english ?? {})],
      verifiedCommands: profile?.verifiedCommands ?? [],
      confirmedMishearings: profile?.confirmedMishearings ?? [],
    });
    // M (context word memory) is the only live proposer. It never applies anything by itself.
    if (!profile) return trace;
    const asks = suggestFusion(profile.fusion, transcript).filter((s) => s.decision === 'ask');
    if (!asks.length) return { ...trace, M: { status: 'none' } };
    const text = applyFusion(transcript, asks);
    if (!text || normalizeStt(text) === normalizeStt(transcript)) return { ...trace, M: { status: 'none' } };
    const confidence = Math.max(...asks.map((s) => s.score));
    return {
      ...trace,
      M: { status: 'suggested', text },
      selected: { text, source: 'M', confidence },
      fusion: asks,
    };
  }

  /** Keep existing proposal API consistent with the same trace decisions. */
  async propose(userId: string, transcript: string): Promise<SttCorrection | undefined> {
    return (await this.proposeWithTrace(userId, transcript)).selected;
  }

  async suggest(userId: string, transcript: string): Promise<string | undefined> {
    return (await this.propose(userId, transcript))?.text;
  }

  async forget(userId: string): Promise<void> {
    await this.ready;
    this.profiles.delete(userId);
    await this.save();
  }
}
