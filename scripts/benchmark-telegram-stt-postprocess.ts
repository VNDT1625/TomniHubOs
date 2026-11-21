#!/usr/bin/env bun
/**
 * Replays the 49 REAL recorded PhoWhisper-medium no-prompt transcriptions
 * through the exact deterministic Telegram C/A/B correction functions.
 *
 * No benchmark references enter vocabulary, successful commands, or C history.
 * External histories, if provided, must be independently collected and frozen.
 *
 * bun scripts/benchmark-telegram-stt-postprocess.ts
 * bun scripts/benchmark-telegram-stt-postprocess.ts --words user-vocabulary.txt \
 *       --commands successful-commands.txt --corrections confirmed-corrections.json
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COMMON_ENGLISH_STT_TERMS } from '../packages/desktop/src/process/services/telegram/personalStt';
import { filterTranscriptRepetitions } from '../packages/desktop/src/process/services/telegram/voice';
import {
  correctionA,
  correctionB,
  correctionC,
  proposeSttCorrection,
  type SttCorrection,
  type VerifiedMishearing,
} from '../packages/desktop/src/process/services/telegram/sttCorrection';

const args = process.argv.slice(2);
const option = (key: string): string | undefined => {
  const i = args.indexOf(key);
  return i >= 0 ? args[i + 1] : undefined;
};
const directory = option('--dir') ?? '.tmp/whisper-vi-20261005';
const output = option('--out') ?? path.join(directory, 'abcd-benchmark-20261031.json');
const markdownOutput = option('--markdown') ?? path.join(directory, 'abcd-benchmark-20261031.md');
const profileFile = option('--profile');
const speaker = option('--user');
if (Boolean(profileFile) !== Boolean(speaker))
  throw new Error('Specify both --profile and --user for independent STT history');
const externalWords = option('--words');
const externalCommands = option('--commands');
const externalCorrections = option('--corrections');
const readLines = async (file?: string): Promise<string[]> =>
  file
    ? (await readFile(file, 'utf8'))
        .split(/\r?\n/u)
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 200)
    : [];
type Entry = Readonly<{
  file: string;
  transcript: string;
  reference: string;
  reportedWer: number;
  reportedIntent: boolean;
  ms: number;
}>;
type Outcome = {
  file: string;
  transcript: string;
  reference: string;
  final: string;
  source?: string;
  changed: boolean;
  before: number;
  after: number;
  intentBefore: boolean;
  intentAfter: boolean;
};
const raw = (await readFile(path.join(directory, 'result-pho-medium.csv'), 'utf8'))
  .replace(/^\uFEFF/u, '')
  .trim()
  .split(/\r?\n/u);
const csv: Entry[] = raw
  .slice(1)
  .filter((line) => line.startsWith('pho-medium,without,'))
  .map((line) => {
    const values = line.split(',');
    if (values.length !== 8) throw new Error('Unexpected CSV row: ' + line);
    return {
      file: values[2],
      reference: values[3],
      transcript: values[4],
      reportedWer: Number(values[5]),
      reportedIntent: values[6] === '1',
      ms: Number(values[7]),
    };
  });
if (csv.length !== 49 || new Set(csv.map((x) => x.file)).size !== 49)
  throw new Error('49 distinct baseline no-prompt voice recordings required');
const keywords = new Map(
  (await readFile(path.join(directory, 'references.tsv'), 'utf8'))
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.split('\t'))
    .map((row) => [row[0], row[2]?.split(';') ?? []] as const)
);
const normalize = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
const phrase = (text: string) => normalize(text).split(' ').filter(Boolean);
const edit = <T>(a: readonly T[], b: readonly T[]) => {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(prev[j] + 1, next[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1])));
    prev = next;
  }
  return prev[b.length];
};
const wer = (reference: string, text: string) => {
  const a = phrase(reference),
    b = phrase(text);
  return a.length ? edit(a, b) / a.length : Number(b.length > 0);
};
const intent = (file: string, text: string) =>
  (keywords.get(file) ?? []).every((token) => normalize(text).includes(normalize(token)));
type SpeakerProfile = {
  english?: Record<string, number>;
  vocabulary?: Record<string, number>;
  verifiedCommands?: string[];
  confirmedMishearings?: VerifiedMishearing[];
};
let profile: SpeakerProfile = {};
if (profileFile && speaker) {
  if (speaker !== 'auto' && !/^\d{1,20}$/u.test(speaker) && !/^slot:[1-9]\d*$/u.test(speaker))
    throw new Error('Invalid Telegram speaker selection');
  const archive = JSON.parse(await readFile(profileFile, 'utf8')) as {
    version?: number;
    profiles?: Record<string, SpeakerProfile>;
  };
  const availableSpeakers = Object.keys(archive.profiles ?? {})
    .filter((id) => /^\d{1,20}$/u.test(id))
    .sort();
  const withHistory = availableSpeakers.filter(
    (id) =>
      (archive.profiles?.[id].verifiedCommands?.length ?? 0) +
        (archive.profiles?.[id].confirmedMishearings?.length ?? 0) >
      0
  );
  // Auto mode never mixes speaker profiles or publishes their IDs; select a unique
  // learned profile only when unambiguous (other empty profiles may coexist).
  const chosen = speaker.startsWith('slot:')
    ? availableSpeakers[Number(speaker.slice(5)) - 1]
    : speaker === 'auto'
      ? withHistory.length === 1
        ? withHistory[0]
        : availableSpeakers.length === 1
          ? availableSpeakers[0]
          : undefined
      : speaker;
  if (archive.version !== 1 || !chosen || !archive.profiles?.[chosen])
    throw new Error(
      `No unambiguous STT profile (total ${availableSpeakers.length}, with history ${withHistory.length}); specify --user id`
    );
  profile = archive.profiles[chosen];
}
const words = [
  ...new Set([...COMMON_ENGLISH_STT_TERMS, ...Object.keys(profile.english ?? {}), ...(await readLines(externalWords))]),
];
const commands = (externalCommands ? await readLines(externalCommands) : (profile.verifiedCommands ?? [])).slice(-32);
const corrections: VerifiedMishearing[] = externalCorrections
  ? (JSON.parse(await readFile(externalCorrections, 'utf8')) as VerifiedMishearing[])
  : (profile.confirmedMishearings ?? []).slice(-48);
if (
  !Array.isArray(corrections) ||
  corrections.length > 48 ||
  corrections.some((c) => !c || typeof c.heard !== 'string' || typeof c.corrected !== 'string')
)
  throw new Error('Invalid C correction history');
type Mode = 'raw' | 'D' | 'C' | 'A' | 'B' | 'AB' | 'CAB' | 'DA' | 'DAB' | 'DCAB';
const decide = (mode: Mode, text: string): SttCorrection | undefined => {
  if (mode === 'raw' || mode === 'D') return undefined;
  if (mode === 'C') return correctionC(text, corrections);
  if (mode === 'A' || mode === 'DA') return correctionA(text, words);
  if (mode === 'B') return correctionB(text, commands);
  if (mode === 'AB' || mode === 'DAB')
    return proposeSttCorrection(text, { vocabulary: words, verifiedCommands: commands, confirmedMishearings: [] });
  return proposeSttCorrection(text, {
    vocabulary: words,
    verifiedCommands: commands,
    confirmedMishearings: corrections,
  });
};
const runs: Record<
  Mode,
  {
    meanWer: number;
    meanIntent: number;
    changes: number;
    fixed: number;
    worsened: number;
    unchanged: number;
    bySource: Record<string, number>;
    outputs: Outcome[];
    allCases: Outcome[];
  }
> = {} as never;
for (const mode of ['raw', 'D', 'C', 'A', 'B', 'AB', 'CAB', 'DA', 'DAB', 'DCAB'] as const) {
  const cases = csv.map((row) => {
    const cleaned = mode.startsWith('D') ? filterTranscriptRepetitions(row.transcript) : undefined;
    const candidate = decide(mode, cleaned?.text ?? row.transcript);
    const final = candidate?.text ?? cleaned?.text ?? row.transcript;
    const before = wer(row.reference, row.transcript);
    const after = wer(row.reference, final);
    return {
      file: row.file,
      transcript: row.transcript,
      reference: row.reference,
      final,
      source: candidate?.source ?? (cleaned?.changed ? 'D' : undefined),
      changed: Boolean(candidate || cleaned?.changed),
      before,
      after,
      intentBefore: intent(row.file, row.transcript),
      intentAfter: intent(row.file, final),
    };
  });
  runs[mode] = {
    meanWer: +((100 * cases.reduce((t, c) => t + c.after, 0)) / cases.length).toFixed(2),
    meanIntent: +((100 * cases.filter((c) => c.intentAfter).length) / cases.length).toFixed(1),
    changes: cases.filter((c) => c.changed).length,
    fixed: cases.filter((c) => c.after < c.before - 1e-6).length,
    worsened: cases.filter((c) => c.after > c.before + 1e-6).length,
    unchanged: cases.filter((c) => Math.abs(c.after - c.before) < 1e-6).length,
    bySource: Object.fromEntries(
      ['A', 'B', 'C', 'D'].map((source) => [source, cases.filter((c) => c.source === source).length])
    ),
    outputs: cases.filter((c) => c.changed),
    allCases: cases,
  };
}
// A C replay demonstrates the exact matching mechanism only. The answer of the
// evaluation set must NOT be turned into a benchmark learning signal.
const cSanity = {
  raw: 'hãy mở cơm',
  independentlyApprovedCorrection: 'hãy mở Chrome',
  replay: correctionC('hãy mở cơm', [{ heard: 'hãy mở cơm', corrected: 'hãy mở Chrome' }])?.text,
  label: 'same-utterance replay sanity check ONLY; excluded from WER and not independent held-out evidence',
};
const report = {
  date: '2026-10-31',
  dataset:
    '49 real PhoWhisper-medium no-prompt audio inference results, FROZEN transcripts; no new audio decoding in this pass',
  evaluation:
    'Mean sentence WER and reference keyword presence; corrections are proposals, not authorized tool execution',
  source: directory,
  externalData: {
    words: externalWords ?? null,
    commands: externalCommands ?? null,
    corrections: externalCorrections ?? null,
  },
  training: {
    builtinEnglishVocabulary: COMMON_ENGLISH_STT_TERMS.length,
    additionalUserTerms: words.length - COMMON_ENGLISH_STT_TERMS.length,
    independentlySuccessfulCommands: commands.length,
    confirmedCExamples: corrections.length,
    savedGeneralVocabulary: Object.keys(profile.vocabulary ?? {}).length,
    savedEnglishVocabulary: Object.keys(profile.english ?? {}).length,
  },
  dataCaveats: [
    'No original user personal vocabulary/history supplied unless explicit files passed',
    'C same-utterance demonstration is NOT generalization',
    'Phonetic aliases are hand-authored exploratory rules; benchmark corpus was previously visible',
    'Reference TSV changed on two recordings since original baseline; all ten arms here use frozen CSV references, while intent keywords come from current TSV',
    'No Laya in production or scored here',
    'D here is transcript repetition filtering after Whisper, not audio signal denoising',
    'B and C have no independent evidence when their stored histories are empty',
    'Proposals are scored as-if selected; no automatic user approval occurs',
    'Human-confirmation gate remains mandatory',
  ],
  cSanity,
  eligibility: {
    hasSavedProfile: Boolean(profileFile),
    hasBTraining: commands.length > 0,
    hasCTraining: corrections.length > 0,
    DFilterTriggered: runs.D.changes,
    AProposed: runs.A.changes,
    BProposed: runs.B.changes,
    CProposed: runs.C.changes,
    referenceOverlapB: csv.filter((row) => commands.some((x) => normalize(x) === normalize(row.reference))).length,
    referenceOverlapC: csv.filter((row) =>
      corrections.some(
        (x) => normalize(x.heard) === normalize(row.transcript) && normalize(x.corrected) === normalize(row.reference)
      )
    ).length,
  },
  runs,
};
const fmt = (value: string): string => value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
const modes = ['raw', 'D', 'A', 'B', 'C', 'CAB', 'DCAB'] as const;
const detailRows = csv.map((row, i) => [
  row.file,
  row.reference,
  row.transcript,
  ...modes.slice(1).map((mode) => runs[mode].allCases[i].final),
]);
const summaryTable = Object.entries(runs).map(
  ([mode, value]) =>
    `| ${mode} | ${value.meanWer}% | ${value.meanIntent}% | ${value.fixed} | ${value.worsened} | ${value.changes} |`
);
await writeFile(
  markdownOutput,
  [
    '# Benchmark 49 voice thật — STT gốc / A / B / C / D',
    '',
    'Chỉ phát lại văn bản Whisper đã đo trước đây; không chạy nhận dạng audio mới.',
    `Bộ nhớ cá nhân: ${profileFile ? 'được cấp' : 'chưa cấp'}; A English: ${Object.keys(profile.english ?? {}).length}; B: ${commands.length}; C: ${corrections.length}.`,
    'D chỉ là bộ lọc lặp văn bản sau STT, không phải lọc âm thanh PCM.',
    'Đề xuất A/B/C chỉ để chấm điểm; khi sử dụng thật vẫn cần người dùng xác nhận.',
    '',
    '## Tổng hợp',
    '| Chế độ | Mean WER | Keyword recall | Câu cải thiện | Câu xấu đi | Câu đổi |',
    '|---|---:|---:|---:|---:|---:|',
    ...summaryTable,
    '',
    '## Đối chiếu đủ 49 câu',
    '| File | Câu chuẩn | STT gốc | D | A | B | C | A+B+C | D+A+B+C |',
    '|---|---|---|---|---|---|---|---|---|',
    ...detailRows.map((cells) => '| ' + cells.map(fmt).join(' | ') + ' |'),
    '',
    '## Cảnh báo nguồn dữ liệu',
    'Nếu không cung cấp lịch sử xác nhận độc lập, B/C không đủ dữ liệu để chứng minh hiệu quả.',
    'Nếu lịch sử người dùng chứa chính đáp án trong tập 49 voice, cần đánh dấu overlap, không xem là kết quả kiểm thử độc lập.',
    'Mẫu được gợi ý sửa sai cần người dùng xác nhận, không được thực thi Agent tự động.',
    '',
  ].join('\n')
);
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(
  JSON.stringify(
    {
      sourceCount: csv.length,
      training: report.training,
      results: Object.fromEntries(
        Object.entries(runs).map(([k, v]) => [
          k,
          {
            meanWer: v.meanWer,
            meanIntent: v.meanIntent,
            changes: v.changes,
            fixed: v.fixed,
            worsened: v.worsened,
            bySource: v.bySource,
          },
        ])
      ),
      cSanity,
      eligibility: report.eligibility,
      changedCases: runs.DCAB.outputs.map((row) => ({
        file: row.file,
        reference: row.reference,
        transcript: row.transcript,
        final: row.final,
        source: row.source,
        beforeWER: +(row.before * 100).toFixed(1),
        afterWER: +(row.after * 100).toFixed(1),
      })),
      output,
      markdownOutput,
    },
    null,
    2
  )
);
