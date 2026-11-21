# Kiến trúc Remote Telegram & Thiết kế Điều khiển Laptop bằng Giọng nói (Voice-to-Agent)

> **Tài liệu Tham chiếu Kỹ thuật TomniHubOS**  
> **Trạng thái:** CURRENT (Telegram Remote Text Channel, nhận tin nhắn thoại và chuyển thành chữ với nút xác nhận) / TARGET (STT cục bộ, công cụ điều khiển máy, gửi ảnh chụp màn hình)  
> **Chủ đề:** Điều khiển từ xa an toàn qua Telegram Bot, chuyển đổi Voice-to-Text (STT) và thực thi lệnh Agent trên hệ điều hành cục bộ.

---

## Xem lại mã xác minh Telegram trong Desktop (CURRENT code/unit, 31/10/2026)

Sau khi chủ máy duyệt pairing, `TelegramChannelService.approve()` lưu **chỉ HMAC** của mã xác minh và ngân sách tối đa 5 lần thử vào file trạng thái, giữ mã OTP rõ **chỉ trong bộ nhớ Main** trong tối đa 5 phút. `TelegramConfigForm` hiển thị danh sách người đang chờ cùng thời điểm hết hạn và nút **Xem lại mã xác minh**. IPC `telegram.native.verifications` chỉ trả về metadata không chứa mã; `telegram.native.verification.reveal` đòi tài khoản Desktop hợp lệ, egress được cấp, và challenge chưa hết hạn/chưa sử dụng. Nhấn xem lại không tạo quyền Telegram, không gửi OTP qua Telegram, không ghi mã rõ xuống đĩa.

Nếu Electron Main khởi động lại khi challenge chưa hết hạn, mã rõ không thể truy xuất từ HMAC; lần nhấn **Xem lại** cấp **mã thay thế**, cập nhật HMAC tại Main, giữ nguyên thời điểm hết hạn và số lượt thử đã dùng. Nhập mã đúng từ chính Telegram ID trong chat riêng mới cấp quyền; sau khi dùng hoặc vượt số lần thử, không thể xem lại. Nếu quá hạn, người dùng gửi `/start` trong Telegram để yêu cầu ghép nối mới. Trạng thái CURRENT dựa trên mã nguồn và unit tests; chưa xác minh UI trực tiếp với bot production sau restart.

## Kiểm chứng bộ nhớ STT A/B/C thực tế (30/10/2026)

**CURRENT (code/unit; cần restart Desktop mới để dùng):** Bản ghi STT nằm trên **đĩa của Desktop**, tại `app.getPath('userData')/tomny-core/channels/telegram-stt.json`, chia riêng theo Telegram speaker ID. Sau nút **✅ Đúng & thực hiện**, `TelegramChannelService` gọi `PersonalSttStore.confirmApprovedVoice(original, approved)` và **await** ghi đĩa **trước khi** chuyển câu đã xác nhận cho Agent, không phụ thuộc Agent thành công. Bản ghi cục bộ gồm:
- **A:** tần suất từ trong câu được duyệt, tối đa 100 từ, bao gồm danh sách phụ `english`; không lưu âm thanh hay toàn bộ câu dưới A. Phần đối chiếu sau STT chủ yếu sử dụng tên tiếng Anh/công nghệ; chỉ khi bật `enableVocabularyHints` mới đưa từ đã lưu vào prompt nhận dạng Whisper (mặc định tắt vì benchmark 49 voice thấy WER xấu đi khi thêm prompt).
- **B:** tối đa 32 câu/lệnh đã được duyệt (<=160 ký tự, không có dữ liệu nhạy cảm); chỉ gợi ý khi câu mới đủ gần và không thay đổi hành động/ý phủ định.
- **C:** tối đa 48 cặp `STT nghe sai → câu người dùng duyệt đúng` (<=160 ký tự, không có dữ liệu nhạy cảm). Nếu xác nhận đúng nguyên văn, C **không** tăng. C chỉ gợi ý tự động cho cùng câu nghe sai sau khi chuẩn hóa và vẫn cần người dùng xác nhận.
- Từ chối lưu dữ liệu có token/OTP/password/URL/email, số dài, hoặc câu quá hạn mức. Profile bị xóa khi chủ máy revoke tài khoản Telegram.
- **Lệnh kiểm chứng:** người dùng Telegram đã được ghép cặp gửi `/stt` (hoặc `/sttstatus`) **trong chat riêng với bot**, bot đọc **file đã lưu trên đĩa** rồi hiện số từ A, English, số câu B, số cặp C, 12 từ phổ biến, trạng thái bật/tắt gợi ý Whisper. Lệnh không gọi Agent/LLM. Tin tạm xác nhận cũng hiển thị A/B/C có học hay không và hướng dẫn `/stt`.
- **Đã sửa độ bền:** serialize thao tác ghi cùng file để khi xác nhận hai voice đồng thời không xung đột `.tmp` và không mất lượt học. Unit test kiểm tra đọc lại tệp sau khi restart store và lưu A/B/C hai voice đồng thời; chưa xác nhận file thuộc tiến trình Desktop hiện đang chạy trên máy thực tế. Cần restart Desktop nếu đang chạy binary/cấu hình cũ; không tự dừng tiến trình có Agent đang hoạt động.

## Telegram text → Browser/Windows Computer Use (CURRENT code/test; PARTIAL live, 31/10/2026)

**Quyền**: Desktop Settings → Channels → Telegram → chọn Tomny Agentic, Permission Mode YOLO, bật `Điều khiển Browser và Windows từ Telegram` và đồng ý trong hộp thoại. Cấu hình `assistant.telegram.computerControl` mặc định không có/false; chỉ Main đọc từ ProcessConfig. Tin Telegram không thể bật quyền. Tắt công tắc hoặc đổi Permission Mode khiến phiên cũ với quyền khác **từ chối nhận lệnh mới**, yêu cầu `/new`; lệnh đang chạy trước khi đổi quyền cần được dừng riêng. Không nâng quyền âm thầm cho các backend ACP/Codex. Công cụ mở app/cửa sổ vẫn xin phép ngay trên Windows, timeout phiên điều khiển theo Desktop MCP. Quyền này chỉ thích hợp với máy có người chấp thuận tại chỗ, chưa phải unattended remote access.

**Tạo phiên**: Telegram Channel `readSettings()` lấy cả `permissionMode` và `computerControl` từ Main, `sessionFor()` chỉ đặt `session_mode:full-access`, `super_mode:true`, `permission_scopes:['browser.control']`, `capability_grants:['surface.browser']` nếu đồng thời có Tomny Agentic + bật công tắc + chế độ yolo/full-access. Mọi trường hợp khác vẫn `workspace-write`. NativeConversationService `contextIdentityFor()` đưa các grant vào runtime; `resolveCoreSuperCapabilities()` khi đủ quyền chọn `tomny-browser-control` và `tomny-desktop-control`. Mọi quyền mới chỉ áp dụng phiên `/new`.

**Ví dụ text Telegram**: “Mở YouTube” → Agent dùng `browser_open` với `https://www.youtube.com/` → phải kiểm tra tool response/tab thực tế → gửi kết quả qua Telegram. “Mở Notepad và ghi câu chào” → `desktop_launch_app` (Windows approval) → `desktop_windows` → `desktop_session_start` (consent một cửa sổ) → `desktop_type` → `desktop_screenshot` hoặc kiểm tra có kiểm soát → báo kết quả; không tuyên bố thành công chỉ vì đã gọi tool. `browser_open_external` yêu cầu xác nhận URL riêng.

**Bằng chứng**: Test Telegram text→conversation.extra→contextIdentityFor, điều kiện deny/allow, revoke, Browser MCP trực tiếp, desktop MCP localhost. Chưa có bằng chứng một lượt bot Telegram production thực sự mở Chrome/Notepad vì không thay đổi phiên/bot production và không bypass Desktop consent. STT nằm ngoài phạm vi thử nghiệm này.

## Đồng bộ tiến trình Agent từ Overview sang Telegram (CURRENT code/test; PARTIAL live)

Telegram nay dùng cùng `conversation.response` / `conversation.completed` với Overview. Khi **chính cuộc trò chuyện Telegram đã ghép cặp** bắt đầu lượt Agent, bot gửi các mốc riêng: khởi tạo phiên, đã gửi yêu cầu, Agent đang chạy, **mỗi tool call có `call_id` mới là một tin nhắn**, hoàn thành và câu trả lời. Tool `ToolMap` nội bộ bị bỏ qua; cùng `call_id` đổi trạng thái không tạo thêm tin. Thông báo tool được diễn đạt thành hành động tiếng Việt sử dụng cùng bộ mô tả của Overview, ví dụ `tomny_read` với tệp công khai thành **“📖 Đang đọc README.md”**; các bước tìm kiếm, trình duyệt, bàn phím và quy trình đều có nhãn theo ý nghĩa. Chỉ basename của tệp thuộc danh sách định dạng thông thường, đã kiểm tra tên nhạy cảm và giới hạn ký tự, được hiển thị. Không gửi đường dẫn đầy đủ, truy vấn, câu lệnh, URL, nội dung gõ, `description`, `result_display` hay đầu ra model. Tool không có tên tệp an toàn sẽ hiển thị hành động chung. Lượt chat không thuộc Telegram, sự kiện ẩn và sự kiện đến sau khi kết thúc đều bị từ chối.

Lịch sử **Agent** được giữ lại sau khi trả lời; các tin tạm trong giai đoạn **STT trước xác nhận** vẫn được xóa như trước. Tin tiến trình được gửi bất đồng bộ, tuần tự mỗi chat và giãn cách khoảng 1,05 giây để giảm lỗi Telegram rate limit. Giới hạn 24 tool-call thông báo/lượt; khi vượt, bot thông báo xem các bước còn lại ở Overview. Không tự thực thi tool hoặc thay đổi quyền; quyền MCP và xác nhận Desktop giữ nguyên.

Đã có kiểm thử luồng event, dedupe, chống lộ tham số, cách ly hội thoại, thứ tự tin và giữ lịch sử. Chưa restart ứng dụng đang chạy hoặc kiểm tra Telegram bot production sau build mới.

### Đồng nhất bước tool cho các ACP/Codex Agent (CURRENT code/unit, PARTIAL live, 31/10/2026)

Các ACP Agent như OpenClaw/OpenCode có thể gửi `tool_call`/`tool_call_update` với **title dạng câu có khoảng trắng** (ví dụ `Read fixture file`), không nhất thiết tên MCP đơn giản dạng `tomny_read`. Codex có item `fileChange`, `fileRead`, `webSearch`. Hub Overview và Telegram dùng `toolActionDescription` để phân loại các tên bước này thành đọc/chỉnh sửa/tìm kiếm/chạy lệnh/trình duyệt, giữ nguyên `call_id` và trạng thái bắt đầu/hoàn thành. Bộ lọc Telegram không còn bỏ qua tên ACP vì chứa dấu cách. Không bao giờ xuất lệnh shell, title tự do, URL, nội dung nhập, đầu ra hoặc đường dẫn đầy đủ; chỉ basename thông thường đã qua sàng lọc được hiển thị.

**Kiểm chứng:** `tests/unit/system/hubToolOverview.test.ts`, `tests/unit/tomni-gateway/telegramForwardReply.test.ts`, `tests/unit/tomni-gateway/telegramVoice.test.ts` và acceptance adapter. Những gì Agent không phát ra `tool_call` thực tế sẽ không được tạo thành bước giả. Chưa kiểm tra trực tiếp với tất cả CLI Agent trên bản Desktop mới.

### Phân tích treo và khởi động lại (CURRENT điều tra, PARTIAL khắc phục)

- **Bằng chứng runtime 20:21 ngày 31/10:** Tomny báo `openclaw.cmd acp did not complete the ACP handshake within 15 seconds`, kết thúc bằng `EXECUTION_THREW_ERROR`. Adapter đã đổi hạn bắt tay OpenClaw riêng thành 45 giây, vẫn giữ 15 giây cho ACP khác. Kiểm tra smoke `initialize + session/new` chạy thật thành công trong khoảng 11,7 giây khi Gateway đang chạy; không chứng minh độ ổn định dưới tải.
- **Bằng chứng OpenClaw log trước đó 18:22:** `OPENCLAW_SESSION_WRITE_LOCK_TIMEOUT` khi file session bị khóa 60 giây. Đây là **một tình trạng khác** có thể khiến phiên Agent ngưng trả lời; không có bằng chứng nó trực tiếp gây lỗi ACP 20:21. Không tự xóa `.lock` hay kill Gateway khi có tác vụ đang chạy.
- **Điểm nghẽn code:** `poll()` xử lý từng update tuần tự. Trước đây nhánh `Nhờ AI đề xuất` cho STT `await recoverVoiceText` ngay trong callback; nếu model treo, toàn vòng nhận tin bị giữ chờ. Lệnh AI recovery đã được tách bất đồng bộ; phép thử xác nhận `/status` vẫn tới được khi `recoverVoiceText` không kết thúc.
- Hàng đợi Agent/STT riêng từng chat được giới hạn năm lượt và **cố ý giữ tuần tự** để không thực thi lệnh song song ngoài ý muốn; khi một tác vụ bị kẹt, các yêu cầu kế tiếp có thể chờ. Bổ sung cảnh báo log sau 120 giây, không tự thả queue hoặc kích hoạt lại tác vụ đang chạy. `poll()` ghi **chặng lỗi và lớp lỗi**, không chứa token, request hoặc URL, ở lần đầu và mỗi năm lần retry.
- Các cảnh báo `OmniGateway` cổng 47821 bị chiếm và `MaxListenersExceededWarning` từng xuất hiện trong log; hiện **không đủ bằng chứng** gán chúng là nguyên nhân trực tiếp của lỗi ACP hoặc Telegram. Khởi động lại app làm mới tiến trình/conversation/queue trong bộ nhớ, nên có thể tạm hết triệu chứng; đó không phải biện pháp sửa triệt để.

Trạng thái: **CURRENT code/tests, PARTIAL live**. Chưa build/restart Desktop và chưa hoàn tất kiểm thử tải dài, nhiều người dùng hoặc thực thi bằng chứng trực tiếp sau thay đổi.

**Desktop MCP:** Có 17 tool trong `tomny-desktop-control`, MCP Host Win32 được kiểm tra bằng `listTools`, `desktop_windows` thật và chặn `desktop_click` khi chưa có consent. Tuy nhiên `core.desktop-control` yêu cầu `full-access`; một cuộc trò chuyện Telegram mới mặc định `workspace-write` vì `NativeConversationService.permissionFor` dùng giá trị này nếu không có `extra.session_mode`. Vì thế **Telegram mặc định chưa nạp Desktop MCP**, không tự nâng quyền. Muốn dùng qua Telegram phải có cấu hình quyền do Desktop quản lý và vẫn xác nhận cửa sổ cụ thể; không suy ra quyền điều khiển máy chỉ từ việc đã ghép cặp Telegram.

## 1. Hiện trạng Kiến trúc Remote Telegram (CURRENT)

Hệ thống Remote Telegram của TomniHubOS hiện tại được xây dựng hoàn toàn ở **Electron Main Process**, tuân thủ nguyên tắc Least Privilege, mã hóa kho khóa bí mật và kiểm soát luồng xuất dữ liệu (Egress Authority).

### 1.1. Các tệp tin cấu thành cốt lõi

| Tệp tin                                                                                                    | Trách nhiệm kiến trúc                                                                                                                                                                                          |
| :--------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/desktop/src/process/services/telegram/service.ts`                                                | **Core Service**: Quản lý vòng đời bot, long polling (`getUpdates`), bắt tay xác thực người dùng (Pairing OTP), quản lý phiên làm việc (`IChannelSession`), forward tin nhắn hai chiều giữa Telegram và Agent. |
| `packages/desktop/src/process/services/telegram/bridge.ts`                                                 | **IPC Bridge**: Đăng ký các kênh IPC (`telegramChannel.*`) kết nối an toàn giữa Electron Main và Renderer UI Settings.                                                                                         |
| `packages/desktop/src/process/startup/telegramRemoteStartup.ts`                                            | **Startup Lifecycle**: Khởi động nền bot service khi app chạy, lắng nghe thay đổi ngôn ngữ i18n, quản lý tunnel/egress network.                                                                                |
| `packages/desktop/src/renderer/components/settings/SettingsModal/contents/channels/TelegramConfigForm.tsx` | **UI Configuration**: Form nhập Bot Token, giao diện duyệt/từ chối mã ghép nối (Pairing Code), danh sách người dùng được cấp phép, cấu hình Model và Agent chỉ định cho Telegram.                              |

---

### 1.2. Cơ chế Bảo mật Đa tầng Hiện tại

1. **Kho khóa bí mật (Secret Vault):**
   - Telegram Bot Token **không bao giờ** lưu dưới dạng plaintext trong database hay file cấu hình thông thường.
   - Token được mã hóa và lưu trữ thông qua `deps.vault.put`:
     ```ts
     const secret = await this.deps.vault.put(
       {
         label: 'Telegram Bot Token',
         kind: 'token',
         fields: ['token'],
         binding: { surfaces: ['telegram'], purposes: ['telegram-bot'], targets: ['telegram'] },
       },
       { token: normalizedToken }
     );
     ```
   - Renderer chỉ nhận một opaque handle (`hasToken: boolean`), không thể đọc lén token qua console hay DevTools.

2. **Chốt chặn Egress mạng cục bộ (`isExternalAuthorityGranted`):**
   - Mọi kết nối ra máy chủ Telegram (`api.telegram.org`) đều phải đi qua hàm kiểm tra `requireExternalAuthority()`.
   - Nếu người dùng chưa cấp quyền kết nối internet bên ngoài, hoặc người dùng ngắt kết nối (Revoke), polling ngắt ngay lập tức bằng `AbortController`.

3. **Quy trình ghép nối Human-in-the-Loop (Pairing Code Handshake):**
   - Người dùng lạ gửi tin nhắn tới Telegram Bot sẽ **không được phản hồi trực tiếp**.
   - Hệ thống tự sinh mã OTP ngẫu nhiên 6 chữ số (`randomInt(100_000, 1_000_000)`) có hạn 10 phút.
   - Bot gửi mã về Telegram: _"Pairing code: XXXXXX. Approve it in Tomny settings."_
   - Đồng thời, Main process bắn sự kiện IPC `pairingRequested` lên giao diện Desktop. Chỉ khi chủ sở hữu máy tính ấn **Chấp thuận (Approve)** trên màn hình laptop, người dùng Telegram đó mới được lưu vào danh sách trắng (`state.users`).

4. **Cô lập ngữ cảnh Workspace & Session:**
   - Mỗi người dùng Telegram được ánh xạ tới một cuộc trò chuyện (`conversation`) độc lập trên máy tính.
   - Phiên làm việc được ràng buộc với workspace thư mục đang hoạt động của người dùng, kế thừa toàn bộ cấu hình Agent (Codex / ACP / TomnyAgentic) và model đã cấu hình.

---

### 1.3. Luồng xử lý tin nhắn hiện tại (Text Flow)

```
[Telegram User]
       │ (Gửi văn bản qua chat Telegram)
       ▼
[Telegram Servers: api.telegram.org]
       │
       ▼ (Long polling: getUpdates)
[TelegramChannelService.poll]
       │
       ├── Chưa ghép nối? ──► Tạo Pairing Code 6 số ──► Gửi code cho User & Bắn IPC lên Desktop
       │
       └── Đã cấp quyền (Authorized)
              │
              ▼
       [Tìm hoặc Khởi tạo Session gắn với Workspace]
              │
              ▼
       [deps.conversations.send({ conversation_id, input: text })]
              │
              ▼
       [Laya Security Pipeline & AST Guardrails]
              │
              ▼
       [Agent Core / Tools thực thi lệnh]
              │
              ▼ (turnCompleted Event)
       [Lấy câu trả lời cuối cùng từ repository]
              │
              ▼ (sendMessage API)
       [Telegram Bot gửi kết quả phản hồi về điện thoại người dùng]
```

> **Cập nhật 2026-10-05 (CURRENT):** `handleUpdate` không còn chỉ nhận văn bản. Tin nhắn thoại (`voice`/`audio`) được chuyển thành chữ và chờ người nói bấm xác nhận (`telegram/voice.ts`); ảnh và tài liệu được lưu vào `<workspace>/telegram-uploads/` rồi gửi cho agent làm tệp đính kèm (`telegram/attachments.ts`); video, sticker, chương trình và tệp nén nhận câu trả lời từ chối. Câu trả lời dài được chia thành nhiều tin. Trạng thái chi tiết ở `docs/FEATURE_STATUS.md` §4.

---

## 2. Tính khả thi của tính năng: Gửi Voice -> Dịch thành Chữ -> Điều khiển Laptop

### **Kết luận: HOÀN TOÀN KHẢ THI VÀ RẤT PHÙ HỢP**

Hệ thống TomniHubOS đã có đầy đủ nền tảng để hiện thực hóa tính năng này chỉ với 3 mắt xích cần bổ sung:

1. Tiếp nhận payload âm thanh từ Telegram API (`message.voice`).
2. Bộ giải mã âm thanh & Chuyển đổi giọng nói thành văn bản (Speech-to-Text - STT).
3. Đưa văn bản nhận dạng được vào pipeline Agent với bộ công cụ điều khiển hệ điều hành (Laptop Control MCP/OS tools).

---

## 3. Kiến trúc Kỹ thuật Đề xuất (TARGET Design)

### 3.1. Luồng xử lý End-to-End

```
[Người dùng giữ mic nói trên Telegram]
           │
           ▼
[Telegram gửi Update chứa message.voice]
           │
           ▼
[TelegramChannelService.handleUpdate]
           │
           ├── Phát hiện message.voice hoặc message.audio
           │
           ▼
[Tải tệp âm thanh qua Telegram Bot API]
   1. Gọi getFile(file_id) -> Lấy file_path (định dạng .oga / opus)
   2. Download stream nhị phân từ https://api.telegram.org/file/bot<token>/<file_path>
           │
           ▼
[Bộ chuyển đổi Speech-to-Text (STT Module)]
   ├── Hướng Cục bộ (Local Zero-Egress): Whisper.cpp / Sherpa-ONNX nhúng trong App
   └── Hướng API (Cloud Provider): OpenAI Whisper / Groq Whisper API (~300ms)
           │
           ▼
[Nhận chuỗi văn bản (Transcript): "Mở Chrome kiểm tra email công việc"]
           │
           ├── (Tùy chọn) Gửi tin nhắn phản hồi Telegram: "🎙️ Đã nhận lệnh: Mở Chrome..."
           │
           ▼
[NativeConversationService.send]
           │
           ▼
[Laya Decision Engine & Intent Classifier]
   ├── Phân loại: Tác vụ điều khiển hệ thống (System Action)
   └── Kiểm tra danh sách đen / Lệnh rủi ro cao (Egress & Destruction Safety Check)
           │
           ▼
[Agent Thực thi công cụ điều khiển Laptop]
   ├── Desktop MCP Tools (Quản lý cửa sổ, bàn phím, chuột, mở ứng dụng)
   ├── Terminal/Process Execution (Chạy PowerShell/Bash trong sandbox an toàn)
   └── System Metrics (Đọc tình trạng RAM, CPU, pin, nhiệt độ máy)
           │
           ▼
[Gửi thông báo kết quả & Ảnh chụp màn hình (Screenshot) về Telegram]
```

---

### 3.2. Chi tiết 2 phương án công nghệ Speech-to-Text (STT)

#### Phương án A: Cloud STT (Khuyến nghị cho giai đoạn 1 - Nhanh, chuẩn tiếng Việt, không tốn tài nguyên máy)

- **Cơ chế:** Sử dụng Groq Whisper API (`whisper-large-v3`) hoặc OpenAI Whisper API.
- **Tốc độ:** Groq xử lý 1 đoạn voice 10 giây chỉ mất khoảng **200ms - 400ms**.
- **Độ chính xác tiếng Việt:** Đạt trên 98%, xử lý tốt tiếng Việt có dấu, tiếng lóng kỹ thuật, câu lệnh mixed Anh-Việt.
- **Tích hợp:** Khóa API Key được lưu trực tiếp trong `SecretVault` có sẵn của Tomny.
- **Chi phí:** Groq cung cấp hạn mức miễn phí rất lớn; OpenAI có chi phí cực rẻ ($0.006 / phút âm thanh).

#### Phương án B: Local Offline STT (Khuyến nghị cho chế độ Bảo mật cao - 100% Cục bộ)

- **Cơ chế (CURRENT, chạy được khi đã cài model):** sidecar Python `scripts/whisper_sidecar.py` dùng faster-whisper ở chế độ **INT8 trên CPU**, nạp model từ thư mục cục bộ (`local_files_only`), giao tiếp JSONL như sidecar Laya. Sidecar chỉ khởi động ở tin thoại đầu tiên và tự tắt sau 5 phút không dùng (`services/telegram/localWhisper.ts`). Ứng dụng không tự tải model; người dùng chạy một lần `python scripts/setup-local-whisper.py --size pho-medium` (chuyển checkpoint PhoWhisper medium sang CTranslate2 INT8; cũng hỗ trợ các cỡ Whisper gốc). Bật tại Cài đặt → Kênh → Telegram → Voice model → Whisper cục bộ (INT8). Thư mục model: `TOMNY_WHISPER_MODEL_DIR`, rồi `<userData>/models/whisper-<size>`, rồi `resources/models/whisper-<size>`.
- **Ưu điểm:** Không cần kết nối internet ra ngoài cho việc dịch voice, bảo mật âm thanh riêng tư tuyệt đối của chủ nhân.
- **Tài nguyên:** Chiếm khoảng 200MB - 400MB RAM khi load model; CPU máy tính i5/Ryzen hoặc GPU RTX 3050 xử lý mất khoảng 1 - 2 giây.

##### Đo đạc và chọn cỡ model Whisper cục bộ (trạng thái: đã đo sơ bộ, chưa chốt)

**Cách đo.** `scripts/whisper_benchmark.py` chạy lần lượt các cỡ `tiny`, `base`, `small`, `medium` (INT8, CPU) trên một thư mục ghi âm và một file lời chuẩn. Với mỗi cỡ, script chạy một lần không có từ gợi ý và một lần có `--prompt`, rồi ghi CSV từng câu: transcript, WER, có giữ đúng ý định không, thời gian. Cuối cùng in bảng tổng hợp (WER trung bình, tỷ lệ giữ ý định, độ trễ trung bình và phân vị 95). Lần chạy đầu của mỗi model (khởi động) được loại khỏi số đo. Model đọc từ `<userData>/models/whisper-<cỡ>` (hoặc `--models-root`); script không tải gì.

- File lời chuẩn: mỗi dòng `tên file <TAB> lời nói chuẩn [<TAB> từ khóa ý định cách nhau bằng ;]`. Một câu coi là giữ đúng ý định khi mọi từ khóa đều có mặt trong transcript.
- WER bỏ qua chữ hoa/thường và dấu câu nhưng **giữ dấu thanh tiếng Việt** (mở ≠ mờ).
- Bộ 50 câu tiếng Việt chuẩn bị sẵn: `scripts/whisper_benchmark_sentences.vi.tsv` (câu 1–40 đọc bình thường, 41–50 nên đọc nhanh hoặc có tiếng ồn nền). Thu mỗi câu thành `cau01.ogg` … `cau50.ogg` vào một thư mục rồi chạy:

```bash
python scripts/whisper_benchmark.py --audio <thư mục ghi âm> --refs scripts/whisper_benchmark_sentences.vi.tsv --sizes tiny base small medium --language vi --prompt "Chrome, Visual Studio Code, Telegram, Zalo" --out ket-qua-vi.csv
```

**Kết quả sơ bộ (05/10/2026, máy cá nhân, Windows 11, 16 GB RAM, faster-whisper 1.2.1, INT8).** Đo trên 10 câu lệnh **tiếng Anh do giọng máy đọc** (máy chưa có ghi âm tiếng Việt). Chỉ có độ trễ là dùng được; độ chính xác chưa nói lên điều gì về tiếng Việt.

| Cỡ     | Dung lượng | WER  | Giữ ý định | Độ trễ TB | Độ trễ p95 |
| ------ | ---------- | ---- | ---------- | --------- | ---------- |
| tiny   | 75 MB      | 1,4% | 90%        | 0,7 giây  | 1,1 giây   |
| base   | 142 MB     | 1,4% | 90%        | 1,3 giây  | 1,4 giây   |
| small  | 464 MB     | 2,7% | 90%        | 2,5 giây  | 3,8 giây   |
| medium | 1,5 GB     | 2,7% | 90%        | 5,6 giây  | 7,0 giây   |

Chênh lệch WER giữa các cỡ là 0–1 từ trên 10 câu, nằm trong sai số. Từ gợi ý không đổi kết quả đáng kể trên bộ này. Chưa đo RAM của tiến trình.

**Cập nhật 29/10/2026 (CURRENT/PARTIAL):** Đặt PhoWhisper medium làm model STT Telegram mặc định tạm thời khi chưa có lựa chọn khác; không đồng nghĩa đã nghiệm thu chất lượng. Có script cài đặt tường minh `python scripts/setup-local-whisper.py --size pho-medium` để chuyển checkpoint `vinai/PhoWhisper-medium` sang CTranslate2 INT8 (không tự tải khi nhận voice). Hệ thống có từ vựng theo tài khoản Telegram, bộ thuật ngữ Anh–Việt và đề xuất từ lịch sử lệnh được xác nhận. Có nút sửa phiên âm; mọi lệnh vẫn cần xác nhận. Học từ chat desktop là lựa chọn bật riêng và chỉ sử dụng khi có đúng một tài khoản Telegram được ghép nối.

**Benchmark 49 voice tiếng Việt thật (29/10/2026):** Dùng cùng 49 audio trong `.tmp/whisper-vi-20261005/audio`, không có `cau20`. File baseline `result-pho-medium.csv` (không prompt) WER trung bình theo câu = **29,03%**, giữ ý định **65,3%**, độ trễ TB **6274 ms**. Rerun PhoWhisper medium với từ gợi ý tiếng Anh (các lô `pho-personal-00.csv` và `pho-personal-08.csv`): WER **31,95%**, giữ ý định **49,0%**, độ trễ TB **5900 ms**. File `references.tsv` đã sửa nội dung tham chiếu ở câu 45 và 48 so với baseline cũ; bộ tính `bun scripts/benchmark-personal-stt.ts` chấm lại các transcript mới theo **lời chuẩn baseline gốc** để so sánh công bằng. Gợi ý tiếng Anh chưa đạt nghiệm thu (+2,92 điểm phần trăm WER; -16,3 điểm phần trăm giữ ý định) nên `enableVocabularyHints` **tắt theo mặc định**. Bể từ vựng cá nhân và lịch sử xác nhận không thể đánh giá tác động trên tập này khi chưa có dữ liệu học độc lập và xác nhận thật; không dùng lời chuẩn của benchmark làm dữ liệu huấn luyện.

**Lịch sử hậu xử lý C → A → B (29/10/2026; trình tự gợi ý còn dùng, quy tắc học B đã thay đổi ngày 30/10/2026):** Sau khi PhoWhisper trả transcript, `sttCorrection.ts` chạy **C** trước: khớp chính xác (bỏ qua chữ hoa, dấu câu) với cặp `nghe sai → câu đúng` đã được chính người nói xác nhận và lưu riêng theo Telegram ID; khi C trúng thì bỏ qua A/B. Nếu C không trúng, **A** chuyển từ/thuật ngữ tiếng Anh trong từ điển cục bộ thành dạng âm gần tiếng Việt (quy tắc chữ→âm và các tên phổ biến), so khớp âm với những từ được nghe trong ngữ cảnh ứng dụng; **B** kiểm tra câu hiện tại và đề xuất A với những **lệnh trước đó được người dùng báo là thực hiện thành công**. Cả ba chỉ gợi ý, không trực tiếp kích hoạt tool. C được học sau khi người dùng chọn/sửa transcript, bấm xác nhận, và lệnh đã được chuyển tới Agent. B chỉ được học khi người dùng bấm bổ sung `👍 Lệnh đã thành công` sau khi gửi lệnh; không suy luận thành công chỉ từ việc Agent nhận request. Từ điển và lịch sử riêng theo Telegram ID, xóa khi thu hồi ghép nối. Hành động/khẳng định phủ định không được tự đổi bởi A/B. **Laya không tham gia quyết định STT mặc định**: checkpoint chưa có kiểm thử chấp nhận chuyên biệt cho sửa phiên âm. Đoạn `initial_prompt` làm lệch giải mã STT vẫn tắt theo mặc định.

**Lịch sử 29/10/2026 — Xác nhận hai giai đoạn và AI tùy chọn (quy trình 2 nút đã được thay thế bằng 1 nút ngày 30/10/2026):** Telegram tách **✅ Đúng phiên âm** khỏi **🚀 Thực hiện lệnh**. Người nói xác nhận nội dung trước, C lưu cặp nghe sai → câu đúng ngay khi xác nhận, kể cả sau đó hủy thực hiện; bước gửi Agent cần xác nhận riêng và các phê duyệt công cụ vẫn có hiệu lực. C vẫn ưu tiên và bỏ qua A/B; A/B chỉ gợi ý, không ép sửa. Chỉ khi người dùng chủ động bấm **🤖 Nhờ AI đề xuất (gửi văn bản đến model; tốn token)** mới gọi model Telegram qua ProviderExecutionBroker có kiểm soát quyền, đích và thông tin xác thực. Mỗi voice tối đa một lượt gọi LLM (kể cả thất bại); AI tối đa ba phương án; lọc nội dung nhạy cảm, thay đổi hành động/phủ định, chữ số, thông tin bổ nghĩa quan trọng hoặc xóa từ, rồi người dùng mới chọn, xác nhận phiên âm, xác nhận thực hiện. Nếu model không khả dụng hoặc không có phương án đủ an toàn, yêu cầu người dùng sửa thủ công. Laya chỉ chạy **Shadow Mode** với shared local sidecar nếu đã sẵn sàng trên ứng viên A/B; không thay đổi văn bản hay quyền thực hiện và không được dùng làm độ tin cậy đã hiệu chuẩn. Test mô phỏng Telegram gồm câu “Mở kìm vị cơm” → “Mở trình duyệt Chrome”, xác nhận C trước khi thực thi và khả năng từ chối các cách viết lại nguy hiểm; chưa kiểm thử Telegram Bot production hoặc benchmark Laya độc lập.

**Lịch sử 30/10/2026 — Xác nhận voice một lần (đã được nâng cấp học A/B/C ngay khi xác nhận):** Luồng cũ `✅ Đúng phiên âm` rồi `🚀 Thực hiện lệnh` đã được thay thế bằng một nút **`✅ Đúng & thực hiện`**. Sau STT và gợi ý C/A/B, người nói có thể sửa transcript hoặc chọn gợi ý rồi bấm một lần để lưu bản sửa nghe sai → câu đúng vào C (nếu có sửa) và lập tức xếp lệnh đang chọn cho Agent. Chưa bấm thì không thực hiện và không học C. Callback được tiêu thụ đồng bộ khi nhận để chống lặp; khi queue đầy sẽ không lưu sửa và không gửi Agent; khi lỗi lưu C sẽ báo riêng và vẫn chuyển lệnh. Callback `go` cũ bị từ chối. Nút `👍 Lệnh đã thành công` là phản hồi **tùy chọn** sau đó để B chỉ học lệnh đã thực sự thành công; không bắt buộc để Agent chạy. Các phê duyệt công cụ nhạy cảm của Agent không thay đổi. Chưa nghiệm thu bot Telegram thực tế sau restart.\n\n**Cập nhật 30/10/2026 — Tự học A/B/C theo một lần xác nhận (CURRENT code/unit, PARTIAL nghiệm thu bot thật):** Nút `✅ Đúng & thực hiện` vừa xác nhận câu hiện tại vừa ghi nhớ **A (tách từ từ câu được xác nhận)** và **B (lưu nguyên câu lệnh đã xác nhận)**, sau đó chuyển nội dung sang Agent, **không cần và không chờ nút `👍 Lệnh đã thành công`**, cũng không chờ Agent thực thi xong. Nếu câu đã xác nhận khác phiên âm STT gốc sau chuẩn hóa, ghi thêm **C (STT gốc → câu người nói xác nhận)**; điều này áp dụng cả khi A/B gợi ý đúng lẫn khi người dùng sửa tay. Nếu STT gốc đã đúng, chỉ học A+B và không ghi thêm C. Nút gợi ý/AI không tự học nếu không được chọn và xác nhận; bản sửa không đúng không được dùng để huấn luyện. Không ghi bản nhạy cảm (mật khẩu, token, OTP, URL, số dài) vào hồ sơ. B mang nghĩa **câu đúng về nội dung do người nói xác nhận**, không đại diện cho trạng thái thành công của Agent hay cấp quyền thực thi; các phê duyệt công cụ nhạy cảm vẫn độc lập. Phê duyệt được tiêu thụ trước mọi `await` để ngăn callback lặp làm học hoặc gửi lệnh trùng. Bản ghi học được lưu khi xác nhận, kể cả nếu Agent chưa trả lời hoặc đang bận; lệnh vẫn cần được nhận vào hàng đợi riêng. `done` cũ chỉ được báo rằng nút không còn cần thiết, không lưu dữ liệu; không còn phát nút này trong thông báo mới. Giới hạn B/C là 160 ký tự và điều kiện học từ vựng A giữ nguyên để tránh ghi quá nhiều dữ liệu.\n\n**Cập nhật 30/10/2026 — Remote permission + media 2 chiều (CURRENT code/unit; PARTIAL production):** Khi native conversation do Telegram sở hữu phát `conversation.response` loại `permission`, bot gửi yêu cầu tới **đúng chat và tài khoản Telegram đã ghép**, với nút `✅ Cho phép một lần` / `❌ Từ chối` và thời hạn 10 phút. Telegram không cung cấp tùy chọn cấp quyền vĩnh viễn. Callback bị ràng buộc user ID + chat ID + id ngẫu nhiên, bị tiêu thụ một lần; runtime `resolvePermission` là nơi xác nhận hiệu lực thực, nên quyền đã xử lý trên desktop không được phê duyệt lại. Chỉ hiển thị tên tool, không gửi tham số có nguy cơ chứa mật khẩu/token vào Telegram; mở desktop khi cần xem chi tiết. Nhận ảnh / tài liệu / **video ngắn** (file ≤ 10MB) qua file_id Telegram và chuyển path của bản staging tạm `.tomny/telegram-staging` vào `conversationService.send({files})`. Tệp staging tự xóa sau 60 phút khi app liên tục chạy, Agent muốn giữ phải chủ động sao chép; nếu app bị đóng đột ngột cần cơ chế quét rác startup bổ sung. Không thực thi file. Agent trả tệp khi **thực sự tạo ra** file trong `artifacts/`, `outputs/`, `output/`, `exports/`, `generated/` dưới workspace và đặt marker `[[TOMNY_FILES]]` cùng các đường dẫn tương đối ở cuối phản hồi; Chat Desktop dùng marker đã có để hiện tệp, Telegram tách marker khỏi text và tải tối đa 3 file qua multipart `sendPhoto` / `sendVideo` / `sendDocument` (≤10MB/file). Tuyệt đối không tải file chỉ vì Agent đề cập một đường dẫn; reject traversal, symlink ra ngoài, tệp ẩn, tệp ngoài các thư mục output và tệp quá lớn. Desktop có modal preview ảnh, PDF, video, âm thanh và text bằng IPC workspace-scoped, không bắt người dùng mở bằng app ngoài. Chưa có preview Office trong modal, chưa hỗ trợ video quá giới hạn hoặc xử lý hiểu video khi Agent thiếu tool; chưa kiểm thử end-to-end bằng bot production / trình duyệt PDF Windows.

**Cập nhật 30/10/2026 — GIF + file-only + staging recovery (CURRENT code/unit; PARTIAL production):** Telegram nhận `message.animation` dạng GIF hoặc MP4 ngắn (≤10MB), dùng `mime_type` hoặc phần mở rộng để lưu staging như `animation.gif` / `animation.mp4`; vẫn từ chối sticker và file quá lớn. Khi Agent đánh dấu GIF tạo trong thư mục output bằng `[[TOMNY_FILES]]`, backend chuyển qua `sendAnimation` (MIME `image/gif`) thay vì `sendDocument`, chỉ gửi về chat Telegram đã ghép. Desktop hiển thị file ngay cả khi phản hồi Agent chỉ chứa marker và đường dẫn mà không có văn bản. Thư mục `.tomny/telegram-staging` được quét file hết hạn (60 phút) khi bot resume hoặc trước lượt upload mới; chỉ xóa file có mẫu tên staging do Tomny tạo, giới hạn số file mỗi lượt, không đi theo symlink ra ngoài workspace. `handleAttachment` kiểm tra canonical staging path trước khi ghi nhằm tránh đường dẫn bị chuyển hướng. Test Telegram attachments, outgoing artifacts và renderer có bằng chứng; **chưa nghiệm thu end-to-end bằng bot Telegram thật hoặc xem GIF/video/PDF trên Windows sau restart**.

**Sửa lỗi tích hợp Telegram trong thử nghiệm thực tế (29/10/2026; CURRENT ở unit, PARTIAL ở production):** Native `conversation.completed` phát `session_id` thay vì `conversation_id`; Telegram giờ đọc đúng khóa, lấy nội dung `last_message.content.content`, chỉ chuyển câu trả lời của đúng chat và chặn gửi trùng ID message. Các lần `conversations.send` / đính kèm/voice có thể dài được tách khỏi vòng `getUpdates` bằng hàng đợi giới hạn 5 tác vụ theo chat, để `/menu`, `/status` và tin nhắn kế tiếp vẫn được nhận, lỗi hàng đợi được báo. Tệp `.wav`/`.mp3`/`.m4a` gửi dạng Telegram `document` được chuyển sang luồng STT khi không có text; không tự chuyển lên cloud. Lệnh `/status` phân biệt model hội thoại với model STT và báo model STT còn thiếu. Trong Active tên agent Telegram thể hiện đường `Telegram › tên người dùng › tên cuộc trò chuyện`, không chỉ hiển thị tên agent; đã có test cho chat mới và chat legacy. Bộ PhoWhisper-medium mặc định **không tự tải**, cài bằng `python scripts/setup-local-whisper.py --size pho-medium`; việc app tìm được model cần nghiệm thu sau cài đặt. Bản vá chưa nghiệm thu bằng Telegram Bot production sau khi khởi động lại app.

**Cập nhật Active và workspace Telegram (29/10/2026; CURRENT qua code/unit, production PARTIAL):** Active phân loại `Chat › tên workspace › tên chat`, `Telegram › tên người dùng Telegram › tên chat`, và `tên app › tên chat` đối với phiên app. Workspace là cấp nhóm của Chat, không được thay thế tên chat; Telegram nhóm theo người dùng, bỏ qua thư mục. Tên chat mới lấy dòng đầu tiên của tin nhắn đầu bằng code (giới hạn 50 ký tự), không có lượt LLM riêng; chat trong app giữ cơ chế `useAutoTitle` đã có. Settings → Channels → Telegram có tùy chọn workspace riêng hoặc mặc định; Main chỉ sử dụng đường dẫn tuyệt đối đang tồn tại hoặc workspace do `getDefaultWorkspaceManager` đảm bảo, không còn mượn workspace từ một chat gần đây. Nếu không giải quyết được workspace hợp lệ, Telegram trả thông báo và không gửi lệnh Agent. Test Live Active và HubActivity kiểm tra ba cấp tên; chưa nghiệm thu lại ứng dụng desktop chạy thực.

**Cập nhật 30/10/2026 — Telegram real username, tiến trình STT, tiếng Anh (CURRENT qua unit, PARTIAL production):** Group Active hiển thị `Telegram › @username Telegram › tên chat từ tin nhắn đầu tiên` khi Telegram cung cấp username; thiếu username sẽ dùng tên cá nhân Telegram, thiếu cả hai thì dùng Telegram user ID, không mặc định gộp chung nhãn “Người dùng”. Sau tin nhắn mới, Telegram đồng bộ lại metadata `telegram_user_name` / `telegram_user_id` cho hội thoại đã tồn tại. Khi nhận voice hoặc `.wav` dạng document, bot gửi ngay một tin nhắn tiến trình rồi dùng `editMessageText` để cập nhật các bước: chờ xử lý → tải âm thanh → nhận dạng STT → kiểm tra C/A/B → chờ xác nhận phiên âm; nếu lỗi, hiển thị trạng thái lỗi và thông báo cụ thể an toàn. Tiến trình chỉ là quan sát, không tự duyệt thực thi Agent. STT cục bộ trước đây ép `language: 'vi'` cho mọi Whisper; nay PhoWhisper-medium vẫn cố định `vi`, còn các model Whisper đa ngôn ngữ `tiny/base/small/medium` để ngôn ngữ trống nhằm cho model tự phát hiện tiếng Việt/Anh. Tùy chọn STT đa ngôn ngữ yêu cầu người dùng cài model tương ứng; chưa tự tải hay tự chọn model từ âm thanh. Chưa benchmark bằng mẫu voice tiếng Anh thật hoặc chạy Bot production.

**Cập nhật 30/10/2026 — Immediate voice receipt / Traffic diagnostics (CURRENT code/unit, PARTIAL production):** Bot bắt đầu gửi tin tiếp nhận voice không đồng bộ, không khóa vòng `getUpdates` trong lúc chờ API. Lệnh Bot API có timeout phân biệt long-poll/điều khiển; không retry mù lệnh Agent. Recorder Traffic cục bộ ghi bước voice, STT, gọi Bot API, cleanup theo metadata allowlist, correlation ID cho voice; không ghi transcript/voice/OTP/token. Monitor terminal hỗ trợ chọn dòng bằng chuột hoặc j/k để xem input/output đã lọc, cảnh báo SUSPECT khi một event chạy quá 60 giây; cần thử thực tế Shadow sau restart.

**Cập nhật 30/10/2026 — Voice queue 2 lựa chọn, OTP hai chiều và Agent hỏi lại (PARTIAL production):** Khi 2 voice từ cùng một người trong cùng chat cùng đang chờ xác nhận, bot hiển thị nút **Gửi lần lượt** (voice 2 chỉ bắt đầu sau sự kiện terminal của Agent với voice 1, giới hạn chờ 5 phút; nếu chưa thấy kết thúc thì KHÔNG gửi voice 2 và yêu cầu người dùng kiểm tra) hoặc **Ghép thành một yêu cầu** (hai transcript nối đúng thứ tự thành một lượt). Nút "Bổ sung voice" chỉ hướng dẫn gửi voice thứ hai; hệ thống không tự ghép/sửa/gửi trước khi có callback chọn chế độ. Các callback gắn speaker/chat và chỉ tiêu thụ một lần, từng voice vẫn học từ bản người dùng xác nhận. Queue này đang ở trạng thái trong bộ nhớ; chưa có phục hồi bundle qua crash và chưa đảm bảo đúng mọi tình huống có hơn 2 voice/Agent đổi phiên.

**Ghép cặp hai lần (CURRENT code/unit, production PARTIAL):** Telegram gửi mã ghép cặp ban đầu để Desktop duyệt; Desktop **chưa cấp quyền ngay** mà sinh OTP 6 chữ số mới, hiển thị trong hộp thoại Desktop, lưu digest HMAC-SHA-256 có salt riêng và khóa Bot Token lấy từ SecretVault (chống đoán OTP offline nếu chỉ lộ file trạng thái), hạn 5 phút và 5 lần thử. Telegram yêu cầu chính Telegram user đó nhập OTP (ForceReply hoặc /verify); code chưa được gửi qua Bot API từ Desktop; xác thực hằng thời gian; chỉ sau đúng mã mới thêm người dùng vào authorizedUsers. Không cấp quyền cho cuộc chat nhóm. Cố gắng xóa tin OTP do người dùng nhập khỏi Telegram nhưng không được bảo đảm nếu Bot API từ chối; vì vậy OTP không được dùng lại hoặc hiển thị trong log. UI 6 ô nhỏ trong Telegram là TARGET Mini App, không có trong bản Bot chat hiện tại.

**Agent hỏi người dùng (CURRENT protocol/unit, production PARTIAL):** Đầu ra Agent có thể dùng envelope JSON chính xác `[[TOMNY_QUESTION]]{"prompt":"Bạn muốn dùng trình duyệt nào?","options":["Chrome","Firefox"]}[[/TOMNY_QUESTION]]` hoặc chỉ `{"prompt":"Bạn muốn mở URL nào?","placeholder":"Nhập URL"}`. Bot kiểm tra kích thước, định dạng và quyền người dùng, gửi nút InlineKeyboard hoặc Telegram ForceReply, nhận lời đáp chỉ của sender/chat/session đang chờ rồi nối vào đúng cuộc hội thoại Agent. Không cấp quyền công cụ từ câu trả lời, không dùng text không trả lời đúng prompt. STT không nghe được thì hệ thống hỏi lại bằng ForceReply trước khi Agent chạy. Đây là bộ nhận envelope, không phải tool hỏi người dùng cấp nền tảng hoặc prompt bắt buộc mọi model đã sử dụng. Để Agent tự hỏi đúng và tạo biểu mẫu nhiều trường, cần bổ sung runtime capability riêng và Mini App.

**Telegram Mini App/hiển thị nội dung (TARGET):** Bot API hỗ trợ nút lựa chọn và ForceReply, không hỗ trợ ô nhập prefilled text hay OTP gồm sáu ô riêng trong giao diện chat; cần Mini App HTTPS có xác thực Telegram initData và ràng buộc user/chat/nonce ở backend. Bản Mini App nên cung cấp trình sửa transcript ngay trên câu cũ và OTP sáu ô. Phần xuất artifacts: Mermaid → SVG/PNG rasterized trong renderer cách ly; Motion → MP4/WebM hoặc GIF giới hạn thời gian/frame/byte; HTML → bản preview PNG và file .html tải xuống (chỉ sau lọc/sandbox/CSP, không chạy HTML không tin cậy trong Main). Mọi file phải đi qua manifest `TOMNY_FILES` được xác minh workspace và thư mục output, không đưa link/file tùy tiện từ Agent ra Telegram. Các converter và Mini App **chưa được triển khai**.

**Cập nhật 30/10/2026 — Telegram tự dọn lịch sử tiến trình (CURRENT code/unit; production PARTIAL):** Các bước voice vẫn gửi tin riêng ngắn theo tên quy trình; mỗi tin nhắn do bot gửi được theo dõi theo `message_id` riêng cho từng lượt. Sau khi người gửi bấm **✅ Đúng & thực hiện** hoặc **❌ Hủy**, bot xóa các tin STT, lọc lặp, đối chiếu, xác nhận và hướng dẫn sửa của đúng lượt voice; không xóa voice/audio gốc do người dùng gửi. Agent có nhóm thông báo tạm riêng (xác nhận, khởi tạo, đã nhận, thực thi, hoàn thành, tiến trình file và yêu cầu quyền); chỉ dọn nhóm này **sau khi đã gửi câu trả lời hoặc file thành công**. Kết quả văn bản, ảnh và tệp thật không bị đăng ký vào danh sách dọn. Khi Agent thất bại, kết thúc không có kết quả hoặc Telegram không nhận được câu trả lời, vẫn giữ thông báo lỗi cần thiết. Nhóm receipt theo lượt và hàng đợi theo conversation giảm nguy cơ xóa nhầm tin của các voice khác. Xóa Telegram là best-effort, giới hạn mỗi lô để không chặn Agent; Bot API có thể từ chối do quyền, tuổi tin nhắn hoặc tốc độ. Unit test kiểm tra xác nhận/hủy, hai voice đang chờ trong cùng chat, dọn sau câu trả lời, lỗi xóa và lỗi chuyển câu trả lời. Chưa có xác nhận E2E Bot production hoặc khả năng phục hồi receipt sau app crash.

**Cập nhật 30/10/2026 — Bộ lọc lặp bất thường sau STT (CURRENT code/unit; PARTIAL production):** Trước khi đưa transcript tiếng Việt/Anh vào bộ nhớ hiệu chỉnh cá nhân và bước xác nhận thực thi, Telegram chạy `filterTranscriptRepetitions` trên **văn bản nhận dạng** (không thay đổi file âm thanh hoặc tự kết luận nguồn nhiễu). Bộ lọc loại chuỗi dấu chấm từ 4 ký tự, âm đệm xác định (`âu`, `ờ`, `ơ`, `à`, `ừm`, `uh`, `um`...) lặp 3 lần trở lên, co chuỗi từ giống hệt lặp ít nhất 5 lần về một từ; cụm 2–4 từ phải lặp **liên tục tối thiểu 4 lượt** mới được co lại. Không đụng đến lặp 2–3 lần bình thường, chữ số, phủ định hoặc từ khóa thao tác có thể đổi ý định (`không`, `đừng`, `dừng`, `hủy`, `xóa`, `mở`, `tắt`...). Mọi lần can thiệp gửi một tin nhắn Telegram riêng nêu trước/sau và số lượt lặp đã xử lý; sau lọc vẫn cần nút xác nhận trước khi gửi Agent. Nếu chỉ còn nhiễu thì không tạo nút thực thi, yêu cầu thu âm lại. Unit và flow test bao gồm câu có nghĩa xen nhiễu, toàn nhiễu, phủ định và phrase loops; **chưa đo độ chính xác bằng audio thực tế hoặc khử ồn/VAD ở mức tín hiệu**, nên vẫn phải cân nhắc bộ lọc silence/acoustic sau khi có dữ liệu.

**Cập nhật 30/10/2026 — Trải nghiệm Telegram theo từng giai đoạn + kiểm tra STT Việt/Anh (CURRENT code/unit, PARTIAL production):** Voice không còn một tin nhắn checklist được biến đổi qua mọi bước. Mỗi trạng thái (`tiếp nhận`, `tải âm thanh`, `nhận dạng`, `hiệu chỉnh`, `chờ người dùng xác nhận`) tạo một tin nhắn Telegram riêng, chỉ cập nhật tin nhắn thuộc bước đó khi có heartbeat hoặc kết quả; bước tiếp theo không ghi đè bước trước. Ba phép kiểm tra hiệu chỉnh cũng có **ba tin nhắn riêng**, không gộp: đối chiếu bản sửa phiên âm đã xác nhận, so khớp tên ứng dụng/thuật ngữ, đối chiếu câu lệnh đã xác nhận; các mã nội bộ C/A/B không hiển thị trong Telegram; AI đề xuất là thao tác tự nguyện riêng, không tự kích hoạt. Khi bấm xác nhận, bot báo riêng đã nhận lệnh, đang khởi tạo phiên Agent, đã chuyển tới Agent, đang xử lý khi có sự kiện `ai_generating`, và hoàn thành/lỗi dựa trên native event. Trạng thái Agent được xếp hàng gửi riêng, **không `await` Telegram trên đường tạo phiên/chuyển lệnh**, dedupe sự kiện chạy lặp để tránh spam; tiến trình không giả phần trăm và không tự cấp quyền. **Chẩn đoán STT:** cấu hình mặc định `pho-medium` chạy với `language=vi`, nên có thể diễn giải âm tiếng Anh xen câu (Chrome) thành từ tiếng Việt; `tiny/base/small/medium` đa ngôn ngữ không ép ngôn ngữ và hỗ trợ tự nhận biết. `beam_size=1` ưu tiên tốc độ, thiếu ngữ cảnh ở voice 1–2 giây, và từ gợi ý tiếng Anh tắt theo benchmark cũ (49 voice Việt) cũng có thể góp phần. Không tự chuyển model, không tự diễn giải lời nói thành lệnh, không bỏ qua nút xác nhận. Settings và `/status` làm rõ sự khác biệt, nhưng **chưa đo thực tế tỉ lệ nhận đúng tiếng Anh trên các clip này**, chưa nghiệm thu Telegram production.\n\n**Cập nhật 30/10/2026 — File lớn Cloud/Local Bot API (CURRENT code/unit, PARTIAL production):** File nhận qua Telegram Bot API mặc định tăng lên 20 MiB, gửi file lên 50 MiB (ảnh >10 MiB gửi dạng document); tối đa 20 file được khai báo bằng `[[TOMNY_FILES]]` trong một lượt với giới hạn tổng 2 GB và hàng đợi tuần tự cho từng chat. Đường nhận stream từng khối vào `.tomny/telegram-staging` thay vì tạo mảng byte cho file lớn; đường gửi cloud dùng file-backed Blob (`openAsBlob`) và chỉ thử lại khi Telegram xác nhận HTTP 429. Config `assistant.telegram.fileTransfer` và Settings cho phép chọn Cloud/Local, Local chỉ nhận URL HTTP loopback với cổng và các file local do `getFile` trả về phải được xác minh `realpath` nằm dưới thư mục dữ liệu Local Bot API Server người dùng đã chọn. Local sử dụng Bot API Server do người dùng tự chạy `--local`, upload qua file URI, mục tiêu trần 2.000 MB; cần có API ID/API hash, `logOut` bot khỏi cloud trước khi chuyển và đảm bảo server truy cập cùng hệ thống file. Đây không phải cấu hình tự cài hay tự khởi động server. Không tự tải lên file không nằm trong thư mục generated output; không nới quyền/egress. Các test mới chứng minh giới hạn, stream và chặn traversal; **chưa có nghiệm thu server local thật, file 2GB thật, tự tiếp tục sau app bị kill, hay production bot**.

**Benchmark hậu xử lý trên 49 voice (29/10/2026):** `bun scripts/benchmark-telegram-stt-postprocess.ts` tái sử dụng **49 transcript gốc thực sự được PhoWhisper-medium giải mã từ audio**, chấm lại A/B/C với cùng lời chuẩn đóng băng; đây là replay sau STT, **không phải một lượt giải mã lại audio**. WER trung bình theo câu: không sửa **29,03%**, A **26,99%** (sửa 2/49 câu, 2 cải thiện, 0 xấu đi), C **29,03%**, B **29,03%**, A+B và C+A+B **26,99%**. Tỷ lệ giữ từ khóa ý định: **65,3% → 69,4%** ở A. Sửa tại câu 01 (trơm→chrome) và 11 (viên sầu studio cost→visual studio code). **Không có từ vựng cá nhân / lệnh thành công / cặp sửa sai độc lập được cấp cho benchmark**, nên kết quả của B/C = chưa có dữ liệu để đo lợi ích, **không thể tuyên bố B/C kém hay thành công**. Bộ chuyển âm còn dựa trên bảng tên ứng dụng và ví dụ đã nhìn thấy trong tập này; đây là kết quả khám phá không mù, **chưa có nghiệm thu về khả năng tổng quát**. C có test lặp lại một cặp đã xác nhận nhưng test này không tính điểm vào 49 voice. Có thể cấp bộ lịch sử độc lập qua `--words`, `--commands`, `--corrections`; khi chưa có thì tuyệt đối không huấn luyện bằng 49 lời chuẩn. Báo cáo JSON: `.tmp/whisper-vi-20261005/cab-benchmark-20261029.json`. Test Telegram/STT liên quan: unit + flow; chưa có bot Telegram production end-to-end.

**Tiêu chí chốt cỡ cuối cùng (đề xuất, đo trên bộ tiếng Việt thật):** chọn cỡ nhỏ nhất thỏa đồng thời (1) giữ đúng ý định từ 95% trở lên, (2) độ trễ p95 của bước chuyển giọng nói không quá 3 giây, (3) RAM khi chạy chấp nhận được. Nếu `base` không đạt (1), thử `small`. So sánh có/không từ gợi ý và ghi cỡ mẫu vào báo cáo (mục 4.4 của đề cương khóa luận). Trạng thái cuối: **chưa chốt** cho đến khi có số đo tiếng Việt.

---

### 3.3. Bộ công cụ Điều khiển Laptop từ xa (Laptop / OS Control Tools)

Khi Agent nhận được câu lệnh chữ sau khi dịch giọng nói, Agent sử dụng các công cụ sau để thao tác với laptop:

1. **Quản lý ứng dụng & Cửa sổ:**
   - Mở ứng dụng chỉ định: `openApp(appName: "chrome" | "vscode" | "spotify" | ...)`.
   - Đóng ứng dụng / Kill process treo.
   - Thu nhỏ, phóng to cửa sổ màn hình.

2. **Truy vấn trạng thái máy tính (System Telemetry):**
   - Báo cáo % pin, nhiệt độ CPU, dung lượng RAM còn trống.
   - Báo cáo tiến độ download tệp hoặc tiến độ build code đang chạy dở trên máy.

3. **Chụp ảnh màn hình từ xa (Remote Screenshot Verification):**
   - Agent gọi tool chụp ảnh màn hình Desktop (`desktopCapturer` của Electron).
   - Gửi ảnh chụp màn hình trực tiếp về chat Telegram để người dùng nhìn thấy laptop đang hiển thị gì mà không cần ngồi trước màn hình.

4. **Tương tác tệp tin & Git:**
   - Đọc nội dung tệp, tìm kiếm tệp theo tên.
   - Commit & push code lên GitHub từ xa.

---

## 4. Chốt chặn An toàn Cần thiết (Safety Guardrails)

Việc điều khiển máy tính qua giọng nói từ xa tiềm ẩn rủi ro nếu nhận diện sai chữ (mishearing) hoặc bị kẻ xấu lợi dụng. Cần áp dụng nghiêm ngặt các nguyên tắc sau:

1. **Chặn lệnh hủy diệt (Destructive Command Firewall):**
   - Các câu lệnh như: `rm -rf *`, `Format-Volume`, xóa ổ đĩa, tắt nguồn máy (`shutdown`), đổi mật khẩu hệ điều hành... **tuyệt đối không được tự động chạy** từ kênh voice remote.
   - Laya Decision Engine sẽ gắn cờ `HIGH_RISK_ACTION` và từ chối thực thi nếu không có xác nhận vật lý.

2. **Xác nhận 2 bước qua Telegram Inline Buttons (Two-Factor Confirmation):**
   - Với các hành động nhạy cảm (ví dụ: _"Gửi email cho sếp"_, _"Xóa thư mục dự án cũ"_, _"Chạy script cập nhật database"_):
   - Agent không chạy ngay mà gửi tin nhắn Telegram kèm nút bấm:
     ```
     ⚠️ [Cảnh báo an toàn]
     Bạn có chắc muốn thực hiện: "Xóa thư mục C:/Project/OldBuild"?
     [✅ Xác nhận thực hiện]   [❌ Hủy bỏ]
     ```
   - Chỉ khi người dùng bấm nút `[Xác nhận thực hiện]` trên Telegram thì Agent mới tiến hành gọi Tool.

3. **Độ dài và định dạng tệp âm thanh (Rate Limit & File Sanitation):**
   - Giới hạn thời lượng voice tối đa: **60 giây/lần**.
   - Kiểm tra định dạng tệp trước khi gửi sang STT để tránh các tấn công chèn mã khai thác buffer overflow.

---

## 5. Lộ trình Triển khai Đề xuất (Roadmap)

- **Bước 1 (Mở rộng Update Handler):**
  - Cập nhật `TelegramChannelService.handleUpdate` để nhận diện `update.message.voice` và `update.message.audio`.
  - Triển khai hàm `downloadTelegramFile(file_id: string): Promise<Buffer>`.
- **Bước 2 (Tích hợp STT Engine):**
  - Xây dựng module `processAudioToText(audioBuffer: Buffer): Promise<string>`.
  - Cấu hình tùy chọn: Ưu tiên Cloud STT (Groq/OpenAI) với fallback Local Whisper.
- **Bước 3 (Tích hợp Laptop Control Tools):**
  - Cung cấp gói Tool MCP cơ bản cho Agent: `system.get_metrics`, `system.take_screenshot`, `app.launch`, `shell.execute_safe`.
- **Bước 4 (Phản hồi Ảnh & Inline Buttons trên Telegram):**
  - Mở rộng `sendTelegram` để hỗ trợ gửi ảnh (`sendPhoto`) và nút bấm xác nhận (`InlineKeyboardMarkup`).