/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure login decision for the account app library (docs/platform/store-app-sync-design.md sections 4.2 to 4.4 and 12).
 *
 * The caller supplies what it has already read: the account list, the onboarding row, this device's declines for the
 * account, the device's app records and the verified catalog. The function does no I/O and changes nothing on disk.
 * Call it only after a successful read. A failed or partial read must never reach it as an empty list, because a
 * missing onboarding row means a brand-new account.
 */

import type { LibraryOnboarding, LibraryRow } from '@/common/packages/libraryContract';

/** One app record on this device. A needs-download record is included and counts as present. */
export type LibraryDeviceApp = Readonly<{
  packageId: string;
  /** True only for Store-delivered apps (downloaded-package with Store trust). Repo-converted apps are false. */
  fromStore: boolean;
}>;

export type LibraryPromptInput = Readonly<{
  onboarding: LibraryOnboarding | null;
  /** Account list rows. Tombstones (state removed) are accepted but never suggested. */
  rows: readonly LibraryRow[];
  deviceApps: readonly LibraryDeviceApp[];
  /** Verified, compatible, not revoked catalog package ids. */
  availableIds: ReadonlySet<string>;
  /** Package ids declined on this device for this account. */
  declinedIds: ReadonlySet<string>;
}>;

/** `extrasCount` is a count only. Extras never produce a question and never name a removal. */
export type LibraryPromptDecision =
  | Readonly<{ kind: 'first-login'; extrasCount: number }>
  | Readonly<{ kind: 'suggest'; missing: readonly LibraryRow[]; extrasCount: number }>
  | Readonly<{ kind: 'none'; extrasCount: number }>;

const byPackageId = (left: LibraryRow, right: LibraryRow): number => {
  if (left.packageId === right.packageId) return 0;
  return left.packageId < right.packageId ? -1 : 1;
};

/**
 * Decides what the login prompt shows.
 *
 * - No onboarding row: brand-new account, so the first-login chooser is shown (4.4).
 * - missing: installed account rows that are available in the catalog, not present on this device (any record counts,
 *   including a repo-converted one, so a Store app never overwrites it), and not declined here. Sorted by package id.
 * - extras: distinct Store app ids on this device that are not installed in the account list. A tombstone does not
 *   hide a device copy (device B keeps its copy and gets a notice), so it still counts. Repo-converted apps never count.
 */
export const decideLibraryPrompt = (input: LibraryPromptInput): LibraryPromptDecision => {
  const installed = new Map<string, LibraryRow>();
  for (const row of input.rows) {
    if (row.state === 'installed' && !installed.has(row.packageId)) installed.set(row.packageId, row);
  }

  const onDevice = new Set(input.deviceApps.map((app) => app.packageId));
  const extras = new Set(
    input.deviceApps.filter((app) => app.fromStore && !installed.has(app.packageId)).map((app) => app.packageId),
  );
  const extrasCount = extras.size;

  if (input.onboarding === null) return { kind: 'first-login', extrasCount };

  const missing = Array.from(installed.values())
    .filter(
      (row) =>
        input.availableIds.has(row.packageId) &&
        !onDevice.has(row.packageId) &&
        !input.declinedIds.has(row.packageId),
    )
    .sort(byPackageId);

  return missing.length > 0 ? { kind: 'suggest', missing, extrasCount } : { kind: 'none', extrasCount };
};
