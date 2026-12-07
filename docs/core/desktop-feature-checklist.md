# Checklist chức năng Tomny Desktop — 07/12/2026 (+07)

Phạm vi: Desktop Dev (không phải chứng nhận release), Settings (14 tab chính, các tab con hiện có), Connector/OAuth, Harness, Store, App Control/Guide, updater và vòng đời. Quy tắc mới: unit test đủ để chấp nhận phần logic được kiểm tra. Không thực hiện thao tác thật rủi ro (restart, Quit, thay đổi dữ liệu, cài/gỡ package đang sử dụng, OAuth, thanh toán). Test fixture dùng dữ liệu giả/mô phỏng, có thể chạy test đọc an toàn. Không Billing/deploy/review hãng; không tự duyệt OAuth; secret thật chỉ kho DPAPI.

## Thống kê
Tổng 95 dòng chức năng/nhóm nhỏ. Đạt unit test: 50; Chờ Thuận test tay: 33; Chưa xong: 12; Lỗi: 0. Mỗi dòng chỉ có một trạng thái; các dòng nghiệm thu tài khoản/hệ điều hành riêng không phủ nhận kết quả unit logic. Không phải 95 bài test độc lập.

- Đạt unit test: bằng chứng test phù hợp đã pass, không khẳng định E2E thật.
- Lỗi: defect đã quan sát còn tồn tại; không đánh dấu pass vì test khác đạt.
- Chưa xong: thiếu wiring/điều kiện hoặc chưa có test chức năng đủ phù hợp; 0 nghĩa là 0 ca đã xác nhận cho mục đó, không khẳng định repository không có test.
- Chờ Thuận test tay: đường dẫn thật có hoặc cần kiểm tra riêng, không tự thử vì trạng thái thật/quyền/rủi ro. Test tay chỉ với tài khoản, thư mục, package fixture được phép; không xóa dữ liệu thật.
- Các số là số ca theo file/suite, có thể cùng suite dùng nhiều dòng, không cộng các dòng. Kết quả vòng trước lấy từ docs/core/desktop-readiness-2026-12-07.md và báo cáo test 07/12; các suite mới chạy dưới đây. Không khẳng định pass typecheck/build toàn repo.

## Bằng chứng chạy test vòng này
| Nhóm | Số file | Kết quả |
|---|---:|---|
| Notification / Settings / Hub | 4 | 44/44 PASS; settingsNotActive 12, notificationHub 14, notificationHubService 10, notificationCenter 8 |
| App Control / Guide / lifecycle / updater | 11 | 83/83 PASS: desktopAgent 19, consent 1, emergency shortcut 1, app control 5, guide 2, tray 3, updater 16, startup 14, startup failure 4, gateway retry 2, window bounds 16 |
| Rà soát Settings mở rộng | 20 | 167 PASS, 1 FAIL (pluginPackageCluster missing API); lỗi được sửa và test riêng lại bên dưới |
| Plugins sau sửa | 3 | 24/24 PASS: pluginPackageCluster 5, capabilityPlugins 14, quarantinedPluginCard 5 |
| Vòng trước: Settings | 14 | 58/58 PASS |
| Vòng trước: Connector | 11 | 103/103 PASS; subset 18/18 overlap |
| Vòng trước: Broker | 5 | 28/28 PASS |
| Vòng trước: Harness/Store | 11 | 238/238 PASS |
| IDE-only Store | 5 | 195/195 PASS; service 76, downloader 22, remoteCatalog 70, StoreProductDetail 23, StoreControls 4 |
| IDE-only Agents & Mesh avatars | 3 | 32/32 PASS; 26/26 focused rerun after bundled-logo correction (overlap) |
| IDE-only AI config / Tomny Runtime | 4 | 85/85 PASS; settings 3, Tomny adapter 64, placeholder gate 6, settingsNotActive 12 |
| Hồ sơ / dữ liệu cá nhân (lượt 04:05) | 1 | 11/11 PASS; profileBillingSettings gồm tùy chọn offline-first/opt-out lưu+readback, xuất JSON đã che secret, xóa lịch sử sau xác nhận, billing 1 ca; IPC pet ipcInventory 3/3 PASS |
| Bảo mật egress policy D-043/D-044 (lượt 05:13) | 9 | Test mới 35/35 PASS: egressPolicy 14 (resolver/matcher/reader/YOLO), egressPolicyGuard 13 (guard strict/non-strict/masking + chatDataProtection), privacySecuritySettings 8 (toggle/modal/whitelist/readback/lỗi); regression settingsNotActive 13/13, profileBillingSettings 11/11, semanticEgressGuard 15/15, chatDataProtection 5/5, keyedSecretIndex 2/2, semanticBackendScenarios 11/11, providerExecutionBroker 36/36; oxlint 0 error (1 warning cũ ở broker) |
Các suite có overlap; không cộng thành tổng duy nhất. Native desktopAgent có thao tác liệt kê cửa sổ thật chỉ đọc; desktopBackgroundNative WinForms fixture không chạy vòng này. Cảnh báo React act/ref và mock getAvailableAgents, SQLite, THREE ở các lượt liên quan không phải chứng nhận sạch warning.

## Nhóm sửa và Git
- NotificationSettings: commit 41d3a6f6e98ff8ddd9b3e704f12a7b80e217fec7, 44/44 PASS. Readback banner, unknown state disabled, lỗi/retry, serial hóa rule save.
- Plugins: commit 938ba106e75adf7de30be16d2c8e190f2254879b, 24/24 PASS. API thiếu/lỗi không làm mất danh sách; từng card hiển thị unknown, không bật/autostart khi chưa đọc được, retry.
- Hai commit đã push và đối chiếu remote private VNDT1625/tomni-hub-agent-os nhánh backup/desktop-20261207. Không push public, không deploy; git auth đã hoạt động.
- Hạng mục acceptance-33 vẫn 0/33 đóng theo tiêu chuẩn tài khoản thật trước đây; checklist logic này không tự đóng mục OAuth thật.

## Settings — Hồ sơ, Billing, Cá nhân

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-001 | Hồ sơ: hiển thị danh tính tài khoản | Đạt unit test | profileBillingSettings 11/11 | Mở Hồ sơ, đối chiếu tên tài khoản. |
| D-002 | Hồ sơ: đăng xuất và đăng nhập lại | Chờ Thuận test tay | profileBillingSettings 11/11 (UI; chưa chứng minh vòng đăng nhập thật) | Lưu công việc; đăng xuất rồi đăng nhập bằng tài khoản cũ. |
| D-003 | Hồ sơ: offline-first, đồng bộ Cloud | Chưa xong | Tùy chọn offline-first đã lưu bền vững qua configService với readback/error/retry, mặc định bật (profileBillingSettings 11/11); động cơ đồng bộ Cloud chưa có backend nên nút Cấu hình Sync vẫn khóa | Sau khi có backend, bật đồng bộ trên dữ liệu thử, kiểm tra hai thiết bị. |
| D-004 | Hồ sơ: opt-out huấn luyện | Đạt unit test | profileBillingSettings 11/11: mặc định bật opt-out, lưu/readback qua configService, ghi lỗi giữ trạng thái đã xác nhận và báo lỗi; hiện chưa có pipeline huấn luyện nào nhận dữ liệu | Khi triển khai, kiểm tra tùy chọn và đọc lại sau đăng nhập. |
| D-005 | Hồ sơ: xuất dữ liệu, xóa lịch sử | Đạt unit test | profileBillingSettings 11/11: xuất JSON tải xuống thật (tài khoản, tùy chọn, cài đặt đã che khóa secret, metadata hội thoại); xóa lịch sử qua getUserConversations + conversation.remove sau xác nhận Modal, loại trừ hội thoại team/health-check, đếm lỗi từng phần | Dùng tài khoản/dữ liệu thử; xuất trước, chỉ xóa dữ liệu thử khi đồng ý. |
| D-006 | Billing: quota, thanh toán, hạn mức | Chưa xong | profileBillingSettings 11/11 (1 ca billing chỉ kiểm tra UI); Billing hoãn | Chỉ nghiệm thu sau khi Thuận cho phép mở pha Billing. |
| D-007 | Cá nhân / Profile: chỉnh hồ sơ | Chờ Thuận test tay | PersonalSettings.learning 6/6 (vòng trước; không xác nhận sửa hồ sơ thật) | Sửa một trường vô hại, mở lại rồi khôi phục. |
| D-008 | Cá nhân / Profile: memory, duyệt/sửa/quên bản ghi | Đạt unit test | PersonalSettings.learning 6/6 (vòng trước) | Dùng bản ghi thử; kiểm tra đề xuất và thu hồi. |
| D-009 | Cá nhân / Secrets: phạm vi và lưu secret set | Đạt unit test | PersonalSettings.secrets 4/4 (vòng trước) | Tạo bộ secret giả, kiểm tra phạm vi browser/process, xóa bộ giả. |
| D-010 | Cá nhân / Secrets: lưu bền vững và thu hồi thật | Chờ Thuận test tay | 4/4 UI; chưa chứng minh DPAPI của mọi đường lưu | Dùng secret giả, đọc trạng thái không đọc giá trị; thu hồi và kiểm tra từ chối. |

## Settings — Models & Agents, Tùy chỉnh

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-011 | Models & Providers: phương thức xác thực, tài khoản, hạn mức | Đạt unit test | providerAuthMethods 3/3; providerAccountQuota 9/9; ProviderAccountsModal 10/10; ModelTelemetryCenter 1/1 | Mở Models, xem trạng thái từng tài khoản; không gọi model mất phí. |
| D-012 | Models & Providers: nút thử model | Đạt unit test | providerModelTestBridge 7/7 | Chọn model miễn phí đã có và thử câu ngắn khi được phép. |
| D-013 | Models & Providers: đăng nhập, refresh và quota provider thật | Chờ Thuận test tay | ChatGPT OAuth 7/7; providerOAuthBootstrap 12/12; providerOAuthBridge 10/10; providerOAuthCatalog 3/3; providerDestinationAuthority 6/6; tomnyAppProviderCatalog 4/4 (42/42 fixture); không xác nhận account thật/model Pro | Tự đăng nhập từng provider, thử quota và refresh; không thay tài khoản đang hoạt động. |
| D-014 | Agents & Mesh: danh mục/cấu hình agent | Chờ Thuận test tay | Avatar 2/2, agentLogo 24/24, hubAgentCardRenderLoad 6/6; assistantCatalogStore 3/3 (model/tool/skill/plugin/hook persistence), assistantDefaultTools 10/10 (enabled + approved permission gate), agentCatalogStore 2/2 (custom ACP create/update/disable), PermissionStore 11/11 (grant/deny/expiry/revoke/audit), experimentalCoreRegistry 7/7, testAgentIpc 1/1; chưa nghiệm thu toàn bộ agent configuration trên Dev | Mở Agents & Mesh, tạo agent thử rồi kiểm tra cấu hình. |
| D-015 | Tùy chỉnh / Assistants | Đạt unit test | AssistantSettings.wrapper 2/2 (vòng trước) | Mở danh sách trợ lý; tạo thử bản nháp. |
| D-016 | Tùy chỉnh / Skills | Đạt unit test | SkillsHubSettings 3/3 (vòng trước) | Mở Skills và xem tài liệu skill thử. |
| D-017 | Tùy chỉnh / Hooks: danh sách, sửa, bật/tắt, audit | Đạt unit test | HooksPage 18/18; hookSettingsBridge 13/13 | Tạo hook vô hại trong fixture/repo thử; không chạy hook lạ. |
| D-018 | Tùy chỉnh / Plugins / Available: danh mục và thao tác | Đạt unit test | capabilityPlugins 14/14 (rerun) | Mở Available, lọc danh mục và xem quyền. |
| D-019 | Tùy chỉnh / Plugins / Installed: danh sách, trạng thái, bật/tắt | Đạt unit test | pluginPackageCluster 5/5; quarantinedPluginCard 5/5; đã sửa lỗi 1 ca cũ | Mở Installed, xem cảnh báo lỗi và nút Retry; chỉ bật plugin thử. |
| D-020 | Tùy chỉnh / Plugins / Custom: cấu hình MCP và tạo plugin | Đạt unit test | capabilityPlugins 14/14 (proposal/preview/install confirmation) | Tạo nháp MCP local thử, xem preview và hủy. |
| D-021 | Tùy chỉnh / Plugins: thực thi và gỡ package thật | Chờ Thuận test tay | 24/24 regression UI, Store/Harness 238/238 vòng trước; không gỡ gói thật | Chỉ dùng package thử ký hợp lệ, gỡ sau khi kiểm tra. |
| D-022 | Tùy chỉnh / Connectors: danh mục và quản lý | Đạt unit test | connectorsSettings 6/6 (vòng trước); Connector 103/103 (vòng trước) | Mở Connector, làm mới trạng thái; không tự cấp OAuth. |
| D-023 | Tùy chỉnh / Extensions: danh mục và trang thiết lập | Đạt unit test | ExtensionSettingsPage 3/3; ExtensionSettingsTabContent 3/3 (vòng trước) | Mở Extensions và xem trang cấu hình của extension thử. |
| D-024 | Extensions: cài/chạy extension trong app thật | Chờ Thuận test tay | StoreExtensions 9/9 (vòng trước, UI fixture) | Dùng extension thử có nguồn rõ ràng; kiểm tra quyền trước khi bật. |

## Settings — Harness/Pipeline, AI config, Display

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-025 | Harness/Pipeline: chuỗi mặc định, tạo và lưu Harness, tab Pipeline | Đạt unit test | settingsNotActive 12/12 (4 ca Pipeline, 3 ca disabled, 5 ca notification) | Tạo Harness nháp, sửa một stage, lưu rồi mở lại. |
| D-026 | Harness: Execution Logic và Toolset (chọn thành phần) | Đạt unit test | settingsNotActive 12/12 (ca tạo Harness qua 3 tab); Harness/Store 238/238 (vòng trước) | Mở Execution Logic/Toolset, chọn gói thử và kiểm tra Harness nháp. |
| D-027 | Harness: chat intelligence, media defaults | Chưa xong | Broker video/audio/TTS/STT và MakeVideo video/TTS + gateway STT export; 15 file 109/109 PASS, rerun Broker 46/46 + STT 6/6 (overlap). Tomny Check runner 10/10 PASS. Ảnh trực tiếp 3aadb2663: 59/59; Settings readback 464f4e085: 5/5. Xem [checkpoint D-027](desktop-d027-checkpoint-20261207.md). | Chờ typecheck root; TEST THẬT provider hoãn sang Tomny Check, Music UI chưa xác minh. |
| D-028 | Harness: AST guard, sandbox red-to-green, diff/test lock, dual-model rollback | Chưa xong | AST guard trước MTUI 37/37 PASS, 2ca63e278; 5786fd138 thêm khóa assertion expect/assert và chặn thêm skip/only/fails trên file test, 4/4 PASS (gồm 2 ca regression mới). | Còn sandbox cô lập, kiểm tra symbol/type toàn diện, diff/coverage lock, chống mọi cách lách test và dual-model rollback. |
| D-029 | AI config: external image provider | Chờ Thuận test tay | 0 test riêng được xác nhận; wiring có trong mã | Xem cấu hình; chỉ thử với endpoint thử đã cho phép. |
| D-030 | AI config: temperature/top-p, context, timeout, fallback | Chưa xong | Timeout CLI 85/85; sampling, byte guard và fallback local 24 PASS/1 skip trước đó. c1f7b6d81 thêm giới hạn input token bằng tokenizer của engine local tương thích llama.cpp, bỏ context tùy chọn trước, không cắt system/user; 14 PASS/1 live skip | Probe endpoint local cấu hình và Ollama mặc định 11434 thất bại kết nối 07/12; chưa nghiệm thu engine thật, không tự tải model; chưa áp dụng mọi provider. |
| D-031 | Display / General: theme, font, wallpaper, developer console | Đạt unit test | DisplayModalContent 1/1 (navigation + dev toggle, vòng trước); themePresets 13/13 | Thử đổi theme/font rồi khôi phục; wallpaper dùng ảnh thử. |
| D-032 | Display / Themes: custom CSS, preview và khôi phục | Đạt unit test | ThemeProposalBlock 8/8; themePresets 13/13 | Preview CSS/theme thử; hủy hoặc khôi phục theme cũ. |
| D-033 | Display / Chat: màu Markdown | Đạt unit test | MarkdownTextColorSettings 6/6 | Chỉnh một màu rồi reset. |
| D-034 | Display / Avatars: Ucon gallery/chọn avatar | Chờ Thuận test tay | DisplayModalContent 1/1 chỉ navigation (vòng trước); chưa có bằng chứng thao tác avatar | Mở Avatars, preview, chọn avatar thử và khôi phục. |

## Settings — Thông báo, Remote, Resources, Privacy, System, About

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-035 | Thông báo: banner OS, lưu và đọc lại, lỗi/retry | Đạt unit test | settingsNotActive 12/12; 5 ca notification; đã sửa lỗi hiển thị sai | Đổi banner một lần, mở lại xác nhận rồi trả về giá trị cũ. |
| D-036 | Thông báo: sound, attention, RAM alert, quiet hours | Đạt unit test | settingsNotActive 12/12; notificationHub 14/14; notificationHubService 10/10 | Thử cấu hình trên thông báo giả; khôi phục. |
| D-037 | Thông báo: Sources và Triage/Notification Center | Đạt unit test | notificationCenter 8/8; notificationHub 14/14; notificationHubService 10/10 | Dùng nguồn thử không chứa dữ liệu riêng; kiểm tra lọc và mute. |
| D-038 | Remote / WebUI: truy cập từ xa thật | Chờ Thuận test tay | agentConnect 5/5 chủ yếu MCP UI; chưa có kết nối WebUI thật | Mở địa chỉ WebUI đã cấu hình trong mạng thử, không mở port mới. |
| D-039 | Remote / MCP: dashboard, Quick/Setup URL, quyền, Monitor | Đạt unit test | agentConnect 5/5; omniGatewayStartupRetry 2/2 | Xem URL, quyền, Monitor; kết nối một client đã xác thực. |
| D-040 | Resources: trạng thái, ngân sách/preset, bridge | Đạt unit test | resourceBridge 11/11; resourceState 7/7; suggestPreset 6/6 | Xem dashboard, thử preset an toàn và khôi phục. |
| D-041 | Resources: telemetry phần cứng và giới hạn thực tế | Chờ Thuận test tay | 24/24 resource logic; chưa tải thật để thử giới hạn | Xem CPU/RAM/GPU; không ép tài nguyên tới ngưỡng nguy hiểm. |
| D-042 | Privacy: workspace grant/thu hồi thư mục mặc định | Đạt unit test | defaultWorkspace 15/15; PrivacyWorkspaceRevoke 2/2 kiểm tra lỗi backend/lưu cục bộ và retry; tổng regression 29/29, commit 45f197a9a; chưa nạp sửa vào Dev thật | Dùng thư mục thử, revoke; kiểm tra thư mục không còn được nhớ. Nếu thất bại phải hiện lỗi. |
| D-043 | Privacy: sandbox/YOLO và secret masking toggle | Đạt unit test | Toggle YOLO/secret masking nối configService với readback, modal xác nhận khi giảm bảo vệ, cảnh báo đỏ khi tắt masking; runtime: guard masking bật→rewrite/tắt→allow+audit (secret vault vẫn chặn), chatDataProtection masking tắt→allow+audit egress, YOLO chỉ mặc định hội thoại mới khi chưa chọn mode backend. Test: privacySecuritySettings 8/8, egressPolicyGuard 13/13, egressPolicy 14/14 (gồm YOLO resolver), settingsNotActive 13/13 | Không tắt bảo vệ thật trên dữ liệu thật; chỉ thử fixture/miền giả. |
| D-044 | Privacy: egress whitelist và audit log UI | Đạt unit test | Trình sửa whitelist (thêm/xóa Tag, validate/dedupe/tối đa 64) + strict chặn miền ngoài danh sách, non-strict allow+audit, *.domain một cấp, loopback luôn qua; Main reader đọc policy từ ProcessConfig mỗi lượt inspect, provider broker truyền destination thật; audit summary cũ giữ nguyên (64 KiB/100 dòng, không raw/hash/origin; 9ba39ca69). Test: egressPolicy 14/14, egressPolicyGuard 13/13, privacySecuritySettings 8/8, semanticEgressGuard 15/15, providerExecutionBroker 36/36 | Thử miền giả và đọc log đã che secret; không tắt bảo vệ thật. |
| D-045 | System: ngôn ngữ, thư mục mặc định, cài đặt hệ thống | Đạt unit test | SystemSettings 5/5 (vòng trước); defaultWorkspace 15/15 | Xem cấu hình; chỉ đổi ngôn ngữ hoặc thư mục thử rồi khôi phục. |
| D-046 | System: Background services/sleep, Keep awake | Đạt unit test | backgroundMediaSleep 7/7 (logic; không gồm OS power state thật) | Đọc trạng thái; chỉ đổi chế độ khi không có tác vụ chạy. |
| D-047 | System: Component setup, Chromium/Ollama/AI optional | Đạt unit test | ComponentSetup 4/4 (vòng trước); componentSetupManager 3/3 | Mở inventory, xem tùy chọn tải; chỉ tải khi còn đủ dung lượng. |
| D-048 | System: Storage Center và dọn cache | Đạt unit test | storageCenter 8/8; không dọn ổ thật | Xem dung lượng, chỉ preview; không xóa dữ liệu người dùng. |
| D-049 | System: Default file apps, Blender folder, Local Voice, Dev settings | Chờ Thuận test tay | 0 test riêng xác nhận trong vòng này; SystemSettings 5/5 wrapper | Kiểm tra từng panel bằng dữ liệu thử; không đổi file association hoặc tải model nếu chưa cần. |
| D-050 | System: GPU acceleration, tự khởi động Windows | Chờ Thuận test tay | 0 ca tích hợp OS được xác nhận trong vòng này | Lưu việc trước; kiểm tra GPU và startup chỉ khi sẵn sàng restart. |
| D-051 | System: prompt/idle timeout, lưu upload, preview Office | Chờ Thuận test tay | 0 test riêng nhóm UI được xác nhận; source IPC có thật | Đổi một tùy chọn vô hại trong phiên thử rồi đọc lại/khôi phục. |
| D-052 | About: version/build, thông tin ứng dụng | Chờ Thuận test tay | 0 test riêng được xác nhận trong vòng này | Mở Giới thiệu, đối chiếu phiên bản/build. |

## Connectors/OAuth — lõi và tài khoản

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-053 | Broker Connect: status, modal, browser URL, chống phiên trùng | Đạt unit test | Connector 103/103 + focused 18/18 (vòng trước, trùng tập); broker 28/28 | Mở Asana MCP, xem scope và hủy trước khi đăng nhập. |
| D-054 | OAuth callback/state/PKCE, lưu grant mã hóa, refresh, disconnect | Đạt unit test | broker 28/28 (vòng trước); Connector 103/103; fixture không phải tài khoản thật | Xem callback hợp lệ; tự cho phép, thử đọc, refresh và thu hồi tài khoản thử. |
| D-055 | Broker/DPAPI và callback thật | Đạt unit test | broker 28/28; vòng trước read-only TLS/vault 4/4, callback 4/4 HTTP 400, gate true | Chạy check-running-dev-broker và check-public-broker-callbacks (chỉ đọc). |
| D-056 | Asana MCP | Chờ Thuận test tay | broker/Connector suite trên, 0/33 nghiệm thu thật | Settings > Tùy chỉnh > Kết nối > Asana MCP > Mở trình duyệt > tự cấp quyền chỉ đọc > Verify. |
| D-057 | Asana API | Chờ Thuận test tay | broker 28/28; 0 nghiệm thu account | Tự cấp quyền Asana API riêng, Verify và đọc dự án thử. |
| D-058 | Slack | Chờ Thuận test tay | broker 28/28; 0 nghiệm thu account | Tự chọn workspace/cấp quyền đọc, Verify; không gửi tin. |
| D-059 | HubSpot MCP | Chờ Thuận test tay | broker 28/28; 0 nghiệm thu account | Tự đăng nhập/cấp quyền, Verify; chỉ đọc CRM thử. |
| D-060 | Gmail | Chờ Thuận test tay | googleWorkspaceOAuth 4/4 trong suite 103; lần trước UI đã kết nối | Giữ grant; đọc một thư thử, không gửi/xóa thư. |
| D-061 | Drive | Chờ Thuận test tay | googleWorkspaceOAuth 4/4; 0 nghiệm thu account | Tự chọn read scope, đọc file thử. |
| D-062 | Calendar | Chờ Thuận test tay | googleWorkspaceOAuth 4/4; 0 nghiệm thu account | Tự cấp quyền chỉ đọc, xem lịch thử. |
| D-063 | Contacts | Chờ Thuận test tay | googleWorkspaceOAuth 4/4; 0 nghiệm thu account | Tự cấp quyền, đọc liên hệ thử có prefix đã duyệt. |
| D-064 | Sheets | Chờ Thuận test tay | googleWorkspaceOAuth 4/4; 0 nghiệm thu account | Tự cấp quyền, đọc tab thử. |
| D-065 | HubSpot CLI portal 248249176 | Chưa xong | CLI 8.20.0 đã cài vòng trước; chưa chứng minh DPAPI-only, 0 test bảo mật lưu credential | Không chạy hs account auth tới khi giải quyết lưu secret; sau đó tự xác thực. |
| D-066 | Trello, Telegram, Discord: adapter kết nối | Chưa xong | Discord: adapter OAuth2 chỉ đọc xong code (identify/guilds/guilds.members.read/connections; get_me/list_guilds/get_guild_member/list_connections), cloud 33/33 + full 221/223, Desktop 14/14, broker thật nạp lại PASS với discord chờ đăng ký (Round 24). Trello: adapter OAuth 2.0 3LO chỉ đọc xong code (read:member/board/organization:trello + offline_access; get_me/list_boards/list_lists/list_cards/list_workspaces), cloud full 226/228, Desktop 15/15, tsc PASS, broker thật nạp lại PASS với unregistered discord+trello (Round 25). Telegram: adapter bot-token chỉ đọc xong code theo thiết kế token-vault (get_me/get_chat/get_chat_member_count/get_chat_administrators, Connect kiểm tra getMe tại chỗ không mở trình duyệt), cloud full 230/232, Desktop 17/17, tsc PASS, broker thật nạp lại PASS với unregistered discord+trello+telegram (Round 27); 0 ca live | Tạo Discord app + Trello app (confidential OAuth 2.0, chỉ read scopes) với redirect https://omni-mcp.xyz/v1/oauth-mcp/callback, lưu DPAPI 'discord'/'trello'; tạo bot Telegram bằng BotFather /newbot, lưu DPAPI 'telegram' {botToken}; nạp lại broker rồi Connect + kiểm tra kết nối sau khi đăng nhập lại Tomny. |
| D-067 | Outlook, OneDrive, Dropbox: adapter kết nối | Chưa xong | Outlook/Dropbox/Notion: adapter chỉ đọc xong code (Outlook cá nhân User.Read+Mail.ReadBasic: get_me/list_messages metadata; Dropbox account_info.read+files.metadata.read: get_me/list_folder; Notion owner=user, capability đọc nội dung: search_pages/get_page/list_blocks), cloud tập trung 30/30 + full 244/246, Desktop 18/18, broker thật nạp lại PASS với unregistered discord+trello+telegram+outlook+dropbox+notion (Round 28); OneDrive chưa làm; 0 ca live | Đăng ký app Outlook (Entra cá nhân), Dropbox (app-folder), Notion public connection (chỉ read-content) với redirect https://omni-mcp.xyz/v1/oauth-mcp/callback, lưu DPAPI 'outlook'/'dropbox'/'notion', nạp lại broker rồi Connect + kiểm tra kết nối; Tomny đã đăng nhập lại 08:45 07/12. |
| D-068 | Notion: MCP | Chờ Thuận test tay | catalog 4/4, remoteConnectorCatalog 5/5 trong suite 103; chưa nghiệm thu Notion | Chọn workspace/page thử, duyệt quyền và đọc thử. |
| D-069 | Zoom, Figma, Canva: registration/client approval | Chưa xong | catalog 4/4 kiểm tra metadata; 0 test đăng ký thật | Chờ điều kiện hãng, không gửi xét duyệt khi chưa có phép. |
| D-070 | Shopify: adapter kết nối | Chưa xong | metadata; 0 ca adapter thật xác nhận | Chờ adapter và tài khoản shop thử; không đổi đơn hàng. |

## Harness và Store — runtime, phân quyền, vòng đời package

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-071 | Harness SDK/package runtime: ký, xác thực, thực thi | Đạt unit test | packageHarnessRuntime 17/17 (vòng trước) | Dùng capsule thử ký hợp lệ; gọi tool vô hại. |
| D-072 | Harness checkpoint, khôi phục không chạy trùng, profile | Đạt unit test | Harness/Store 238/238 (vòng trước gồm checkpoint, harnessProfileStore) | Chạy nhiệm vụ fixture, resume; đối chiếu requestId và log. |
| D-073 | Harness: connector read, toolset gate/thu hồi | Đạt unit test | Connector 103/103 gồm harnessConnectorRead, coreChatToolDispatcher, brokerRuntimeAccess; Harness/Store 238/238 | Dùng plugin thử; cấp/thu hồi quyền và đọc log. |
| D-074 | Store: danh mục, tìm kiếm, filter, chi tiết, lỗi/tiến độ | Đạt unit test | Harness/Store 238/238 gồm StoreControls 4/4, StoreExtensions 9/9, StoreProductDetail 21/21 (vòng trước) | Mở Store, lọc Installed/Updates, xem thông tin gói. |
| D-075 | Store: download, kiểm chữ ký, cài, gỡ, update/rollback | Đạt unit test | 195/195 rerun, thêm khóa thao tác đồng thời trong StoreProductDetail và chặn cài/bật/mở package revoked; service 76/76 gồm signed fixture install/open/remove, update/restart/rollback | Chỉ dùng signed fixture package; cài/update/rollback/gỡ sau khi lưu dữ liệu. |
| D-076 | Store: import GitHub/folder, extension source, permission prompt | Đạt unit test | StoreControls 4/4; StoreExtensions 9/9; service 76/76 (vòng trước) | Dùng repo/package thử không chứa secret, preview quyền và hủy nếu không rõ. |
| D-077 | Store: cài/gỡ/cập nhật package thật và giữ dữ liệu | Chờ Thuận test tay | 195/195 focused fixture + prior 238/238; thêm 16/16 integration gồm 10 archive ký hợp lệ cài/đọc asset/tắt/bật/gỡ trong thư mục temp, update failure, rollback qua restart service, quyền AI và cleanup; 3/3 release targets unit, 2daba9959. Không chạy desktop capability hoặc mutate package đang dùng | Sao lưu, tạo gói thử riêng; nghiệm thu 3 thao tác, không gỡ package người dùng. |
| D-078 | Harness: thực thi nhiều agent/plan thật và Cloud checkpoint | Chưa xong | chưa có bằng chứng kiểm thử tích hợp tương ứng trong vòng này | Chờ luồng tích hợp, chạy plan độc lập trong repo thử; không kích hoạt Cloud/Billing. |

## App Control / Guide / Desktop permissions

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-079 | App Control: status/settings_get/auth_status | Đạt unit test | tomnyAppControl 5/5; vòng trước read-only Dev hoạt động | Gọi tomny_app_control status, settings_get và auth_status; không đọc secret. |
| D-080 | App Control: settings_permission_request và Always Allow | Đạt unit test | tomnyAppControl 5/5; desktopControlConsent 1/1; vòng trước HWND 701x225 đã thấy | Tự chọn Always Allow hoặc Deny, kiểm tra client khác không thừa hưởng. |
| D-081 | App Control: settings_set closeToTray, đọc lại và khôi phục | Chờ Thuận test tay | tomnyAppControl 5/5; Muse đã nghiệm thu thật PID 80172 theo Round 13, giá trị false→true→false; không lặp lại nếu không cần | Tự bấm Always Allow, đổi false->true, đọc lại, khôi phục false. |
| D-082 | App Control: hide_to_tray/show và đọc khi ẩn | Chờ Thuận test tay | tomnyAppControl 5/5; trayLifecycle 3/3; Muse đã nghiệm thu thật PID 80172 theo Round 13; status visible=false khi ẩn, show và khôi phục đạt | Sau khi lưu việc, bật closeToTray, thu khay, gọi status/settings_get; mở lại và khôi phục. |
| D-083 | App Control: Quit/đăng xuất/xóa dữ liệu nhạy cảm | Chờ Thuận test tay | tomnyAppControl 5/5 fixture; không thực thi thật | Chỉ tự thử Quit/đăng xuất sau khi lưu việc; không thử xóa dữ liệu thật. |
| D-084 | Guide: ánh sáng, step card, mã phần tử và tương tác | Đạt unit test | tomnyAppGuide 2/2; tomnyAppControl 5/5 | Guide đến settings.close_to_tray, chọn Tôi tự làm/Bỏ qua. |
| D-085 | Guide: tự giành chuột/tạm dừng và làm giúp thật | Chờ Thuận test tay | 2/2 Guide DOM; chưa nghiệm thu hành vi OS | Mở Guide, di chuột tự do; kiểm tra tạm dừng; chỉ thử thao tác vô hại. |
| D-086 | Desktop window/background/full scope: chính sách, chuyển chế độ | Đạt unit test | desktopAgent 19/19 (gồm đọc danh sách cửa sổ Win32 an toàn); consent 1/1 | Dùng Calculator thử; không tác động ứng dụng khác. |
| D-087 | Desktop: native background UIA input thật, full desktop | Chờ Thuận test tay | desktopBackgroundNative không chạy vòng này (WinForms fixture); 0 test mới cho input thật | Dùng cửa sổ Calculator/Notepad thử; tự cấp quyền full, dừng nếu giành chuột. |
| D-088 | Quyền: nhớ qua phiên, cách ly client, Settings revoke và phím tắt | Đạt unit test | desktopControlConsent 1/1 nhiều assertion; desktopEmergencyShortcut 1/1 | Hai client thử; revoke hoặc Ctrl+Alt+Shift+Esc rồi xin lại. |
| D-089 | Quyền: phê duyệt ngay trong chat cho full scope | Chưa xong | 0 test chứng minh chat approval được host xác thực; không giả lập phê duyệt thật | Chờ cơ chế tin cậy; tự duyệt khi host có yêu cầu hợp lệ. |

## Cập nhật và vòng đời Desktop

| ID | Chức năng | Trạng thái | Unit test / bằng chứng | Thuận tự test tay |
|---|---|---|---|---|
| D-090 | Auto-update: feed tin cậy, môi trường dev, từ chối URL sai | Đạt unit test | autoUpdaterServiceFeed 16/16 (Electron/updater mock) | Xem mục Check updates, không bấm cài. |
| D-091 | Auto-update: download/cài bản EXE thật, rollback | Chờ Thuận test tay | 16/16 feed/mock; chưa kiểm thử cài bản build thật | Dùng bản beta trên môi trường thử; lưu công việc trước khi install/restart. |
| D-092 | Khởi động: Core policy, backend readiness và lỗi | Đạt unit test | backendStartup 14/14; backendStartupFailure 4/4; omniGatewayStartupRetry 2/2 | Khi rảnh, mở dev bằng bun run start, đọc trạng thái và log. |
| D-093 | Khởi động: khôi phục vị trí/kích thước cửa sổ | Đạt unit test | windowBounds 16/16 | Di chuyển/resize rồi tự mở lại sau khi lưu công việc. |
| D-094 | Khay hệ thống: bật/tắt tạo tray, menu Quit kể cả IPC chậm | Đạt unit test | trayLifecycle 3/3 (Electron mocked) | Bật closeToTray, kiểm tra icon và menu; chưa bấm Quit. |
| D-095 | Đóng cửa sổ/thu khay, reopen, restart, Quit thật, rescue handoff | Chờ Thuận test tay | trayLifecycle 3/3; startup 20/20; chưa xác nhận chu trình thật trọn vẹn | Lưu công việc, xác nhận không có agent chạy; thu khay, mở lại, Quit rồi mở dev khi sẵn sàng. |

## IDE-only handoff — 07/12
- Muse độc quyền desktop capability cho OAuth. Session Desktop chỉ dùng IDE/source/test; không desktop_windows/session/click/screenshot/restart. Chỉ chạy connector read khi Muse xác nhận grant tương ứng, không tạo OAuth trùng.
- Store commit b02e9866cf28ae2611d77c741106914b14506980; avatars 1d1b6de6036b09dbc1daa11bf27d0e16fe5bf1f2 + bundled asset fix 9805f55c50f705b18ffc0b58013f5000e18b9f60; AI timeout 35a639c8f15bfcfb8f93ba574c00a5088ea998ed. Tất cả push/đối chiếu nhánh private backup/desktop-20261207.
- Test rủi ro để lại: Store signed isolated fixture cài → mở → update → rollback → gỡ, kiểm tra bảo toàn dữ liệu; avatar thực tế trên Dev; AI timeout trên một lượt fixture sau khi Muse kết thúc. Không gỡ package đang dùng hoặc chạy provider mất phí. Chưa full typecheck/build; số trạng thái checklist vẫn 46 unit-pass, 33 manual, 16 chưa hoàn thiện, 0 dòng lỗi đã biết.

## Ưu tiên mới 02:10 — Rich UI / Production core / Watchdog
- Rich UI: commit 44e76cb728dba272ebf463e5c1da9261543b7073; 7 suites, 63/63 PASS. Dùng renderer production RichUiBlock ở Dev route /#/test/rich-ui; thêm file input, JSON fixture lazy glob, preview 360/640/wide, format và đếm block hợp lệ; per-block React error boundary, nội dung thay thế an toàn. Thư mục tools/rich-ui-testbench/fixtures; Muse thêm JSON synthetic + screenshot/console error + kích thước. HTTP 127.0.0.1:5174 chưa có listener (curl exit 7); Muse có thể chạy bun run dev:web. Chưa xác minh Vite route/fixture glob, ảnh GPU/asset thật, xuất video hay độ đẹp trên browser. Không mở Desktop.
- Store/Harness custom/repo-to-package: 11 suites, 182/182 PASS sau sửa expectation ID nguồn chống collision trong repoToPackage (commit b29798dd2f7de295e324448f073dad7c5ea65448). Lần đầu 181 PASS/1 FAIL do expected ID cũ; giữ cơ chế hash nguồn, kiểm tra manifest và chữ ký Ed25519 của archive. Harness plugin stdio fixture thực thi/revoke; capsule signed, checkpoint không lặp phê duyệt; package manager signed fixture install/open/remove và update/restart/rollback. Customization plugin/skill/provider/agent 11 suites 53/53 PASS. Không chạy tài khoản thật, không suy ra production từ unit test. Rủi ro còn lại: import repo lạ chỉ fixture đã kiểm soát; không tự chạy script chưa được duyệt; cần Dev nghiệm thu cài/bật/gỡ, giữ dữ liệu, quyền mới, rollback, custom Harness/profile và adapter thật; kiểm tra provider grants sau khi Muse xác nhận.
- Watchdog D-095: commit f57afbe71890d622868f094e863b136c71c26a67, 6 suites 29/29 PASS (supervisor 3, termination 4, quitCleanup 6, tray 3, AppControl 5, mainThreadWatchdog 8). Opt-in Dev launcher bun run start:supervised theo dõi exit của bun run start, backoff tối đa 3 relaunch liên tiếp, native Quit xác nhận/Cancel, AppControl quit đã có sensitive consent, stop marker trong thư mục temp riêng (không secret), tránh duplicate restart, tránh relaunch khi Windows session-end/secondary instance. Main-thread watchdog cũ vẫn chỉ diagnostics. Không đăng ký service/autostart, không cưỡng ép kill, không restart Dev thật. Cần Thuận nghiệm thu trên fixture sau khi Muse xong: ordinary window close với closeToTray=false, process crash, 3 lần crash-loop, Cancel và Quit completely, restart không duplicate, logoff/shutdown; kiểm tra child electron-vite exit truyền lên bun launcher; packaged EXE supervision chưa triển khai. Không tự chuyển launcher mặc định trước nghiệm thu.
- Git private backup/desktop-20261207 đã đối chiếu mỗi nhóm. Không Billing/thẻ/mật khẩu, không deploy/review hãng, không secret ngoài DPAPI, không desktop capability. Giữ checklist 95 dòng cũ và bổ sung bằng chứng theo nhóm; không tự tăng số dòng hoàn tất. Hai ưu tiên cao nhất: renderer feedback loop và Store/Harness/customization/repo packaging. 

## IDE-only — bỏ xác nhận native trùng lặp (07/12)
- Bootstrap Tomny MCP mới omni-36e2bd4260cdff244a5470c1; đọc desktopOverlay.ts 120–152 thành công. GitHub trước đó chỉ đọc; toàn bộ thay đổi ở máy qua MTUI, không dùng desktop capability.
- D-080/083/086/088: thay ba showMessageBox của Gateway/App Control bằng yêu cầu trong renderer Tomny, Main giữ ID một lần + hạn + kiểm tra đúng main frame/webContents; chặn desktop input trong lúc yêu cầu chờ. Quyền chưa cấp bị từ chối, không tự duyệt; quyền hiện có được kiểm tra lại. Bỏ hẳn approveClose trong controller/overlay. Chỉ chuyển cửa sổ đã duyệt và gửi WM_CLOSE đến đúng HWND/PID/title của lease cũ còn sống; không nhấn hộp lưu hoặc force-quit. App Control quit đã cấp quyền dùng graceful restart, không đánh dấu watchdog dừng; direct_start kiểm tra quyền trước controller. Sign-out giữ phê duyệt từng lần. Native file picker, xác nhận chia sẻ/sửa file nhạy cảm và Quit hoàn toàn do chính người dùng (dừng watchdog) vẫn giữ riêng.
- Regression 8 suites 38/38 PASS (appPermissionPrompt 2, tomnyAppControl 6, desktopAgent 20 gồm 1 read-only Win32 enumeration, desktopControlConsent 1, desktopEmergencyShortcut 1, omniCapabilityMain 2, appTerminationSupervisor 4, tomnyAppGuide 2). IPC inventory chạy kèm: 2/3 PASS, 1 lỗi tồn đọng pet:state-changed không thuộc thay đổi này; tổng 40/41. Không thực thi đóng/thoát thật hoặc phê duyệt trên Dev, không restart vì Muse đang điều phối OAuth; cần nghiệm thu renderer prompt/Allow/Deny/revoke, chuyển hai app fixture có dữ liệu chưa lưu và kiểm tra restart/always allow thực tế. Không tự đóng các mục manual. Full typecheck/build chưa xác nhận.
- Cần tiếp tục AI config (temperature/top-p/context/fallback), profile sync/export và security theo wiring thật; không bật placeholder hoặc nới quyền.

## IDE-only — tiếp tục mục 2–7 sau ngắt luồng (07/12)
- Bootstrap mới xác nhận main HEAD 1155a5d54 (IPC/Pet), remote origin backup/desktop-20261207 trỏ cùng commit trước vòng này; remote tomny không có ref tương ứng. Working tree có thay đổi Cloud/Mobile/Web và nhóm khác, không stage toàn repo.
- Rich UI: parser cho phép bảng một cột; kiểm thử DOM xác nhận đủ ba giá trị. Sửa fixture mixed-invalid từ callout sang callouts đúng schema để kiểm tra giữ block hợp lệ khi gặp block lỗi. Thêm kiểm thử contract toàn bộ 15 fixture: 2 hợp lệ (mixed-invalid và scene-projectile), 13 fallback (12 envelope khác chuẩn v1 + missing-fields); chưa phải nghiệm thu render đẹp hoặc GPU. Sau sửa assertion rowheader, 3 suites 57/57 PASS; còn cảnh báo THREE_CJS_DEPRECATED. Không nới schema nhận code/action tùy ý.
- AI Config: timeout đã nối ở vòng trước (85/85); temperature/top-p/context/fallback vẫn chưa nối. Profile sync/export/opt-out/clear history vẫn disabled. Privacy sandbox/egress/audit còn thiếu, giữ bảo vệ mặc định. Store/Harness/RepoToPackage giữ kết quả fixture trước, chưa có nghiệm thu mới. Full typecheck thử qua MCP nhưng lỗi tool không trả kết quả; build chưa xác nhận. Không đánh dấu các mục này hoàn tất.

## IDE-only — vòng bổ sung code và test (07/12)
- IPC/Pet: 7/7 PASS, bỏ API Pet cũ, giữ Fishing Retreat; lỗi pet:state-changed đóng bằng test; 1155a5d54.
- AI Config: 24 PASS, 1 live-engine skip; local inference request áp dụng sampling, input byte cap, same-engine fallback; ea1a06fac. Không tuyên bố hỗ trợ mọi provider.
- Rich UI: 59/59 PASS, 15 fixture (11 preview hợp lệ sau chuyển đổi giới hạn, 4 từ chối), adapter chỉ Dev opt-in giữ JSON gốc; production layout giữ block hợp lệ và cô lập lỗi renderer; bảng cuộn có keyboard focus. Pendulum preview dùng reviewed asset pattern; không chạy raw Rapier/action/remote media, chưa nghiệm thu GPU/độ đẹp thật; 37ef913b3.
- Privacy: 18/18 regression + 1/1 focused DOM audit; có overlap với IPC và AI. Chỉ thống kê gần nhất theo thiết bị, không xuất secret. Không nới quyền; 9ba39ca69.
- Store: 16/16 integration và 3/3 unit; 10 signed archives hiện có (9 bản 1.0.1 + Calculator), release preflight yêu cầu thêm Blender đúng version và review; không ký/phát hành thật. 2daba9959.
- Hồ sơ: Muse triển khai song song; theo checklist của Muse 11/11 PASS cho export local, clear-history confirmation và tùy chọn; Cloud sync vẫn chưa có backend. Không tự thực hiện export/xóa thật.
- Typecheck root chạy hai lần qua MCP không trả kết quả (tool internal error); bun run package main 1800 modules built 35.47s, preload 24 modules built 250ms, renderer chưa hoàn thành do timeout (43.583s, killed). Không coi build/typecheck toàn repo là PASS, không restart app. Còn các adapter/provider, Cloud sync, Harness production đầy đủ, GPU/media, chính sách privacy toàn hệ thống, full build/typecheck.
- Tất cả nhóm commit riêng của phiên này đã đối chiếu remote private backup/desktop-20261207. Giữ các thay đổi khác đang làm của nhóm, không stage toàn repo.

## Danh sách ưu tiên tiếp theo

1. Rich UI: Muse khởi chạy web renderer, dùng testbench gửi fixture lỗi; sửa renderer theo JSON. Store/Harness/customization/repo-to-package: nghiệm thu tích hợp an toàn, sửa lỗi phát hiện, unit test + push từng nhóm. Watchdog: nghiệm thu fixture thật theo kế hoạch ở trên. Privacy workspace revoke đã sửa 29/29, chờ Dev.
2. Profile/AI config/privacy/adapter chưa xong: nối chức năng thật trước khi bỏ disabled; bổ sung test theo từng nhóm. Không bật Billing hoặc thay đổi policy bảo mật mặc định.
3. Bổ sung test còn thiếu Agents & Mesh, avatar, remote WebUI, About, System panels; ưu tiên mock IPC, không khởi động app thật.
4. Chờ Thuận: các dòng "Chờ Thuận test tay" ở bảng trên; OAuth theo thứ tự Asana MCP, Asana API, Slack, HubSpot MCP, Gmail (giữ grant), Drive, Calendar, Contacts, Sheets; HubSpot CLI bị chặn bởi DPAPI. Không bấm thay Thuận. App Control closeToTray, tray, Quit và updater chỉ tự test khi đã lưu công việc.

## Cập nhật 07:25 07/12 — Egress xong, typecheck toàn dự án PASS (Muse, run 06:50)
- Egress policy D-043/D-044: commit ec3494118 (egressPolicy, egressPolicyReader, semanticEgressGuard, PrivacySecuritySettings công tắc + allowlist editor). Muse kiểm chứng lại: egressPolicy 14/14, egressPolicyGuard 13/13, privacySecuritySettings 8/8, settingsNotActive 13/13 = 48/48 PASS. Mục privacy/egress không còn "thiếu" ở mức code+unit test; còn test tay trên app thật (đổi công tắc, sửa allowlist, gửi tin nhạy cảm) chờ Thuận.
- Typecheck toàn dự án: bunx tsc --noEmit OOM ở heap 4GB; chạy lại nền với NODE_OPTIONS=--max-old-space-size=12288 hoàn thành với log stdout/stderr rỗng → PASS trên working tree hiện tại. Đây là lần đầu full typecheck có kết quả xác nhận (trước đây tool MCP timeout/OOM). Build production (bun run package) hoàn thành: main 1802 modules/8.46s, preload 24 modules/56ms, renderer 14612 modules/1m13s (chỉ cảnh báo chunk/dynamic-import) → full build PASS lần đầu xác nhận trọn vẹn.
- Connector: Asana MCP + Asana API đã kết nối thật (Round 21); phiên Tomny unauthenticated từ 05:27 nên Slack trở đi chờ Thuận đăng nhập lại. Broker publicCallbackReady=true, ổ C còn ~9,8 GiB.
- Working tree còn 112 file modified chưa commit (06:38) — cần rà soát/commit theo nhóm ở vòng Desktop tiếp theo, không stage toàn repo.

## Desktop round — 07/12, sau restart
- MCP kết nối lại; Electron PID 22172 khác PID cũ 10008. Browser ready; Office/Automation/Music/Knowledge chưa cài; Blender PACKAGE_NOT_INSTALLED. Chưa nghiệm thu mở mọi package trên app. Native screenshot bị DESKTOP_FOREGROUND_CHANGED, sau đó phiên điều khiển không còn active.
- D-027: 3aadb2663, 59/59 PASS (5 suite); Runtime mở rộng in 67/67 PASS nhưng command timeout sau summary, không cộng vào số test exit 0. Provider thật chưa gọi; không Billing/thẻ/secret.
- Settings: 464f4e085, 5/5 PASS. Media preference báo thành công chỉ khi readback khớp, hiển thị rõ phạm vi PNG thực tế và các modality chưa nối. Rà soát nguồn/checklist 14 tab: Profile còn Cloud sync (D-003), Billing hoãn (D-006); Personal profile/secrets thiếu live acceptance; Models/Agents thiếu nghiệm thu tài khoản và config thật; Customize (Assistants/Skills/Hooks/Plugins/Connectors/Extensions) giữ kết quả fixture, thiếu install/execute/revoke thật; Pipeline còn D-027/028; AI Config D-029/030 cần engine; Display còn avatar/live rendering; Notification còn OS acceptance; Remote còn WebUI/MCP ngoài LAN; Resource còn telemetry/limit thật; Privacy giữ egress và grants đã nối, thiếu live acceptance; System còn file association/voice/Blender/GPU/startup/upload/office; About còn version/build live. Đây là rà soát nguồn và bằng chứng cũ, không phải nghiệm thu từng subtab.
- Harness D-028: 5786fd138, 4/4 PASS. Khóa test giới hạn JS/TS assertion và modifier trước Core mutation; không tuyên bố chống mọi cách lách hay sandbox production. Sandbox/type toàn diện/dual-model rollback chưa làm.
- D-030: curl 127.0.0.1:11434/v1/models exit 7; probe endpoint local cấu hình không kết nối. Không tải model hay chuyển provider.
- Store: giữ release preflight Blender 0.1.0 và dev archive đã kiểm ở vòng trước; chưa có production signing key được xác nhận, không ký giả, không thêm listing chưa ký, không phát hành. Quy trình chờ khóa: chủ sở hữu cấp khóa qua cơ chế bảo mật hiện có → pack đúng release target → kiểm chữ ký/manifest → duyệt catalog → thử install/connect/remove trong môi trường cô lập. Repo-to-package/customization vẫn chỉ có evidence fixture trước, chưa chạy live vòng này.
- Rich UI/scene3d: Dev testbench có sẵn 15 fixture, wide/640/360. 127.0.0.1:5174 không có listener (curl exit 7); desktop foreground changed, không dùng lối tắt vượt quyền. 0/45 nghiệm thu trực quan vòng này; giữ unit/fixture trước. Không restart hoặc khởi động thêm service trong lúc nhóm khác có thể đang sử dụng.
- Full typecheck vòng này chưa có kết quả vì tool internal error; không áp dụng PASS cũ cho commit mới.
- Tổng 68 test PASS exit 0 (59 media + 5 Settings + 4 Harness), không cộng suite timeout hay kết quả vòng trước. Chỉ stage file đúng phạm vi và push backup/desktop-20261207.

## Social Hub — vòng riêng 07/12/2026 (ngoài thống kê 95 dòng)

- [x] Baseline: 89/89 unit test (26 suite), backup 31e2d3e94 đã có trên remote private.
- [x] Phân loại: Social là app tùy chọn; không bắt buộc cho Chat, Home, Artifact hoặc Company. Không có Social tool đăng ký global trong Agent Runtime; giữ các IPC riêng và kiểm tra quyền tài khoản hiện có.
- [x] Source package com.tomni.social: manifest/permissions, entry riêng, gỡ menu lõi, route cũ thành cổng cài package; Main chỉ bật runtime khi package signed-first-party đã cài, tương thích, enabled, không revoked; đóng lease, timer, native view và DB khi deactivate. Giữ dữ liệu cũ.
- [x] Regression: 97/97 PASS (28 suite; 89 test Social cũ + 4 test boundary mới + 4 test lifecycle dùng chung), exit 0.
- [x] Build thử nghiệm: com.tomni.social 1.0.0, dev signature hiện có, 1.715.823 bytes, exit 0; output TEMP riêng, không thay catalog production.
- [ ] Nghiệm thu thực tế: desktop control session trả DESKTOP_OPERATION_FAILED dù quyền đã cấp; chưa mở được Social trên app thật, chưa test install/disable/uninstall/reinstall thật. Không restart hoặc vượt quyền khi các luồng khác đang hoạt động.
- [ ] Store production: cần ký/review catalog chính thức và nghiệm thu package đã cài; chưa công bố, không Billing, không ghi secret. Social API thật vẫn phụ thuộc provider/OAuth; không đánh dấu đã đồng bộ dữ liệu thật.
- [ ] Kiểm tra typecheck/build toàn Desktop sau thay đổi; bản build package riêng không thay thế bước này. Không tự đổi các tính năng khác trước khi Thuận duyệt phân loại.

## Round 34 — About/WebUI Settings tests + __APP_VERSION__ Vitest define (2026-12-07 11:05–11:20 +07)
- Scheduled run tomny-mcp-recovery-resume (10:50 slot): Tomny IDE MCP list-tools 85 tools OK, bootstrap omni-6ece43d749d6284e7b9d2694, main HEAD 038164b20 (Social package extraction) at start. Tomny authenticated (verified 11:02 +07, onlineVerified), app PID 22172 visible, settingsPermission=true. Broker health ok, credentials=4, publicCallbackReady=true, unregistered=[discord,trello,telegram,outlook,onedrive,dropbox,notion,zoom,figma,canva,shopify]. Owner active on Tabbit Slack API app page at start; Slack app User Token Scopes were trimmed and saved to channels:read + channels:history during this window (main-chat record 11:17), re-auth/acceptance paused and unverified — no desktop Connect clicks were driven from this background run. At 11:17 the owner stopped the main chat and moved the 5 ChatGPT streams to side-chat management; this run only finished its scoped code/test work and drove no ChatGPT tabs or desktop actions.
- Gap closed: AboutModalContent renders __APP_VERSION__ (defined only in electron.vite.config.ts), so it threw ReferenceError under Vitest and the About panel had no unit test; WebuiSettings tab routing was also untested (checklist priority: bổ sung test About/System/WebUI, About version/build live gap).
- Code: vitest.config.ts now defines __APP_VERSION__ from the repo-root package.json, mirroring electron.vite.config.ts. New tests/unit/settings/AboutModalContent.dom.test.tsx (7 tests: version badge from injected define, check-for-updates dispatches tomny-open-update-modal with source=about, prerelease Switch persists update.includePrerelease to localStorage and reads it back on mount, default off, update section hidden outside Electron while version/links remain, documentation/releases/official links open externally, bug-report opens FeedbackReportModal without an external URL) and tests/unit/settings/WebuiSettings.dom.test.tsx (4 tests: tab=mcp opens MCP tab, default and unknown tab values fall back to WebUI, SettingsPageWrapper wrapping).
- Tests: focused About+WebUI 11/11 PASS exit 0; full settings+social suite 25 files / 135 tests PASS (vitest-r34.out, 94.98s; stderr only pre-existing React act/ref warnings from other suites). Full-project tsc --noEmit (12 GB heap, tsc-r34 logs) ran 11:14–11:45 +07 overlapped with three incremental desktop typechecks from other streams and was stopped by this run to free RAM on the unstable machine; logs stayed empty (0 bytes) with no errors emitted, but that is not a PASS claim — the Desktop stream incremental typecheck (.omni/desktop-typecheck.tsbuildinfo) remains the typecheck gate for HEAD 038164b20.
- Connector acceptance unchanged: Asana MCP + Asana API live-connected (2/10 real-account), 0/33 fully closed; Slack next step remains one fresh Connect → Allow on Tabbit/Chrome laptop → Verify (auth_test/list_channels) now that app scopes are correct. No Billing, deploy, password change, or secret disclosure. Untracked vitest-r34/tsc-r34 logs left in repo root (MTUI blocks direct deletion).

## Backlog ý tưởng
- Package Fix (backlog, chưa triển khai): chỉ bắt đầu sau chuyển đổi phân loại lõi/package và các việc Desktop chính còn thiếu. Desktop: thu thập chỉ đọc bugcheck/dump, driver so OEM, startup, đĩa, RAM/GPU; xếp hạng chẩn đoán kèm bằng chứng; sửa an toàn có xem trước, đảo ngược, xin quyền và nhật ký; canh crash ngầm ở khay. Mobile qua Hub Cloud + app Mobile: đọc thông số/chẩn đoán từ xa, tự sửa trong phạm vi quyền; vượt quyền chuyển Guide mode. iOS chủ yếu chẩn đoán + hướng dẫn, Android thêm đường sửa bằng quyền người dùng cấp. Nghiệm thu nền: chẩn đoán lại ca crash 04:15 ngày 07/12/2026 bằng một lời gọi tool dưới 1 phút. Không triển khai Fix vòng này.

## Hàng đợi chuyển đổi phân loại (Thuận duyệt 07/12)
- Package: Browser, IDE, Document Studio, Design Studio, Automation Studio, Knowledge, Music Studio, Blender Support, Pet/Fishing Retreat, Calculator, Git Manager, Terminal, AI Challenge; Social đã tách ở luồng riêng, không làm lại.
- Lõi: Home Hub, Chat, Realtime, Company, Artifacts, Library, History, Plan, Scheduled Tasks, Notifications, Models, Agents & Mesh, Harness, Memory, Store, Connector Manager, Skill/Plugin Manager, Local/Cloud Runtime, Account & Settings, Security & Permissions.
- Mỗi package kiểm tra manifest, quyền riêng, lifecycle bật/tắt/gỡ, tool theo package, giữ dữ liệu cũ; unit test trước/sau và commit riêng. Chưa đánh dấu chuyển đổi chỉ dựa trên thư mục hoặc route.
- Rà soát vòng 11:19: Router.tsx có route /ide và /browser qua DefaultPackageRoute; /knowledge và /settings/pet chuyển Store; /git vẫn lazy-load trực tiếp GitSettings từ renderer lõi; /music chuyển studio theo feature flag. Release targets có Browser, IDE, Automation, Knowledge, Pet, Document Studio, Design Studio, Blender; Calculator có danh tính trong release catalog preflight. Cần kiểm chứng manifest/quyền/runtime từng mục; không đổi Company khỏi lõi. Không tuyên bố các package đã nghiệm thu.
- Vòng 11:19: Tomny chính bootstrap được. Máy báo 2067508 KiB RAM khả dụng trên 16534840 KiB tổng; probe timeout 39303ms. Typecheck thu hẹp (.omni/desktop-focused-typecheck.json, node heap 1024 MB) vẫn trả lỗi MCP nội bộ. Desktop windows trả DESKTOP_OPERATION_FAILED. Không có ảnh mới hay xác nhận OAuth/provider thật, Rich UI vẫn 0/45. MTUI có báo database is locked. Giữ bằng chứng 68/68 ở .omni/desktop-round-evidence-tests.json vòng trước; không tính là test mới. Billing hoãn, không ký giả hoặc deploy. Các mục Settings, D-027 còn lại, Model/Agent/OAuth, connector Slack→HubSpot→Google, Harness/Store, D-030 và chuyển đổi package chưa hoàn tất.
