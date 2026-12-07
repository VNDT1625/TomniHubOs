# Package ABI and optional application extraction

**Status:** CURRENT manifest and installer foundations; PARTIAL package capability seams; PARTIAL physical base separation and production registration. The Core installer no longer embeds first-party Package archives, but this is not yet proof that all optional native services are absent from the compiled Main graph.

The package platform is how TomniHubOS grows without turning the trusted base into a permanently installed suite. Installation is not merely a navigation toggle. Package code, routes, assets, translations, bridges, binaries, and data ownership must be physically separate from the base artifact.

Commercial fees, payouts, developer programs, sponsorship, and ranking are defined only in [Store commerce](store-commerce.md). Payment never changes package trust or isolation.

## Release checkpoint boundary

The **Core plus Store candidate** requires the signed pilot, four-state capability resolver, one remote zero-install descriptor, one brokered package-to-package call, one private workflow or Super Package fixture, and clean-base proof for every optional package. **TARGET (2026-10-15)**: Browser and IDE join Document, Automation and Calculator as five default optional downloadable/uninstallable package apps. **PARTIAL**: Browser and IDE now have package-only renderer routes, with a signed install gate in the Hub instead of direct base UI imports. The production build and base-graph checks pass their existing optional-root assertions, but Browser/IDE native process services and other optional dependencies are still embedded in the Main graph. Production-signed artifacts, verified publication, resource-teardown proof and clean-machine Windows acceptance are still required. Catalog, free publishing/install, technical package lifecycle, and ordinary Store commerce do not depend on Tomni Credit or Tomni-managed cloud.

A package or Super Package step that explicitly selects managed AI or managed cloud uses those separately gated billing contracts. Failure of managed usage disables only that step or target; it does not disable catalog browsing, free packages, ordinary paid Store entitlement, local execution, or an already valid package installation.

## Public catalog recovery (2026-12-03)

**CURRENT public catalog recovery (2026-12-03):** Revision 1 expired on 2026-11-06. The authorized publisher renewed it with the existing trusted `tomni-store-2026-10` key; revision 2 expires on 2026-12-10 at 13:28:21 UTC. All 11 official entries declare `engines.tomni: >=0.0.0`. Live public downloads, installation, uninstall and reinstall passed for every entry with app version `0.0.1` in isolated profiles using `bun scripts/package-apps/storePublicLifecycleSmoke.ts --app-version=0.0.1 --package=<id>`. This is package-service evidence, not a packaged renderer or full activation E2E claim. The client still rejects expired catalogs for downloads; publisher-side recovery may verify an expired signed document only as the source for a higher revision. Fallback entries lack download authority and may contain outdated engine ranges; they are not substitutes for a verified catalog. The publisher now uses numeric REST asset IDs and checks catalog asset size, digest and signature before renewal and after publication, rather than treating a potentially cached public URL as the authoritative current revision. `bun run store:publish -- --renew-catalog` renews only when at most two days remain, increments the revision and preserves publication and revocation records. A repeat run against revision 2 exited successfully without changing it. **CURRENT local scheduling (2026-12-03):** `scripts/package-apps/renew-store-catalog.cmd` is registered on the authorized Windows publisher machine as `Tomny-Store-Catalog-Renewal`, daily at 09:00 local time and on user logon, with missed-run catch-up, single-instance execution, three retries at 30-minute intervals, and a 15-minute execution limit. It runs as the interactive user without elevation, using the existing local signer and GitHub CLI authentication. Logs rotate at 1 MiB under `%LOCALAPPDATA%/Tomni/StoreSigning/logs/catalog-renewal.log`. Manual and scheduled runs both returned exit code 0 on 2026-12-03, verifying the not-due path; the next run is 2026-12-04 at 09:00. The task requires the computer to be on, the publisher user logged in, the workspace and key available, and internet access. It is not an always-on cloud job; unattended future renewal has not yet been observed. No client-side expiry or signature bypass is permitted.

## First-party product scope (2026-12-03)

Store discovery shows eight consumer products: Browser, IDE, Document Studio, Automation Studio, Calculator, Design Studio, Knowledge and Pet. Company is already exposed by the Hub's core Company route; legacy Studio and Runtime Pilot are not normal discovery products. Their signed remote artifacts and installed management records are retained; this is a renderer discovery policy, not a remote revocation or deletion. Onboarding recommendations are independent of Store discovery and include only the five default downloadable apps. See [Store app sync design](store-app-sync-design.md) for the unified two-mode onboarding.

The beta keeps the eleven entries in the current signed public catalog. Do not advertise unpublished Terminal, News, AI Challenge, standalone Music Studio or standalone Monitor as first-party Store apps. Terminal and News have no tracked app source or active standalone route. The old Monitor renderer has been removed; legacy Monitor URLs redirect to remote connection settings (`/settings/webui?tab=mcp`), preserving the Omni gateway monitor. Music remains a feature of the published legacy Studio suite, not a separate launcher. Generated AI Challenge and sample Notes archives have been removed from `store-artifacts`; their source fixtures remain for package-runtime and importer tests. Blender support is no longer admitted by the local development catalog or exposed through its special artifact-serving routes. The connector UI only shows a Blender card when a catalog or previously installed listing exists; existing installed packages and the generic connector/runtime security contracts remain manageable. Connector source fixtures and their test-only artifact are retained for regression coverage, not advertised as a first-party product. This is a scoped retirement of unshipped product surfaces, not a claim of complete removal of all underlying implementations or proof of a new packaged desktop release.

## Account app library and sidebar package lifecycle (updated 2026-10-30)

- **CURRENT renderer behavior (2026-10-30):** The All Apps launcher lists only locally installed app packages; the sidebar lists only usable packages (see the 2026-10-16 sidebar entry below). `HubShell.tsx`, `HubSidebar.tsx` and `installedPackageApps.ts` now show only distinct actually installed Store or local Repo-to-Package packages in "Xem tất cả", with zero entries on an empty device; uninstalled default choices remain discoverable in the Store. Each installed card identifies its enabled, disabled or revoked state. Opening Browser or IDE through the existing `/browser` and `/ide` URLs now checks actual signed-package installation and displays an explicit install gate; it no longer executes bundled BrowserPage/IdeWorkspace. Document/Automation/Calculator likewise require signed installation and only open after success. The Store management action remains separate from clicking the app. This is a UI/launch repair, **not** independent Browser/IDE installer lifecycle.
- **PARTIAL (2026-10-16):** Schema v1 is deployed to project `Tomny` (remote version `20261015141653`); a readback verified the table, RLS, owner-only policies and scoped grants. The v2 migration `database/migrations/20261017_user_package_library_v2.sql` (tombstone state, `package_library_apply_intent` last-write-wins RPC, onboarding table, 500-row cap, unscheduled retention function) is **NOT applied** to any Supabase project, so its RLS matrix, last-write-wins ordering and advisors are **NOT verified**. Account-library sync runs in Main (`library/accountLibrarySync.ts`, `syncOutbox.ts`, `deviceState.ts`) and is exposed only through the `accountLibrary` preload bridge (`library.snapshot`, `decline`, `restore`, `importLegacyOutbox`). The `cloudPackageLibrary.ts` client calls no PostgREST endpoint. A committed signed-Store install or uninstall is reported from a post-commit event as an `installed` or `removed` tombstone; no HTTP DELETE is sent. Unit and integration tests cover contract bounds, outbox coalescing, per-account declines, token redaction and a mocked PostgREST contract. **Not verified:** a live Supabase run, the two-device E2E (T16 not run), and whether the Main account session is populated by the renderer sign-in path (part of F1).
- **PARTIAL (2026-10-16):** Login uses a suggest model instead of a startup restore. `renderer/pages/hub/libraryPromptDecision.ts` is a pure decision (`first-login`, `suggest` with missing ids, or `none`, plus an extras count) and is table-tested. `PackageRestoreOnboarding.tsx` renders the first-login chooser, the suggest prompt, the extras notice and decline with no network calls; `HubShell.tsx` mounts it only after sign-in and when library state is ready. Restore results: an app not on this device returns `INSTALL_REQUIRED` and the renderer runs the normal Store install with consent (Main never installs an absent app); a `needs-download` app is re-downloaded and enabled; a download whose enable step fails returns `enabled: false` with `ENABLE_FAILED`, and an enable step that rejects the payload keeps the package disabled and quarantined. Evidence: unit and integration tests pass. The prompt DOM test passes its assertions, but its run reports one unhandled Arco `Message` render error, so that run exits non-zero. Defaulting all five apps to checked stays TARGET until five genuine signed releases exist. Paid restore is **BLOCKED** until a remote entitlement API exists (P1).
- **CURRENT unit evidence:** `tests/unit/renderer/sidebarPins.test.ts`, `tests/unit/renderer/sidebarSectionSizing.test.ts`, `tests/unit/package-manager/installedPackageApps.test.ts`, and `tests/unit/package-manager/cloudPackageLibrary.test.ts` verify sidebar ordering/minima, unique installed counts, local-built exclusion and new-device decision logic. A simulated PostgREST contract test in `tests/integration/package-manager/cloudAccountLibrary.test.ts` checks insert/delete payloads, row scope and local-built exclusion. These tests do not prove packaged desktop or a deployed Supabase migration.

- **CURRENT (2026-10-30, sidebar lists usable packages only):** the Hub sidebar's Apps section shows a package app only when it is installed, enabled, compatible with this Tomny, not revoked, and neither quarantined nor needs-download (`isPackageListingUsable` in `installedPackageApps.ts`). `HubShell.tsx` no longer seeds the sidebar from the five default shortcuts, so an available or disabled default app is not listed. It remains available for installation through the Store, but is excluded from All Apps until installed. Evidence: `tests/unit/package-manager/installedPackageApps.test.ts` and the `HubHome.dom.test.tsx` case "lists a default app in the sidebar only while its package is installed, enabled and usable".
- **CURRENT renderer (2026-10-30), PARTIAL packaged-desktop proof:** Every installed package's `/apps/:packageId/:moduleId` surface mounts directly into the Hub's full-height centre, without a host-added publisher chip, title, description, badge, Card padding or duplicate back button. The Hub titlebar, sidebar, rail and footer remain outside the package viewport; the iframe sandbox and trusted first-party runtime restrictions are unchanged. `PackageAppHost.tsx`, `HubWorkspacePage.module.css` and `tomni-ui.css` own this boundary. Unit checks do not replace a real packaged desktop screenshot and resize verification.
- **CURRENT public compatibility (2026-12-03), PARTIAL fallback:** `scripts/package-apps/build.ts` emits `>=0.0.0` for first-party definitions and all 11 entries in the renewed public catalog satisfy that range on Tomny `0.0.1`. Legacy static fallback entries in `catalog.ts` may still declare `>=1.0.0`, but do not have current signed download authority. `engines` is part of the Ed25519 manifest signature: do not edit signed artifacts or pretend the Core version is `1.0.0`. A distinct package API compatibility version is a future contract change only if required; it does not replace the current engine-range check without a migration and compatibility evidence. Third-party packages keep the exact range check.

## Avatar UI packages (2026-10-16)

**PARTIAL:** The package manifest admits an optional, strictly validated `contributions.avatarSkins` field for `ui` packages: at most 32 unique named skins, one of ten Core archetypes and a bounded dictionary of supported Canvas components (ears, eyes, nose, mouth, beard, headwear, outfit, layered apron and prop). Package skins are **data only**, never JSX, scripts, remote images, CSS, file paths or tool operations. The normal signed package installer and the `<userData>/tomny-packages/packages/` ownership boundary remain authoritative; no new executable loading path or privileged IPC was added.

**CURRENT code and unit evidence:** `avatarSkinContract.ts` validates signed manifest metadata, `uconPackageSkins.ts` reads the Main-verified installed UI package listing, excludes disabled/revoked/quarantined/incompatible/missing artifacts, and observes Store contribution changes. Assistant avatar selection is stored in the existing bounded `avatar` field as `uconpkg:<package-id>:<skin-id>[;slot=value]`. Missing/disabled/uninstalled packages always render the **built-in UCON Core fallback**, retaining the marker and custom slot overrides so they reappear on reinstall. User-generated variations modify whitelisted slot data only; no generated code is executed. Existing `ucon:` and emoji avatars remain compatible. See `tests/unit/package-manager/uconAvatarPackage.test.ts`.

**TARGET / not yet release proven:** produce and publish a separately signed UCON skin artifact; clean Windows EXE proof of absence/install/uninstall/reinstall; an approved AI-generated skin workflow with preview/consent and a slash command. The package infrastructure supports this without modifying the EXE, but these steps are not implied by unit tests.

## Current contract

**PARTIAL (2026-10-30, Home File Handlers / file-session@1):** Core now accepts a strictly bounded optional `contributions.fileHandlers` extension of the existing *signed v1* manifest; this is not the completed v2 manifest migration. Home Quick View stays the initial double-click default; Settings stores per-extension user choices. When selecting Edit, `FileViewerPage.tsx` mounts the admitted Package App in the same Hub centre instead of navigating to `/apps` or launching an OS app. `fileAssociations.ts` discovers installed, enabled, compatible file handlers by declared extension and `edit` action, while `libraryBootstrap.ts` re-admits the exact installed manifest in Main on editor launch and on each file-session read/stage/commit. The existing signed Document Studio artifact still uses a narrowly admitted first-party path-based compatibility handoff, and `.pdf` is not listed as an editor.

**PARTIAL host file-session@1:** `fileSessions.ts` and `fileViewerBridge.ts` provide a Main-owned, sender-bound opaque file reference with bounded chunk reads, staged writes (including empty files), digest-based conflict detection, expiring sessions, abort/renew/status/close, idempotency keys, native temporary-file replacement and synced audit receipts. New sandboxed-web package code receives the session only through its iframe message bridge; trusted-react packages receive a `initialFileSession` mount option. **Not release-proven/remaining:** this bridge does not itself convert existing Office editors to session-based save; native path replacement still has residual cross-process TOCTOU and platform durability limitations, and no clean-machine Electron/Office save-roundtrip verification exists. The complete v2 `requires/provides` specification, file-handler full-fidelity certification, create/read-only intent and general package-call integration remain TARGET; a declaration is not a grant.

packages/desktop/src/common/packages/types.ts defines manifest schema version 1 with:

- package types app, ui, and agent-capsule;
- single or suite bundle kind;
- package, publisher, engine, version, dependency, permission, tag, and artifact metadata;
- Ed25519 artifact signature metadata;
- module runtimes sandboxed-web and trusted-react;
- app and IDE-oriented contribution version 1;
- lifecycle and trust states;
- filesystem, network, and IPC sandbox policy types.

The package manager provides substantial download, verification, transaction, restore, catalog, quarantine, and contribution-registry behavior. **CURRENT package-uninstall disk boundary:** an uninstall removes the signed package's owned extracted version payloads under `<userData>/tomny-packages/packages/<package-id>/` using a recoverable `.trash` transaction and removes its installed-state record. Store-downloaded `.tomny` archives in `.downloads` are temporary and are cleaned after installation (and again during restart recovery), rather than retained indefinitely. The cleanup deliberately preserves unrelated user-authored files, unrelated package versions and source archives located outside the package-manager-owned directories, such as a user-selected `.tomny` file in Downloads or the developer's Store build output. These are **not** silently erased by uninstall. A failure to delete a trashed payload may leave recovery work for the next startup; removal of all on-disk bytes in that failure case is not yet guaranteed until cleanup succeeds.

**CURRENT setup-output rule v1 (2026-10-16, `SETUP_OUTPUT_RULE_VERSION` in `artifactSecurity.ts`):** a source-backed MCP's `setup` (for example `npm install`) and the server's own self-healing write only into a writable copy under `<userData>/mcp-source-runtime/<packageId>/<recipe digest>/`, never into the signed `<packageId>/<version>/` payload. The integrity rule has three parts. An archive is hashed in full and refused at install if it contains `source/node_modules` (`setupOutputs: 'reject'`). A sealed installed payload is hashed without that one directory, which is also not walked (`'exclude'`). Every other file is hashed exactly, so a modified shipped file still quarantines the package. At startup a package quarantined with `PACKAGE_PAYLOAD_INCONSISTENT` returns to `installed` and disabled once its sealed payload verifies; enabling it still needs the normal approval. A payload whose shipped file was already rewritten by an earlier setup is not recovered automatically and must be reinstalled from its signed archive. **CURRENT missing-payload rule (2026-10-16):** a downloaded Store package (signed-store or signed-first-party) whose `<packageId>/<version>/` folder is missing is not quarantined. It becomes `needs-download` (lastError `PACKAGE_PAYLOAD_MISSING`), shows a "Download again from Store" action in Settings and on the Store page, and is never downloaded automatically: deleting a Store app is a deliberate act, so startup does not restore it. The action must download the signed artifact from the Store; it no longer falls back to an embedded first-party copy. Offline or missing Store assets leave the Package in `needs-download` rather than silently restoring executable bytes. Removing a needs-download package deletes its record and files, and the Store then offers a normal download. A repo-converted package with no Store artifact, and a package whose present payload changed, stay quarantined. The Settings list of installed packages and the MCP catalog follow one set, the enabled connections of installed packages: a quarantined or removed package loses its `pkgconn:` catalog servers at once (`removePackage` runs host cleanup) and at startup reconcile. Residual risk: `source/node_modules` under a sealed payload is not hashed. Nothing executes from there, but it is the one unhashed directory. Evidence: `tests/unit/package-manager/setupOutputIntegrity.test.ts`, `tests/integration/package-manager/payloadQuarantineRecovery.test.ts`, `tests/unit/integrations/connections/{mcpSourceRuntime,mcpSourceHost,catalogFollowsInstalled}.test.ts`.

**CURRENT code change (2026-10-30), BLOCKED public delivery:** `electron-builder.yml` no longer copies bundled Calculator/Studio archives; `PackageManagerService` requires a signed Store download for installation and repair, with no bundled-first-party fallback. The Store publisher now rejects any GitHub release repository whose actual visibility is not `public`. The public artifact-only repository is `VNDT1625/Tomny-Store`, with a draft `tomni-store-v1` release. On 2026-10-30, five previously built and cryptographically verified signed JSON-bundle artifacts (Calculator, Design Studio, Document Studio, IDE and Studio, version 1.0.0) were uploaded to that draft. The upload is confirmed by GitHub Release asset metadata; `tests/unit/package-manager/storeReleaseAssets.test.ts` verifies their signatures and payload checksums. Browser and Automation Studio currently only have local dev artifacts, so were not uploaded. These legacy JSON bundles have NOT passed the new publisher's `.tomny` publication-review pipeline and are NOT an approved public production release. The source repository remains private. A production package-signing key was not configured in the inspected IDE process, and the public signed `catalog.json` and publicly released production assets have not been published. Therefore public publication and clean-device online installation remain BLOCKED pending production signing authority, reviewed artifacts, publication of the release, and a verified signed catalog. Do not make the private source repository public as a workaround. Tests cover the remote-download rule and resource exclusion; a real packaged Windows absence/install/uninstall audit is still required. **CURRENT additional fixes (2026-10-30):** `packageDownloader.ts` now accepts exactly one GitHub `release-assets.githubusercontent.com/github-production-release-asset/` CDN redirect from the pinned public Tomny-Store release URL retained from a verified signed catalog, while continuing to reject unrelated redirects, extra hops, HTTP downgrades and mutated payloads. `remoteCatalog.ts` now retains remote artifact download proof when a signed catalog names the exact same version, artifact URL and manifest already present in the built-in catalog; replacement of same-version bytes or URLs remains blocked. These fixes are covered by `tests/unit/package-manager/{downloader,remoteCatalog}.test.ts`. **BLOCKED in live Store verification:** as checked on 2026-10-30, the GitHub release still remains Draft without a signed `catalog.json`; neither tested GitHub repository has configured Actions signing secrets, and the running IDE shell has neither `TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH` nor `TOMNI_STORE_CATALOG_SIGNING_PRIVATE_KEY_PATH`. A production key must be supplied through secure tooling and the reviewed artifact publication pipeline before the release can be published; do not synthesize a substitute signature or treat the uploaded legacy JSON bundles as publicly installable.

**UPDATE (2026-10-30, production signing and draft staging):** New Ed25519 production key `tomni-store-2026-10` was generated under restricted per-user Windows signing storage and encrypted as two GitHub Actions secrets (`TOMNI_STORE_PRODUCTION_PRIVATE_KEY`, `TOMNI_STORE_CATALOG_PRIVATE_KEY`) in the private source repository. The corresponding public key was pinned in Core while retaining both previous trust keys. All ten production first-party Package Apps were built as signed `.tomny` ZIPs at version `1.0.1` and uploaded to the Draft `tomni-store-v1` release. The new unit test `storeReleaseCandidates.test.ts` verifies 10/10 artifact signatures and complete payload hashes. The public-key-only technical review found 10 packages requiring fingerprint-bound human approval; `.tmp/store-release-20261030/review-report.json` contains their fingerprints. **Public release and install remain BLOCKED:** no approval has been registered, the catalog-signing execution was refused by a safety control, no signed `catalog.json` was uploaded and the Release remains Draft. The updated remote catalog loader now permits precisely one GitHub Releases to first-party CDN handoff while checking the signed catalog. Completing release still requires approved review fingerprints, a signed catalog, publishing the Release, a new Core build containing the new public key and a real Windows install/uninstall/reinstall smoke test. A broader Windows first-party test run also had an unrelated Bun 1.3.9 process segmentation fault, so it cannot be counted as all-green evidence.

**UPDATE (2026-10-30, authenticated publication review):** A source-private GitHub issue [Review Tomny Store packages v1.0.1](https://github.com/VNDT1625/tomni-hub-agent-os/issues/1) now contains the ten-package reviewer checklist and exact fingerprint-bound audit digest `sha256-789e57f846e983bf0bfbd5c38189dab806879c5cfb33a879e01e41e825695c9b`. `prepareFirstPartyRelease.ts --audit-only` generates the immutable package audit report with each ZIP archive hash, signed payload integrity, permissions, runtime and reasons. The candidate release signing path now requires an **actual GitHub comment** containing exactly `TOMNY_STORE_APPROVE_V1 <audit-digest>` on that open issue from an authenticated source-repository user with write/maintain/admin permission (verified live through GitHub API, last 30 days). It also verifies the Draft GitHub Release asset digest for each of the ten signed ZIPs and the presence of legacy Calculator **before** reading any private signing key. To execute after independent human technical review: set `TOMNI_STORE_REVIEW_ISSUE_NUMBER=1` and `TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH` to the existing protected production key location, then run `bun scripts/package-apps/prepareFirstPartyRelease.ts`; it emits a signed `.tmp/store-release-20261030/catalog.json` for final verification/upload. As of this audit, there is **no** approval comment and the command correctly refuses to sign. The Core `bun run package` (Electron Vite build) passed, but a built renderer is not a clean-machine Windows installer, nor evidence of a complete uninstall/reinstall journey. Public release requires the signed catalog, its verification, GitHub Release publication and Windows acceptance testing.

**UPDATE (2026-10-30, PUBLIC Store launch):** The authorized maintainer `VNDT1625` submitted the exact GitHub issue #1 approval comment. The release preparation command verified the live GitHub identity and repository write permission, matched the full signed review digest against all ten reviewed `1.0.1.tomny` ZIP SHA-256 digests in the Draft, then signed `catalog.json` with `tomni-store-2026-10`. `scripts/package-apps/verifyPreparedFirstPartyCatalog.ts` independently validated the public-key signature, 11 catalog entries (10 reviewed apps plus Calculator 1.0.0), and each local artifact name/hash. The signed catalog was uploaded to `VNDT1625/Tomny-Store`, its GitHub asset SHA-256 matched the signed local file, and the Release `tomni-store-v1` was published (not Draft, not prerelease). Anonymous HTTPS HEAD requests for both catalog and Browser 1.0.1 returned HTTP 302 via GitHub's asset CDN and HTTP 200 with valid payload lengths. `scripts/package-apps/storePublicLifecycleSmoke.ts` ran the real Main catalog loader and Package Manager against that public Store in a temporary isolated profile, verifying **Browser 1.0.1 install → executable file present → uninstall → executable file removed → reinstall → executable restored**, with an exit-0 rerun. **Remaining limitation:** This is not a packaged GUI/open/launch Windows acceptance test; the new Core build with the `2026-10` trust anchor must still be delivered to end users. The released catalog revision 1 expires at **2026-11-06T08:42:56.119Z** (7-day validity), so a reviewed new signed catalog revision must be published before expiration to avoid offline fallback. No automatic renewal job is deployed, and the earlier longer-validity re-sign attempt was blocked by the safety gate; do not treat public Store catalog availability as indefinite.

### Package taxonomy and operational archetypes

The complete canonical taxonomy, classification rules, and least-privilege matrix for Store packages and Repo-to-Package compilation are detailed in [Package taxonomy](package-taxonomy.md). It establishes:

- **Separation of prompt presets from executable packages**: Plain text prompts and persona profiles are persisted as lightweight JSON/Markdown presets, never wrapped in .tomny archives.
- **UI packages**: Theme, skin, and shell layout customizers targeting CSS variables, UnoCSS semantic tokens, and system dashboard widgets.
- **Workflow capsules**: Deterministic-first pipelines following an n8n-style architecture (80% deterministic code nodes for zero-token operations + 20% AI on-demand nodes for creative/reasoning tasks), available as Instant Run or Parametric Wizard flows.
- **Chat stage packages**: Dynamic pipeline stages for pre_query,
  retrieve, pre_model, and post_model execution (e.g., Context7, Laya).
- **Web surface apps, IDE document viewers, and service daemons**: Clear sandboxing boundaries (sandboxed-web vs admin-approved supervised-process).

## Package classification, capability registry and file opening (TARGET — decision 2026-10-30)

This section specifies the agreed **target contract**, not shipping behavior. See [Package taxonomy](package-taxonomy.md) for the four orthogonal axes (technical `type`, operational archetype, **multi-category** Store classification, executable capability). [Product vision](../product/vision.md) owns the corresponding Home UX.

**Manifest shape is owned by [Package manifest standard](package-manifest-standard.md)** (schema v2: `identity`, `presentation`, `requires`, `modules`, `provides`, `artifact`; Core-owned registries for permissions, kinds, host APIs, runtimes, external needs and categories; strict writer and safe tolerant reader; per-entry catalog isolation; tasks MS-1…M4.1). File handlers and capabilities are the `file-handler` and `capability` kinds of that standard, not new `contributions` fields. This section keeps the file-opening UX and the runtime/trust contract.

### Existing contract vs proposed additions

| Concern              | CURRENT / PARTIAL                                                                                                                                                                                                                                                                                                                                              | TARGET addition                                                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Technical identity   | `type` is `app` / `ui` / `agent-capsule`; `bundleKind`, `modules`, `permissions`, `dependencies`, `tags`, signed artifact metadata exist                                                                                                                                                                                                                       | Preserve; no new package type merely for file editors                                                                                                                                                                                  |
| Store classification | Free-form `tags`; no stable multi-category array                                                                                                                                                                                                                                                                                                               | Manifest `presentation.categories` (≤ 3) and `primaryCategory?` are the publisher's **requested** categories; the **effective** categories live in the Store-signed catalog entry, so Store can recategorize without a package re-sign |
| Host integration     | Version-1 `contributions` supports apps, realtime widgets, MCP servers, themes/skins and IDE contributions; `adapter/adapter.json` separately lists 15 connection kinds                                                                                                                                                                                        | One `provides` vocabulary (standard §5.3): `file-handler` and `capability` kinds join the existing kinds; each entry links to a real module and a versioned host API                                                                   |
| Capability execution | `packageCallBroker.ts`, `surfaceAiAccessBroker.ts` and the native capability broker (`broker.ts`, leases, ABI version) exist; `EditorSurfaceAdapterProps` (`types.ts:34`) is a versioned editor ABI; no generic installed-file-editor registry is release-proven                                                                                               | Build on those seams: `file-session@1` host API derived from the editor ABI with opaque file references; capability dispatch through `packageCallBroker`; no new broker                                                                |
| Home file opening    | `HubExplorer.tsx` double-click currently calls `explorer.openEntry`; a **separate** “Open in Hub” action navigates to `/file-viewer` with an opaque view ID                                                                                                                                                                                                    | Double-click dispatches through user file association; initial default is Core Quick View                                                                                                                                              |
| Core preview         | Two engines exist. The Hub File Viewer renders text, Markdown, code, images and PDF; unsupported content returns a notice. The chat attachment **QuickView** engine (`process/resources/quickView*.ts`, `renderer/components/chat/AttachmentQuickView.tsx`) renders PDF, DOCX and PPTX (bounded text pages, `quickViewOfficePages.ts`), images, video and text | Home Quick View **reuses the existing QuickView engine**; the Hub File Viewer merges into it; no third viewer. XLSX preview in Core is TARGET. **Do not bundle an Office suite in Core**                                               |
| Office app           | `com.tomni.document-studio` supplies an optional Document Studio package; no manifest file handler contribution                                                                                                                                                                                                                                                | User-facing **Tomny Editor** (display rename), opening a specific file via package-owned surface, independent of IDE                                                                                                                   |

**Source anchors:** `packages/desktop/src/common/packages/types.ts`, `common/packages/manifest.ts`, `packages/desktop/src/renderer/pages/guid/HubHome/explorer/HubExplorer.tsx`, `packages/desktop/src/renderer/pages/integrations/fileViewer/{FileViewerPage,FileViewerBody}.tsx`, `packages/package-apps/document-studio/src/renderer/documentRuntime.tsx`. The current strict manifest parser rejects invented extension fields until the schema is updated.

### Manifest declarations and admission

The normative rules are in [Package manifest standard](package-manifest-standard.md) §4–§8; its §14 example A is the complete Tomny Editor manifest. The points this section depends on:

- `file-handler` declares per-format `types[]` (`extensions`, `actions` of `view`/`edit`/`create`, `fidelity`, `maxBytes`). An Edit button is never inferred from package name, `tags`, `categories` or `workspace.write`; a declared `edit` appears only after the edit/save contract tests below pass.
- `capability` IDs are either a shared interface from the Core registry (for example `document.export-pdf`, schema owned by Tomni) or package-private (`<packageId>/<name>`). Export and conversion are capabilities, not file-handler actions.
- Every permission, secret and external need carries a `reason` and `usedBy` (the `provides` entries that need it). Grants activate only while one of those entries is enabled.
- Install, enable, update, disable, revoke and uninstall update a **derived** handler/capability registry transactionally. Eligible means installed, enabled, compatible, trusted under current policy, unrevoked, non-quarantined, required permissions approved, module reachable, host API supported and runtime healthy. Installed **does not imply callable**.
- Categories are **discovery metadata**. Capabilities describe **possible operations**. Permissions authorize **specific resource access**. Agent exposure of a capability (which replaces v1 `aiAccess`) still needs C4 consent. Use the existing guarded Main/preload and broker boundaries; no direct package import in Core.
- Display-name changes preserve the existing package identity unless a deliberate migration is approved.

### Home Explorer, Quick View, Edit, Open With and Settings

**TARGET UX contract** (not a promise that every Office format already has Core preview support):

1. **Home right-rail Explorer is a Core facility.** Single click selects; folder open navigates/expands. Double-click (or Enter) on a file asks the **Core File Association Resolver**; it does **not** intrinsically open an IDE tab or force-switch the sidebar.
2. **Initial default is Core Quick View**, regardless of installed editors. It occupies the Hub's main content region while preserving Home/Explorer context and a clear Back action. Quick View is the **existing QuickView engine** (see the table above), not a new viewer. It is read-only and bounded: unknown, dangerous, too-large or unsupported content shows a clear fallback, not a fabricated or lossy Office preview. DOCX/PPTX bounded text-page preview is PARTIAL (attachment QuickView today); XLSX preview in Core is **TARGET**.
3. If an eligible `edit` handler exists, Quick View shows a right-aligned **split action: `Edit [app icon] | [chevron]`**. The main button opens the editor **last used** for that extension (remembered state, not a setting); the dropdown lists all eligible installed editors. With several editors and none used yet, the first Edit shows the chooser; never select arbitrarily. If none exists, offer a deliberate Store discovery/install path instead of a fake Edit action.
4. The Edit dropdown carries a toggle **“Always open .<ext> with [app]”**, which sets the double-click association for that extension. There is no modal "set as default?" prompt on Edit. Opening a file in an editor once never changes the double-click default by itself.
5. **Settings → Files → Default Apps** (a new Settings page) stores **one association per file extension**: `quick-view` (default), a compatible package handler, the system application, or ask every time. New package installation must **never silently replace** an explicit user choice or change Quick View as the initial default. A missing/disabled/revoked default falls back safely to Quick View with an explanation and an opportunity to reselect; retain the user's association for reinstall unless revoked/security policy forbids reuse.
6. Context menu always offers **Quick View**, **Open with** (eligible installed packages), and **Open externally / system app**, subject to OS capability and file-type safety. External OS association is not proof of `edit`; do not display external software as a verified editor without evidence.
7. A successful package open switches to that app's **Package App Surface** (not an IDE subtab), passing a scoped opaque file grant and explicit `view`/`edit` intent through a versioned bridge. The app owns its toolbar, tabs and saves; Back returns to Home. Quick View remains Core even if Tomny Editor is never installed.

### Runtime and trust contract

The host must validate file type using normalized extension plus safe content/MIME checks as needed, and validate actual file ownership. A renderer-supplied absolute path is **not** authorization: Main issues short-lived opaque file references scoped to workspace/session, package identity, operation, expiration and revocation. Permission checks, bounded reads/writes, symlink/path traversal defense and egress restrictions remain on the shared execution seam. Edit must have a **real save/commit acknowledgement**; transient dirty/only-open state does not prove persistence. Preserve source formatting or refuse unsupported editing; never silently rewrite Office bytes through lossy plain-text/CSV fallback.

A package can **claim** `edit` in signed metadata but must pass compatibility/admission, runtime readiness and edit/save contract tests to appear as an enabled editor. If the handler fails at open, inform the person and safely offer alternatives/Quick View. Multiple handlers may match one extension. Double-click follows the **user association** only. The Edit button uses the **last-used eligible editor**, otherwise the chooser. Category ranking, `rank` hints and Store promotion never override either. Agent calls require a capability with agent exposure plus C4 user/broker consent, even if the human may open the app.

### Staged delivery and acceptance (not a parallel release plan)

Execute under [MVP master plan](../execution/mvp-plan.md), with implementation evidence recorded in [current architecture](../architecture/current.md):

The task breakdown (spikes MS-1…MS-5, tasks M0.1…M4.1, owners, allowlists and acceptance) is in [Package manifest standard §15](package-manifest-standard.md). The stages below map onto it:

1. **Contract:** manifest schema v2, registries, safe reader, signature over the raw manifest and per-entry catalog isolation (M0.1–M0.6).
2. **Registry:** derive installed/enabled/compatible handler candidates; keep disabled/uninstalled/revoked absent; test two editors for one extension and deterministic selection without privilege escalation (M3.1).
3. **UX:** Home Explorer double-click → Core Quick View by default; `Edit [icon] | [chevron]`, last-used editor, "Always open with" toggle, per-extension associations, Back and external handoff. Test persistence and no automatic reassignment on install.
4. **Package file session:** file-reference grants, trusted opening surface, save acknowledgements, failure/timeout/conflict/revoke/cancel behavior and audit. Keep Office implementation physically outside Core.
5. **Tomny Editor:** wire existing Document Studio package to the public handler; keep package ID until migration is reviewed, prove Word/Excel/slide editing and formatting-preserving save with a real test corpus. No forced Core Office engine.

**Acceptance invariants:** without any optional package, Explorer/Quick View still work; one or many editor packages behave predictably; the app cannot register an unimplemented/unauthorized edit entrypoint; installing a package does not mutate default associations; disabling/uninstalling removes its effective handlers; no path/secret leakage, background auto-edit, unintended file conversion, or silent data loss.

---

## Source extraction evidence (2026-09-06)

**CURRENT, dirty development snapshot:** IDE, Design and Document Studio implementation now lives under `packages/package-apps/ide/src`, `packages/package-apps/design/src` and `packages/package-apps/document-studio/src`. Build entries, main/renderer aliases and tests point to these roots. Optional collaboration services, renderer helpers and mount support live under `packages/package-apps/shared`; the provider-neutral embedding type is a Core contract. IDE no longer imports Document Studio implementation. The newly built development artifacts have disjoint app source closures.

**CURRENT, local integration:** `tests/unit/package-manager/firstPartyAppArtifacts.test.ts` builds all three apps with a temporary development signing identity and proves absence, verified installation, asset access, manager restart, disable/enable and uninstall against an empty temporary data root. This does not prove interactive UI use, native IDE runtime activation, or AI access. The emitted production base graphs are checked against both legacy and relocated optional roots by `optionalOwnership.test.ts`.

**CURRENT (2026-10-15), Browser/IDE development lifecycle:** `tests/integration/package-manager/browserIdePackageLifecycle.test.ts` rebuilds the separate Browser and IDE entrypoints with a development-only Ed25519 identity, verifies their manifests accept host version `0.0.0`, and proves clean-root verified install, asset access, restart, disable/enable, uninstall and asset absence. This is genuine package-manager disk lifecycle evidence, not desktop native teardown, UI runtime activation, or a production-signed release. The desktop `electron-vite` production build succeeds with the new package gates. An unpacked Windows `out/win-unpacked/Tomny.exe` with a real `app.asar` also emitted an authenticated Main readiness receipt after launching a fresh-profile renderer; the initial verifier command printed PASSED but timed out while retaining an Electron child handle, so termination was hardened. This does not constitute a signed installer or signed Store release.

**CURRENT, signed-artifact compatibility:** An enabled app package with a verified installed manifest may project a missing Apps Library contribution only from its own declared `sandboxed-web` module. Explicit app contributions remain authoritative, and UI or `trusted-react` modules receive no fallback. This keeps the historical signed Calculator artifact on the same identity, trust, review, and runtime-validation seam rather than trusting renderer or catalog metadata.

**CURRENT, legacy root cleanup:** The disconnected `music-daw/` prototype and `musicdaw/` standalone app have been removed. Their active shared engine successor is `packages/music-core`; this only removes duplicate source roots. Music remains **PARTIAL** until its UI and process services are shipped exclusively as an installable package rather than through the base desktop artifact.

### Priority extraction inventory

These domains are **PARTIAL**: their renderer bundles build under package roots, but no signed production catalog artifact or clean-machine lifecycle proof exists.

Browser is CURRENT as a default, always-on base surface. Its renderer remains under packages/package-apps/browser/src/renderer/browser while the Main runtime, bridge, and MCP host live under packages/desktop/src/process/browser. Electron bootstrap starts it directly; Browser is absent from Store and has no install, disable, or uninstall lifecycle.

- **Company** — **PARTIAL**: its renderer is under packages/package-apps/company/src/renderer/company, builds as com.tomni.company, and Core routes only to /apps/com.tomni.company/company. Main still registers company.\*, and Hub automation/agent paths consume it.

- **Knowledge** — **PARTIAL**: its renderer is under packages/package-apps/knowledge/src/renderer/knowledge, builds as com.tomni.knowledge, and Core routes only to /apps/com.tomni.knowledge/knowledge. Main still registers the knowledge bridge/MCP and other base services consume the realtime store.
- **Pet** — **PARTIAL**: its controls renderer is under packages/package-apps/pet/src/renderer/PetPage.tsx, builds as com.tomni.pet, and Settings routes only to /apps/com.tomni.pet/pet. The Main lifecycle admits its native window manager only while that exact package is installed and enabled; disabling, uninstalling, or bridge disposal destroys all Pet windows and handlers. `systemSettings` now calls the fixed host and fails closed while Pet is inactive. The native Pet implementation and overlay assets still remain in the desktop artifact. **2026-12-04 (working tree, PARTIAL):** replace the mascot with Fishing Retreat, a local desktop game with 4 islands, 20 fish, 5 rod levels, local device progression, a normal/pinned window, and native agent completion/permission notices that open the original chat without authorizing tools. No network or AI calls for gameplay. Packaged Windows and signed Store publication remain unverified. **TARGET:** [Fishing Pet gameplay and balance](../product/tomny-fishing-pet.md) owns the approved direction for auto/manual fishing, six islands, shop, cosmetics, bounded time-based progression and resource budgets, plus opt-in server-authoritative seasonal ranking and time/quota-limited fish (offline play remains independent); the offline trial now implements the six-island gameplay in fishingIdle.ts and petRenderer.ts with 51 passing targeted Pet/System Insight/lifecycle/routes tests, including DOM and passive resource-pressure integration; Windows UI/performance proof, signed publication and server ranking/limited fish remain unverified or TARGET.
- **IDE and Terminal** — **CURRENT**: IDE is a default, always-on base surface, absent from Store and unavailable for disable or uninstall. Terminal is an IDE-integrated dock capability; Electron bootstrap starts its Main runtime and stops schedules and child processes at shutdown. There is no standalone Terminal app, Store artifact, or route.
- **Testing** — **CURRENT**: Testing has no standalone app, route, renderer page, or MCP host. Shared Quick Test engines remain available to Browser and IDE capabilities.
  Each needs its own package artifact, contribution identity, package-owned route, capability contract, install/disable/uninstall lifecycle proof, and an emitted-base graph absence check. Moving files or redirecting a route alone is insufficient.

**PARTIAL:** Current production-signed Design and Document artifacts and catalog manifests now match the extracted source closure at this snapshot. This is still not a release candidate: other optional domains and legacy consumers remain in desktop source, shared host imports and locales have not all become a separately published package SDK, and a real clean-machine desktop/UI and AI lifecycle remains required; installation tests do not satisfy it.

## Current blockers

**PARTIAL:** Legacy optional bridge consumers remain in source outside the emitted base closure. The fresh base graph excludes the extracted apps; full runtime absence still needs the clean-machine desktop harness.

**PARTIAL:** Other optional renderer implementations remain in desktop source. The three extracted app roots are now audited explicitly in emitted base graphs; hidden routes alone remain insufficient evidence.

**BLOCKED:** Some package entrypoints reference source still compiled with the base, so a separate package artifact can remain coupled to base output.

**PARTIAL (C5A0):** VIU canvas, client, presentation runtime, authoring, and asset renderer sources are owned by packages/package-apps/design/src/renderer/viu. IdeWorkspace and Team preview no longer render or import VIU; an IDE package forwards only the existing Design package callback, which cannot install Design or carry a Team snapshot. The committed Store artifact must be rebuilt to prove the new closure. The renderer now calls only the fixed preloaded `designViu.*` ABI, never an `ide.viu.*` provider. Legacy display contracts now live in `packages/desktop/src/common/viu/legacyDisplay.ts`; they are JSON-safe and exclude Main-only filesystem provenance. `packages/package-apps/design/src/process/viu/types.ts` explicitly adapts that contract for legacy Main internals. `registerViuBridge` has no current bootstrap caller, and base IDE MCP registers no `viu_*` tool.

**PARTIAL (C5 fixed Design lifecycle):** manifest schema v1 permits only the inert, signed `design-viu-v1` Main contribution for `com.tomni.design-studio`, and the Design build definition emits its exact `{ schemaVersion, id }` declaration before the existing canonical manifest-signing flow. Paths, argv, environment, code, module names, and generic loaders are not expressible. A Main-only manager re-reads the verified installed listing and admits only an enabled, nonrevoked, reviewed, signed-first-party Design artifact whose exact installed manifest declares `design-viu-v1`; identity, artifact integrity, review, denial, and cancellation evidence remain Main-owned. Disable, revocation, uninstall, state mismatch, and bridge disposal cancel the active service. The fixed V1 ABI has ten named `designViu.*` operations only; it derives the trusted top-level sender, online account and current Design contribution in Main, hashes the renderer workspace key into an account/sender-scoped session key, validates renderer transactions against the exact bounded command schema, and rechecks cancellation before returning. It never returns a loopback URL, port, token, generic MCP method, package ID or account identity. `inspect`, `preview`, `commit`, `validate`, and secret-free asset listing are currently admitted; raw path, browser-network, persistence, image and asset-grant requests remain explicit `DESIGN_VIU_OPERATION_DENIED` until a user-granted handle and relevant egress/persistence authority exist. The separate fixed loopback `tomni-design-viu` MCP host exists only while the service is admitted; it is not a renderer transport or global catalog entry. The checked-in Design artifact and catalog manifest predate this definition and are deliberately not hand-edited: they cannot prove the new declaration until the approved production pipeline rebuilds the artifact and publishes the matching Store-root-signed catalog entry atomically.

**PARTIAL:** Version 1 exposes the narrow `host.runtime.info` syscall through a main-process lease, invocation receipt, and cancellation path. A tiny sandboxed pilot can be built as a signed `.tomny` artifact and has a developer-signed install, update, restart, disable, enable, rollback, and uninstall test. Broader native capabilities and production release signing remain incomplete.

**CURRENT (package workspace route):** Store is limited to discovery, installation, update, permission, and package-management views. An enabled package Surface opens through the Hub-owned `#/apps/:packageId/:moduleId` workspace, which retains the Hub navigation and header but gives the package the full content area. The legacy `#/store/app/...` path only resolves compatibility and redirects; it no longer renders a package inside the Store view.

**CURRENT (remote development delivery):** Development installs use the signed remote artifact URL from the verified Store catalog, then verify and extract it into the Electron `userData/tomny-packages` root. `TOMNI_STORE_LOCAL_ARTIFACTS=1` admits only local Company, Knowledge, and Pet fixtures from `store-artifacts/first-party-package-metadata.dev.json`; non-admitted metadata is ignored before manifest parsing. The development key is accepted for the protected `com.tomni` namespace only inside that opt-in, unpackaged local process; it is never a production key or cloud-delivery trust anchor. Browser and IDE are excluded because they are default base surfaces. The fixture lifecycle has fresh-profile integration proof for all three admitted default packages: build, signed-manifest admission, install, asset read, manager restart/reconcile, disable, enable, uninstall, and package-root cleanup pass in tests/unit/package-manager/firstPartyAppArtifacts.test.ts. Current production Design/Document artifacts are signed and catalog-bound; external catalog publication and clean-machine packaged release remain required.

**BLOCKED:** trusted-react loads code into a privileged renderer context. It cannot be the default for community code.

**PARTIAL:** Windows sandbox admission and lifecycle components exist, but cross-platform isolated execution and release proof are incomplete.

## Package identity and trust

Every installed package has:

- globally stable package and publisher identifiers;
- semantic version and minimum/maximum host ABI range;
- content digest and artifact size;
- signature algorithm, signing key, and trust chain;
- catalog source and retrieval time;
- declared runtime and entrypoints;
- dependencies with version ranges;
- requested capabilities and activation triggers;
- data-retention and uninstall declarations;
- update, rollback, and revocation metadata.

The installed identity is bound to every contribution, capability request, process, storage namespace, audit event, and receipt.

Trust classes:

- **base** - reviewed platform code shipped in the main artifact;
- **signed first-party package** - independent artifact, eligible for narrowly approved privileged runtime;
- **signed Store package** - isolated runtime with mediated syscalls;
- **local developer package** - explicit developer mode, visible warning, isolated by default;
- **revoked or invalid** - cannot activate; active leases are cancelled and the package is quarantined.

A signature proves artifact origin, not safe behavior. Capability and sandbox policy still apply.

`signed first-party package` is additionally bound to the exact key pinned for the protected `com.tomni.*` namespace in the main process. A valid generic Store signature, catalog label, or modified durable rollback record can at most be treated as `signed-store`; it never grants first-party trust or activates a protected namespace. Every retained rollback manifest is re-verified against its own artifact digest and this pinned keyring before activation.

## Target Package ABI

The ABI has two planes.

The list below is the complete target surface. MVP implements only the syscalls required by the signed pilot, extracted IDE, remote descriptor, package-call, semantic-theme, and Super Package fixtures, but every operation those fixtures use must cross the versioned broker. An unimplemented syscall fails closed; no fixture can bypass the ABI to preserve scope.

### Declarative contribution plane

A manifest can contribute:

- application route and navigation metadata;
- commands and settings schemas;
- agents, skills, workflows, prompts, and tool descriptions;
- provider or model adapter descriptors;
- MCP servers and tools;
- file viewers, editors, importers, exporters, or preview handlers;
- background jobs and activation triggers;
- remote zero-install capability descriptors;
- semantic theme tokens and compatible UI component descriptors;
- translations, icons, themes, and package-owned assets.

Contributions are data until activated. The base renderer resolves them through a registry and never imports a package page statically. The concrete, versioned form of this list is the `provides` kind registry of [Package manifest standard](package-manifest-standard.md) §5.3; a contribution type not in that registry cannot be declared.

### Capability syscall plane

A running package communicates with the main process through versioned requests for:

- namespaced storage;
- workspace file read, write, watch, and transaction;
- network fetch to declared origins;
- secret-handle use at declared destinations;
- subprocess or isolated worker execution;
- AI target invocation through the Run Kernel;
- another installed or remote package capability through brokered caller/callee identity and narrowed grants;
- MCP registration and calls;
- notifications, clipboard, dialog, and external-open;
- route, preview, and artifact interaction;
- resource lease, progress, cancellation, and evidence.

Every syscall includes package identity, run identity when applicable, capability grant, schema version, timeout, cancellation token, and resource budget. The broker validates scope and returns stable errors.

No package receives a generic main IPC bridge, unrestricted Node.js, arbitrary Electron APIs, or the ability to import core process modules.

## Runtime classes

### Sandboxed web

Default for community UI. It runs without Node.js integration, uses an isolated origin, strict content security policy, bounded storage, and a capability-message bridge. Navigation, popup, download, clipboard, camera, microphone, and network behavior are denied unless declared and approved.

**CURRENT (sidebar Active):** a sandboxed package that keeps several live sessions (tabs, documents, chats) can list them under the sidebar Active section with the `sessions.report` capability and the `sidebar.sessions` permission. See [sidebar-sessions-sdk.md](sidebar-sessions-sdk.md); `examples/sample-notes-package` is a working sample. Bad or missing reports are ignored without any error shown to the user.

**PARTIAL (first-party local model invoke):** a sandboxed first-party package (`com.tomni.ai-challenge`) can request single-turn local decision candidates through the `model.invoke` capability (`ai-challenge.turn.v1` contract) with the `model.invoke` permission. Invocations are strictly mediated through `PackageAppHost` capability messaging, verified by Main (`registerTrustedPackageModelInvokeIpcBridge`), and executed against loopback OpenAI HTTP endpoints (`127.0.0.1`, `localhost`, `[::1]`) via `createLocalModelInvocationBroker`. It enforces a 1,500ms hard ceiling, one-in-flight per runtime, and cancellation on unmount/lifecycle close, falling back to client-side deterministic script bots. This package capability is strictly first-party and loopback-only; it does NOT replace or modify the development-only C4 Surface AI transport.

### Isolated worker or native helper

Used for CLIs, local models, compilers, or high-performance tools. It runs in a supervised process or platform sandbox with a verified executable, environment allowlist, filesystem roots, network origins, resource leases, output limits, process-tree cleanup, and revocation.

### Trusted React

Reserved for signed first-party packages whose risk has been reviewed. It is an exception, clearly displayed in package trust metadata, and must migrate toward isolation as the package SDK becomes capable.

## Install transaction

For a paid package, the Store commerce owner first issues an opaque AcquisitionGrant bound to the account, product offer, package identity, entitlement, and expiry or offline policy. Package Supervisor validates that grant before acquisition or paid activation, then still applies every technical step below. The grant is not a signature, trust class, CapabilityGrant, or permission approval. A free package has no paid-entitlement requirement but still requires reviewable installation consent and the same technical policy.

1. Resolve catalog and dependency graph without executing package code.
2. Validate HTTPS or approved local source, redirects, DNS, size, and rate limits.
3. Download into a bounded staging area.
4. Verify digest, signature, publisher, schema, engine range, archive entries, and decompressed size.
5. Evaluate revocation, trust class, permissions, runtimes, and conflicts.
6. Extract without path traversal or symlink escape.
7. Validate every entrypoint and contribution.
8. Present capability and data behavior to the user.
9. Commit package files and state atomically.
10. Activate in an isolated runtime, run health checks, and publish registry revision.
11. On any failure, terminate processes, revoke leases, restore the previous version, and record safe diagnostics.

Catalog expiry or offline state never turns an unverified artifact into trusted content.

## Update, disable, revoke, and uninstall

Updates stage beside the active version and switch only after verification and health checks. Rollback retains the last known-good version within a declared storage budget, but restores its historical signed identity only after re-verifying the exact retained manifest, digest, and pinned trust key.

Disable removes contributions and cancels package-owned background work without deleting user data. Revocation additionally blocks activation and quarantines unsafe artifacts.

Uninstall:

- removes registry contributions and routes;
- cancels processes, tasks, capabilities, and resource leases;
- deletes package code and caches;
- applies the declared data-retention choice;
- removes package secrets or transfers only those explicitly owned by the user;
- verifies no orphan bridge, menu, translation, worker, or scheduled job remains.

## Independent application model

Minimum package identities are independent:

- com.tomni.browser;
- independent document, spreadsheet, slide, PDF, email, and other Office-like packages;
- independent Studio-related applications;
- Music, MakeVideo, Terminal, Testing, Monitor, media, design, and other optional domains.

The generated ownership registry, not this illustrative list, is authoritative as new optional domains are added.

### Default packages

**TARGET (product decision 2026-09-07):** Company, Knowledge, and Pet are
default Package Apps. Default means the Store/bootstrap policy may provision
them for a new profile; it never makes their implementation part of Core. A
user can disable or uninstall each one through the same Store lifecycle as any
other Package App. Core must continue without its route, contribution, bridge,
background work, or data owner after disable/uninstall.

**CURRENT (product decision 2026-09-08):** Browser and IDE are default, always-on base surfaces; they are not Store products and cannot be disabled or uninstalled. Terminal is an IDE capability, not an app. News/Realtime and Testing have no standalone surface. Settings owns Hub OS/Core settings only. Company, Knowledge, and Pet remain Store-managed default packages whose legacy links resolve to Store state.

Studio may group these packages in the Store and preserve old deep links through a compatibility resolver. Installing one package must not install or activate the others unless the user approves an explicit dependency.

## Capability discovery, activation, and interoperability

The capability resolver, not the language model, owns the deterministic search across:

1. capabilities already present in the trusted base;
2. installed and enabled local package contributions;
3. signed remote capabilities that need no local executable;
4. compatible Store entries that can be installed with consent.

Each candidate declares package and publisher identity, version, signature and trust state, capability schema, permissions, secret and egress needs, data location, ordinary Store offer or managed-usage price facts when applicable, latency or service level, health, compatibility, and whether it supports UI, local execution, and offline use. Commercial metadata remains separate from technical trust. A result is explicitly `ready-local`, `ready-remote`, `installable`, or `unavailable`; absence is not guessed from model knowledge.

CURRENT: the shared resolver evaluates candidate identity, capability match, trust, compatibility, health, data location, UI, and offline constraints deterministically; it orders the four states as local-ready, remote-ready, installable, then unavailable. It selects only a ready candidate. An installable candidate can produce review metadata only, including the candidate and explicit consent requirements; this pure contract does not install, activate, purchase, mint a grant, or spend Credit.

PARTIAL: the remote-capability catalog validates signed, expiring, credential-free HTTPS descriptors and invokes them only through a caller-owned transport. It can construct a cloud Hub target whose bounded composition crosses Run Kernel, Trust preflight and final egress, cancellation, evidence, and a terminal receipt without artifact download, package-manager, installation, purchase, or grant operation. The target remains unregistered as a production resolver/IPC source, so remote execution is not release-proven.

The Orchestrator can select only a ready candidate that survives TrustBroker, budget, health, and policy filtering. An installable candidate becomes an activation proposal showing why it is needed, what will download, permissions, price, data boundary, alternatives, and uninstall effect. Neither the Orchestrator nor a package can auto-install a dependency, purchase a Store product, mint any grant, or spend Credit.

A package consumes another package through the contribution registry and capability broker, never through a direct implementation import. Each call binds caller and callee identity, Run lineage, purpose, data classification, narrowed grant, resource budget and Credit budget only when managed usage applies, timeout, cancellation, and evidence. PARTIAL: a main-process-only broker seam proves both endpoint leases, exact identity, a `package.call:<callee>:<capability>` child grant, child Run receipt/evidence, cancellation, and lease release. It awaits ABI/IPC registration and therefore is not yet callable by a production package.

A remote capability can be discovered and invoked without downloading executable code to the desktop. Local installation is required only for UI interaction, local execution, or offline use, and always requires explicit consent. A compatible theme package changes semantic tokens rather than acquiring another package's renderer privilege.

A Super Package is a signed, versioned workflow product that can declare package and capability dependencies, local, remote, AI, or cloud steps, user-input checkpoints, deterministic backend steps, budgets, retry, rollback, recovery, prior failure lessons, acceptance tests, and receipt schema. It replays the verified graph without asking a model to rediscover every deterministic step. It uses the same Run, TrustBroker, package, and billing boundaries when a selected step is billable; it is not an execution or accounting bypass. PARTIAL: an integration fixture composes these seams to prove a paid grant, Trust-gated cloud step, checkpointed failure lesson, and deterministic no-reinvoke replay. The legacy workflow engine is not yet the governed production Super Package runner.

## Extraction procedure

For each optional application:

1. inventory every route, component, service, bridge, preload method, process module, worker, asset, translation namespace, dependency, test, and persisted record;
2. define the core contract and capability syscalls it truly needs;
3. move the implementation and package-owned assets to package source;
4. replace base imports with registry lookups and lazy package activation;
5. make bridge registration conditional on an installed, trusted contribution;
6. split translations and dependencies into the package artifact;
7. build base and package independently;
8. verify install, update, disable, uninstall, rollback, and legacy-link behavior;
9. remove compatibility source after migration evidence passes.

Browser and IDE remain default base surfaces. Each optional owner follows the extraction sequence above; Browser lifecycle extraction is not planned because it is base-owned, while Office and Studio-related surfaces are extracted independently, not as one bundle.

## Base-absence proof

The build generates an ownership registry from package manifests, source ownership, route/bridge declarations, translation namespaces, assets, dependencies, workers, binaries, and persisted-data owners. Every owner marked optional becomes a denylist entry for the base graph and artifact.

A package is extracted only when a clean base artifact proves:

- zero core-to-optional implementation imports in both main and renderer graphs;
- no optional entrypoint, chunk, asset, translation, worker, source map, native binary, or database schema in ASAR or resources;
- no eager optional implementation or package-owned bridge import during base bootstrap;
- base webviewTag is false;
- no Browser route, WebContentsView host, service, bridge, asset, translation, worker, or database exists or starts before Browser install;
- no optional route, process, scheduled job, or database appears before its package is installed;
- installation adds the contribution without rebuilding base;
- uninstall and restart leave no orphan;
- ordinary Hub conversation, context recovery, settings, Store, and update remain functional.

The generated registry is evidence input. Graph, artifact, clean-profile, install, and uninstall checks together form proof.

## MVP acceptance gates

- Every operation used by the signed pilot, extracted IDE, remote, package-call, semantic-theme, and Super Package fixtures is mediated by the versioned ABI; unimplemented file, network, secret, process, AI, resource, cancellation, or evidence syscalls fail closed.
- A tiny signed pilot proves the ABI before large application extraction.
- Community packages cannot run through trusted-react.
- Package calls acquire main-process TrustBroker capability and ResourceCoordinator leases.
- The same query returns stable `ready-local`, `ready-remote`, `installable`, or `unavailable` states with recorded inclusion and exclusion reasons.
- One signed remote capability runs without a local executable; requesting UI, local execution, or offline use produces a consented installation proposal instead of silent installation.
- One package-to-package call proves caller and callee identity, narrowed grant, Run lineage, applicable budget, cancellation, stable error, and evidence without a direct implementation import.
- One private workflow or Super Package replays a verified graph with deterministic backend steps, checkpoints, and prior failure lessons without bypassing Run, Trust, package, or applicable billing policy.
- Paid activation requires an authoritative opaque AcquisitionGrant and the identical signature, compatibility, permission, isolation, update, revocation, and uninstall gates used by free packages; the renderer cannot forge the grant.
- Generated ownership denylist reports zero optional implementation in base, including IDE, Browser, Office, Studio, Music, MakeVideo, Terminal, Testing, Monitor, media/design, and future optional owners.
- Main bootstrap does not eagerly import optional implementation or package-owned bridges.
- Base webviewTag is false and no Browser host, route, service, or database exists before install.
- IDE passes independent signed install, use, update, disable, rollback, revoke, and uninstall on a clean machine. Browser and every remaining optional owner are absent and inactive in the MVP base; their complete package lifecycles are P1, Browser first. Legacy optional source may remain outside base ownership and build graphs with zero base imports until its P1 migration.
- Normal conversation and context restart work with all optional packages absent.
- Package rollback restores a prior signed package, never its implementation to base.
- Install failure and revoked update restore prior state without orphan code or grants.
- Uninstall removes routes, processes, leases, scheduled work, owned secrets, and undeclared data.

## Rollback and kill behavior

Catalog, free installation, paid activation, remote capability, and package contribution switches roll back independently. Rollback preserves readable signed installation state, valid entitlements, user-declared retained data, and receipts; it disables the affected contribution or resolver source and never restores optional implementation to the base, generic IPC access, unsigned content, or a revoked artifact.

An unsigned or rolled-back catalog, forged AcquisitionGrant, payment-derived trust, community trusted-react execution, silent install, direct core/package implementation import, confused-deputy package call, remote executable downloaded without consent, lifecycle residue, or optional artifact in the base keeps the affected gate red. Revoke or uninstall must terminate routes, processes, capabilities, resource leases, scheduled work, owned secrets, and undeclared data before the package can be considered inactive.
