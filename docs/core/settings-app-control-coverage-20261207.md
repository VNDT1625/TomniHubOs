# Báo cáo phủ App Control cho 14 tab Cài đặt — 07/12/2026

## 1. Kết luận điều hành

- Workspace MCP dùng `C:\NDT\PJ`; mọi đường dẫn repo trong lượt này đặt dưới `TomniHubOS\...`.
- Backup remote hiện tại: `d949a3436b497b3700177f623ff948dbd58e6057`; `git ls-remote` xác nhận đúng hash.
- Bốn file được yêu cầu không còn thiếu trên backup: `ModelModalContent.tsx` nằm trong commit `23b31e83eeabf8179c97ef4ad2b399818b9f64a5`; `SystemModalContent/index.tsx`, hai locale Settings, file sinh i18n key và DOM test nằm trong commit `d38f22c0edc11e89209ef4e0329d19b28d1ce19d`. Cả hai commit đều là tổ tiên của remote backup. Không tạo commit trùng.
- Delta còn lại của đúng 4 file trong main worktree (ModelModalContent, SystemModalContent, en-US/settings.json, vi-VN/settings.json) đã được đối chiếu, commit chọn lọc trong `7abd24327cfe6fff487f8f0a0ae51dffe8a96566` và push thành công. Không stage file khác; `i18n-keys.d.ts` đã có trong commit `d38f22c0`.
- App Control hiện chỉ có hai key Cài đặt có thể đọc/ghi: `closeToTray` và `autoPreviewOfficeFiles`. Không có thao tác điều hướng tab. Các chức năng còn lại được đánh dấu CHƯA THỂ KIỂM THỬ qua App Control, không đánh đồng với PASS.
- Quyền điều khiển cửa sổ cục bộ không được dùng làm đường vòng. Không chạy desktop input/screenshot trong lượt này.

## 2. Bằng chứng App Control đã chạy thật

Trạng thái đầu phiên: PID `33952`, `packaged=false`, `visible=true`, `minimized=false`, `settingsPermission=true`, tài khoản đã xác thực online.

| Phép thử | Thao tác | Đọc lại từ backend | Kết quả |
|---|---|---|---|
| Close to tray | `false → true` | `settings_get(closeToTray)=true, persisted=true`; `status.closeToTray=true` | PASS |
| Ẩn ứng dụng | `hide_to_tray` | `status.visible=false`, PID 33952 | PASS |
| Hiện ứng dụng | `show` | `status.visible=true`, PID vẫn 33952 | PASS |
| Khôi phục close to tray | `true → false` | `settings_get=false, persisted=false` | PASS |
| Office preview | `true → false` | `settings_get=false` | PASS |
| Khôi phục Office preview | `false → true` | `settings_get=true, persisted=true` | PASS |

Hai giá trị cuối cùng đã trở về đúng giá trị ban đầu. Không cần restart.

### Guide

- `guide_start(flow=close_to_tray)` trả `state=requested`; `guide_status` trả `rendererReported=displayed`.
- Guide được hủy ngay sau khi xác nhận.
- Guide hiện có các flow `close_to_tray`, `sign_in`, `sign_out`; không có route/tab navigation. Vì vậy chưa chứng minh được Guide mở được 14 tab Cài đặt.
- Ngoại lệ trực quan Display: sau khi `desktop_request_permission` trả `granted=true`, `desktop_session_start` tạo phiên trực tiếp cho cửa sổ Tomny PID 33952. Ảnh nền cho thấy đang ở Cấu hình AI. Dùng desktop click chỉ để kiểm tra trang Giao diện (không có Guide navigation); sidebar chuyển highlight sang Giao diện nhưng tiêu đề/nội dung vẫn là Cấu hình AI ở hai ảnh liên tiếp. Đánh dấu điều hướng/nội dung Display **FAIL**; không đổi theme/avatar. Gọi `desktop_session_stop`, xác nhận `desktop_session_status.active=false`.

### Phạm vi schema App Control hiện có

`tomny_app_control` có `status`, `auth_status`, `settings_permission_request`, `settings_get`, `settings_set`, `hide_to_tray`, `show`, `quit`, `guide_start/status/cancel`, `direct_start`. Enum key của `settings_get/set` chỉ có `closeToTray` và `autoPreviewOfficeFiles`. Không có `settings_navigate`.

## 3. Bảng phủ 14 tab và mục con

Nguồn thứ tự tab: `SettingsSider.BUILTIN_TAB_IDS`. Nội dung mục thử lấy từ `settings-live-test-plan-20261207.md` và các control đang có trong trang Settings.

| # | Tab / mục con cần kiểm tra | App Control: đọc/đổi/điều hướng | Kiểm thử thật và bằng chứng | Thao tác cần bổ sung |
|---:|---|---|---|---|
| 1 | Hồ sơ người dùng: đọc tên; offline-first/opt-out; xuất JSON; JSON phải che secret | Chưa có | Chưa thể chạy: schema không có profile operation; không có readback | `profile_get`, `profile_set_fixture`, `profile_export_fixture`, `settings_navigate(profile)` |
| 2 | Gói cước & Chi tiêu: đọc hạn mức/quota; mở lại trang; trạng thái chưa hỗ trợ | Chưa có | Chưa thể chạy; không có billing operation | `billing_summary_get`, `billing_quota_get`, `settings_navigate(billing)` |
| 3 | Cá nhân hóa: sửa trường hồ sơ vô hại; memory fixture; trạng thái secret; khôi phục | Chưa có | Chưa thể chạy; không có personalization/memory operation trong App Control | `personalization_get/set_fixture`, `memory_fixture_create/delete`, `secret_status_get`, `settings_navigate(personal)` |
| 4 | Models & Agents: provider/quota; tạo agent nháp; cấu hình OAuth | Chưa có | Chưa thể chạy qua App Control; không có model/agent operation | `models_list`, `provider_quota_get`, `agent_draft_create/update/delete`, `oauth_client_config_get/set/clear(providerId)`, `settings_navigate(model)` |
| 5 | Tùy chỉnh: Assistants, Skills, Hooks, Plugins, Connectors, Extensions; lọc/xem/lưu hoặc hủy nháp | Chưa có | Chưa thể chạy; không có customization operation | `customization_catalog_list`, `customization_item_get`, `customization_draft_save/discard`, `settings_navigate(capabilities)` |
| 6 | Bộ vận hành: Harness fixture; Pipeline/stage; Execution Logic; Toolset; mở lại và khôi phục | Có một phần trong code; chưa có live tool trong phiên MCP | Source có `harness.list/get/catalog/create/rename/archive`; `harness.get` chỉ trả metadata, không trả pipeline/mechanism overrides; `harness.rename` chỉ sửa tên. Chưa kiểm tra live qua App Control | Bổ sung `harness_profile_get` trả full draft đã lọc secret + `harness_profile_update(id, revision, fullDraft)` có xác nhận và readback; export/import fixture và `settings_navigate(pipeline)` |
| 7 | Cấu hình AI: External CLI autoReturn/fallback; local temperature/top-P/byte/token/fallback; idle timeout | Chưa có | Chưa thể chạy; không có AI-config key trong App Control | `ai_config_get/set_fixture`, `idle_timeout_get/set`, `settings_navigate(aiconfig)` |
| 8 | Giao diện: theme/font/màu Markdown/avatar; chat và sidebar; mở lại; phục hồi | Chưa có | Chưa thể chạy; cần thao tác đọc/đổi và xác nhận trực quan | `display_theme_get/set_fixture`, `display_font_get/set_fixture`, `markdown_style_get/set_fixture`, `avatar_fixture_set`, `settings_navigate(display)` |
| 9 | Thông báo: banner/sound/quiet hours; phát notification fixture; đọc lại và khôi phục | Chưa có | Chưa thể chạy; nhóm Notifications hiện chỉ có đọc thông báo gần đây/tóm tắt, không có cấu hình Settings | `notification_settings_get/set_fixture`, `notification_fixture_emit`, `settings_navigate(notification)` |
| 10 | Kết nối từ xa: MCP URL/monitor; client xác thực đọc được; client ẩn danh bị chặn | Chưa có | Chưa thể chạy; không có remote-settings operation | `remote_config_get`, `mcp_monitor_get`, `remote_client_probe(authenticated/anonymous)`, `settings_navigate(webui)` |
| 11 | Tài nguyên máy: CPU/RAM; preset; budget; dashboard cập nhật; khôi phục | Chưa có | Chưa thể chạy qua App Control. System Manager có đọc metrics/process/storage nhưng không có thao tác cấu hình preset trong Settings | `resource_metrics_get`, `resource_preset_get/set_fixture`, `resource_budget_get/set_fixture`, `settings_navigate(resource)` |
| 12 | Bảo mật & Quyền riêng tư: policy; whitelist miền giả; guard từ chối; audit che; phục hồi | Chưa có | Chưa thể chạy; không có policy/whitelist fixture operation trong App Control | `security_policy_get`, `whitelist_fixture_add/remove`, `security_guard_probe`, `audit_log_get_masked`, `settings_navigate(privacy)` |
| 13 | Cấu hình chung: closeToTray; autoPreviewOfficeFiles; language; startOnBoot; GPU; prompt/idle timeout; save upload; workDir/logDir; inventory | Một phần | PASS thật: closeToTray và autoPreviewOfficeFiles, gồm hide/show cùng PID và khôi phục. Các mục còn lại chưa có key/API App Control, chưa test | Mở rộng `settings_get/set` cho `language`, `startOnBoot`, `hardwareAcceleration`, `promptTimeout`, `agentIdleTimeout`, `saveUploadToWorkspace`; thêm `system_info_get`, `system_inventory_get`, `settings_navigate(system)` |
| 14 | Giới thiệu: version/build metadata; prerelease fixture; update modal nhận cấu hình; không tải/cài update | Chưa có | Chưa thể chạy; không có about/update-settings operation | `about_version_get`, `update_channel_get/set_fixture`, `update_modal_preview`, `settings_navigate(about)` |

**Tổng phủ App Control:** 1/14 tab có mục đã kiểm tra live (System); trong tab đó có 2 key Settings đã đủ đổi/đọc lại/khôi phục. 13 tab còn lại chưa có thao tác App Control tương ứng. Đây là giới hạn công cụ, không phải kết luận các trang UI bị lỗi.

## 4. Đối chiếu Tomny Check 316–350 và 353

- SettingsSider xác nhận thứ tự 14 tab: `profile, billing, personal, model, capabilities, pipeline, aiconfig, display, notification, webui, resource, privacy, system, about`.
- Theo thông tin quản lý đã cung cấp, ID `319` là mục con dưới Models & Agents.
- Nếu dãy `316–329` được cấp tuần tự theo đúng thứ tự SettingsSider thì mapping tương ứng sẽ là: 316 Profile, 317 Billing, 318 Personal, 319 Models & Agents, 320 Customize, 321 Harness, 322 AI Config, 323 Display, 324 Notifications, 325 Remote, 326 Resources, 327 Privacy & Security, 328 System, 329 About. Mapping này là **suy ra theo thứ tự**, chỉ ID 319 đã được quản lý xác nhận; chưa có registry trong repo để xác nhận các ID còn lại.
- Không tìm thấy registry/label của các ID `330–350` và `353` trong workspace repo. Không tự gán nhãn cho các ID này. Cần chuyển danh sách ID → tên check từ Tomny Check để hoàn tất đối chiếu từng nút con.

## 5. Kết quả unit test liên quan — không thay thế live App Control

| Suite | Kết quả | Ghi chú |
|---|---:|---|
| SystemModalContent DOM | 7/7 PASS | Load, save/readback, lỗi tải và retry |
| ProviderOAuthClientConfigCard prototype | 4/4 PASS | Component độc lập, chưa gắn vào OAuth Accounts Modal/Main contract |
| HarnessCenter DOM | 2/2 PASS | Sửa Pipeline/Toolset/Execution trong một revision; import schema v1 thành draft |
| Lint các file System/Model/test | 0 lỗi, 1 cảnh báo | Cảnh báo `oxc(no-map-spread)` ở ModelModalContent dòng 162; không phải lỗi mới của phần System |

### OAuth Client ID — điểm nghẽn tích hợp

- OAuth Accounts Modal hiện đã có trường Client ID, Client Secret, quota project/scope, save/clear và đọc metadata cấu hình.
- Nhưng Main contract trong code đang dùng `kind: OAuthProviderKind`, chưa phải hợp đồng mới `providerId` ≤160 ký tự. `ProviderOAuthConfiguration` hiện trả `clientSource: env/user` và `clientIdHint`; UI hiện ẩn form khi `clientSource=env`, nên chưa cho người dùng ghi đè client mặc định.
- Client ID input hiện chưa được che như mật khẩu. Client Secret input là password; cấu hình trả về chỉ có cờ `hasClientSecret`, không trả secret/token rõ.
- Component prototype 4/4 PASS chưa tích hợp vào Modal và không được coi là hoàn tất. Không sửa pipeline OAuth/token/refresh trong vòng này.
- Việc tiếp theo: Desktop-1 chốt Main IPC theo `providerId` và trạng thái `missing/saved/default`; sau đó tích hợp UI, bật ghi đè default, clear về default, link hướng dẫn từng provider và test IPC mock đúng contract.

## 6. Việc cần chuyển sang tab App Control

1. Thêm `settings_navigate(tabId, childId?)` hoặc Guide navigation có route/anchor rõ ràng; hỗ trợ đủ 14 tab.
2. Mở rộng `settings_get/set` theo danh sách key đã khai báo trong từng tab; mỗi lần set phải đọc lại từ backend và hỗ trợ khôi phục fixture.
3. Bổ sung thao tác fixture có phạm vi riêng cho profile, memory, customization, Harness, notifications, display, remote, resources, security và About; không dùng dữ liệu thật hoặc hạ bảo vệ.
4. Trả kết quả cấu trúc có `requestedValue`, `persistedValue`, `effectiveStatus`, `restoredValue`; không trả secret/token rõ.
5. Cung cấp registry ID → label cho Tomny Check 316–350 và 353 để đối chiếu từng nút, không dựa vào suy đoán thứ tự.

## 7. Giới hạn an toàn

Không dùng `quit`, `direct_start`, restart, GPU restart, startup mutation, file association, cleanup, tải model, OAuth thật, public port, thay đổi whitelist thật hoặc revoke workspace trong lượt này. Desktop mouse/screenshot chỉ được dùng một lần cho kiểm tra trực quan Display sau khi desktop permission được cấp; không dùng thay thế App Control cho các phép đọc/ghi Settings. Theme/avatar không bị thay đổi.

## 8. Cập nhật Desktop-3 — 08/12/2026, lượt 00:49–01:06 (+07)

Phần này thay thế số liệu trạng thái cũ ở mục 1–6, giữ các mục cũ làm lịch sử kiểm thử.

- Checkpoint Guide: `41224fe8`. OAuth UI: `14d54b409`. Harness/readback và model mặc định: `277502877`. Các commit đã được push fast-forward lên hai remote.
- Guide: 14 tab có anchor, 56 anchor control/section literal không trùng trong source (gồm alias close_to_tray). 25/33 descriptor runtime có anchor source tương ứng; không đồng nghĩa Guide điều hướng được. DOM test cho 14 tab, System và default model đạt; static test chống trùng/thiếu anchor đạt.
- Runtime PID 11492, settingsPermission=true. Catalog trả 33 descriptor, đọc lại 33/33 thành công, 8 lần ghi/đọc lại/khôi phục xác nhận lưu trữ; không tính các giá trị che/redacted là đã kiểm tra chức năng. Catalog runtime chưa có đủ 234 mục người dùng yêu cầu; không tìm thấy inventory đầy đủ để gán ID cho 201 mục còn lại.
- Cài đặt gốc đã được phục hồi, bao gồm trạng thái chưa có persisted key bằng reset. closeToTray ban đầu bị guard SHOW_BEFORE_DISABLING_TRAY khi cửa sổ ẩn; gọi show rồi khôi phục false thành công. Cửa sổ hiện visible=true, khác trạng thái ban đầu minimized/hidden. Không restart, OAuth thật, thao tác bảo mật nhạy cảm hay tải model.

| Descriptor runtime (đọc thành công) | Guide target | Anchor | Kiểm thử ghi và phục hồi |
|---|---|---|---|
| system.closeToTray | settings.system.closeToTray | Có trong source | false → true → false |
| system.autoPreviewOfficeFiles | settings.system.autoPreviewOfficeFiles | Có trong source | false → true → false |
| notification.enabled | settings.notification.enabled | Có trong source | Chỉ đọc; chưa thử ghi |
| notification.cronEnabled | settings.notification.cronEnabled | Chưa có | Chỉ đọc; chưa thử ghi |
| system.keepAwake | settings.system.keepAwake | Chưa có | false (unset) → true → reset (unset) |
| system.saveUploadToWorkspace | settings.system.saveUploadToWorkspace | Có trong source | false (unset) → true → reset (unset) |
| system.promptTimeout | settings.system.promptTimeout | Có trong source | Chỉ đọc; chưa thử ghi |
| system.agentIdleTimeout | settings.system.agentIdleTimeout | Có trong source | Chỉ đọc; chưa thử ghi |
| aiconfig.tomnyIdleTimeoutSeconds | settings.aiconfig.tomnyIdleTimeoutSeconds | Có trong source | Chỉ đọc; chưa thử ghi |
| profile.offlineFirst | settings.profile.offlineFirst | Có trong source | Chỉ đọc; chưa thử ghi |
| profile.trainingOptOut | settings.profile.trainingOptOut | Có trong source | Chỉ đọc; chưa thử ghi |
| profile.language | settings.profile.language | Có, route system | Chỉ đọc; chưa thử ghi |
| privacy.egressStrict | settings.privacy.egressStrict | Có trong source | Chỉ đọc; chưa thử ghi |
| privacy.allowedDomains | settings.privacy.allowedDomains | Có trong source | Chỉ đọc; chưa thử ghi |
| privacy.secretMasking | settings.privacy.secretMasking | Có trong source | Chỉ đọc; chưa thử ghi |
| privacy.yoloMode | settings.privacy.yoloMode | Có trong source | Chỉ đọc; chưa thử ghi |
| display.theme | settings.display.theme | Có trong source | dark → light → dark |
| display.colorScheme | settings.display.colorScheme | Chưa có | unset → dark → reset (unset); schema mismatch, storage only |
| display.zoomFactor | settings.display.zoomFactor | Chưa có | 1 (unset) → 1.05 → reset (unset) |
| display.uconDisplay | settings.display.uconDisplay | Có trong source | Chỉ đọc; chưa thử ghi |
| display.markdownTextColors | settings.display.markdownTextColors | Có trong source | Chỉ đọc; chưa thử ghi |
| display.markdownTextStyles | settings.display.markdownTextStyles | Có trong source | unset → heading italic → reset (unset) |
| display.defaultApps | settings.display.defaultApps | Có, route system | Chỉ đọc; chưa thử ghi |
| browser.openLinksInApp | settings.display.openLinksInApp | Chưa có | Chỉ đọc; chưa thử ghi |
| workspace.pasteConfirm | settings.system.pasteConfirm | Chưa có | Chỉ đọc; chưa thử ghi |
| system.defaultWorkspace | settings.system.defaultWorkspace | Có trong source | Chỉ đọc; chưa thử ghi |
| webui.allowRemote | settings.webui.allowRemote | Có trong source | Chỉ đọc; chưa thử ghi |
| webui.enabled | settings.webui.enabled | Có trong source | Chỉ đọc; chưa thử ghi |
| webui.port | settings.webui.port | Chưa có | Chỉ đọc; chưa thử ghi |
| model.defaultMode | settings.model.defaultMode | Chưa có | Chỉ đọc; chưa thử ghi |
| model.defaultModel | settings.model.defaultModel | Có trong source | Chỉ đọc; chưa thử ghi |
| display.wallpaper | settings.display.wallpaper | Có trong source | Chỉ đọc; chưa thử ghi |
| display.customCss | settings.display.customCss | Có trong source | Chỉ đọc; chưa thử ghi |

### Handoff và giới hạn

- App Control: chưa có settings_navigate; Guide chỉ công bố close_to_tray/sign_in/sign_out. Bổ sung 201 mục còn lại theo inventory 234 được xác nhận, bao gồm các thao tác fixture ở mục 3. Chưa có audit_log_get_masked ở runtime dù UI có anchor và action metadata. Bốn descriptor read-only mới trong source (system.backgroundSleepMetrics, resource.state, resource.systemMetrics, webui.status) đã có anchor nhưng chưa được runtime hiện tại công bố. Cần đối chiếu sau khi chạy build mới.
- Đối chiếu các descriptor thiếu anchor: notification.cronEnabled (chưa tìm thấy toggle tại Settings), system.keepAwake (scheduled tasks), display.colorScheme (UI chỉ dùng default, schema Main light/dark/system không khớp; phép ghi chỉ xác minh lưu trữ), display.zoomFactor (khác fontSize), browser.openLinksInApp (chưa tìm thấy control Settings), workspace.pasteConfirm (paste dialog ngoài Settings), webui.port (chưa thấy input tương ứng), model.defaultMode (chat UI). Không tạo anchor giả. profile.language và display.defaultApps nằm ở route system, cần đồng bộ route Main. Không sửa phần Main/App Control ngoài phạm vi.
- OAuth: form duy nhất dùng providerId, masked input, metadata source/maskedClientId, overwrite/default/clear; bỏ chỉ dẫn biến môi trường/restart Codex, thêm hướng dẫn Google và GitHub. Main registry hiện chưa cung cấp client fields cho grok-cli và glm (project token), chuyển Desktop-1; chưa xác minh đăng nhập thật. Test mock logo vì vendor asset không có trong worktree; không coi đây là xác minh build thật.
- Harness Settings: `HarnessCenter` dùng IPC `list/create/update/archive`; create/update đọc lại danh sách và chỉ báo thành công khi id/revision/nội dung khớp. Mismatch/readback failure giữ draft và báo lỗi; model mặc định hội thoại Tomny có save/readback/retry và giữ lựa chọn đã lưu dù model tạm không còn trong catalog. App Control source có `harness.list/get/catalog/create/rename/archive`; `harness.get` chỉ trả id/name/revision/toolsetId/executionId/stageCount, không trả pipeline hay mechanismOverrides; `harness.rename` chỉ cập nhật tên qua backend. Vì vậy chưa thể kiểm chứng readback đầy đủ hoặc lưu tùy chọn custom qua App Control. Không có `tomny_app_control` tool trong danh sách MCP hiện tại nên không thực hiện live read/write; cần App Control bổ sung `harness_profile_get` (full safe draft) + `harness_profile_update(id, revision, fullDraft)` có xác nhận và readback. Chưa kiểm chứng chạy pipeline/harness thật.
- Test lượt này: OAuth + cutover 20/20; Harness, Local AI, System, default model, Guide 23/23; chạy lại 5 suite có anchor mới 18/18. Các lượt chồng lặp không cộng thành số test độc lập. Cảnh báo React autoSize từ mock Harness và một số lint có sẵn không ngăn test; chưa chạy typecheck/build toàn dự án. Không có ảnh mới trong lượt này.

## 9. Cập nhật Desktop-3 — 08/12/2026, Mốc 4 (kiểm tra live runtime)

### Snapshot runtime

- PID `5112`, `packaged=false`, `visible=true`, `minimized=false`, `closeToTray=false`, `settingsPermission=true`.
- `auth_status`: `unauthenticated`; không thực hiện OAuth hoặc thao tác yêu cầu tài khoản online.
- Catalog đọc trực tiếp từ App Control: `settings_catalog=42` descriptors; `settings_actions_catalog=29` manual workflows; `settings_entity_catalog=30` operations; `audit_log_get_masked` có sẵn. Đây là các loại catalog khác nhau, có thể chồng lặp; tuyệt đối không cộng thành số chức năng duy nhất hoặc coi là đủ 234.
- Source guide ghi 24 entity operations tại checkpoint 01:20, nhưng runtime hiện trả 30. Dùng kết quả runtime làm bằng chứng live và giữ chênh lệch 24/30 làm việc cần đối soát source/build.

### Phủ theo 14 tab — catalog và route thật

`settings_navigate(tabId)` đã được gọi riêng cho từng tab; `guide_status` đều trả `rendererReported=displayed`; mỗi guide được hủy sau khi xác nhận.

| # | Tab | Settings descriptors | Manual workflows | Route |
|---:|---|---:|---:|---|
| 1 | Profile | 3 | 0 | PASS |
| 2 | Billing | 0 | 2 | PASS |
| 3 | Personal | 0 | 1 | PASS |
| 4 | Models | 2 | 4 | PASS |
| 5 | Capabilities | 0 | 2 | PASS |
| 6 | Harness / Pipeline | 0 | 0 | PASS |
| 7 | AI Config | 1 | 1 | PASS |
| 8 | Display | 10 | 0 | PASS |
| 9 | Notification | 3 | 0 | PASS |
| 10 | WebUI | 4 | 8 | PASS |
| 11 | Resource | 6 | 0 | PASS |
| 12 | Privacy | 4 | 0 | PASS |
| 13 | System | 9 | 8 | PASS |
| 14 | About | 0 | 3 | PASS |
| **Tổng** | | **42** | **29** | **14/14** |

### Kiểm tra thay đổi → đọc lại → khôi phục

| Descriptor | Giá trị ban đầu | Thử nghiệm và readback | Khôi phục |
|---|---|---|---|
| `display.zoomFactor` | `1`, `persisted=null` | Set `1.05`, `verified=true`; `settings_get=1.05` | `settings_reset` → `1`, `persisted=null`, `verified=true`; đọc lại khớp |
| `system.autoPreviewOfficeFiles` | `true`, `persisted=true` | Set `false`, `verified=true`; `settings_get=false` | Set lại `true`, `verified=true`; đọc lại `true`, `persisted=true` |

Không để lại thay đổi cấu hình thử nghiệm.

### Entity, audit và giới hạn kiểm thử

- Runtime entity catalog có 30 operation: Harness 6; Personal 3; MCP 3; Provider 3; Agent 2; Assistant 5; 9Router 2; Provider OAuth 2; Model Consumer 4.
- Harness: `harness.list` trả `[]`; có `harness.get` nhưng không có `harness.update`. Không thể kiểm thử lưu/đọc lại/khôi phục full Pipeline, Toolset và mechanism overrides qua App Control. Không sửa file App Control.
- Audit aggregate: `allow=11`, `rewrite=0`, `block=0`, `sampleSize=11`, `truncated=false`. Chỉ nhận số tổng hợp, không đọc log cá nhân.
- `guide_validate(tabId=profile)` được yêu cầu nhưng `rendererReported=null` sau khi poll; đã hủy. Vì vậy 14/14 PASS chỉ chứng minh route được renderer hiển thị, chưa chứng minh đủ anchor/control DOM hoặc 234 chức năng.
- Đã tìm trong repository: chỉ thấy tham chiếu đến yêu cầu canonical inventory 234 ở `app-control-agent-guide-20261207.md`; không có danh sách ID→tên đầy đủ và không có registry Tomny Check ghi được cho nodes 357–364. Không thể tạo 234 dòng bằng suy đoán.
- Lịch sử từ các lượt trước: baseline từng ghi 2/234 chức năng chạm được (232 thiếu); checkpoint sau ghi 33/234 được runtime công bố và 8 đã live-tested. Các số lịch sử này chưa được đối chiếu với stable ID của inventory canonical; không lấy 42 descriptors hiện tại để suy ra 42/234.

### Kết luận Mốc 4

- PASS: 14/14 tab route; 2/2 phép thử setting live đổi/đọc lại/khôi phục; audit aggregate đọc được.
- Có catalog runtime: 42 descriptors, 29 workflows, 30 entity operations; không coi các nhóm là 101 chức năng duy nhất.
- CHƯA ĐẠT: bảng đối chiếu từng chức năng trong inventory 234; DOM exact-anchor validation; Harness full-draft update/readback; OAuth live do runtime chưa đăng nhập.
- Không dùng desktop input/screenshot, không thay đổi privacy/security policy, remote exposure, billing, OAuth credential, resource policy hoặc dữ liệu cá nhân.
