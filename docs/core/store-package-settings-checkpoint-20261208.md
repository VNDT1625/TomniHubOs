# Store package P2/P4 checkpoint — 2026-12-08

## Repository baseline

- Worktree: `TomniHubOS/.claude/worktrees/store-audit-0712`
- Branch: `backup/desktop-20261207`
- Last committed HEAD: `4491f45125ba8ec2223327f9dd797e9c8bcd618b`
- Latest fetched refs: private `ef5dcd39bff6cbd67ef6dfb997b31b122c935c42` (5 commits ahead) and origin `2c7e45b42e04d5b2021f7244ed593f08c26712a7` (1 commit ahead). Local HEAD is an ancestor of both.
- P2 baseline commit: `feat(store): disclose requested package permissions`
- Existing stash entries are preserved; do not drop them during continuation.

## P2 — committed baseline

The committed P2 baseline adds the permission disclosure UI and install-consent helper to the Store product detail flow. Its focused tests were green at the previous checkpoint.

## P2 — follow-up currently in the working copy

The follow-up is not committed yet.

- First-install permission confirmation is now called by the renderer install entry points: Store list, Store product detail, default app route, Hub app launch, account-library restore, Blender connector install, and plugin re-download when no installed version exists.
- Re-download/repair flows with an existing `installedVersion` do not ask for first-install consent again; permission-change consent remains separate.
- The Main-process dev-signed durable identity check now requires `source === 'store'`, `scope === 'optional'`, matching installed/manifest version, matching artifact integrity, and exact signed build provenance.
- The renderer enable-button gate uses the shared dev-signed identity validator and disables activation when evidence is absent or mismatched. Main remains authoritative.
- Added mismatch coverage for source, scope, version, installed version, integrity and signed build evidence, including a persisted-state quarantine test.

## P4 — currently in the working copy

- Manifest schema tests cover declared package settings and reject invalid/duplicate declarations.
- Added a generic `PackageSettingsSection` renderer driven by the installed manifest's `contributions.ide.settings`.
- Added package-scoped settings storage with defaults, validation and safe handling of unknown saved fields.
- Added pending/saved/error UI behavior and tests for mocked saves and local persistence.
- The settings values are currently persisted in renderer local storage. They are not yet injected into the package runtime; do not claim runtime behavior changes until a separate runtime contract is implemented and tested.

## Verification and safety gate

- `git diff --check`: PASS after the current edits.
- Last observed free RAM: 908 MB, below the agreed 3 GB threshold.
- No tests, typecheck, build or installer were run after the current follow-up edits.
- The earlier 83/83 test result belongs to the prior checkpoint and does not verify these new edits.
- Do not run heavy test/build/typecheck work until free RAM is greater than 3 GB.
- Remote changed paths were compared with the current P2/P4 working-copy paths; no overlap was found. Do not rebase yet while the working copy is uncommitted.
- After tests/typecheck pass, rebase/fast-forward the local work onto the latest private backup (which contains the latest origin commit), then push fast-forward only and verify both remotes.
- Do not commit P2 follow-up or P4 until their focused tests and typecheck pass.
- Keep `docs/core/settings-app-control-coverage-20261207.md` out of this checkpoint; it belongs to the parallel Desktop-3 workstream.

## Focused test batch for the next safe window

Run after free RAM exceeds 3 GB:

```sh
bunx vitest run tests/unit/package-manager/manifest.test.ts tests/unit/package-manager/storeActivationAdmission.test.ts tests/unit/package-manager/devSignedC4Gate.test.ts tests/unit/package-manager/storeLifecycleAudit.test.ts tests/unit/package-manager/StoreProductDetail.dom.test.tsx tests/unit/package-manager/DefaultPackageRoute.dom.test.tsx tests/unit/renderer/hub/PackageRestoreOnboarding.dom.test.tsx tests/unit/settings/PackageSettingsSection.dom.test.tsx tests/unit/package-manager/packageSettings.test.ts tests/unit/package-manager/packageInstallConsent.test.tsx
```

Then run the repository's established Desktop typecheck command. If tests or typecheck fail, fix and rerun only the relevant batch first. When green, create separate selective commits for the P2 follow-up and P4; verify each commit's file list, push fast-forward only, and compare both remote `ls-remote` hashes with local HEAD.
