import type { RealtimeEntry } from '@/common/types/platform/realtimeContent';

/**
 * Links likely duplicate headlines from distinct RSS publishers without
 * rewriting or verifying any factual claim. Never calls this "fact checked".
 * A high threshold avoids merging unrelated reports on a generic topic.
 */
const words = (value: string): Set<string> =>
  new Set(
    value
      .toLowerCase()
      .normalize('NFKC')
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter(
        (word) =>
          word.length > 2 && !['the', 'and', 'for', 'from', 'with', 'after', 'says', 'said', 'new'].includes(word)
      ) ?? []
  );

const related = (left: RealtimeEntry, right: RealtimeEntry): boolean => {
  if (left.sourceLabel === right.sourceLabel || !left.sourceLabel || !right.sourceLabel) return false;
  if (!left.url || !right.url || left.url === right.url) return false;
  const a = words(left.title);
  const b = words(right.title);
  if (Math.min(a.size, b.size) < 5) return false;
  const common = [...a].filter((word) => b.has(word)).length;
  const similarity = common / (a.size + b.size - common);
  if (similarity < 0.84) return false;
  const leftTime = Date.parse(left.publishedAt ?? '');
  const rightTime = Date.parse(right.publishedAt ?? '');
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime))
    return Math.abs(leftTime - rightTime) <= 48 * 60 * 60 * 1000;
  return a.size === b.size && common === a.size;
};

export const groupRelatedNews = (articles: readonly RealtimeEntry[]): RealtimeEntry[] => {
  const groups: Array<{ lead: RealtimeEntry; entries: RealtimeEntry[] }> = [];
  for (const candidate of articles) {
    const group = groups.find(
      ({ lead, entries }) =>
        !entries.some((entry) => entry.sourceLabel === candidate.sourceLabel) && related(lead, candidate)
    );
    if (group) group.entries.push(candidate);
    else groups.push({ lead: candidate, entries: [candidate] });
  }
  const result: RealtimeEntry[] = [];
  for (const { lead, entries } of groups) {
    result.push({
      ...lead,
      sources: entries.flatMap((entry) =>
        entry.url && entry.sourceLabel ? [{ label: entry.sourceLabel, url: entry.url, title: entry.title }] : []
      ),
    });
  }
  return result;
};
