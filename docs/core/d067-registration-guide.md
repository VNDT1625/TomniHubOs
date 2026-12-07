# D-067 — Hướng dẫn đăng ký Outlook, Dropbox, Notion

Trạng thái: code sẵn sàng đăng ký, chưa tạo app hoặc cấp quyền thật. Dùng cùng một
redirect URI chính xác (không thêm dấu / cuối, không dùng localhost):

https://omni-mcp.xyz/v1/oauth-mcp/callback

Các tên app dưới đây là đề xuất; nếu tên bị trùng, thêm hậu tố do Thuận chọn.
Không cấp thêm quyền để vượt qua lỗi. Không cần kích hoạt Google Cloud Billing.

## 1. Outlook

- Console: https://entra.microsoft.com/ (Identity > Applications > App registrations).
- New registration. Name: Tomny Outlook Read.
- Supported account types: Personal Microsoft accounts only. Adapter đang ghim
  authority /consumers; không đổi sang /common hoặc quyền tài khoản tổ chức.
- Redirect URI: Web, giá trị chính xác ở đầu tài liệu. Register.
- Authentication: kiểm tra Web redirect, tắt implicit access/ID token grants,
  không bật public client flows. Không thêm callback thừa.
- API permissions > Add a permission > Microsoft Graph > Delegated permissions:
  User.Read, Mail.ReadBasic, offline_access. User.Read mặc định nếu đã có thì giữ.
  offline_access là quyền làm mới phiên; nếu giao diện không có mục riêng,
  adapter đã yêu cầu scope này trong OAuth. Không thêm Mail.Read, Mail.Send,
  Mail.ReadWrite hoặc Application permissions.
- Overview: lấy Application (client) ID, không dùng Object ID hay tenant ID.
- Certificates & secrets > Client secrets > New client secret.
  Description: Tomny local broker; chọn thời hạn ngắn phù hợp pilot (ví dụ 90 ngày
  nếu portal cho phép). Add. Dùng trường Value, không dùng Secret ID.
- Lưu hai giá trị ngay bằng script ở mục 4 với Provider outlook.
- Nếu tài khoản không có quyền đăng ký, tenant yêu cầu admin hoặc portal yêu cầu
  thêm điều kiện, dừng và ghi nhận; không tạo tài nguyên Azure trả phí.
- Đọc thử sau cấp quyền: get_me, list_messages; tối đa 25 mục thông tin thư,
  không đọc body/attachment, không gửi thư.

Nguồn: https://learn.microsoft.com/graph/auth-register-app-v2
; https://learn.microsoft.com/entra/identity-platform/how-to-add-redirect-uri
; https://learn.microsoft.com/graph/permissions-reference
; https://learn.microsoft.com/graph/auth-v2-user

## 2. Dropbox

- Console: https://www.dropbox.com/developers/apps (Create app).
- API: Scoped access. Type of access: App folder (pilot giới hạn thư mục app).
  Lưu ý: không đọc toàn bộ Dropbox; Full Dropbox là lựa chọn rộng hơn cần duyệt
  riêng, có thể phải tạo app mới nếu loại quyền không đổi được.
- Name: Tomny Dropbox Read. Chọn tài khoản cá nhân nếu được hỏi. Create app.
- Settings > OAuth 2 > Redirect URIs: thêm chính xác URI ở đầu tài liệu, Add.
- Permissions: chỉ chọn account_info.read và files.metadata.read; Submit/Save.
  Không bật files.content.read/write, sharing hoặc team scopes. Không tạo
  generated access token để thay cho OAuth.
- Settings > App key và App secret (Show nếu cần): đây là client ID/secret.
  Lưu bằng script mục 4 với Provider dropbox.
- Giữ Development status cho thử nghiệm cá nhân. Chưa xin Production approval.
  Adapter tự gửi token_access_type=offline và PKCE S256.
- Sau cấp quyền: get_me, list_folder; giới hạn 25 mục, không tải nội dung file.

Nguồn: https://developers.dropbox.com/oauth-guide
; https://www.dropbox.com/developers/documentation/http/documentation

## 3. Notion

- Console: https://www.notion.so/my-integrations (Developer portal; đăng nhập).
- Build > Public connections > Create new connection. Không chọn Internal/PAT.
- Connection name: Tomny Notion Read.
- Development workspace: workspace mà Thuận sở hữu/quản lý.
- Redirect URI(s): chính xác URI ở đầu tài liệu.
- Installation scope: Selected workspaces only cho pilot, chọn đúng workspace
  thử nghiệm. Theo tài liệu hiện tại, lựa chọn này không đổi được sau khi tạo;
  nếu định phân phối rộng/Marketplace, phải chọn Any workspace hoặc tạo
  connection mới sau khi duyệt riêng. Không đăng Marketplace lúc này.
- Capabilities: chỉ Read content; bỏ Update content, Insert content,
  Read/Insert comments; User capabilities: No user information.
- Nếu portal yêu cầu logo, website, support email, company, privacy policy,
  terms hoặc mô tả: dùng thông tin chính chủ đã công bố và được duyệt.
  Mô tả đề xuất: "Read shared Notion page content in Tomny Hub with user consent."
  Chưa xác nhận URL policy/support; nếu bắt buộc, dừng, không điền URL giả.
  Không cần template, webhook hoặc Marketplace listing cho pilot.
- Create; Configuration: lấy OAuth client ID, OAuth client secret (không dùng
  installation token). Lưu bằng script mục 4 với Provider notion.
- Sau khi Connect, chỉ chọn các trang test trong page picker; lưu ý các trang
  con cũng có thể được chia sẻ. Thử search_pages, get_page, list_blocks.
  Adapter không cần scope OAuth dạng chuỗi; quyền được cấu hình trong portal.

Nguồn: https://developers.notion.com/guides/get-started/public-connections
; https://developers.notion.com/docs/authorization
; https://developers.notion.com/reference/capabilities

## 4. Lưu thông tin xác thực bằng DPAPI (chỉ trên máy Thuận)

Script cũng hỗ trợ Discord, Trello và Telegram. Xem
[guide đăng ký bổ sung](discord-trello-telegram-registration.md).

Mở Windows PowerShell trực tiếp, cùng Windows user đang chạy broker, không dùng
MCP, remote shell, livestream, ghi transcript hoặc chia sẻ màn hình. Tắt clipboard
history/sync nếu dùng clipboard; xóa clipboard sau khi nhập. Không truyền giá trị
thật trong tham số, biến môi trường, file JSON, Git hay tin nhắn.

Chạy từ thư mục repo. Lệnh không chứa thông tin xác thực:

    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider outlook
    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider dropbox
    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider notion

Mỗi lần chạy nhập Client ID/App key và Client secret/App secret tại hai prompt
ẩn ký tự. Chỉ chạy lệnh cho app đã đăng ký. Script không gọi mạng; kiểm tra dữ
liệu, mã hóa DPAPI CurrentUser và ghi nguyên tử đúng vault đang được broker đọc:
%LOCALAPPDATA%\TomnyPublisher\connector-clients-v1.dpapi
Không tạo file chứa plaintext. Giữ nguyên entry khác, không tự ghi đè entry đã
có. Chỉ dùng -Replace nếu chủ động thay credential đúng provider; kiểm tra
lại app và thu hồi credential cũ sau nghiệm thu. Không chạy song song với
công cụ quản lý vault khác. Nếu vault lỗi/không giải mã được thì dừng, không xóa.
Nếu Windows chặn script theo policy, xem xét chính sách/chữ ký với người quản lý;
không tắt chính sách toàn hệ thống. DPAPI bảo vệ trên Windows user này, không
chuyển file sang máy/user khác như một secret portable.

Tự kiểm tra script mà không mở vault thật:
    powershell.exe -NoProfile -NonInteractive -File cloud/tools/register-d067-client.ps1 -SelfTest

Khi đã lưu, yêu cầu reload broker local bằng quy trình được phép (không restart
Desktop/Gateway tùy tiện; start-dev-broker không reload một broker đang healthy).
Kiểm tra /health bằng CA local, không tắt TLS; provider phải không còn trong
unregistered. Dùng Settings > Connectors > provider > Connect trên Desktop,
đăng nhập trực tiếp và đồng ý đúng quyền. Kiểm tra trạng thái Connected, một
lần đọc và refresh khi hết hạn; kiểm tra từ chối write và disconnect. Thu hồi
quyền tại portal/tài khoản nhà cung cấp nếu muốn dừng hẳn (disconnect local
không đồng nghĩa đã thu hồi grant upstream).

## 5. Checklist người dùng

- [ ] Outlook: app personal, Web callback, 3 delegated scopes, DPAPI entry.
- [ ] Dropbox: scoped App folder, 2 scopes, callback, DPAPI entry.
- [ ] Notion: public OAuth, workspace pilot, Read content, callback, DPAPI entry.
- [ ] Xác minh các giá trị công khai/legal nếu portal yêu cầu; không tự suy đoán.
- [ ] Reload broker có quyền, kiểm tra unregistered và callback readiness.
- [ ] Nghiệm thu từng tài khoản thật: consent, read, refresh, disconnect/revoke.
- [ ] Giữ Cloud pilot và Billing ở trạng thái chờ duyệt riêng.

Không ghi mã bí mật, ảnh portal có secret, OAuth code/state hay grant vào báo cáo.
