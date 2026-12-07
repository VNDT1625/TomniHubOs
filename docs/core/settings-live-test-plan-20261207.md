# Settings — kế hoạch nghiệm thu thật 07/12/2026 (D3-1)
14 tab builtin theo SettingsSider. Ghi PID/build, giá trị gốc; đổi một tùy chọn trên fixture; kiểm tra hiệu lực nơi sử dụng và đọc lại từ service khi đóng/mở Settings; khôi phục giá trị gốc và xác nhận lại. Không coi switch đổi màu là PASS. Ảnh chỉ lưu sau khi kiểm tra không lộ bí mật; ghi tên, kích thước, thời điểm. Không restart/quit, xóa dữ liệu thật, cấp OAuth hoặc mở port trong phiên này.
 
| Tab | Bước thử | Kết quả kỳ vọng | Giới hạn / TEST THẬT |
|---|---|---|---|
| 1 Hồ sơ (profile) | Đọc tên; đổi offline-first/opt-out trên fixture; xuất JSON | Đúng tài khoản, đọc lại và khôi phục tùy chọn; JSON che secret | Logout/login, xóa lịch sử fixture; sync thiếu backend |
| 2 Gói cước (billing) | Đọc hạn mức, mở lại | Không hiện quota giả; trạng thái chưa hỗ trợ rõ | Billing hoãn, không thanh toán |
| 3 Cá nhân hóa (personal) | Đổi trường hồ sơ vô hại; tạo memory/secret giả | Hồ sơ được dùng, memory đúng phạm vi; secret chỉ hiện trạng thái; khôi phục | Thu hồi secret/memory fixture |
| 4 Models & Agents (model) | Đọc provider/quota; tạo agent nháp | Danh sách thật, lưu cấu hình agent nháp | Desktop-1; OAuth/provider/model có phí |
| 5 Tùy chỉnh (capabilities) | Assistants, Skills, Hooks, Plugins, Connectors, Extensions: lọc/xem nháp | Danh sách đúng; nháp lưu hoặc hủy đúng; lỗi/Retry rõ | Desktop-2/4; cài/gỡ, hook thật, OAuth |
| 6 Bộ vận hành (pipeline) | Harness fixture, đổi stage/logic/toolset | Agent fixture chọn đúng harness; mở lại 3 phần đúng, khôi phục | Desktop-2; D-027 Desktop-1 |
| 7 Cấu hình AI (aiconfig) | External CLI autoReturn/fallback; local temperature/top-P/byte/token/fallback; idle timeout | Đọc lại đúng; runtime dùng đúng tùy chọn trên engine hỗ trợ; sai endpoint báo lỗi; khôi phục | Chỉ dùng engine/CLI fixture; không gọi provider có phí |
| 8 Giao diện (display) | Theme/font/màu Markdown/avatar thử | Chat và sidebar đổi thật; mở lại đúng; phục hồi theme cũ | Không thay CSS lạ hoặc xóa theme |
| 9 Thông báo (notification) | Đổi banner/sound/quiet hours, phát thông báo fixture | Banner/sound đúng quy tắc, đọc lại và khôi phục | Không thay notification source thật |
| 10 Kết nối từ xa (webui) | Đọc MCP URL/monitor, kiểm tra WebUI fixture | Client đã xác thực đọc được, client ẩn danh bị chặn | Không bật public port hoặc thay auth |
| 11 Tài nguyên máy (resource) | Đọc CPU/RAM; thử preset fixture | Dashboard cập nhật, budget áp dụng đúng, khôi phục | Không tạo tải cao trên máy đang chạy |
| 12 Bảo mật (privacy) | Đọc chính sách; whitelist miền giả trên môi trường cô lập | Guard từ chối miền ngoài whitelist, audit đã che; phục hồi | Không giảm bảo vệ thật, không revoke thư mục đang dùng |
| 13 Cấu hình chung (system) | closeToTray và autoPreviewOfficeFiles: đọc, đổi, đọc lại, khôi phục; ngôn ngữ; timeout; xem inventory | Tool status/settings_get khớp; hide_to_tray/show cùng PID; UI ngôn ngữ đổi; timeout đúng; preview file thử | GPU/restart/startup, quit, file association, cleanup, tải model: TEST THẬT |
| 14 Giới thiệu (about) | Đọc version; đổi prerelease fixture và mở lại | Version khớp build metadata; toggle lưu/khôi phục; update modal nhận cấu hình | Không tải/cài cập nhật; kiểm tra version sidebar và About nếu lệch |

## Tool app control
Đọc status/settings_get trước. settings_permission_request không truyền purpose; cần grant của người dùng. settings_set chỉ khi grant có hiệu lực. Đọc lại, thử hide_to_tray, status khi ẩn, show cùng PID, khôi phục từng giá trị. Không dùng quit/direct_start. Không giành lease đang có của agent khác.

## Cổng đóng gói
22:30 (+07) checkpoint sạch, commit chọn lọc và push backup; sau 22:45 không mở việc mới. Bất kỳ mục nào thiếu bằng chứng ghi chưa đạt, không suy diễn từ unit test. Không push lại ảnh nhạy cảm hay thay đổi của luồng khác.
