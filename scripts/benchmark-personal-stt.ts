#!/usr/bin/env bun
/**
 * Compare fixed 49-audio PhoWhisper results without leaking reference transcripts into personalization.
 * Experimental hints affect decoding (measured from newly-transcribed audio); verified-history
 * suggestions are proposals and are NEVER scored as corrections without user confirmation.
 *
 * bun scripts/benchmark-personal-stt.ts [bench-directory] [verified-commands.txt]
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suggestVerifiedCommand } from '../packages/desktop/src/process/services/telegram/personalStt';

type RecordRow = {
  size: string;
  prompt: string;
  file: string;
  reference: string;
  transcript: string;
  wer: number;
  intent: string;
  ms: number;
};

function csvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') {
      if (quoted && raw[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((c === '\r' || c === '\n') && !quoted) {
      if (c === '\r' && raw[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (row.length || cell) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
async function load(file: string): Promise<RecordRow[]> {
  const raw = await readFile(file, 'utf8');
  const rows = csvRows(raw.replace(/^\uFEFF/u, ''));
  const labels = rows.shift() ?? [];
  if (labels.join('|') !== 'size|prompt|file|reference|transcript|wer|intent|ms')
    throw new Error('Unexpected CSV schema: ' + file);
  return rows.map((r) => ({
    size: r[0],
    prompt: r[1],
    file: r[2],
    reference: r[3],
    transcript: r[4],
    wer: Number(r[5]),
    intent: r[6],
    ms: Number(r[7]),
  }));
}
const count = (rows: RecordRow[]) => {
  const n = rows.length;
  if (!n) throw new Error('Missing benchmark records');
  return {
    samples: n,
    mean_wer_percent: +((100 * rows.reduce((sum, row) => sum + row.wer, 0)) / n).toFixed(2),
    intent_percent: +((100 * rows.reduce((sum, row) => sum + Number(row.intent === '1'), 0)) / n).toFixed(1),
    mean_ms: Math.round(rows.reduce((sum, row) => sum + row.ms, 0) / n),
  };
};
const folder = process.argv[2] ?? '.tmp/whisper-vi-20261005';
const baselineRows = (await load(path.join(folder, 'result-pho-medium.csv'))).filter((x) => x.prompt === 'without');
const oldHintRows = (await load(path.join(folder, 'result-pho-medium.csv'))).filter((x) => x.prompt === 'with');
const newRows = [
  ...(await load(path.join(folder, 'pho-personal-00.csv'))),
  ...(await load(path.join(folder, 'pho-personal-08.csv'))),
];
const baseline = new Map(baselineRows.map((row) => [row.file, row]));
const changedReferences = newRows
  .filter((row) => baseline.get(row.file)?.reference !== row.reference)
  .map((row) => row.file);
// Some supplied reference.tsv rows were edited after the original baseline run.
// Score new hypotheses against the ORIGINAL frozen baseline reference, not the changed file.
function referenceWer(reference: string, hypothesis: string): number {
  const tokens = (text: string) =>
    text
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\s]/gu, ' ')
      .split(/\s+/u)
      .filter(Boolean);
  const a = tokens(reference),
    b = tokens(hypothesis);
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])));
    }
    row = next;
  }
  return a.length ? row[b.length] / a.length : Number(b.length > 0);
}
for (const row of newRows) {
  const frozen = baseline.get(row.file);
  if (frozen) row.wer = referenceWer(frozen.reference, row.transcript);
}
if (
  baselineRows.length !== 49 ||
  oldHintRows.length !== 49 ||
  newRows.length !== 49 ||
  new Set(newRows.map((row) => row.file)).size !== 49 ||
  newRows.some((row) => row.prompt !== 'with' || !baseline.has(row.file))
) {
  throw new Error(
    '49-voice evidence is missing, duplicated or misaligned: ' +
      JSON.stringify({
        baseline: baselineRows.length,
        prior: oldHintRows.length,
        new: newRows.length,
        unique: new Set(newRows.map((r) => r.file)).size,
        mismatch: newRows
          .filter((r) => baseline.get(r.file)?.reference !== r.reference)
          .map((r) => [r.file, r.reference, baseline.get(r.file)?.reference]),
      })
  );
}
const verified = process.argv[3]
  ? (await readFile(process.argv[3], 'utf8')).split(/\r?\n/u).filter(Boolean).slice(0, 32)
  : [];
const suggestions = newRows
  .map((row) => ({ file: row.file, suggestion: suggestVerifiedCommand(row.transcript, verified) }))
  .filter((row) => row.suggestion);
const results = {
  corpus: '49 recorded Vietnamese commands with English technical terms',
  source: folder,
  baseline: count(baselineRows),
  previous_static_hint: count(oldHintRows),
  new_english_hint: count(newRows),
  absolute_wer_change_pp: +(count(newRows).mean_wer_percent - count(baselineRows).mean_wer_percent).toFixed(2),
  intent_change_pp: +(count(newRows).intent_percent - count(baselineRows).intent_percent).toFixed(1),
  verified_history_seed: verified.length,
  history_proposals_only: suggestions.length,
  changed_reference_rows_scored_against_original_baseline: changedReferences,
  caveat:
    'No user chat corpus was supplied. Dynamic user vocabulary and confirmed history corrections cannot be measured by rerunning frozen CSVs. No reference transcript was used as training evidence.',
};
const output = path.join(folder, 'personal-stt-comparison-20261029.json');
await writeFile(output, JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
