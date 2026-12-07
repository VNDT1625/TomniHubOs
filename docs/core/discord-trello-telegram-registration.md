# Đăng ký Discord, Trello, Telegram — pilot chỉ đọc

Không tạo app thật trong vòng code. Tên dưới đây là đề xuất; dùng thông tin
chính chủ nếu portal yêu cầu. Không đăng Marketplace, không Billing.
Callback OAuth2 chung (Discord, Trello): https://omni-mcp.xyz/v1/oauth-mcp/callback
Telegram không dùng callback OAuth.

## Discord — Tomny Discord Read
1. Mở https://discord.com/developers/applications, New Application, nhập tên,
   chấp nhận điều khoản nếu đồng ý. General Information: kiểm tra tên app.
2. OAuth2 > Redirects: Add Redirect, nhập callback chính xác, Save Changes.
   Dùng confidential authorization-code flow, không implicit. Lấy Client ID
   và Client Secret trong OAuth2. Không dùng Bot Token cho connector Discord.
3. Pilot chỉ yêu cầu identify và guilds. Installation: không mời bot vào
   server, không yêu cầu bot/applications.commands, Administrator hoặc
   privileged intents. Nếu portal có Install Link, chọn None cho app này.
4. Khai báo provider discord trong cấu hình local: credentialRef discord;
   scopes identify, guilds; tools get_me, list_guilds. Giữ nguyên các URL
      authorize/token/resource theo adapter. Mẫu local-dpapi-providers.example.json
   đã thu hẹp về hai quyền này; KHÔNG thêm guilds.members.read hoặc connections.
   Không tự sửa cấu hình của connector đã kết nối. Scope consent được gửi
   trong URL OAuth của broker, không chỉ do URL Generator trên portal.
5. Nhập Client ID/Secret bằng công cụ bên dưới. Sau khi reload được phép,
   Connect, kiểm tra consent chỉ hai quyền; thử get_me/list_guilds,
   kiểm tra không có quyền gửi tin nhắn, không đọc email. Disconnect local
   và revoke ở Discord Authorized Apps khi cần.
Nguồn: https://docs.discord.com/developers/topics/oauth2

## Trello — Tomny Trello Read
1. Mở https://trello.com/power-ups/admin. Tạo app/Power-Up entry nếu chưa có,
   Name Tomny Trello Read; chọn workspace test do mình quản lý; điền
   email hỗ trợ/tác giả/website chính chủ nếu bắt buộc. Không nhập URL giả
   hoặc công bố Power-Up; không cần UI iframe cho app backend độc lập.
2. Chọn app > OAuth 2.0 tab, tạo/cấu hình OAuth 2.0 client,
   Client security type: Confidential. Chọn quyền app không giới hạn vào
   một Power-Up nếu portal phân biệt loại app và use case được phép.
3. Thêm Authorized redirect URI chính xác như trên. Quyền đọc:
   read:member:trello (profile), read:board:trello (boards, lists, cards),
   read:organization:trello (workspaces); offline_access để refresh.
   Không chọn write hoặc admin scope. Không chọn token API key cũ/OAuth1,
   không dùng Jira OAuth3LO client thay thế Trello client.
4. Lấy OAuth2 Client ID và Client Secret; nhập vào DPAPI provider trello.
   Adapter hiện ghim auth.atlassian.com/authorize và auth.atlassian.com/oauth/token
   và dùng trello.com/1/. Giữ nguyên scopes và 5 tools trong mẫu provider.
5. Sau Connect: kiểm tra get_me/list_boards/list_lists/list_cards/list_workspaces
   trên dữ liệu test, chỉ đọc, refresh và revoke. Nếu tab OAuth2 không có
   hoặc tài khoản không có quyền, ghi blocker, không tự tăng quyền.
Nguồn:
https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-client-configuration/
https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-confidential-client-usage/

## Telegram — Tomny Telegram
1. Mở https://t.me/BotFather đúng tài khoản xác thực. Gửi /newbot, nhập
   display name Tomny Telegram, username riêng kết thúc bằng bot (chọn tên
   chưa bị dùng, ví dụ TomnyReadBot nếu còn trống).
2. BotFather cấp Bot Token; không có OAuth2 client ID/secret, scope hoặc
   redirect URI. Giữ group privacy mode bật; không bật inline/business
   mode, không mời làm admin mặc định. Chỉ thêm bot vào chat test nếu
   cần; không thay thế bot Telegram voice đang hoạt động.
3. Nhập một Bot Token vào DPAPI provider telegram. Bot token có quyền
   rộng với bot; giới hạn chỉ đọc là do allowlist broker, không phải
   giới hạn token của Telegram. Không dùng token trong URL/chat/log.
4. Sau reload được phép, thử get_me; nếu cần thử get_chat,
   get_chat_member_count, get_chat_administrators với chat hợp lệ mà bot
   có quyền truy cập. Không gọi sendMessage, getUpdates, setWebhook.
   Không tăng quyền admin nếu một thao tác bị từ chối.
5. Nếu token lộ, tự revoke/rotate trong BotFather, cập nhật DPAPI có chủ ý.
Nguồn: https://core.telegram.org/bots/tutorial
https://core.telegram.org/bots/features
https://core.telegram.org/bots/api

## Lưu DPAPI

Mở Windows PowerShell trực tiếp, cùng Windows user chạy broker, từ repo:
    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider discord
    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider trello
    powershell.exe -NoProfile -File cloud/tools/register-d067-client.ps1 -Provider telegram

Discord/Trello nhập hai prompt ẩn; Telegram chỉ một prompt Bot Token.
Không nhập qua MCP/chat/transcript. Script ghi CurrentUser DPAPI, kiểm tra
định dạng theo adapter, bảo toàn entry khác và không ghi đè nếu thiếu -Replace.
Không gọi mạng. Không mở vault để in secret. Self-test dùng vault tạm:
    powershell.exe -NoProfile -NonInteractive -File cloud/tools/register-d067-client.ps1 -SelfTest

Sau khi lưu, kiểm tra cấu hình local đúng phạm vi, reload broker theo quy trình
được phép; kiểm tra health/unregistered, consent, đọc, refresh (OAuth) và
disconnect/revoke. Đối với bot Telegram, test quyền đọc riêng, không ghi đè
token đã dùng nếu chưa chủ động quyết định. Xem d067-registration-guide.md
cho Outlook/Dropbox/Notion và lưu ý bảo mật chung. Không thay đổi Billing/deploy.
