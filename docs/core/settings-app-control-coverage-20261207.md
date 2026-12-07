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
| 6 | Bộ vận hành: Harness fixture; Pipeline/stage; Execution Logic; Toolset; mở lại và khôi phục | Chưa có | Chưa thể chạy live qua App Control. Unit DOM test riêng đạt 2/2, không thay thế kiểm thử thật | `harness_profile_list/get/create/update/archive`, `harness_catalog_list`, `harness_export/import_fixture`, `settings_navigate(pipeline)` |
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
