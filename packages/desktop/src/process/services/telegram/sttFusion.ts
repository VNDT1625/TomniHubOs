/**
 * Live in the Telegram pipeline as the CM stage (source 'M'): the only proposer after RNF.
 *
 * Word-level "ask, never auto-apply" recovery that merges A (vocabulary) and C (confirmed mishearings) memory,
 * a loop-aware transcript filter (D2) and a parameter guard for B. Every output is a suggestion; only the
 * Telegram speaker may accept it, and each answer is fed back into the memory.
 */
import { correctionB, normalizeStt, preservesSttAction, type SttCorrection } from './sttCorrection';
import { filterTranscriptRepetitions } from './voice';

const SENSITIVE =
  /(?:password|mật\s*khẩu|otp|api[_ -]?key|secret|token|bearer|private[_ -]?key|https?:\/\/|@|\b\d{5,}\b)/iu;
const NUMBER_WORDS = new Set([
  'không', 'một', 'hai', 'ba', 'bốn', 'tư', 'năm', 'sáu', 'bảy', 'bẩy', 'tám', 'chín', 'mười', 'trăm', 'nghìn', 'ngàn',
]);
const tok = (value: string): string[] => normalizeStt(value).split(' ').filter(Boolean);
const isNumeric = (word: string): boolean => /\p{N}/u.test(word) || NUMBER_WORDS.has(word);
const hasDigit = (word: string): boolean => /\p{N}/u.test(word);

// ---------- A+C: word-level memory ----------
export type FusionEntry = {
  heard: string;
  corrected: string;
  before?: string;
  after?: string;
  accepted: number;
  rejected: number;
};
export type FusionMemory = { entries: FusionEntry[]; kept: Record<string, number> };
export const emptyFusionMemory = (): FusionMemory => ({ entries: [], kept: {} });

type Op = { kind: 'eq' | 'sub' | 'del' | 'ins'; a?: number; b?: number };
const align = (a: readonly string[], b: readonly string[]): Op[] => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
  const ops: Op[] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1])) {
      ops.push({ kind: a[i - 1] === b[j - 1] ? 'eq' : 'sub', a: i - 1, b: j - 1 });
      i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { ops.push({ kind: 'del', a: i - 1 }); i--; }
    else { ops.push({ kind: 'ins', b: j - 1 }); j--; }
  }
  return ops.reverse();
};

/** Learn from one confirmed pair: every unchanged word is evidence it is usually right; local edits become entries. */
export function learnFusion(memory: FusionMemory, heard: string, confirmed: string): void {
  if (SENSITIVE.test(heard) || SENSITIVE.test(confirmed)) return;
  const a = tok(heard);
  const b = tok(confirmed);
  const ops = align(a, b);
  for (let k = 0; k < ops.length;) {
    if (ops[k].kind === 'eq') { memory.kept[a[ops[k].a!]] = (memory.kept[a[ops[k].a!]] ?? 0) + 1; k++; continue; }
    let e = k;
    while (e < ops.length && ops[e].kind !== 'eq') e++;
    const block = ops.slice(k, e);
    const from = block.filter(o => o.a !== undefined).map(o => a[o.a!]);
    const to = block.filter(o => o.b !== undefined).map(o => b[o.b!]);
    if (from.length >= 1 && from.length <= 3 && to.length >= 1 && to.length <= 3) {
      const key = from.join(' ');
      const value = to.join(' ');
      const before = k > 0 && ops[k - 1].kind === 'eq' ? a[ops[k - 1].a!] : undefined;
      const after = e < ops.length && ops[e].kind === 'eq' ? a[ops[e].a!] : undefined;
      const hit = memory.entries.find(x => x.heard === key && x.corrected === value && x.before === before && x.after === after);
      if (hit) hit.accepted += 1;
      else memory.entries.push({ heard: key, corrected: value, before, after, accepted: 1, rejected: 0 });
    }
    k = e;
  }
}

export type FusionSuggestion = Readonly<{
  start: number;
  end: number;
  heard: string;
  corrected: string;
  score: number;
  decision: 'ask' | 'review' | 'skip';
}>;
export const ASK_THRESHOLD = 0.7;
export const REVIEW_THRESHOLD = 0.5;
export const MAX_ASKS = 2;

export function suggestFusion(memory: FusionMemory, heard: string): FusionSuggestion[] {
  if (!heard || heard.length > 160 || SENSITIVE.test(heard)) return [];
  const words = tok(heard);
  const out: FusionSuggestion[] = [];
  for (let width = 3; width >= 1; width--) {
    for (let i = 0; i + width <= words.length; i++) {
      const key = words.slice(i, i + width).join(' ');
      const keyWords = key.split(' ');
      if (keyWords.some(hasDigit)) continue;
      const spokenNumber = keyWords.some(isNumeric);
      const related = memory.entries.filter(x => x.heard === key);
      if (!related.length) continue;
      const changed = related.reduce((t, x) => t + x.accepted, 0);
      const rejected = related.reduce((t, x) => t + x.rejected, 0);
      const keptCount = key.includes(' ') ? 0 : (memory.kept[key] ?? 0);
      // One observation alone is not enough (0.67 < ASK); it needs matching context or a second confirmation.
      const base = changed / (changed + keptCount + rejected + 0.5);
      // Evidence is pooled per proposed correction; context only adds to the best matching entry.
      for (const corrected of new Set(related.map(x => x.corrected))) {
        // Context is REQUIRED: an entry learned with a neighbour only applies when a stored neighbour matches here.
        const group = related.filter(x => x.corrected === corrected);
        const neighbourHits = (x: FusionEntry): number =>
          (x.before && words[i - 1] === x.before ? 1 : 0) + (x.after && words[i + width] === x.after ? 1 : 0);
        const usable = group.filter(x => (!x.before && !x.after) || neighbourHits(x) > 0);
        if (!usable.length) continue;
        const bestHits = Math.max(...usable.map(neighbourHits));
        // A spoken number word (e.g. "một") may only be replaced by a non-numeric word, and only with matched context.
        if (spokenNumber && (bestHits === 0 || corrected.split(' ').some(isNumeric))) continue;
        const ctx = bestHits * 0.15;
        const share = group.reduce((t, x) => t + x.accepted, 0) / Math.max(1, changed);
        const score = Math.min(1, base * share + ctx);
        const entry = { corrected };
        const proposal = [...words.slice(0, i), entry.corrected, ...words.slice(i + width)].join(' ');
        if (!preservesSttAction(heard, proposal)) continue;
        out.push({
          start: i, end: i + width, heard: key, corrected: entry.corrected, score,
          decision: score >= ASK_THRESHOLD ? 'ask' : score >= REVIEW_THRESHOLD ? 'review' : 'skip',
        });
      }
    }
  }
  // Keep the best non-overlapping suggestions, then bound the number of questions.
  out.sort((x, y) => y.score - x.score || (y.end - y.start) - (x.end - x.start));
  const taken: FusionSuggestion[] = [];
  for (const s of out) if (!taken.some(t => s.start < t.end && t.start < s.end)) taken.push(s);
  let asks = 0;
  return taken
    .sort((x, y) => x.start - y.start)
    .map(s => (s.decision === 'ask' && ++asks > MAX_ASKS ? { ...s, decision: 'review' as const } : s));
}

export function applyFusion(heard: string, picks: readonly FusionSuggestion[]): string {
  const words = tok(heard);
  const ordered = [...picks].sort((x, y) => y.start - x.start);
  for (const p of ordered) words.splice(p.start, p.end - p.start, ...p.corrected.split(' '));
  return words.join(' ');
}

/** The speaker's answer is evidence: acceptance reinforces the entry, rejection weakens it (word-level). */
export function recordFusionAnswer(memory: FusionMemory, s: FusionSuggestion, accepted: boolean): void {
  const entry = memory.entries.find(x => x.heard === s.heard && x.corrected === s.corrected);
  if (!entry) return;
  if (accepted) entry.accepted += 1;
  else entry.rejected += 1;
}

// ---------- D2: loop-aware transcript filter ----------
const FILLERS = new Set(['âu', 'ờ', 'ơ', 'à', 'ừm', 'uh', 'um', 'erm', 'hmm', 'eo', 'eoe', 'o', 'a']);
const KEEP_REPEATS = new Set([
  'không', 'chưa', 'đừng', 'dừng', 'hủy', 'huỷ', 'xóa', 'xoá', 'bỏ', 'cứu', 'help', 'mở', 'đóng', 'tắt', 'bật', 'gửi', 'lưu',
  'có', 'đúng', 'sai', 'đi', 'ha', 'hi', 'he', 'rồi', 'từ', 'mãi', 'từng', 'xin', 'chào',
]);
const HALLUCINATED_TAILS = [
  'cảm ơn các bạn đã theo dõi', 'hẹn gặp lại các bạn trong những video tiếp theo', 'hãy đăng ký kênh để không bỏ lỡ những video hấp dẫn',
  'subtitles by the amara org community',
];
export type LoopFilterResult = Readonly<{ text: string; changed: boolean; removedTokens: number; removedRuns: number }>;

/** Finds repeating motifs (1–4 words). Edge runs are removed, interior runs collapse to one cycle. */
export function filterLoopsV2(raw: string): LoopFilterResult {
  const original = raw.replace(/\p{Cc}+/gu, ' ').replace(/\s+/gu, ' ').trim();
  let words = original.split(' ').filter(Boolean);
  const lower = (w: string) => w.toLocaleLowerCase('vi').replace(/[,.;:!?…]+$/u, '');
  let removed = 0;
  let runs = 0;
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let width = 4; width >= 1 && !changed; width--) {
      for (let i = 0; i + width * 2 <= words.length && !changed; i++) {
        const motif = words.slice(i, i + width).map(lower);
        if (motif.some(isNumeric)) continue;
        let cycles = 1;
        while (i + (cycles + 1) * width <= words.length && motif.every((m, k) => lower(words[i + cycles * width + k]) === m)) cycles++;
        const atEdge = i === 0 || i + cycles * width === words.length;
        const protectedMotif = motif.some(m => KEEP_REPEATS.has(m) || /^(?:chrome|code|excel|github|docker|telegram)$/u.test(m));
        const filler = motif.every(m => FILLERS.has(m));
        const need = protectedMotif ? (width === 1 ? 6 : 4) : filler ? 3 : width === 1 ? (atEdge ? 3 : 5) : atEdge ? 2 : 3;
        if (cycles < need) continue;
        const start = i;
        const end = i + cycles * width;
        const keep = atEdge || filler ? [] : words.slice(i, i + width);
        removed += end - start - keep.length;
        runs += 1;
        words = [...words.slice(0, start), ...keep, ...words.slice(end)];
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Known stock sign-offs that Whisper invents on silence: only a whole trailing phrase of 4+ words.
  const norm = normalizeStt(words.join(' '));
  for (const phrase of HALLUCINATED_TAILS) {
    if (norm === phrase) { removed += words.length; words = []; break; }
    if (norm.endsWith(` ${phrase}`)) {
      const n = phrase.split(' ').length;
      removed += n;
      runs += 1;
      words = words.slice(0, words.length - n);
      break;
    }
  }
  return { text: words.join(' ').trim(), changed: removed > 0, removedTokens: removed, removedRuns: runs };
}

/** Production entry: loop-aware pass first, then the established filter for dot/ellipsis artifacts. */
export function filterTranscriptNoise(raw: string): LoopFilterResult {
  const loops = filterLoopsV2(raw);
  if (loops.changed && !loops.text) return loops;
  const legacy = filterTranscriptRepetitions(loops.changed ? loops.text : raw);
  return {
    text: legacy.text,
    changed: loops.changed || legacy.changed,
    removedTokens: loops.removedTokens + legacy.removedTokens,
    removedRuns: loops.removedRuns + legacy.removedRuns,
  };
}

// ---------- B guard ----------
const equivalentSound = (w: string): string =>
  normalizeStt(w).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd')
    .replace(/^(ch|tr)/u, 'c').replace(/^x/u, 's').replace(/^gi/u, 'd').replace(/^n/u, 'l');
const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])));
    row = next;
  }
  return row[b.length];
};
/** True when each substituted word is only a mishearing-sized change; numbers and names never qualify. */
export const differsOnlyBySound = (heard: string, candidate: string): boolean => {
  const a = tok(heard);
  const b = tok(candidate);
  const ops = align(a, b);
  for (const op of ops) {
    if (op.kind === 'eq') continue;
    if (op.kind === 'sub') {
      const x = a[op.a!];
      const y = b[op.b!];
      if (isNumeric(x) || isNumeric(y)) return false;
      const dx = editDistance(equivalentSound(x), equivalentSound(y));
      if (dx > (Math.min(x.length, y.length) >= 5 ? 2 : 1)) return false;
    } else {
      const w = op.kind === 'del' ? a[op.a!] : b[op.b!];
      if (isNumeric(w)) return false;
    }
  }
  return true;
};
export const correctionBGuarded = (heard: string, confirmed: readonly string[]): SttCorrection | undefined => {
  const hit = correctionB(heard, confirmed);
  return hit && differsOnlyBySound(heard, hit.text) ? hit : undefined;
};
