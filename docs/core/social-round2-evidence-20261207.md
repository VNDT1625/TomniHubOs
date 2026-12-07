# Social — vòng 2, 07/12/2026
## Checklist
- [x] Vòng 1 xác minh git log và remote: 038164b2076b2ffa8de1a2d26ea4542216536396, backup/social-20261207 trùng hash; 89/89 trước tách, 97/97 sau tách (28 suite). Social là package tùy chọn, không phải phụ thuộc Chat; account/feed/reels/messages và native host riêng.
- [x] Vòng 2: socialNativeLifecycle.test.ts 7/7 PASS exit 0; 6 ca thiếu từng quyền và 1 ca vòng đời mô phỏng (22 IPC, đăng xuất, disable/enable/uninstall). Lệnh: node node_modules/vitest/vitest.mjs run tests/unit/social/socialNativeLifecycle.test.ts --reporter=verbose.
- [ ] Rerun toàn bộ và typecheck: MCP internal error; typecheck dùng NODE_OPTIONS=--max-old-space-size=12288 và node node_modules/typescript/bin/tsc --noEmit --pretty false; chưa có PASS/FAIL. MCP phụ không được cấp quyền.
- [ ] Desktop PID 22172, granted=true, direct session active lần đầu; ảnh bị che nội dung; lần sau DESKTOP_OPERATION_FAILED; Quick Test Windows ENOENT .tomni/quick-test/assets.json. 0/4 tab nghiệm thu thật, không có ảnh hợp lệ, không restart.
- [ ] Social chưa có trong LOCAL_DEV_PACKAGE_IDS. Thay đổi thử và test đã undo do không lấy được kết quả test. Cần thêm Social vào Dev allowlist có test, merge metadata Dev riêng và bật opt-in chính thức; không thay catalog production hay vượt quyền.
- [ ] AI tools: chưa expose, cần consent/owner binding/thu hồi theo package. Adapter mặc định trả SOCIAL_CONNECTOR_UNAVAILABLE hoặc SOCIAL_SEND_MESSAGE_TRANSPORT_UNAVAILABLE; API thật chờ credential/OAuth/review; không giả dữ liệu.
- [ ] Production: signing env chưa cấu hình trong shell MCP, chưa xác nhận khóa/quyền phát hành. Chưa phát hành.
- [ ] Bảng phân loại toàn bộ chức năng chờ Thuận duyệt; không chuyển đổi chức năng ngoài Social.
## Release candidate metadata (chưa ký/chưa duyệt)
ID com.tomni.social; version 1.0.0; publisher com.tomni; app single; module social; trusted-react app.js; surface apps/social; pinnable; artifact com.tomni.social-1.0.0.tomny; permissions network.access, social.accounts.manage, social.feed.read, social.reels.read, social.messages.read, social.messages.send. Build dev vòng 1 1.715.823 bytes.
## Release gates
- [ ] Typecheck Desktop, regression đầy đủ.
- [ ] Build riêng Social bằng signing production đã cấp qua cơ chế an toàn; không tạo secret.
- [ ] Verify integrity, signature, publisher, engine compatibility và manifest 6 quyền.
- [ ] Review catalog và release target chính thức; không tự duyệt.
- [ ] Cài/bật/tắt/gỡ qua Store, kiểm tra IPC bị thu hồi và lưu ảnh bốn tab bằng workspace evidence.
- [ ] Publish chỉ khi đầy đủ quyền, review và bằng chứng.
Checklist Desktop chung đang được chatgpt-desktop-0712 giữ lease; dùng file riêng này để tránh ghi đè. Không Billing, không secret, không thay đổi luồng khác.
