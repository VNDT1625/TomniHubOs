# Mô hình tiện ích mở rộng (extension)

**Trạng thái:** `PROPOSAL` (hướng đã chốt với người dùng ngày 2026-10-09, chưa cài đặt)  
**Chủ đề:** Plugin, hook và extension không phải các loại gói riêng. Mỗi thứ là một chức năng của app trong Hub; repo của nó khi được thêm vào sẽ mở rộng chức năng đó. Tomny cung cấp ba phần: kho tiện ích (tab ở sidebar), bridge (cầu nối) và điểm kết nối của từng app gói.  
**Tài liệu liên quan:** [Package shell layout](package-shell-layout.md), [Package taxonomy](package-taxonomy.md)

**Quyết định 2026-10-09 thay thế một phần tài liệu này:** extension chạy trong một hồ sơ duyệt web chung `persist:tomny-browser` (không phải mỗi extension một phân vùng); phần bù API Chrome do Tomny tự viết (không dùng thư viện GPL); thêm userscript; nguồn cài và giao diện chi tiết. Xem mục 12 và 14 của [repotopackage-design.md](repotopackage-design.md); chỗ nào khác nhau thì tài liệu đó thắng.

---

## 0. Quyết định đa chuẩn và Store (2026-12-04)

CURRENT/PARTIAL: một Package System duy nhất, không chuyển đổi bắt buộc Extension gốc thành Tomny-native. Surface đăng ký adapter Main tin cậy và khai báo `formats`, `apiVersion`. Engine đối chiếu `targetHost`, `format`, `hostApiVersion`; không dùng nhãn hiển thị trên header để cấp quyền thực thi.

- Chrome: giữ manifest và source gốc, Browser xử lý Chrome MV3 và MV2 không có background theo kiểm tra hiện hành. Userscript và API thiếu vẫn có giới hạn; Chrome Web Store phụ thuộc nguồn tải được phép. Repo cần build được ghi open item, không tự chạy code build.
- VS Code: detector nhận package.json có engines.vscode, giữ `vscode-extension` và target IDE; thiếu output được ghi needs-build. IDE Monaco hiện chưa có VS Code Extension Host, nên gói chưa chạy được. VSIX import/Open VSX và host thực tế là TARGET, không quảng cáo đã hỗ trợ.
- Tomny native: `surface-extension-v1`, bắt buộc target cụ thể và API version 1, chỉ adapter đã đăng ký mới chạy. Chat Card, Chat Detail và Hub có thể là host độc lập; SDK và Chat Navigator thực tế vẫn TARGET.
- Store: phân loại App/Plugin/Skill/Hook/Connector/Extension/Character/Harness/Other, tìm kiếm, lọc target và format, tách Discover và Manage installed. RepoToPackage sinh tag `ext:<target>:<format>` từ connection; tag chỉ để khám phá, không phải chứng nhận chạy được. Installed manager đọc target, format, needsBuild từ adapter qua Main, giữ nguyên approval flow. Catalog cũ thiếu tag có thể cần tái lập metadata hoặc dùng Manage installed.
- Không tạo registry thứ hai, không sửa source extension ngoài quy trình package hiện có, không cấp thêm quyền dựa vào tag hoặc tên Surface.

Bằng chứng: 128/128 test hồi quy (13 tệp) đạt trước detector VS Code; đợt mở rộng đạt 356/358, một expectation danh sách detector cũ đã sửa và chạy lại 59/59 test trọng tâm, một test đóng gói lớn bị chặn bởi ổ đĩa còn 1.11 GB (cần 1.37 GB). i18n 9 ngôn ngữ đã đồng bộ kiểu key. Chưa có bằng chứng EXE sạch, VS Code Host thật, Chat Navigator thật hoặc Chrome extension bên thứ ba chạy end-to-end. Các phần cũ bên dưới là lịch sử nếu mâu thuẫn với quyết định mới.

### Chrome compatibility checkpoint (2026-12-04)

- Accepts the signed package's `source` root as well as nested roots, while rejecting realpaths outside the package and mismatched manifest versions.
- Storage sync changes are emitted after successful persistence, scoped to the owning extension; approved popup frames receive known shim events, with navigation and grant revocation checks. Chromium getter-only event properties are handled through a configurable descriptor or the stable event object's listener methods. Truly immutable APIs remain unsupported.
- Validation: 719/719 unit tests across 58 files, plus 1/1 opt-in live Electron 37.10.3 smoke (`TOMNY_LIVE_CHROME_SMOKE=1`, `tests/integration/browserExtensions/liveChromeCompatibility.test.ts`). The unchanged Tab Notes fixture loaded in a temporary isolated profile, not the default session, round-tripped storage.sync, received onChanged in a real popup and unloaded. The original manifest stayed unchanged. No external site or user browsing data was used. This is not a certification of the Chrome Web Store catalog: real third-party extensions, unsupported permissions and clean-machine EXE remain unverified.

### Live Chrome Web Store checkpoint (2026-12-04)

- `tests/integration/browserExtensions/webStoreLiveCompatibility.test.ts` is opt-in (`TOMNY_LIVE_WEBSTORE_SMOKE=1`). It uses the production Web Store download/CRX3 identity and signature verification/safe extraction pipeline, stops at the package-build boundary and launches the verified original source using the actual ExtensionHostManager and Electron 37.10.3. It does not claim signed package install or release certification. Test data and profile are disposable; a local HTTP proxy rejects external traffic and CONNECT, and the test never modifies the user's profile.
- Live checks: uBlock Origin Lite (original store ID) popup loads, six default DNR rulesets enabled, `doubleclick.net` fixture script blocked; Dark Reader (original store ID) popup loads and the fixture background changes from RGB(255,255,255) to RGB(24,26,27), dynamic mode. Both unload and baseline behavior returns. Together with the original Tab Notes live test, 3/3 passed. Chrome's `webRequest.onBeforeRequest` handler used in an earlier smoke interfered with DNR, so the test now isolates traffic using a local rejecting proxy, without removing any production permission/download protections. The profile bootstrap itself uses permission and download handlers, not this test network hook. Unknown Chrome APIs and other extension versions remain unverified.
- Clean-machine release is blocked: no Tomny.exe was located under out; the release harness requires a signed candidate and explicit plan/receipt/profile-root. Full TypeScript has errors in other modules. Do not equate live host tests with production release certification.

### Signed install and update checkpoint (2026-12-04)

- The Web Store smoke now uses the real RepoToPackage signer, local key registry, Package Manager and local artifact install, then the connection approval registry and Electron Host in a disposable profile. Both uBlock Origin Lite and Dark Reader completed the signed install, invalid-approval rejection, approved load, page behavior, disable and uninstall (3/3 live including Tab Notes). Previous build-boundary-only evidence above is historical. This does not exercise the actual renderer/native confirmation dialog or release EXE.
- Verified CRX identity determines `com.community.chrome.<extension-id>`; folder/ZIP sources use a path-derived local identity. Chrome four-part version is mapped to monotonic SemVer (`major.minor.(patch*65536+build)`); original version is preserved in Chrome manifest. Manifest normalization precedes signing; verification remains mandatory. Old generic IDs are not automatically migrated. Reimport must use the same verified identity; no periodic Store update polling is implemented.
- Source-only packaging preserves discovery tags. Installed Extension manager exposes static missing APIs and distinguishes unchecked, partial compatibility, unsupported, load error and loaded (not full functional certification). Nine locales have labels. Signed CRX update integration uses two publishers and a simulated loader; same-name packages coexist, changing code requires fresh approval, storage is retained, other extension is unaffected. Full Chrome Web Store catalog, more third-party apps, GUI acceptance and clean-machine EXE still require evidence.

### Chrome matrix and visible capture checkpoint (2026-12-04)

- Real Web Store signed install, approval, popup and uninstall passed for ColorZilla and GoFullPage; their color-picker/full-page capture behavior is still unverified. Wappalyzer is refused by the existing 5,000-entry archive cap even with the normal 100 MB download ceiling. No production limits were weakened. uBlock Origin Lite and Dark Reader retain their earlier functional evidence.
- Added `tabs.captureVisibleTab` with explicit effective `<all_urls>` permission, current visible HTTP(S) Browser tab only, two calls/second shared limit, bounded image size, grant identity and tab checks before returning pixels, and navigation invalidation in the Browser adapter. `activeTab` temporary authorization remains unsupported; metadata-only `tabs` permission never permits capture. Live Electron fixture returns PNG via the shim and a real capturePage test port; production Browser adapter is not yet proven end-to-end. Fixture update 1.2.0 -> 1.2.1 preserves ID, storage.local and storage.sync. Targeted regression: 730/730 across 60 files; opt-in live fixture 1/1. No clean-machine EXE or full catalog certification.

### Chrome extension acceptance without release build (2026-12-04)

- Production connection bootstrap now passes verified source package ID, name and version into RepoToPackage. Built Chrome assets under build/dist/out are preserved after normal path, size and secret screening; mandatory runtime files are checked before signing an imported Chrome distribution. No secret scanning or archive ceiling was disabled.
- Trusted header invokes the real extension action via Main-only IPC. Default popup comes from manifest (or extension action override), opens in a sandboxed Browser-profile native window restricted to its own extension navigation. An action without popup sends action.onClicked. ActiveTab grants are memory-only, bound to the active HTTP(S) tab, exact URL, grant identity and five-minute expiry; revoked on navigation, removal, reload, reattach and site policy change. They allow shim tab visibility and visible-tab capture, not blanket native scripting, cookies, or browser-profile access. No agent-facing grant API. Isolated Electron smoke proves deny-before-action, PNG-after-action and deny-after-navigation, plus storage and update. Actual full application GUI remains unverified.
- Store checks the installed local-built extension's verified public-key identity and original Chrome version against the allowlisted Web Store endpoint. Read-only checks run sequentially for up to 20 visible rows on opening management; Main coalesces by ID/version, caches for one hour (max 256), limits concurrent requests to three and times out at 15 seconds. Explicit Update reuses existing signed import and approval; no periodic background polling or silent installation. GitHub source checks remain unchanged.
- Live Web Store matrix: 8/10 load/install/uninstall checks passed. uBlock Origin Lite and Dark Reader have local page-function evidence; ColorZilla, GoFullPage, JSON Lite, React Developer Tools and Google Translate have lifecycle evidence only; SingleFile also dispatches its toolbar action. Wappalyzer is refused by the 5,000-entry cap; SponsorBlock is refused before install because a mandatory JS file is screened as secret-content. These limits are intentional, not a claim of universal Chrome compatibility. Full primary-function tests for ColorZilla/GoFullPage, native scripting semantics, and GUI/clean-machine release evidence remain PARTIAL. No EXE build was requested or performed.

### Chrome API compatibility expansion (2026-12-04)

- Added memory-only `storage.session` (10 MiB per extension, 64 MiB shared cap, JSON and key validation, lifecycle reset and queued-write rejection). The global `storage.onChanged` listener combines native local changes with the shim sync/session events; neither session nor sync crosses device/account boundaries. Trusted extension frame/worker contexts only; untrusted content-script access-level changes are not implemented.
- Added `tabs.reload` with Browser-profile tab lookup, permission check, URL recheck and optional cache bypass. `contextMenus.create` returns a string ID synchronously; parent/child and subsequent changes are serialized per realm. `onclick` inline callbacks and non-web menu contexts remain unsupported.
- The capture API accepts a null/omitted window ID as current window, without changing permission or rate limits. Real ColorZilla calls `[null,{format:'png',quality:100}]` now succeed; complete color-picking remains unverified and its `offscreen` API is still missing. Real GoFullPage proceeds after the toolbar gesture and successfully calls captureVisibleTab but reports a subsequent capture-processing error; do not mark it fully functional.
- Isolated Electron tests verify local/sync/session change events, memory-only reset on reload, menu parent/child/click, tab reload, actual native `scripting.executeScript`, `scripting.insertCSS`, and `tabs.sendMessage` with explicitly approved web host access. This does not prove native scripting with temporary activeTab-only permission, all extension API variants, or production GUI acceptance. No EXE build.

### Five-group compatibility checkpoint (2026-12-04)

Status: PARTIAL. The shim adds bounded Offscreen documents (same extension origin, Browser profile, maximum 16 documents, five-minute lifetime, six allowed reasons, cleanup on detach or policy change). Isolated Electron proves DOM parsing and runtime messaging. Native scripting on explicitly approved hosts is already proven; complete activeTab-only native scripting and all offscreen reasons remain unverified.

History records only approved completed visits during the current session, per extension, in memory (1000 URLs per owner); detach and grant change clear it. Bookmark CRUD is backed by an atomic bounded local profile file, with protected roots and folders; the Browser's own history/bookmark UI, persistent shared history, bookmark move and bulk removal are not complete. These are partial API implementations, not a full Chrome profile import.

Read-only webRequest terminal events are gated by both top-level and destination host grants, filtered by the listener, and exclude headers/bodies. Electron terminal hooks were demonstrated to interfere with native DNR, so the shim disables observation whenever a DNR-capable extension is attached. Native filtering wins. Real Electron fixture passes the observer in isolation, and the subsequent Web Store matrix returned 8/10, including uBlock functional blocking; Wappalyzer and SponsorBlock remain intentionally refused by package screening. Blocking webRequest and coexistence remain unsupported.

Commands refuse conflicting shortcuts, and repeated input is ignored. Reserved action shortcuts and embedded SidePanel still need full host/UI integration. Identity offers interactive HTTPS web auth with explicit native approval, an ephemeral browser session and exact extension callback origin; mock-port tests verify owner isolation and cancellation. Provider OAuth acceptance, Google account tokens, identity.email, NativeMessaging and Debugger are NOT release-proven or implemented as full Chrome APIs. No arbitrary OS process launch or debugger access has been exposed. The compatibility table deliberately retains partial/missing permission reasons.

Regression 799/799 across 67 files; isolated real Electron 1/1 after the DNR fix. Two identity type errors from the full typecheck were corrected; revalidation required for the final revision. Two unrelated Scene 3D type errors were observed. No EXE build performed.

### Embedded SidePanel and action shortcut checkpoint (2026-12-04)

- Added `sidePanel` options, behavior, open and close with owner-only bundled HTML, permission check and one-use user-action lease. Default toolbar behavior opens the declared panel if the extension has no popup, unless it explicitly opts out. Per-tab options and full Chrome side-panel event parity remain unsupported.
- The BrowserViewManager owns a separate sandboxed WebContentsView in the Browser profile for one visible user tab. Layout splits the page and panel, restores on close, closes on hide, switch, navigation, fullscreen or owner unload, rejects foreign origins and narrow viewports. Escape or the toolbar action closes the panel. Panel does not appear in the Browser tab registry. Unit tests demonstrate layout and ownership; actual production GUI acceptance is still required.
- Reserved action keyboard shortcuts now route through the same Main action path as the toolbar, only for a focused active web tab, without conflicting bindings or repeated key events. Other shortcuts remain unchanged. NativeMessaging and Debugger remain unsupported; no arbitrary host execution or unrestricted debugging privileges were introduced.
- Regression 817/817 across 69 files. Existing isolated Electron smoke 1/1. Full TypeScript check found no errors in the Extension or Browser manager changes (six errors remain in Scene 3D, provider model test bridge and AccountPage outside this scope). No EXE built.

### Advanced extension API checkpoint (2026-12-04)

- PARTIAL NativeMessaging: one-shot runtime.sendNativeMessage, Windows only, fresh toolbar lease, explicit user file picker for an installed host manifest, matching name and allowed_origins, native confirmation displaying executable path and SHA-256, fingerprint recheck, no shell and restricted environment. JSON framing bounded to 64 KiB, incoming call payload to 32 KiB, child timeout 10 seconds. Native executable runs with the user's OS privileges, not in Chromium sandbox; killing the direct child does not guarantee termination of its descendants. No automatic registry discovery, persistent approval, connectNative, or verified real third-party native host yet. Tests cover framing, denied manifest, cancellation, owner isolation and one-use lease; never launched the test executable.
- PARTIAL Debugger: owner-only approved active Browser tab, recent toolbar action plus native confirmation, five-minute lease, one attachment, four allowlisted diagnostics commands (layout and performance). Detach on navigation, tab change, grant reset or timeout. No arbitrary CDP, Runtime.evaluate, cookie/network extraction or debugger event parity. Isolated Electron passes real layout/performance commands and rejection of Runtime.evaluate; native approval dialog simulated in this test.
- Evidence: 644/644 tests across 62 focused files; real Electron 1/1, diff check passed. Broader package packaging regression was blocked by low disk space; no cleanup was performed. Full-project typecheck not yet repeated for this revision. No EXE built.

### Twenty-extension matrix checkpoint (2026-12-04)

- Expanded opt-in `tests/integration/browserExtensions/webStoreLiveCompatibility.test.ts` to 20 unique Web Store IDs: the existing ten plus Vue.js devtools, Redux DevTools, Stylus, Video Speed Controller, JSON Formatter, WhatFont, Copy as Markdown, LanguageTool, Linkclump and OneTab. These are selected test targets, NOT a supported catalog. Their IDs were checked against Chrome Web Store listings. The suite distinguishes verified signed import, Electron load/action, uninstall and existing functional evidence for uBlock/Dark Reader; a lifecycle pass does not imply a primary-function pass.
- Added a catalog integrity test and an independent test-environment preflight requiring 3 GiB of available temporary-volume space before any CRX download. Failed tests record the stage (download/verify/package, Electron load/action, uninstall). Production archive, trust and disk limits unchanged.
- BLOCKED: C: and the OS temporary directory share the only available volume. Latest preflight observed 240 MiB free; the Vue.js devtools live run was rejected before downloading or executing any extension. Lightweight test run: 5 passed, 20 opt-in cases skipped; no new third-party runtime result. Historical matrix remains 8/10 lifecycle passes, not 8/20. Need free disk space before running `bunx cross-env TOMNY_LIVE_WEBSTORE_SMOKE=1 vitest run tests/integration/browserExtensions/webStoreLiveCompatibility.test.ts --reporter=verbose --maxWorkers=1`. Primary-function tests for the additional ten still require individual local fixtures. No user files removed, no EXE built.

### Browser engine boundary and native reference suite (2026-12-04)

CURRENT: the reviewed Electron backend now owns tab creation and extension loading through `process/browser/engine/electron.ts` and a shared engine contract. Existing Browser IPC, extension permissions, profile and Package Manager remain unchanged. The renderer and Agent still depend on Electron-specific WebContents for perception, input, cookies and embedded view lifecycle; the neutral tab contract is a seam, not a complete transport migration. `chromium` and `chrome` are explicitly rejected as NOT_READY, with no silent fallback or profile transfer.

TARGET: standalone managed Chromium with its native extension service, separately qualified browser transport, profile/permission management, signed runtime distribution and resource limits. Chrome 137 removed the unpacked command-line installation flag in the branded browser (https://developer.chrome.com/blog/extension-news-june-2025); Playwright recommends bundled Chromium for extension testing (https://playwright.dev/docs/chrome-extensions). Do not attach to a personal Chrome profile or bypass extension install restrictions. Standalone Chromium does not imply Google account services or complete Chrome parity, nor a native embedded view in Hub.

The opt-in `tests/integration/browserExtensions/nativeChromiumConformance.test.ts` defines seven actual native behavior probes: three storage areas and change events, synchronous context menu IDs/callbacks, tabs/scripting/messaging, history, bookmarks CRUD, offscreen messaging and dynamic DNR. It creates only a local fixture and disposable profile, requires at least 3 GiB free and a Playwright-managed Chromium executable, uses sandboxing and no personal browsing data. No runtime download is performed by the test. This is a reference suite, not yet a shared cross-engine parity suite or production backend.

Evidence: 47/47 focused tests passed for engine routing, tab and extension lifecycle; native suite definition and adapter tests 3/3 passed, native execution skipped. The installed Chrome is not a substitute for the missing Playwright Chromium. BLOCKED: last volume check 291 MiB free and Playwright-managed Chromium executable absent. Once disk space is available, explicitly install the pinned runtime via `bunx playwright install chromium`, then execute `bunx cross-env TOMNY_NATIVE_CHROMIUM_CONFORMANCE=1 vitest run tests/integration/browserExtensions/nativeChromiumConformance.test.ts --maxWorkers=1`. No EXE built.

### Native Chromium qualification and signed-package pilot (2026-12-04)

CURRENT: disk space recovered (9683 MiB before downloads). `bunx playwright install chromium` installed the CLI's v1208 runtime, which did not match the root Playwright 1.59.1 library. Use `node node_modules/playwright/cli.js install chromium --no-shell` to install the matching v1217 runtime (Chrome for Testing 147.0.7727.15); both caches remain on disk. No personal Chrome profile was accessed. The reference suite passed all seven native behavior probes after excluding the local fixture address 127.0.0.1 from its test DNS block. This supersedes the earlier missing-runtime blocker.

PARTIAL: `process/browser/engine/chromiumPilot.ts` is a development-only `ExtensionLoaderPort` using the pinned Chromium runtime supplied by the caller. It validates a working copy under its designated root, verifies stable extension identity, accepts one MV3 worker with storage-only permissions and no declared host access/content scripts/optional permissions, and launches a sandboxed headless session in a disposable profile. This is not a security boundary for arbitrary third-party code, a persistent browsing backend, or a release runtime distribution. No renderer/agent entrypoint exists. The signed fixture test uses real CRX proof verification, local Package signing, Package Manager, Connection Registry and approval, ExtensionHostManager, and native Chromium. Invalid approval did not launch; correct approval loaded the original key-derived ID and real storage roundtrip; removal closed the session. Native pilot test passed 1/1; reference test 2/2 (seven behavior probes); Electron regression 533/533 across 56 files. Full project TypeScript check reported 11 errors outside Browser Engine changes. Chromium and Chrome still NOT_READY for product selection. No EXE built.

TARGET: optional managed Browser runtime delivery, separate persistent profile, full tab/navigation/input/agent transport, native permission/egress review and re-approval when switching engines, multi-extension lifecycle and update/restart recovery, UI integration and real third-party primary-function acceptance. Do not equate native API fixture success with complete Chrome Web Store compatibility.

### Native Chromium multi-extension and tab transport checkpoint (2026-12-04)

PARTIAL: `chromiumPilot.ts` now admits up to eight approved storage-only MV3 working copies (200 MiB total), verifies stable IDs and fingerprints all files before restarting, refuses duplicate identities and foreign paths, and restarts the native browser with a fresh disposable profile on every membership change. The latter deliberately discards browsing state and extension storage; it is not a production persistent-profile strategy. A failed restart is reported by pilot status and does not silently restore an earlier permission set. The production Connection Registry does not yet reconcile all affected records on pilot failures. Native Chromium and Chrome remain NOT_READY for product selection. DNS restrictions and the test route filter are not a complete security boundary for arbitrary third-party code.

`chromiumFixtureTabs.ts` provides a development-only tab transport (open/list/navigate/readText/click/capture/close) for one explicitly configured loopback fixture origin, up to eight tracked tabs, bounded viewport and screenshot, and invalidates old tab IDs after restart. It is not exposed to renderer, MCP or Agent. This does not prove arbitrary website automation, UI embedding, full Agent policy integration or external egress enforcement.

Real signed-package integration now demonstrates two distinct CRX publishers loaded in the same native Chromium session after existing approval, isolated storage, independent removal, and removal of the last extension closing the runtime. The test also demonstrates real tab navigation, click, text extraction, PNG capture, foreign-origin refusal and stale-tab invalidation. Storage reset across membership changes is explicitly asserted. Six selected test files passed 42/42, including all seven native reference probes. No EXE built. Full-project typecheck has not been rerun in this checkpoint; the prior check had 11 unrelated errors. Next: qualify persistent profile + removal semantics, review native permission and egress policy, ship optional runtime under component management, and wire a separately authorized real Browser/Agent adapter. No claim of full parity or production readiness.

### Optional Chromium component checkpoint (2026-12-04)

CURRENT/PARTIAL: Component Center inventories `chromium` as optional, never downloads on mount or Quick Setup. Full Settings exposes explicit install/remove actions, with native confirmation and a separate `userData/optional-runtimes/chromium` binaries directory. Install requires 3 GiB free, uses a staging directory and a revision receipt, and removes only the managed runtime with an owned receipt; profiles and personal Chrome are outside the target. The Windows x64 development route uses the existing pinned Playwright 1.59.1 CLI with a restricted environment and private browser cache, revision 1217 (Chrome for Testing 147.0.7727.15). No npm install, arbitrary URL or automatic browser launch. This old test runtime is not a production web browser. Packaged builds explicitly block download until a current verified runtime distribution is available; the production Browser Engine remains Electron. Future Chromium launch must use a runtime lease and block uninstall while active; the current pilot uses a different cache and is not switched to this path.

Evidence: Component Center/inventory/lifecycle tests 9/9; opt-in real Windows download integration 1/1, downloaded and removed twice in a disposable app-data directory, verified preserved profile fixture and packaged download denial. Electron confirmation is simulated by the integration test; actual packaged delivery and GUI launch remain unverified. No user cache or personal Chrome deleted, no EXE built.

### Managed runtime lease and storage checkpoint (2026-12-04)

PARTIAL: the optional runtime manager now issues Main-only leases for an installed Tomny-owned executable, with idempotent release and install/remove exclusion. The component cannot be removed while a lease is held. The Chromium pilot can take this dependency and use its executable instead of the Playwright shared cache. The real Windows component integration downloads the runtime, opens an isolated page with the exact managed executable, rejects removal while the lease is held, closes/releases, removes, and downloads again. This is still a development-only runtime and not the product Browser switch. No new renderer or Agent execution entrypoint was exposed.

The restricted storage-only pilot now supports opt-in local per-extension storage.local checkpoints (10 MiB/10,000 keys per ID, atomic local JSON write, bounded worker call). On controlled restarts it snapshots the owners before closing the disposable profile, restores only approved currently loaded IDs, and reports checkpoint failure. The signed-package fixture demonstrates the first owner's existing value survives addition of a second extension, and the survivor's data survives removal of the first. Session storage, tabs, browser history, cookies, Google account, sync, arbitrary extension storage, crash recovery and complete persistent profile are NOT implemented. Checkpoints can remain after extension uninstall; explicit privacy cleanup semantics and production storage security are required before shipping. The component's binary-removal path does not target profile/checkpoint directories. A duplicate-install error no longer hides an intact runtime.

Evidence: 11/11 across five focused files including two real Chromium integration tests, native confirmation simulated. Still BLOCKED for packaged delivery until a current signed/pinned runtime artifact and approved distribution are available. Electron remains the default; Chromium NOT_READY for actual Browser/Agent selection. No EXE built.

## 1. Nguyên lý

**Cập nhật 2026-12-03:** [Tùy chỉnh V2](../core/customize-navigation-design.md#0-thiết-kế-v2--quyết-định-chủ-sở-hữu-2026-12-03) là quyết định hiện hành. Plugin là gói năng lực agent; Extension mở rộng Surface hoặc Package App có host contract tương thích. Browser là một adapter, không phải phạm vi duy nhất. Không tự thử/chạy extension trên host bất kỳ; chỉ kích hoạt khi host công bố điểm mở rộng, phiên bản, quyền và định dạng phù hợp, sau khi được duyệt. Các mô tả cũ bên dưới được giữ làm lịch sử khi mâu thuẫn với V2.

1. Plugin, hook và extension **không phải loại gói riêng**. Mỗi thứ là một _chức năng_ của app trong Hub. Một repo như vậy, khi thêm vào, mở rộng chức năng đó.
2. Extension được **thử trên một app gói**. Chạy được thì dùng; không chạy được thì app báo "không phù hợp" kèm lý do. Đây không phải lỗi.
3. Extension **không bao giờ chạm trực tiếp vào app gói**. Mọi lời gọi đi qua bridge của Tomny.
4. Không có gì tự chạy: mọi thứ do người dùng chủ động bật, mặc định tắt.

## 2. Giao diện người dùng

- **Tab "Tiện ích"** nằm dưới tab Store ở sidebar, để quản lý: nhập repo từ GitHub (qua `/repotopackage`), liệt kê, bật theo từng app, khai báo đích, gỡ. Tomny cũng đưa sẵn một số tiện ích để tải.
- **Header** có một vùng hiển thị tối đa 3 tiện ích đã ghim dưới dạng biểu tượng. Bấm một biểu tượng thì mở popup (dựng từ HTML của chính tiện ích nếu có), giống nút tiện ích trên thanh công cụ trình duyệt.
- Chưa kiểm tra: vị trí đặt ở header và ở sidebar trong mã hiện tại.

```text
Tab "Tiện ích" (Store)          người dùng nhập repo, bật theo app, ghim
        │
        ▼
Header: tối đa 3 biểu tượng ghim
        │ bấm
        ▼
Popup (HTML của tiện ích)
        │ gọi API
        ▼
Bridge của Tomny ── kiểm tra quyền đã khai báo và người dùng đã duyệt
        │
        ▼
Điểm kết nối của app gói (Browser, IDE, ...) ── kiểm tra định dạng, capability
```

## 3. Trường đích (target)

Mỗi extension có một trường nói nó nhắm loại app nào (`browser`, `ide`, ...). Trường này phải khớp với điều app gói khai báo.

- Thiếu trường thì giá trị là `none`: có thể thử trên mọi app.
- `none` **không có nghĩa là đã bật ở mọi nơi**. Người dùng vẫn bật theo từng app, và điểm kết nối của app vẫn kiểm tra định dạng và capability.
- Khớp với mục 14 của [Package shell layout](package-shell-layout.md): extension khai báo gói chủ, Hub chỉ nối khi hai bên khớp.

## 4. Điểm kết nối của app gói

Mỗi app gói tự khai báo điểm kết nối của mình:

- Nhận những định dạng extension nào.
- Kết nối bằng cách nào. Với app Browser: nạp một extension định dạng Chrome vào một session riêng.
- Danh sách capability app cung cấp, kèm **phiên bản API** để extension có thể đòi tối thiểu một phiên bản.

## 5. Bridge: đường giao tiếp do Tomny cung cấp

```text
Extension ──gọi──▶ Bridge của Tomny ──kiểm tra quyền──▶ app gói
```

Ba phần của hệ thống:

| Phần                       | Vai trò                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Kho tiện ích (tab sidebar) | Nhập, liệt kê, bật theo app, ghim, gỡ                                                                                      |
| Bridge                     | Nhận lời gọi từ extension, đối chiếu quyền đã khai báo mà người dùng đã duyệt, rồi thay mặt extension tác động lên app gói |
| Điểm kết nối của app gói   | Khai báo định dạng nhận, cách nối, danh sách capability và phiên bản API                                                   |

## 6. Hai cách chạy extension

| Định dạng             | Cách chạy                                                                                                  | Dùng cho                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Chrome (`chrome-mv3`) | Electron chạy trực tiếp; Tomny đóng vai chủ nhà, cô lập, và theo thời gian bù các API còn thiếu qua bridge | Gần như mọi repo extension trên GitHub |
| Tomny-native          | HTML popup cộng quyền khai báo, gọi API của Tomny                                                          | Extension do chính chúng ta viết       |

**Quyết định:** repo GitHub đi đường Chrome trước. Đường Tomny-native dành cho extension tự viết.

## 7. Quy tắc khi `/repotopackage` xử lý repo extension

Toàn bộ do backend làm theo quy tắc cố định, không tốn token mô hình:

1. **Nhận diện:** tìm `manifest.json` có `manifest_version`, hoặc `src/manifest.*` kèm script build.
2. **Cần build:** không chạy build. Ghi một mục mở (loại "cần build") để agent hoặc người dùng tự build rồi trỏ vào thư mục output. Cùng ý với quy tắc `WEB_NEEDS_BUILD` đã có.
3. **Đọc manifest:** `name`, `version`, `permissions`, `host_permissions`, `content_scripts`, `background`, `action.default_popup`.
4. **So khớp:** đối chiếu từng permission với danh sách capability của app đích, rồi cho một kết luận:
   - "Dùng được"
   - "Một phần" (liệt kê API còn thiếu)
   - "Không phù hợp" (kèm lý do)
5. **Đóng gói:** cả repo nằm trong `source/`; `adapter/adapter.json` có một kết nối loại mới `extension` gồm: định dạng `chrome-mv3`, thư mục gốc, `target` mặc định `none`, permissions, danh sách không hỗ trợ. Kết nối **tắt theo mặc định**.
6. **Bật:** người dùng bật cho một app; Tomny nạp extension vào một session partition riêng và hiển thị popup.

Mọi vấn đề kết thúc ở một trong ba kết quả: chạy được, chạy một phần kèm lý do, hoặc một mục mở cho agent/người dùng. Không có lỗi âm thầm.

Quyền rộng như `<all_urls>` cần người dùng đồng ý rõ ràng trước khi bật.

**Manifest V2:** chưa kiểm tra Electron 37 có nạp được không. Nếu không, báo "không phù hợp: cần V3".

Ví dụ phần kết nối (hình dạng đề xuất, chưa có schema):

```jsonc
{
  "kind": "extension",
  "id": "example-ext",
  "format": "chrome-mv3",
  "root": "source/dist",
  "target": "none",
  "permissions": ["storage", "alarms"],
  "unsupported": ["webRequest"],
}
```

Thêm loại kết nối này không đổi `schemaVersion`; bản Hub cũ bỏ qua loại không biết (xem mục 12 của [Package shell layout](package-shell-layout.md)).

## 8. Đã đo: nạp extension Chrome trong Electron

Thử nghiệm ngày 2026-10-09: một extension nhỏ viết riêng cho bài thử, nạp bằng `session.extensions.loadExtension` trong Electron 37.10.3 (Chromium 138), trong một partition riêng, qua `WebContentsView` giống tab của Hub Browser.

| Kết quả        | API / tính năng                                                                                                                                                                                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chạy được      | Nạp extension Manifest V3; chèn content script; background service worker; nhắn tin content script <-> background; `storage.local`; `alarms`; luật `declarativeNetRequest` (thêm luật được, chưa kiểm tra việc chặn có hiệu lực); badge của `action`; `tabs.query`; `runtime`; `i18n`; `scripting` có mặt |
| Thiếu hoặc lỗi | `windows`, `cookies`, `contextMenus`, `webNavigation`, `webRequest`, `downloads`, `history`, `bookmarks`, `permissions`, `commands`, `notifications`, `offscreen`, `sidePanel`, `identity`, `storage.sync`, và `tabs.create` (hàm không tồn tại)                                                          |

Giới hạn của phép đo: extension tự viết cho bài thử; chỉ một tập con API; chạy một lần; partition riêng, không phải session mặc định của Hub; chưa kiểm tra ảnh hưởng lên web agent runner.

## 9. Hiện trạng Hub Browser (đã thấy trong mã)

Nguồn: `packages/desktop/src/process/browser/browserViewManager.ts`.

- Mỗi tab là một `WebContentsView` của Electron.
- Mặc định **không đặt partition**, nên các tab dùng chung session bền mặc định của app (phiên đăng nhập thật của người dùng). Có partition tùy chọn để cô lập.
- Nội dung web chạy với `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- Chưa có mã nào gọi `loadExtension`.
- Hệ "extension" đã có của Hub (`ExtensionSettingsPage`, `useExtensionSettingsTabs`) thêm tab vào Settings; đó là một thứ khác. Chưa kiểm tra có dùng chung với kho này được không.

**Hệ quả:** extension phải nạp trong partition riêng, không bao giờ nạp vào session mặc định. Nếu không, nó sẽ thấy phiên đăng nhập thật của người dùng và cửa sổ chính.

## 10. An toàn

- Không có gì chạy nếu người dùng không chủ động làm.
- Extension tắt theo mặc định.
- Quyền được hiển thị và được người dùng duyệt.
- Bridge là đường duy nhất tới app gói.
- Trường hoặc loại kết nối mới trong `adapter.json` mà bản cũ không biết thì bị bản cũ bỏ qua (xem phần quy tắc tương thích của [Package shell layout](package-shell-layout.md)).

## 11. Đã kiểm tra và chưa kiểm tra

| Đã kiểm tra (mã hoặc phép đo)                                     | Chưa kiểm tra                                               |
| ----------------------------------------------------------------- | ----------------------------------------------------------- |
| Mỗi tab Browser là `WebContentsView`, mặc định dùng session chung | Header có chỗ cho 3 ô ghim; vị trí tab "Tiện ích" ở sidebar |
| Cờ cô lập của nội dung web (mục 9)                                | Electron 37 có nạp được Manifest V2                         |
| Chưa có mã gọi `loadExtension`                                    | Việc chặn của `declarativeNetRequest` có hiệu lực           |
| Kết quả đo ở mục 8 (một lần, partition riêng)                     | Ảnh hưởng lên web agent runner                              |
|                                                                   | Dùng chung với hệ extension của Settings                    |
|                                                                   | Browser có phơi danh sách capability mà bridge gọi được     |

## 12. Việc còn mở

- Header có chỗ cho 3 ô ghim không (chưa kiểm tra).
- Cách dựng popup an toàn (HTML của extension chạy ở đâu, cờ cô lập nào).
- Browser có phơi danh sách capability mà bridge gọi được không.
- Có dùng chung với hệ extension hiện có của Hub (`ExtensionSettingsPage`) không.
- Cách bridge bù các API còn thiếu (ví dụ `tabs.create`, `contextMenus`).
- Mô hình quyền: hỏi mỗi lần hay duyệt một lần theo khai báo; chưa chốt, nghiêng về duyệt một lần theo khai báo, hiện ra lúc bật.
- Cách trình bày popup: thả xuống dưới biểu tượng ghim hay hộp thoại; chưa chốt.
