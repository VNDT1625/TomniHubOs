# Desktop-4 S2 — Super Search package-source contract

Date: 2026-12-07
Status: host contract and unit tests implemented; Social Feed adapter implementation remains with the Social workstream.

## 1. Manifest declaration

A package declares a data-only search source under `contributions.searchSources`:

```json
{
  "contributions": {
    "version": 1,
    "searchSources": [
      {
        "id": "feed",
        "sourceId": "social-feed",
        "adapterId": "social-feed-v1",
        "requiredPermission": "social.feed.read"
      }
    ]
  }
}
```

- `id` is unique within the package.
- `sourceId` is stable and globally unique across active packages.
- `adapterId` identifies a trusted host adapter; manifest data never loads arbitrary package code.
- `requiredPermission` must be present in the installed manifest's accepted permission set before the source is exposed.
- Only installed, enabled, trusted packages enter the active contribution snapshot. Disable, uninstall, or permission removal removes the source from that active snapshot.

## 2. Typed adapter ABI

The host exposes `registerPackageSearchSourceAdapter` for trusted adapter wiring. The adapter contract is:

```ts
type PackageSearchSourceAdapter = {
  adapterId: string;
  sourceId: string;
  label: string; // localized for the active UI locale
  search(
    query: string,
    limit: number,
    abortSignal: AbortSignal
  ): Promise<readonly PackageSearchSourceResult[]>;
};

type PackageSearchSourceResult = {
  id: string;          // stable source item/post ID
  title: string;
  attribution: string; // platform + account/source attribution
  updatedAt: string;   // ISO-8601 freshness timestamp
  url: string;         // public HTTPS URL
  score: number;       // 0..1
  subtitle?: string;
};
```

The host owns the displayed action and result ID. It namespaces IDs as `packageId:sourceId:itemId`; adapters cannot return renderer components, arbitrary IPC actions, or executable commands.

## 3. Host validation and lifecycle

- Query length is capped at 512 characters; each search is capped at 8 results and 5 seconds.
- Results require a stable bounded ID, title, attribution, valid timestamp, score in [0, 1], and a public HTTPS URL. Local/private destinations and credentials in URLs are rejected.
- Duplicate IDs and malformed results are dropped. Display text is bounded. Adapter failures are isolated to that provider.
- The adapter receives an abort signal. Super Search aborts the active request when its provider list changes; removed sources are excluded from subsequent rows.
- Desktop push contribution events and the supported long-poll path refresh the host snapshot. Registration/unregistration of trusted adapters also refreshes provider discovery.
- The file-content source searches only documents already indexed in the user's Library. It does not scan arbitrary disk paths or automatically index files.

## 4. Social Feed adapter requirements

The Social implementation must:
- Query only the user's already-authorized Feed data/cache.
- Require `social.feed.read` before making any request to the Social data service.
- Never include private messages, DMs, reels, or other non-Feed surfaces unless separately authorized by a distinct permission and contribution.
- Return stable post IDs, platform/account attribution, freshness timestamps, and public HTTPS post URLs.
- Honor `AbortSignal`; do not start a live login/OAuth flow or silently request new permissions from a search query.

The Social package/host owner still needs to add the manifest declaration and register the actual `social-feed-v1` adapter. Desktop-4 has implemented the host contract and provider boundary only; no Social Feed data adapter is claimed complete in this checkpoint.

## 5. Unit-test evidence

- `tests/unit/package-manager/contributionRegistry.test.ts`: installed/enabled and permission-gated discovery; duplicate source ID rejection.
- `tests/unit/renderer/superSearch/libraryFilesProvider.test.ts`: indexed Library search, opaque file navigation, missing index, cancellation and fail-closed errors.
- `tests/unit/renderer/superSearch/packageSources.test.ts`: adapter discovery, bounded/deduplicated results, attribution/freshness, safe URLs, cancellation, timeout, error isolation and source removal.
- Existing Super Search regression suite: 16 files, 125 PASS, 1 SKIP.
