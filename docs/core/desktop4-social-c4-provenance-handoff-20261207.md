# Desktop-4 → Social — C4 host and provenance handoff

Date: 2026-12-07, 22:34 +07
Purpose: provide current code evidence for Social S4f/D-033 and the Repo-to-Package provenance section. This is a documentation handoff only.

## 1. Desktop deliverable: S2 host search-source contract

Backup commit: `0977afd1738c5205fa968cb8a6074e136809fc99` (descendant of current backup tip).

- Manifest contribution: `contributions.searchSources[]` carries `id`, stable `sourceId`, trusted `adapterId`, and `requiredPermission`.
- Host discovery is based on the package contribution registry; only active installed/enabled package contributions with the declared required permission are exposed.
- Trusted adapters implement `search(query, limit, abortSignal)`; manifest data cannot load arbitrary renderer code.
- Host bounds the query/results, timeout and display strings; validates stable IDs, attribution, freshness and safe public HTTPS URLs; deduplicates and cancels in-flight work when the source is removed.
- Super Search regression evidence from the completed S2 run: 16 files, 125 PASS, 1 SKIP.

**Still Social-owned:** declare `social-feed` / `social-feed-v1` in the Social manifest and register the real adapter. It must query only the user's already-authorized Feed cache, require `social.feed.read`, return stable post IDs + account/source attribution + freshness + public HTTPS post URL, and never return DMs/private messages/reels. The host contract does not mean a live Social Feed adapter is already installed or working.

## 2. Repo-to-Package provenance evidence

The current source contains a provenance pipeline; this section records code evidence, not a new end-to-end run:

- `repoPackaging/types.ts`: `RepoProvenance` carries source `kind`, Git `url`, full `commit`, `ref`, `subdirectory`, and `packagedAt`.
- `repoPackaging/packager.ts`: `buildProvenance` normalizes the resolved source identity; `adapterProvenanceOf` converts it to the `adapter.json` representation; the packager writes that provenance into the adapter document when the schema accepts it.
- The packager signs the manifest with payload integrity, writes the archive, then re-reads and verifies the written archive/signature before returning `verified: true`.
- `InstalledPackageRecord` persists Main-owned install provenance; `PackageManagerService` re-reads the owned manifest, verifies signature and artifact integrity, and checks trust/provenance binding against the installed version and artifact integrity before accepting durable identity.
- The public `PackageListing` exposes the installed trust assertion, not a renderer-supplied provenance assertion. C4 must use Main-owned verified install state; never trust a renderer flag or package-provided `VerifiedDevEvidence`.

Historical repo-packaging regression evidence in the Social S4g record: 11 files / 233 PASS. A fresh run attempted in this continuation returned an MCP internal error before Vitest produced a summary; therefore 233/233 is a prior verified baseline, not a fresh 22:34 run.

## 3. C4 status: declaration exists; Social host operation bridge is not proven

Evidence:
- `packages/desktop/src/common/packages/types.ts` defines `PackageSurfaceAiOperation` and `PackageSurfaceAiAccessDeclaration` as data-only operation declarations.
- `packages/desktop/src/common/packages/manifest.ts` validates the optional `aiAccess` declaration schema. Validation does not create an executable host tool or grant consent.
- `packages/package-apps/social/src/aiAccess.ts` maps `feed.read`, `messages.read`, and `messages.send` to the corresponding `social.*` permissions. Its `authorizeSocialAiOperation` function expects fresh `SocialAiState` and, for `dev-signed`, `VerifiedDevEvidence` including local-artifact, unpackaged, publisher, key ID and provenance verification.
- `packages/desktop/src/process/extensions/package-manager/packageBridge.ts` currently activates the Social package through `canActivateSocialPackage` and registers/disposes `socialBridge`. The reviewed activation block does not bind a C4 operation provider or inject fresh verified provenance into `authorizeSocialAiOperation`.

Therefore the gate/declaration and Social service lifecycle are not proof of a runnable C4 host. Keep Social AI operations unavailable until the Main-owned host path is implemented and tested.

## 4. Required C4 host acceptance

1. Resolve the exact installed Social package record in Main for every invocation; verify installed + enabled + not revoked, exact installed manifest/version, trust, signature, artifact integrity and install provenance.
2. For a local Dev artifact, derive evidence inside Main from verified package state and the actual local/unpackaged runtime configuration. Never accept `VerifiedDevEvidence` from renderer/package input.
3. Bind each declared operation ID to a fixed host handler that calls the existing Social service. No arbitrary package-provided command, URL, renderer component or handler.
4. Recheck account identity, operation-specific permission (`social.feed.read`, `social.messages.read`, `social.messages.send`) and user consent on every invocation; keep read and send consent distinct.
5. Revoke handles and abort in-flight work on package disable/uninstall/revocation, permission removal, account sign-out/change or trust/provenance mismatch. Fail closed and keep an auditable action receipt.
6. Unit tests: missing/uninstalled/disabled/revoked package; invalid signature/integrity/provenance; wrong publisher/key/runtime; account change; each permission missing; no consent; stale handle; disable/revoke during an in-flight call; idempotent request replay; adapter error isolation.

## 5. Cross-stream status at this checkpoint

- D-029 IDE alias: backup commit `d3c865c797`; exact module-resolution unit test 1/1 PASS.
- S2 host contract: backup commit `0977afd173`; regression 125 PASS / 1 SKIP.
- Pre-Fix: planning-only document is included in the S2 backup checkpoint; no Fix implementation.
- D-028/D-030 code checkpoints are already on backup at `240cf4ad98`; D-031 PNG transport checkpoint is on backup at `d949a3436`.
- Combined targeted rerun at 22:30: 4 files / 34 PASS for D-028 profile helper, D-030 retry + credential-store fail-closed, and D-031 native transport. This is code/unit evidence only.
- D-031's approved MCP media-save and a real PNG under `docs/assets/` remain TEST THẬT; no screenshot file is claimed.
- Mục 5 core/package and a fresh Repo-to-Package full run were not completed in this checkpoint. Do not infer completion from the existence of source files or historical test evidence.
- Store Web verification belongs to management; Desktop-4 did not modify Store.

No app restart, live C4 invocation, Store install/enable, OAuth, credential entry, production signing, Billing or deployment was performed.
