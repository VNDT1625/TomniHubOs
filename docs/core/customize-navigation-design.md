# Thiết kế điều hướng "Tùy chỉnh" (Plugin, Kỹ năng, Hook, Kết nối, Nhân vật, Tiện ích)

**Trạng thái:** `PROPOSAL` (2026-10-25). Tài liệu thiết kế, **không có mã sản phẩm**. Nhãn theo AGENTS.md mục 2: CURRENT, PARTIAL, TARGET, BLOCKED; điều chưa đọc tận nơi ghi **chưa kiểm**.
**Chủ sở hữu quyết định (đã chốt, không bàn lại; cập nhật 2026-10-25):** (1) đường dẫn `AI core > Tùy chỉnh > <trang>`, mỗi mục một trang riêng; (2) "Trợ lý/Tác nhân" thành "Nhân vật" (Character), định danh mã `agent` giữ nguyên; Nhân vật là hồ sơ persona, khác UCON (linh vật); (3) MCP/connector hiển thị là "Kết nối", chữ "MCP" chỉ ở vùng "Nâng cao"; (4) mục nằm trong plugin vẫn hiện ở trang riêng với huy hiệu "Từ plugin X", công tắc không riêng; (5) trang Kết nối tự phát hiện ứng dụng đã cài; bấm "Kết nối" mở **một hộp xác nhận duy nhất** liệt kê việc sẽ làm (cài add-on đã ghim, khởi động máy chủ cục bộ, mở cổng loopback) với một nút Tiếp tục; xác nhận là sự đồng ý của người dùng (bỏ điều cấm "không tự khởi động"); (6) một hàng trạng thái/quyền/nhật ký chung; (7) "Tiện ích" (Extension) là trang ngang hàng thứ sáu, một danh sách duy nhất, Store chỉ liên kết; (8) `guid.hubHome.connections.title` đổi thành "Thành phần"; (9) Store = lấy về và đăng, Tùy chỉnh = quản lý cái đã cài.
**Liên quan:** [Connectors design](../platform/connectors-design.md), [Extension model](../platform/extension-model.md), [Repotopackage design](../platform/repotopackage-design.md) (mục 12, 14), [Tomni design system](../product/tomni-design-system.md).

## 0. Thiết kế V2 — quyết định chủ sở hữu 2026-12-03

**TARGET**, trừ các phần được ghi CURRENT/PARTIAL với bằng chứng. Phần này thay thế các định nghĩa và quyết định V1 mâu thuẫn ở bên dưới. Giữ nguyên đường dẫn/khoá mã cũ để tương thích. Không thay đổi quyền bảo mật hoặc khôi phục gateway outbound vào Tùy chỉnh (gateway thuộc Remote). Tên UI tiếng Việt: **Tùy chỉnh**. Store cung cấp và đăng gói; Tùy chỉnh quản lý gói đã cài và tạo thành phần cá nhân.

### 0.1. Phân loại

| Loại | Bản chất | Điều phối |
| --- | --- | --- |
| Skill | Hướng dẫn cách làm (SKILL.md + resources) | Harness chọn đọc theo Guide |
| Plugin | Gói năng lực agent (skills, tools, connectors, hooks, commands, characters, resources) | Harness chọn thành phần cần thiết, không mặc định nạp tất cả |
| Connector | Kết nối dịch vụ hoặc ứng dụng ngoài; MCP, API, CLI qua adapter được duyệt | Core quản lý kết nối, Harness chọn công cụ |
| Hook | Hành vi gắn với sự kiện, điều kiện, phạm vi | Dispatcher tự chạy theo quy tắc đã duyệt, không phụ thuộc Laya |
| Extension | Mở rộng một Surface hoặc Package App có điểm mở rộng tương thích | Host runtime kích hoạt; Harness chỉ dùng năng lực công bố cho agent |
| Character | Hồ sơ persona và cấu hình | User/agent orchestration |
| MCP | Giao thức giao tiếp, không phải đồng nghĩa với Plugin | Core transport |

Plugin là đơn vị đóng gói năng lực, Connector có thể độc lập hoặc thuộc/được tham chiếu bởi nhiều Plugin; kết nối dùng chung không nhân bản tài khoản/token. Một registry hiện có là nguồn sự thật, không tạo registry MCP thứ hai. Gói Store, gói RepoToPackage và gói tự tạo phải cùng manifest, lifecycle, quyền và kiểm tra tương thích. Parent switch và quyền thành phần phải cùng có hiệu lực; không lấy trạng thái một MCP làm bằng chứng cả Plugin đang chạy. Trạng thái Installed / Enabled / Selected / Loaded / Running / Idle (cùng lý do lỗi hoặc chặn) tách riêng; bật không có nghĩa chạy. Guide không chứa secret, command nguy hiểm hoặc nội dung không được duyệt.

### 0.2. Manual / Automatic và Guide

Chỉ hai chế độ trên thanh chat. Manual: lựa chọn trực tiếp của người dùng tạo phạm vi năng lực cho lượt/phiên (kể cả chọn tất cả); không bắt buộc đọc mọi Skill hoặc khởi động mọi Plugin. Automatic: Laya cục bộ nếu sẵn sàng lọc/xếp hạng danh mục mô tả và đề xuất một số ID; nếu không cài, không sẵn sàng, lỗi, quá thời gian hoặc ID không hợp lệ, dùng tìm kiếm hiện có. Không tự tải Laya, không phát sinh LLM để viết Guide. Lựa chọn tự động không cấp quyền; tôn trọng lựa chọn/loại trừ rõ ràng của user, chế độ Manual không tự mở rộng phạm vi. Nếu cần mở rộng Manual phải yêu cầu user chọn/cấp quyền; Auto cho phép khám phá thêm trong danh mục đã bật và được duyệt.

Core tạo Capability Guide bằng template từ tên, mô tả, điều kiện sử dụng nếu đã khai báo, ID nguồn, dependency, trạng thái và capability được công bố. Không suy diễn metadata thiếu. Guide nhỏ, có ngân sách, tìm kiếm và phân trang trong phạm vi; danh mục lớn không được nhồi vào prompt. Agent nhận hướng dẫn cách tra Guide; đọc SKILL.md gốc qua skills_read và chỉ đọc resources liên quan; không thay nội dung Skill bằng văn bản do Laya tạo. Plugin Guide giới thiệu thành phần gói; Connector Guide giới thiệu trạng thái và năng lực (tool schema đầy đủ tải khi cần). Mọi ID có nguồn ổn định, kết quả tìm kiếm được lọc quyền phía Main, không tin dữ liệu do model trả về. Lựa chọn, nạp và thực thi ghi riêng trong audit; thông báo khi thiếu, lỗi hoặc bị từ chối.

### 0.3. Harness và vòng đời thực thi

Harness là một cấu hình có tên, mô tả và phiên bản, gồm đúng ba tab Pipeline, Toolset và Execution Logic; lưu cả ba bằng một thao tác. Pipeline sắp xếp các bước xử lý chat trước/sau Agent, không lập kế hoạch nhiệm vụ thay Agent. Toolset chọn bộ công cụ chat; Execution Logic cung cấp cách triển khai cơ chế xử lý. Core sở hữu registry, quyền, secret, nạp và gọi tool; Harness không cấp quyền. Thanh chat chọn Agent riêng; chỉ Tomny Agent có bộ chọn Harness thủ công hoặc Laya tự chọn dựa trên tên/mô tả bộ đã lưu. Lựa chọn Harness được ghim khi tạo hội thoại, độc lập với Manual/Automatic chọn năng lực. Nếu Laya không sẵn sàng, không đủ tin cậy hoặc bộ không tương thích, dùng mặc định. Không cần file Guide vật lý; dữ liệu snapshot theo lượt có phiên bản. Mô-đun thay toàn bộ vòng lặp WASM cũ là đường tương thích; thay thế từng cơ chế native vẫn là mục tiêu mở rộng.

Cả Tomny Runtime và custom Harness cần hợp đồng Core cung cấp danh mục giới hạn, tìm kiếm, đọc Skill, nạp tool/connector và kiểm tra quyền. WASM execution chỉ dùng thao tác host được khai báo, không mở filesystem/network trực tiếp; không được bỏ qua permission/egress/hook/audit. Harness không hỗ trợ năng lực cần thiết phải báo rõ, không giả vờ thực thi. Nạp động trong cùng lượt, không yêu cầu người dùng gửi lại; không tự đính kèm MCP chỉ vì package mới bật/cập nhật. Tách MCP server khỏi package Plugin, chỉ nạp component liên quan. Hook global/workspace/package/assistant theo đúng phạm vi, matcher và approval; không coi hook thường là security gate; timeout/lỗi không bỏ qua quyền Core. Khả năng hook khác nhau ở native/CLI cần hiển thị trung thực.

**Quyết định bổ sung (2026-12-04): chung năng lực, chung bảo mật, khác cách vận hành.** Default và Custom là cấu hình của Tomny Agent, không phải các nhóm quyền khác nhau. Core xác định catalog theo Surface/phiên/phạm vi được chọn, Toolset được phép thu hẹp danh mục (không tự cấp thêm quyền), Execution Logic dùng các cổng Core. Xác thực Model, kết nối, secret, quyền Workspace, hook, phân loại rủi ro Connector và audit thuộc Main. Không cần cho package thay giao thức Model/streaming. Một hành động hợp lệ không bị chặn chỉ vì dùng custom; quyền từ chối hiện hữu không bị vượt qua bằng yêu cầu xác nhận lại.

**CURRENT (code + regression tests):** Custom execution và native replacement Toolset gọi danh mục Core qua interactive dispatcher, không mượn giới hạn của Workflow child. Manifest Toolset có `coreTools` chọn ID Core cùng các tool WASM thuần; lựa chọn này không cấp quyền và giới hạn cả Workflow con. MCP đã hỗ trợ SSE, streamable HTTP và stdio đã đăng ký; giữ kết nối trong lượt, kiểm tra kết nối/phiên bản package trước khi thực thi, hủy khi dừng. Các thao tác Core dùng cùng tên định danh, chế độ quyền, pre-tool hook, permission store và secret placeholder gate; tool thuần của package có ID quyền theo nội dung để không trùng grant. Test MCP workspace và stdio fixture thật, quyền từ chối, revoke, secret masking. Pipeline retrieval tự động vẫn chỉ đọc dữ liệu qua binding riêng vì không có xác nhận tương tác ở bước đó; không dùng giới hạn này cho tool Connector tương tác. **PARTIAL:** parity toàn bộ công cụ chuyên biệt nội bộ native, nghiệm thu account/provider/Connector thật, desktop EXE; không suy diễn production-ready chỉ từ regression.

### 0.4. UI và tạo mới

AI Core > Tùy chỉnh giữ sáu mục. Plugin có một nút **+ New**, menu đúng hai lựa chọn **New Plugin** và **Custom MCP**. New Plugin mở builder: tạo thủ công hoặc với AI, chọn components, metadata điều kiện sử dụng, tham chiếu connector, preview/test, lưu local draft, validate manifest, cài qua package lifecycle hiện có. Import GitHub qua RepoToPackage, ZIP qua installer, nhân bản theo cùng chuẩn; không tự chạy draft hoặc ký giả. Custom MCP mở cấu hình tên/transport/URL hoặc command+args/env, OAuth/token/none, nhập JSON, test rồi lưu bằng registry hiện có; secret không đưa vào Guide/LLM. Cấu hình quyền và kết nối tại Connector. Các lỗi tải, trạng thái một phần, retry, thiếu component phải hiển thị rõ, không giả làm danh sách rỗng. Danh sách Connector ưu tiên GitHub, Supabase, Google Drive/Gmail/Calendar, Blender, Figma, Unity/Unreal, Notion; sau đó GitLab, Microsoft 365, Slack, Jira/Linear, Discord, Docker, Vercel/Cloudflare, n8n. Đây là backlog, mỗi nhà cung cấp cần kiểm tra API/MCP chính thức, license, OAuth, scope, test thật trước khi đánh CURRENT; không dùng dấu ký giả.

### 0.5. Extension đa host

Extension không chỉ dành cho Browser. Surface/Package App công bố extension API (host ID, version, định dạng, contribution points, capabilities). Extension khai báo target host, version range, activation event, contributions và permissions; Core đối chiếu compatibility và consent rồi giao host runtime phù hợp. Browser MV3/userscript là adapter hiện có; IDE, Studio, app package là adapter mở rộng, không mặc định tương thích Chrome/VS Code. Tắt/gỡ dừng runtime và thu hồi grants theo host. Extension có thể bổ sung UI, lệnh, exporter, hiệu ứng hoặc các chức năng khác; không mặc định tham gia chat. Chỉ tool/skill được host công bố mới đi vào Capability Guide. Không đưa implementation của optional surface vào Core. Quản lý Extension tập trung ở Tùy chỉnh, có host/phiên bản/trạng thái/lý do không tương thích; Store chỉ cung cấp gói.

**Slash `/build-plugin <prompt>`:** Home và chat mở Plugin Builder tại chỗ, điền yêu cầu và mở Create with AI; không đưa prompt vào URL, không gửi thành lượt Agent, không tự gọi model hay cài đặt. Chọn model, tạo, áp dụng, validate và cài vẫn là các bước riêng. Tên slash được dành riêng cho Tomny, không bị package hoặc CLI thay thế.

### 0.6. Acceptance gates

1. Manual chọn 1 hoặc 1000 Skill/Plugin: Guide có giới hạn, search lọc đúng phạm vi, không preload SKILL.md hoặc MCP không liên quan; Manual không chọn thì không tự nạp.
2. Auto có/không Laya, timeout, lỗi, ID lạ, thiếu kết quả: fallback có lý do, không tăng quyền; đúng ngữ cảnh tiếng Việt và tiếng Anh.
3. Đọc Skill gốc, nạp thêm năng lực cùng lượt, tôn trọng dependency, user disable/revoke trong lúc chạy; không trùng MCP/connector.
4. Default và custom Harness nhận cùng hợp đồng an toàn; kiểm thử egress/permissions/hook/audit, giới hạn và cancellation.
5. Plugin New menu đúng hai lựa chọn, builder draft/validation/cài thử và Custom MCP setup/test/auth; OAuth/secret không rò rỉ; lỗi catalog không biến thành empty state.
6. Extension host đúng/không có/không tương thích/thu hồi quyền; Browser hiện tại không regression; host adapter khác chỉ đánh CURRENT khi có test thực tế.
7. Unit, contract, integration, i18n, typecheck và bản EXE trên máy sạch. Ghi trạng thái từng cổng, không tuyên bố hoàn tất chỉ từ mock UI hoặc unit test.

### 0.7. Checkpoint triển khai (2026-12-03)

- **CURRENT (code + automated test):** Manual Guide giới hạn 8 metadata (test 1000 Skill), tìm/đọc theo phạm vi; giữ lựa chọn Character và không bật quyền toàn cục. Native replacement Toolset và WASM Execution nhận thao tác đọc Skill riêng do Core quản lý; không ghép thêm default Toolset. Scope ban đầu giao với scope hiện tại, quyền/hook trước khi đọc.
- **CURRENT (local tests):** New Plugin form cho Skill/Command/Character/Hook/MCP/Resource, schema chặt, preview, Main tạo source tạm và đi qua RepoToPackage ký/cài gói. Test ký artifact thật cho Skill/Command/Character; test IPC kiểm tra người gửi, đường dẫn và dọn source. **CURRENT (automated tests, 2026-12-04):** New Plugin có tạo/sửa bản nháp trực tiếp bằng model người dùng chọn (provider-qualified ID, không fallback), qua Core ProviderExecutionBroker; Main kiểm tra sender, schema, timeout/cancellation, không cấp tool hay quyền thực thi cho model. Kết quả là đề xuất JSON tách khỏi editor; áp dụng, validate/preview và cài là các thao tác riêng. Lưu/mở bản nháp JSON thủ công vẫn có. **PARTIAL:** live model/account smoke test, nhân bản/chỉnh sửa plugin đã cài, kiểm thử mọi thành phần sau cài.
- **PARTIAL:** Custom MCP form + JSON, validation; Connector khôi phục Blender trong dev catalog, hiển thị khi thiếu artifact; sáu endpoint template GitHub, Supabase read-only, Notion, Figma, Linear, Jira/Confluence. OAuth dùng vault mã hóa và token chỉ cho endpoint khớp registry. Chưa xác thực tài khoản thật/kiểm thử tool thật; không xem preset là connector đã kết nối. Google Workspace, Unity/Unreal và backlog khác chưa hoàn tất.
- **PARTIAL:** Extension targetHost + hostApiVersion, Main adapter registration, từ chối host thiếu/không tương thích, test lifecycle với host fixture. Danh sách hiển thị IDE contribution đã đăng ký; Browser hiện có regression tests. Các Surface/Package App chưa cung cấp host adapter thực vẫn chưa được coi hỗ trợ.
- **PARTIAL:** Hook runtime/approval/Character hiện có qua regression tests; không suy ra mọi CLI có coverage tương đương. Nạp động toàn bộ plugin/tool/connector trong cùng lượt trên mọi Harness chưa được chứng minh.
- **DEFERRED theo chủ sở hữu:** Automatic + Laya.
- **Bằng chứng:** đợt kiểm thử giới hạn 2 workers exit 0, 81 files / 866 tests pass. Sau sửa Guide và thêm test Harness, chạy lại 5 files / 94 tests pass (trùng phạm vi với đợt trước, không cộng hai số). Full TypeScript check hết thời gian; đã sửa lỗi liên quan được báo, chưa xác nhận typecheck toàn repo. Chưa build EXE/chạy máy sạch; chưa nghiệm thu production.

## 1. Nguyên tắc

| # | Nguyên tắc |
| - | ---------- |
| P1 | Một khái niệm, một tên người dùng, một trang. Tên mã (`agent`, `mcp`, `skill`) không đổi; chỉ chuỗi hiển thị đổi. |
| P2 | Mỗi trang là danh sách bên trái, chi tiết bên phải, rộng; không có tab lồng nhau trong trang. |
| P3 | Mục thuộc plugin xuất hiện ở cả trang plugin lẫn trang loại của nó; công tắc chỉ nằm ở plugin (một nguồn sự thật). |
| P4 | Mọi loại mục dùng cùng một hàng trạng thái: bật/tắt, nguồn (đã ký/trên máy), quyền, nhật ký. |
| P5 | Không có gì tự chạy; bật là hành động người dùng và đi qua hộp duyệt hiện có (AGENTS mục 6). Hiểu người dùng không thay cho cấp quyền. |
| P6 | Kiểm tra nằm ở seam thực thi chung, không ở giao diện: trang chỉ hiển thị trạng thái và gọi các kênh Main đã có. |
| P7 | Mọi chuỗi qua i18n 9 ngôn ngữ; mọi kiểu trong `tomni-ui.css`; không CSS module mới. |
| P8 | **Store = lấy về và đăng** (tải, upload, Ngừng phát triển sản phẩm đã đăng của mình). **Tùy chỉnh = quản lý cái đã cài** (bật/tắt, cài đặt, quyền, gỡ khỏi máy). Trang Store không có điều khiển quản lý; trang Tùy chỉnh không duyệt hay tải từ ngoài. |

## 2. Từ điển (vi / en)

| Thuật ngữ | English | Nghĩa trong app này | Ghi chú / bằng chứng |
| --------- | ------- | ------------------- | -------------------- |
| Plugin | Plugin | Gói cài được, trọn bộ: có thể chứa kỹ năng, lệnh, hook, kết nối, nhân vật, quy tắc. | CURRENT: `PluginsSettingsTab.tsx` `isHubPlugin` = gói `type === 'agent-capsule'`. |
| Kỹ năng | Skill | Tệp `SKILL.md` agent nạp theo nhu cầu. Trang này gộp cả Lệnh. | CURRENT: `SkillsHubSettings.tsx`, nguồn `builtin/custom/extension/package`. |
| Lệnh | Command | Lệnh `/...` trong ô chat, từ Tomny, ACP hoặc gói. | Chưa có trang quản lý trong Cài đặt (đã tìm trong `SkillsHubSettings.tsx`: không có chữ command). Danh sách `/` ở chat là bề mặt S7, TARGET. |
| Hook | Hook | Chương trình nhỏ chạy theo sự kiện; chỉ chặn hoặc ghi chú, không cấp quyền; mỗi hook cần duyệt, ghim theo nội dung. | CURRENT: `HooksPage.tsx`, chuỗi `settings.hooks.description`. |
| Kết nối | Connector | Đường nối agent với dịch vụ hoặc ứng dụng ngoài; kỹ thuật là MCP server (stdio/http), gồm Blender, GitHub... | Quyết định 3. Mã: `IMcpServer`, kiểu gói `mcp`. |
| Nhân vật | Character | **Hồ sơ persona** người dùng chọn để trò chuyện: bối cảnh/ngữ cảnh, quyền, plugin và thiết lập đã cấu hình sẵn (kèm tên, ảnh, lời nhắc `agent.md`, kỹ năng, tác tử chính). Gồm `agent` trong gói. **Không phải UCON.** | Mã vẫn là assistant/agent (`AssistantSettings`). Khóa `assistantPlugin*`, `assistantMainAgent`, `addSkills` có trong `settings.json` (đã đọc); "quyền" nằm trong hồ sơ **chưa kiểm** trong mã. |
| Tiện ích | Extension | **Tiện ích trình duyệt** (Chrome MV3, userscript) chạy trong hồ sơ `persist:tomny-browser`, ghim ở header; xem mục 2.1. | Mã: `ExtensionsTab.tsx`, `process/integrations/browserExtensions/`. |
| Gói | Package | Đơn vị cài từ Store (app, plugin, tiện ích, kết nối...). Cụm "Gói" chỉ dùng ở Store/Gói. | Store tab "Gói" (`guid...storeImport.ext.tabPackages`). |
| Thành phần (của gói) | Package part | Từng kết nối kỹ thuật bên trong gói (skill, hook, mcp, cli...). **Đã chốt:** `guid.hubHome.connections.title` đổi từ "Kết nối" thành "Thành phần". | Tránh va chạm với "Kết nối" (MCP/ứng dụng ngoài), xem kiểm kê hàng 27. |
| Nâng cao / MCP | Advanced / MCP | Cấu hình MCP thô, nhập JSON, cổng cho ứng dụng ngoài dùng Tomny. Chữ "MCP" chỉ xuất hiện ở đây và ở tên riêng ("MCP for Blender"). | Quyết định 3. |
| Linh vật UCON | UCON mascot | Linh vật đại diện của app (robot hiển thị trên thẻ agent, Live Dashboard). **Khác Nhân vật.** Nhãn vi-VN không được dùng chữ "Nhân vật". | `settings.ucon.*`; en-US hiện là "Avatars". Hình UCON hiện xấu (theo chủ sở hữu, do vẽ từ HTML): việc riêng F1, ngoài phạm vi. |
| Store | Store | Nơi **lấy về và đăng**: duyệt, tải, cài lần đầu, upload gói, Ngừng phát triển sản phẩm đã đăng của mình. Không quản lý bản đã cài. | CURRENT: upload qua `publisherSubmission.pickAndSubmit` (`HubWorkspacePage.tsx`); Ngừng phát triển chưa có mã, làm ở T13 (Q14 đã chốt). |
| Tùy chỉnh / Cài đặt | Customize / Settings | Nơi **quản lý cái đã cài**: bật/tắt, cài đặt, quyền, nhật ký, gỡ khỏi máy. | Quyết định 2026-10-25; xem 2.3. |
| Ngừng phát triển | Discontinue (withdraw) | Nhà đăng rút **cả sản phẩm** (mọi phiên bản) khỏi Store bằng một nút: sản phẩm không còn được chào bán, **người dùng mới không tải được**. Trạng thái máy chủ `withdrawn`, tách khỏi `revoked`. **Bản đã cài giữ nguyên và vẫn chạy; không có kill từ xa.** Khác "thu hồi" (revocation) của Store vì lý do an toàn, vốn cách ly bản đã cài. Chủ sở hữu đã có tải lại: theo cờ `redownloadAfterWithdraw` (Q17, chờ pháp lý). | Chốt 2026-10-26 (Q14, Q18). Chi tiết ở 9.1 (T13). |
| Agent CLI | CLI agent | Tác tử chạy bằng CLI (Claude Code, Codex...). **Không phải Nhân vật**; giữ ở Mô hình. | `conversation.cliAgents` = "Tác nhân CLI"; `ModeSettings` tab "Agent CLI & Mesh". |

### 2.1 Extension khác Plugin thế nào trong app này

| | Plugin | Tiện ích (extension) |
| - | ------ | -------------------- |
| Chạy ở đâu | Phiên agent/chat của Tomny: kỹ năng, hook, MCP của gói. | Hồ sơ duyệt web `persist:tomny-browser`; Cửa sổ Hub không bao giờ có extension (repotopackage-design 12.1). |
| Giao diện | Trang Plugin. | Dải header `[ghim][🧩][chuông]` và popup; trang quản lý. CURRENT: có test đơn vị/DOM, chưa e2e Electron. |
| Quyền | Duyệt kết nối khi bật. | Quyền trang 3 mức: khi bấm / trên trang đã chọn / mọi trang (`siteAccess.ts`). |
| Nguồn | Store, GitHub (`/repotopackage`). | Như plugin, thêm thư mục, `.crx`, Chrome Web Store (một số nguồn mới TARGET). |

**Có hai thứ cùng tên "extension" trong mã (đã đọc):**
1. **Mới (dùng cho trang Tiện ích):** tiện ích trình duyệt; `ExtensionStrip.tsx` điều hướng `/store/extensions`; `HubWorkspacePage.tsx` hiện `ExtensionsTab` trong Store (nút ghim, quyền trang, gỡ).
2. **Cũ:** hệ `/api/extensions` (đóng góp tab cài đặt, chủ đề, assistant, agent, ACP, kỹ năng). `ipcBridge.ts` khai `getSettingsTabs: stubProvider(...)` trả `[]`, nên **hiện không có tab nào xuất hiện** (CURRENT: không hoạt động ở phía client). Máy chủ phục vụ `/api/extensions` **chưa kiểm** (không thấy trong `packages/desktop/src`; chưa quét các package khác vì tìm bị quá giờ). [Extension model](../platform/extension-model.md) mục 9 cũng nói đây là "một thứ khác".

**Quyết định thiết kế (đã chốt):** trang Tiện ích = loại 1 và là **một danh sách duy nhất** ở Tùy chỉnh › Tiện ích; Store chỉ có liên kết tới đó (không nhúng `ExtensionsTab`) và `/store/extensions` chuyển hướng. Loại 2 giữ nguyên tuyến `/settings/ext/:tabId` (`ExtensionSettingsPage`); nếu sau này sống lại, chi tiết tiện ích có liên kết "Cài đặt của tiện ích". Huy hiệu "Từ tiện ích X" dùng chung cho kỹ năng nguồn `extension`.
**Lệch giữa tài liệu và mã (báo, không tự chọn):** Extension model mục 1 nói "plugin không phải loại gói riêng"; mã lọc plugin bằng `type === 'agent-capsule'`. Giữ định nghĩa "plugin = gói trọn bộ" của mã; xem câu hỏi Q9.

### 2.2 Vì sao ba nhãn này giữ nguyên (không phải Nhân vật)

| Nhãn (vi) | Khóa | Là gì | Lý do giữ |
| --------- | ---- | ----- | --------- |
| Tác vụ Agent | `settings.backgroundSleep.agents` | Tác vụ nền, tiếp tục hoàn tất khi app ở khay (`agentsDesc`) | Là việc đang chạy, không phải hồ sơ |
| Tác nhân CLI | `conversation.cliAgents` | Agent bên ngoài chạy bằng CLI (Claude Code, Codex...) | Là runtime ngoài; Nhân vật chạy trên chúng |
| Agent (sidebar) | `guid.hubHome.shell.agents` | Phiên đang chạy (live sessions) | Là phiên, không phải hồ sơ |

### 2.3 Store và Tùy chỉnh chia việc

| Việc | Store | Tùy chỉnh | Hiện ở (đã đọc) |
| ---- | ----- | -------- | --------------- |
| Duyệt, tải, cài lần đầu | Có | Không (chỉ liên kết sang Store) | Tùy chỉnh có `redownloadPlugin` tải lại ngay (hàng 37) |
| Upload gói; Ngừng phát triển sản phẩm đã đăng của mình | Có | Không | Upload CURRENT; Ngừng phát triển TARGET (T13) |
| Bật/tắt, kết nối của gói, dịch vụ và nhật ký | Không | Có | Store có `PackageConnectionsSection` (`index.tsx:526`) |
| Biến bí mật, thiết lập kết nối, quyền | Không | Có | Store có `PackageSecretsSection` (:541), `ConnectorSetupSection` (:531) |
| Ghim, quyền trang của tiện ích | Không | Có | Store nhúng `ExtensionsTab` (`HubWorkspacePage.tsx` 395-412) |
| Gỡ khỏi máy | Không | Có (Q11, Q12) | Store gỡ ở :283 và `index.tsx`:128 |

## 3. Cấu trúc điều hướng và tuyến

Đường dẫn hiển thị: **AI core › Tùy chỉnh › Plugin** (breadcrumb ở đầu trang). Mục "Tùy chỉnh" trong sider Cài đặt (nhóm `settings.groupAiCore`) mở rộng thành sáu con khi đang ở trong nhánh; sider thu gọn chỉ hiện biểu tượng Tùy chỉnh và breadcrumb dẫn đường.

| Mục (vi) | English | Tuyến đề xuất | Thay cho |
| -------- | ------- | ------------- | -------- |
| Plugin | Plugins | `/settings/capabilities/plugins[/:id]` | tab `plugins` |
| Kỹ năng | Skills | `/settings/capabilities/skills[/:name]` | tab `skills` (+ lệnh) |
| Hook | Hooks | `/settings/capabilities/hooks[/:id]` | tab `hooks` |
| Kết nối | Connectors | `/settings/capabilities/connections[/:id]` | tab `plugins` > Có sẵn/Tùy chỉnh, `tools`, `mcp-gateway` |
| Nhân vật | Characters | `/settings/capabilities/characters[/:id]` | tab `assistants` |
| Tiện ích | Extensions | `/settings/capabilities/extensions[/:id]` | `/store/extensions` và tab "Tiện ích" nhúng trong Store (chuyển hướng về đây) |

- Giữ đoạn `capabilities` (định danh mã): sider, `LEGACY_ANCHOR_REMAP`, SuperSearch (`localCorpus.ts` `tab: 'capabilities'`) và vị trí tab của tiện ích cũ vẫn đúng.
- `/settings/capabilities` không có trang con thì chuyển về `/plugins` (hoặc trang gần nhất đã dùng, lưu localStorage trong try/catch).
- Chuyển hướng cũ (giữ ít nhất một bản phát hành): `?tab=assistants→characters`, `skills→skills` (giữ `highlight`), `hooks→hooks`, `plugins→plugins`, `tools→connections`, `mcp-gateway→connections#nang-cao`; `/settings/skills-hub`, `/settings/tools`, `/settings/assistants` chuyển tương ứng.
- Người gọi tuyến cũ đã đọc: `FileAttachButton.tsx:166` (`?tab=tools`), `AssistantEditDrawer.tsx:774` (`?tab=skills`), `ConversationSkillsIndicator.tsx:41` (`?tab=skills&highlight=`), `BackgroundServicesPanel.tsx:80` (không tham số).
- Store: trang chi tiết gói đã cài hiện "Đã cài — Mở trong Tùy chỉnh" trỏ tới `/settings/capabilities/<loại>/<id>`; `/store/extensions` chuyển hướng tới `/settings/capabilities/extensions`. Trang Tùy chỉnh không có nút duyệt hay tải; thiếu gói thì liên kết sang Store.
- Khung rộng: `CapabilitiesSettings.tsx` hiện bọc `SettingsPageWrapper contentClassName='max-w-1200px'`. Độ rộng mới của khung danh sách/chi tiết **chưa kiểm** (chưa đọc `SettingsPageWrapper.tsx` đủ để biết giới hạn khác).

## 4. Bố cục từng trang

Khung chung (`CustomizeSplit`): đầu trang breadcrumb + nút hành động chính; trái là danh sách (tìm kiếm, chip lọc, hàng mục); phải là chi tiết của mục đang chọn; hẹp thì chi tiết thành màn riêng có nút Quay lại.

```text
AI core › Tùy chỉnh › Kỹ năng                                   [ + Thêm kỹ năng ]
┌───────────────────────────────┬──────────────────────────────────────────────┐
│ [Tìm...]  (Tất cả)(Của tôi)   │ code-review                       [Từ plugin X]│
│           (Từ plugin)         │ Mô tả ngắn ...                                │
│ ─────────────────────────────│ ┌ Hàng trạng thái (mục 5) ───────────────────┐│
│ ● code-review    [Từ plugin X]│ │ Bật theo plugin X · Đã ký · 2 quyền · Nhật ký││
│ ○ my-notes       Của tôi   [▮]│ └─────────────────────────────────────────────┘│
│ ● pdf            Có sẵn    [▮]│ Nội dung / SKILL.md xem trước                  │
└───────────────────────────────┴──────────────────────────────────────────────┘
```

| Trang | Danh sách (trái) | Chi tiết (phải) | Lọc | Ghi chú |
| ----- | ---------------- | --------------- | --- | ------- |
| Plugin | Plugin đã cài (kể cả bị cách ly, cần tải lại); tìm kiếm | Công tắc cả gói, tự bật lại khi mở app, thành phần của plugin (kỹ năng, lệnh, hook, kết nối, nhân vật) mỗi dòng liên kết sang trang loại; gỡ | Tất cả / Đang bật / Đang tắt | Bỏ ba tab trong (Có sẵn/Đã cài/Tùy chỉnh). Máy chủ có sẵn của Tomny chuyển sang Kết nối. Không duyệt/tải: thiếu gói thì liên kết sang Store. |
| Kỹ năng | Kỹ năng + lệnh, nhóm theo nguồn | `SKILL.md`/mẫu lệnh, nơi dùng, công tắc (chỉ mục của tôi) | Tất cả / Của tôi / Từ plugin | Nhập từ thư mục. Mục có sẵn của Tomny: câu hỏi Q3. |
| Hook | Hook theo nguồn (người dùng, workspace, gói) | Sự kiện, lệnh, quyền, duyệt, nhật ký (`HookAudit`) | Tất cả / Của tôi / Từ plugin | Công tắc nguồn người dùng/workspace giữ; hook của gói khóa theo plugin (CURRENT: đã nhóm theo plugin). |
| Kết nối | Thẻ ứng dụng phát hiện được ("Blender đã cài") + MCP có sẵn + của tôi + từ plugin | Trạng thái kết nối, công cụ, các bước thiết lập, quyền | Tất cả / Của tôi / Từ plugin | Cuối trang: **Nâng cao** (thu gọn): cấu hình MCP thô, nhập JSON, cổng cho ứng dụng ngoài. |
| Nhân vật | Nhân vật (có sẵn, của tôi, từ gói) | Hồ sơ persona: bối cảnh/ngữ cảnh, quyền, plugin, thiết lập sẵn; lời nhắc `agent.md`, kỹ năng, kết nối, tác tử chính | Tất cả / Của tôi / Từ plugin | Nhân vật từ gói chỉ đọc + "Nhân bản để sửa" (repotopackage S8, TARGET). |
| Tiện ích | Tiện ích trình duyệt đã cài (một danh sách duy nhất) | Ghim, quyền truy cập trang, lỗi nạp, gỡ khỏi máy | Tất cả / Của tôi / Từ plugin (nếu thuộc gói) | Dùng lại `ExtensionsTab`. Nút Thêm (GitHub, thư mục, `.crx`, Web Store) là việc lấy về, thuộc Store (TARGET); Tùy chỉnh không có nút Thêm. |

### 4.1 Store khác Tùy chỉnh thế nào (wireframe)

```text
Store › Plugin X (chưa cài)            Store › Plugin X (đã cài)           Store › Đã đăng của tôi
[ Tải về ]  mô tả, ảnh, quyền xin,     [ Đã cài ✓ ] [ Mở trong Tùy chỉnh ▸ ]  [ Upload gói ]
            phiên bản, nhà đăng        mô tả, phiên bản, nhà đăng           sản phẩm của tôi [ Ngừng phát triển ]
            (không công tắc, không nút gỡ)                                   (Ngừng phát triển: TARGET, T13)

Tùy chỉnh › Plugin › X:  [công tắc] [tự bật lại] · thành phần (liên kết sang từng trang) ·
                        biến bí mật · quyền · nhật ký · [ Gỡ khỏi máy ]   (không nút tải/duyệt)
```

## 5. Hàng trạng thái chung (`CustomizeStatusRow`)

Một thành phần, một kiểu dữ liệu; mỗi loại điền trường nó có, trường không áp dụng thì ẩn (không hiện ô trống).

| Ô | Giá trị | Nguồn dữ liệu hiện có | Ẩn khi |
| - | ------- | --------------------- | ------ |
| Bật/tắt | `on`, `off`, `by-plugin` (không công tắc), `needs-approval`, `quarantined`, `needs-download`, `error` | `statusOn/statusOff`, `needsDownload*`, `quarantined*`, trạng thái duyệt hook/kết nối | không bao giờ |
| Nguồn | `Của tôi`, `Có sẵn`, `Từ plugin X`, `Từ tiện ích X`; mức tin cậy `trusted-first-party`, `signed-first-party`, `signed-store`, `local-built` | trường `source`/`packageId` của danh sách kỹ năng; mức tin cậy theo connectors-design 2.2 | thiếu dữ liệu: ghi "chưa rõ", không đoán |
| Quyền | số quyền + mở hộp duyệt/chi tiết (lệnh, URL, tên biến môi trường, mạng) | chủ thể duyệt (`subjectOf`), `PackageSecretsSection` | mục không có quyền (kỹ năng thuần văn bản) |
| Nhật ký | liên kết "Nhật ký" mở nhật ký/kiểm toán | `HookAudit`, nhật ký dịch vụ (`serviceLogs`), `lastError` của kết nối | mục không sinh nhật ký |

Quy tắc: không bao giờ lộ giá trị bí mật; chỉ tên biến và trạng thái (AGENTS mục 4). Nhật ký đi qua Main, không đọc tệp từ renderer.

## 6. Mục nằm trong plugin (quy tắc 4)

| Loại | Hiện nay (đã đọc) | Đích |
| ---- | ----------------- | ---- |
| Kỹ năng | Có, nhóm theo plugin (`groupByPlugin`, `SkillsHubSettings.tsx`); huy hiệu chung "Plugin" | Mỗi dòng có huy hiệu "Từ plugin X"; không công tắc; bấm dòng chuyển tới `/plugins/<id>`; nút "Quản lý trong plugin" |
| Hook | Có, nhóm theo plugin, không công tắc/hành động riêng (`HookSourceSection.tsx`) | Giữ; thêm huy hiệu dòng và liên kết như trên |
| Kết nối (MCP) | **Chỉ đếm** trong thẻ plugin (chú thích ở `PluginsSettingsTab.tsx`: "counted there and nowhere else"); `customServers` loại bỏ máy chủ có chủ là gói | Hiện ở trang Kết nối với huy hiệu và liên kết; không công tắc riêng |
| Lệnh | Không có trang | Hiện ở Kỹ năng, cùng quy tắc (TARGET, cần danh sách từ Main) |
| Nhân vật | Chưa có nguồn gói trong danh sách (repotopackage S8 TARGET) | Chỉ đọc, "Từ plugin X", nút nhân bản |
| Tiện ích | Gói có kết nối `extension`; gỡ qua `PackageManagerService.uninstall` | Hiện ở Tiện ích; công tắc theo cơ chế tiện ích hiện có, huy hiệu "Từ plugin X" nếu có chủ gói (chưa kiểm cách xác định chủ) |

Bộ lọc **Tất cả / Của tôi / Từ plugin**: "Của tôi" = nguồn `custom`/người dùng/workspace; "Từ plugin" = có `packageId`. Công tắc bị khóa dùng nút chữ ("Quản lý trong plugin", khóa `manageInPlugin` đã có), không dùng công tắc vô hiệu hóa gây hiểu nhầm.

## 7. Trang Kết nối: tự phát hiện và một lần bấm

**Quyết định 2026-12-03 (CURRENT):** Không quảng bá Blender khi không có gói trong danh mục hoặc thư viện đã cài. Đã ngừng đường phân phối dev `dev:blender` và mục Blender trong catalog dev; giữ hợp đồng connector tổng quát, quyền của gói đã cài và fixture kiểm thử. Các mô tả dưới đây về thẻ Blender luôn hiển thị và lệnh `dev:blender` là lịch sử trước quyết định này.

**Cập nhật 2026-11-02:** Nút Connect Blender cần phân biệt trạng thái *có thể kết nối*, *gói hỗ trợ chưa có trong catalog* và *đã kết nối*. Bản dev đã có đường phát hành fixture riêng `bun run dev:blender` để cho phép Store hiển thị gói Blender Support có chữ ký dev, không bật trong packaged app; nút Connect không được tải mã ngoài Store hoặc tự bỏ qua sự đồng ý. Kiểm thử chữ ký từ `localDevelopmentCatalog.test.ts` và archive bằng `verifyBlenderSupportArtifact.ts` đã đạt. Kết nối tới Blender 5.2 đang cài vẫn cần nghiệm thu thực tế.


**PARTIAL, cập nhật 2026-11-02:** Tab `Settings → Customize → Connectors` đã có thẻ Blender hiển thị cả khi chưa cài package, nút Connect gọi Store installer cho gói đã ký nếu catalog có, sau đó mở `ConnectDialog` để ghép cặp. Khi ghép cặp thành công, giao diện dùng `packageConnections.describe/enable` để hỏi duyệt quyền đúng hash từ Main trước khi bật tool. Các server MCP thô và External Gateway không xuất hiện trên trang Connectors mà ở phần nâng cao của Plugins. Chưa tự phát hiện Blender khi package chưa cài vì detector hiện thuộc Main connector setup yêu cầu manifest; thẻ hiện "Có thể kết nối" không phải xác nhận đã cài Blender. Nếu chưa có bản phát hành đã ký trong Store, nút Connect báo tình trạng chưa phát hành và dừng, không tự tải gói không đáng tin cậy. Chưa nghiệm thu Blender thật/Store production. Bổ sung kiểm thử ở `tests/unit/renderer/settings/connectorsSettings.dom.test.tsx` và `capabilitiesTabs.dom.test.tsx`.


**Hiện có (CURRENT, chỉ đọc, đã đọc mã):** `process/connectors/setup.ts` tìm ứng dụng bằng `installedAppProbe` + `Program Files\Blender Foundation\Blender *`, tìm `uvx` trong PATH, băm tệp add-on so với mã đã ký, thăm dò cổng loopback mà không gửi byte; `ConnectorSetupSection.tsx` hiện các bước `detect-app / check-runner / install-addon / start-server / verify / keys` trong chi tiết gói Store; kiểm thử `setupAndProbe.test.ts`, `connectorIpc.test.ts` (chỉ jsdom, theo connectors-design 10). Không có điều khiển nào khởi động ứng dụng/máy chủ hay cài đặt (đầu `setup.ts` và `ConnectorSetupSection.tsx` nói rõ).

**Chưa có / chưa kiểm:**
| Phần | Tình trạng |
| ---- | ---------- |
| Thẻ "Blender đã cài — Kết nối" ở trang Kết nối | TARGET (connectors-design: thẻ Store và chấm trạng thái đều TARGET) |
| Cài add-on đã ghim vào Blender | **Cập nhật 2026-10-28:** tệp `blender_mcp.py` đã nằm trong gói với `sha256` thật (`eb0facf6...`), máy chủ ghim `mcp-for-blender@2.1.9`; luồng Kết nối (kiểm tra, một hộp xác nhận, chạy tự động) đã có trong mã và kiểm thử bằng cổng giả, xem connectors-design 10.1. Cách cài (Blender nền + `--python`) **chưa kiểm** với Blender thật; gói chưa được ký và chưa nâng `engines.tomni`. |
| Khởi động máy chủ add-on | **Chưa kiểm** (chưa chạy với Blender thật). Không còn là điều cấm: xác nhận hộp thoại của nút "Kết nối" là sự đồng ý khởi động máy chủ đã ghim (quyết định 2026-10-25, hộp xác nhận 2026-10-26). |
| Xác minh sau cùng (cổng loopback + `get_addon_status`) | Thăm dò cổng CURRENT; `get_addon_status`/`get_scene_info` mới là TARGET trong thiết kế. |

```text
Quét (chỉ đọc, khi mở trang)        Thẻ "Blender đã cài"
installedAppProbe + thư mục  ──▶    [Kết nối]  ← một nút
        │ bấm
        ▼
Hộp xác nhận DUY NHẤT liệt kê việc sẽ làm: cài add-on đã ghim vào Blender;
khởi động máy chủ cục bộ (mở blender.exe nếu chưa chạy); mở cổng 127.0.0.1:<cổng>.   [ Hủy ]  [ Tiếp tục ]
        │ bấm [Tiếp tục] = đồng ý; không còn hộp thoại nào khác
        ▼
1 xác minh băm tệp đã ghim ─ lệch thì DỪNG ─▶ 2 cài + bật add-on ─▶ 3 khởi động máy chủ
        ─▶ 4 thăm dò loopback + nhận diện add-on ─▶ Sẵn sàng / lỗi có mã lý do (không lộ bí mật)
Mọi bước ghi nhật ký; "Dừng/Gỡ kết nối" hoàn tác theo thứ tự ngược.
```

- **Ứng dụng không nhận ra:** nút "Tùy chỉnh" mở (a) dán cấu hình MCP (CURRENT: `mcpJsonImport.ts`, `JsonImportModal.tsx`, `AddMcpServerModal.tsx`), là cấu hình của người dùng nên ở lại Tùy chỉnh; (b) "thêm từ repo" là việc lấy về nên chỉ là liên kết sang Store › Thêm từ GitHub (CURRENT chỉ qua chat `/repotopackage`; ô nhập trong Store có một phần: khóa `guid.hubHome.storeImport.*` tồn tại, mức hoàn thiện **chưa kiểm**). Cả hai vẫn đi qua hộp duyệt khi bật.
- **Một hộp xác nhận duy nhất (quyết định 2026-10-26):** bấm "Kết nối" mở đúng một hộp thoại liệt kê: (1) cài add-on đã ghim vào ứng dụng (tên tệp, mã băm rút gọn); (2) khởi động máy chủ cục bộ của add-on (mở ứng dụng nếu chưa chạy); (3) mở cổng loopback `127.0.0.1:<cổng>`; kèm nút Hủy và một nút Tiếp tục. Tiếp tục là sự đồng ý cho cả chuỗi; không còn hộp hay nhắc nào khác về sau, trừ đồng ý từng lần gọi công cụ chạy mã/phá hủy. Hủy thì không làm gì.
- **Rào chắn giữ nguyên (không phụ thuộc điều cấm đã bỏ):** tệp add-on đã ghim và băm (`sha256`, lệch thì dừng); chỉ loopback `127.0.0.1`; băm duyệt (approval hash) phủ tệp add-on; công cụ chạy mã hoặc phá hủy cần đồng ý riêng mỗi lần gọi (`execute_blender_code` ẩn đến khi bật công tắc cuộc trò chuyện, rồi hỏi mỗi lần, không có "Luôn cho phép"); từ chối trong cron/workflow.
- **Điều kiện trước khi bật nút (tiêu chí nghiệm thu, không phải xung đột):** (1) đưa tệp add-on đã duyệt vào gói, ghi sha256 thật, ký gói, nâng `engines.tomni` (hiện BLOCKED); (2) sửa connectors-design 4.4/4.6 (T0) và chuỗi/ghi chú mã đang nói "không bao giờ tự khởi động" (T8); (3) AGENTS mục 6: đường thực thi mới (ghi vào thư mục ngoài gói, chạy ứng dụng, mở cổng) vẫn khai báo danh tính, quyền, bí mật, đích ra, hủy/timeout, nhật ký, hoàn tác; (4) chứng minh trên máy sạch có Blender thật.
- `uv`/`uvx` thiếu: giữ nguyên "Tomny không cài giúp" (chưa có quyết định mở rộng).

## 8. Bảng kiểm kê (đã đọc từng tệp; "(chưa kiểm)" = chưa đọc tận nơi)

Khóa vi-VN trong `locales/vi-VN/*.json`; số dòng gần đúng. Nhãn mới nằm trong bảng; các khóa mới đặt dưới `settings.customize.*` (mục 9, T10).

| # | Vị trí | Nhãn hiện tại | Vấn đề | Nhãn mới |
| - | ------ | ------------- | ------ | -------- |
| 1 | `SettingsSider.tsx`, `settings.tabCustomize` (vi dòng 1064) | Tùy chỉnh; nhóm `groupAiCore` "AI Core" | Đúng đường dẫn; chỉ en-US, vi-VN, zh-CN có khóa (6 ngôn ngữ khác thiếu, rơi về en-US) | Giữ "Tùy chỉnh"; thêm 6 mục con |
| 2 | `CapabilitiesSettings.tsx` | 4 tab trong (assistants/skills/hooks/plugins), `defaultValue` tiếng Anh | Tab lồng nhau; thiếu Kết nối, Tiện ích | Thay bằng 6 trang |
| 3 | `capabilitiesTab.assistants` (vi ~693) | Trợ lý | Tên cũ | Nhân vật |
| 4 | `capabilitiesTab.pluginsDescription` | "Máy chủ MCP và gói đã cài giúp Tomny có thêm công cụ." | Gọi MCP; trộn plugin với kết nối | "Gói cài thêm kỹ năng, hook, kết nối và nhân vật cho Tomny." |
| 5 | `capabilitiesTab.explainer/tipPlugin/tipMcp/typeMcp/tipToolSchema` | "MCP = một máy chủ công cụ đơn lẻ", chip "MCP" (`CapabilityKindUi.tsx` dòng 21-22, 166) | Lộ MCP ngoài Nâng cao | "Kết nối = một đường nối tới ứng dụng/dịch vụ"; chip "Kết nối"; tool schema chuyển Nâng cao |
| 6 | `hubTabAvailable/Installed/Custom` | Có sẵn / Đã cài / Tùy chỉnh | Tab trong; "Có sẵn" thực chất là máy chủ MCP có sẵn của Tomny | Bỏ tab; chuyển thành bộ lọc/nhóm |
| 7 | `userMcpTitle`, `hubEmptyCustom`, `hubCustomHint` | "MCP server của bạn", "Bạn chưa có MCP server tùy chỉnh nào", ... | MCP lộ | "Kết nối của bạn", "Bạn chưa thêm kết nối nào" |
| 8 | `builtinTitle/Hint/Empty/Group*` | "Máy chủ công cụ đi kèm Tomny" | Chữ "máy chủ" | "Kết nối có sẵn của Tomny" |
| 9 | `externalTitle/externalDescription` | "...gọi Tomny qua MCP" | Hướng ngược (ứng dụng ngoài dùng Tomny), không phải Kết nối | Đặt trong **Nâng cao**; giữ chữ MCP ở đó |
| 10 | `fromPluginSkills/fromPluginHooks/pluginBadge` | "Từ plugin: {{name}} · {{count}} kỹ năng"; huy hiệu "Plugin" | Nhãn nhóm, không phải huy hiệu theo mục | Khóa mới `fromPlugin`: "Từ plugin {{name}}" |
| 11 | `settings.mcp` (~852), `mcpSettings`, `mcpServerList`, `mcpDeleteConfirm`, `mcpImport*`, `mcpNoServersFound`... | "Tích hợp MCP", "Máy chủ MCP", "Cấu hình công cụ MCP" | MCP lộ ở trang chính; dùng trong `ToolsModalContent.tsx` | Chuỗi chính: "Kết nối"; chuỗi nhập/JSON giữ MCP trong Nâng cao |
| 12 | `mcp.json` `integration.title` | "Tích hợp MCP" / "Quản lý máy chủ và công cụ Model Context Protocol" | MCP lộ | "Kết nối"; mô tả chuyển Nâng cao |
| 13 | `externalMcp.json` `title` | "External MCP Gateway" (tiếng Anh trong tệp vi) | Chưa dịch | "Cổng cho ứng dụng ngoài (MCP)" trong Nâng cao |
| 14 | `settings.backgroundSleep.mcp` (vi ~134) | "Cổng MCP Tool" (nút dẫn `/settings/capabilities`) | MCP lộ; đây là cổng ngược, không phải Kết nối | "Cổng cho ứng dụng ngoài"; nút dẫn `/connections#nang-cao` |
| 15 | `settings.backgroundSleep.agents` (~131) | "Tác vụ Agent" | Là tác vụ nền chạy tiếp, **không** phải nhân vật | **Giữ nguyên** (bảng 2.2) |
| 16 | `settings.assistants/agents/assistantsList/assistantMainAgent/agent` (~197-231, 522) | Trợ lý / Tác nhân / Trợ lý khả dụng / Tác nhân chính | Tên cũ | Nhân vật / (bỏ) / Nhân vật khả dụng / Tác tử chính (Q2) |
| 17 | `assistantPluginHint` (~54), `skillsHub.description`, `skillsHub.tipContent` (~154-161) | "Máy chủ MCP và công cụ gói mà trợ lý này dùng"; "...tất cả trợ lý"; "trang thiết lập "Trợ lý"" | MCP + tên cũ | "Kết nối và công cụ gói mà nhân vật này dùng"; "...mọi nhân vật"; "trang Nhân vật" |
| 18 | `settings.ucon.title` (vi dòng 3), `ucon.assistants/assistantsHint` | "UCON · Nhân vật"; "Hiển thị cho Assistant" | **Va chạm:** UCON là linh vật đại diện của app, khác Nhân vật (hồ sơ persona); en-US là "Avatars" | "Linh vật UCON" (en-US đề xuất "UCON mascots"); "Hiển thị cho Nhân vật" |
| 19 | `SkillsHubSettings.tsx` `extensionSkills`, `extensionSkillsBadge` | `defaultValue` "Extension Skills"/"Extension" | Khóa **thiếu ở cả 9 ngôn ngữ**, hiện tiếng Anh | "Từ tiện ích {{name}}" (khóa mới) |
| 20 | `SkillsHubSettings` huy hiệu `skillsHub.custom/builtin` | Tùy chỉnh / Tích hợp sẵn | Khác nhãn chip mới | Của tôi / Có sẵn |
| 21 | `hooks.title` (vi 526) vs `capabilitiesTab.hooks` | "Hooks" vs "Hook" | Lệch số nhiều | "Hook" |
| 22 | `common.json` `superSearch.settings.mcpServers`; `localCorpus.ts` | "Máy chủ MCP & kết nối"; từ khóa `mcp server connector` | MCP lộ | "Kết nối"; giữ từ khóa `mcp` để tìm được; thêm mục Nhân vật, Tiện ích |
| 23 | `conversation.json` `attachMenu.mcpTag/mcpCount`, `mcp.loaded`, `mcp.openSettings` (~405-426); `ToolsSelectMenu.tsx` | "MCP", "{{count}} MCP", "MCP đã tải", "Mở cài đặt Công cụ" | Menu chat lộ MCP; `FileAttachButton.tsx:166` dẫn `?tab=tools` | "Kết nối", "{{count}} kết nối", "Kết nối đã tải"; dẫn `/connections` |
| 24 | `conversation.json` `cliAgents` "Tác nhân CLI", `presetAssistants` "Trợ lý có sẵn" (240-241) | | CLI giữ (bảng 2.2); preset là hồ sơ | "Tác nhân CLI" giữ; "Nhân vật có sẵn" |
| 25 | `guid.json` `assistantPickerButton` "Trợ lý" (16), `agentSwitcherLabel` "Tác nhân" (29) | | Nút chọn nhân vật trong Hub | "Nhân vật" (chưa đọc nơi dùng thứ hai: chưa kiểm) |
| 26 | `guid.json` `hubHome.shell.agents` "Agent" (183), `HubSidebar.tsx` | Phiên agent đang chạy | Là phiên sống, không phải nhân vật (bảng 2.2) | Giữ. Sidebar chính **không có** mục Tùy chỉnh (chỉ Home, Artifacts, Schedule, Company, Store, Realtime, Social, Library, Notifications) |
| 27 | `guid.json` `hubHome.connections.title` "Kết nối" (756), `installApproval.kind.mcp/summary.mcp`, `revokeDetail` (104) | Dùng "Kết nối" cho **mọi** thành phần của gói (skill, hook, mcp, cli...) | Va chạm với nghĩa mới của Kết nối | **Đã chốt:** "Thành phần"; "{{count}} chương trình MCP" → "{{count}} kết nối" |
| 28 | `guid.json` `hubHome.connectors.intro/serverStart/hint.portClosed` (~650-715); đầu `setup.ts` và `ConnectorSetupSection.tsx` | "Tomny chỉ kiểm tra, không bao giờ tự mở ứng dụng hay máy chủ của nó"; "Tomny không bao giờ tự khởi động" | Nói ngược quyết định đã chốt (bỏ điều cấm). "Tomny sẽ không cài giúp bạn" (uv) **giữ** | Viết lại ở T8; tài liệu này không sửa mã hay i18n |
| 29 | `tools.json` `mcp_tool` "Công cụ MCP: {{toolName}}" (43-44) | Hiển thị lời gọi trong chat | MCP lộ | "Công cụ kết nối: {{toolName}}" (Q8) |
| 30 | `settings.mcpInAppNotice` (~1220) | "...không phải MCP connector" | Lẫn connector/MCP | "Danh sách này chỉ hiện kết nối bạn thêm hoặc tạo từ repo..." |
| 31 | `ModeSettings.tsx` dòng 28-34 | Tiêu đề tab viết cứng 'Mô hình & Providers', '9Router Gateway', 'Agent CLI & Mesh' | Vi phạm i18n (AGENTS mục 5) | Đưa qua i18n; **ngoài phạm vi trang Tùy chỉnh** (đề xuất tách việc) |
| 32 | `ExtensionSettingsPage.tsx` | "Loading…", lỗi tiếng Anh, tiêu đề iframe tiếng Anh viết cứng | Vi phạm i18n | Qua i18n (T9) |
| 33 | `guid.json` `storeImport.ext.tabPackages/tabExtensions` (587-588); `HubWorkspacePage.tsx` 395-412 | Gói / Tiện ích trong Store; Store nhúng `ExtensionsTab` (ghim, quyền trang, gỡ) | Quản lý nằm trong Store, hai danh sách | Tab "Tiện ích" của Store chỉ còn liên kết "Quản lý trong Tùy chỉnh" (T9, T11) |
| 34 | `ExtensionStrip.tsx:147` | Điều hướng `/store/extensions`; nhãn `browser.extensionStrip.*` | Đích đổi | `/settings/capabilities/extensions` (T9) |
| 35 | `Router.tsx` dòng 18-38, 127-159 | Tuyến `/settings/capabilities`, `/settings/assistants`, `/settings/agent`, `/settings/skills-hub`, `/settings/tools`, `/settings/ext/:tabId` | Rải nhiều tuyến cũ; `/settings/agent` còn render `AgentSettings` | Gom theo mục 3; giữ chuyển hướng |
| 36 | `Titlebar`, tooltip, `AgentModeSelector.tsx`, `Sider/` | Chưa đọc nhãn chữ | Chưa kiểm | Quét lại ở T10 |
| 37 | `PluginsSettingsTab.tsx` `redownloadPlugin`; `needsDownloadAction` "Tải lại từ Store" | Tải lại ngay trong Cài đặt (`packageClient.install`) | Lấy về nằm ở Cài đặt, trái P8 | Liên kết sang chi tiết gói trong Store (T3) |
| 38 | `StoreProductDetail/index.tsx`: gỡ (:128), `PackageConnectionsSection` (:526), `ConnectorSetupSection` (:531), `PackageSecretsSection` (:541); `guid.hubHome.sync.uninstallNotice` | Công tắc kết nối, dịch vụ/nhật ký, thiết lập, bí mật, gỡ nằm ở trang Store | Quản lý nằm trong Store, trái P8 | Chuyển sang Tùy chỉnh; Store hiện "Đã cài — Mở trong Tùy chỉnh" (T11) |
| 39 | `HubWorkspacePage.tsx` `removePackage` (:283) và nút gỡ trong danh sách | Gỡ từ danh sách Store | Như hàng 38 | T11 (xem Q11, Q12) |

## 9. Kế hoạch di chuyển

Quy tắc thư mục (AGENTS mục 5, "không tăng quá 10 con trực tiếp"). **Số con đã đo (`ls -A`):** `pages/settings` 22, `pages/settings/components` 12, `components/layout` 13, `pages/hub` 15, `locales/vi-VN` 43 (đã vượt, **không** thêm); `ToolsSettings` 10 và `AssistantSettings` 10 (đầy, **không** thêm); `pages/integrations` 6, `pages/integrations/hooks` 8 (còn chỗ). Mã mới đặt ở thư mục mới `renderer/pages/integrations/customize/` (con: `shell/`, `shared/`, `plugins/`, `skills/`, `hooks/`, `connections/`, `characters/`, `extensions/`; `integrations` thành 7 con; mỗi thư mục con ≤ 10 tệp), import các thành phần cũ bằng alias, không chuyển tệp cũ. i18n đặt khóa mới trong `settings.json` mỗi ngôn ngữ dưới `settings.customize.*` (không thêm tệp `.json` vì thư mục ngôn ngữ đã vượt 10).

Mỗi task i18n: sửa 9 ngôn ngữ (`en-US` là chuẩn) + `i18n-keys.d.ts` **bằng tay** (chèn theo thứ tự chữ cái; không chạy `bun run i18n:types`), rồi `node scripts/check-i18n.js`. Tệp thuộc Integrator (AGENTS mục 8): `Router.tsx`, `SettingsSider.tsx`, preload/IPC, `i18n-keys.d.ts`.

| Task | Nội dung | Tệp chính | Kiểm thử | i18n | Phụ thuộc |
| ---- | -------- | --------- | -------- | ---- | --------- |
| T0 | Sửa tài liệu chuẩn: **connectors-design mục 4.4 và 4.6 (bỏ "never auto-start", làm cùng thay đổi này)**, repotopackage-design hàng S2/S8/S9/S10, extension-model mục 9, design-system (khung danh sách/chi tiết; Store và Tùy chỉnh chia việc), `mockup/home-wireframe-v3.html` | `docs/platform/*.md`, `docs/product/tomni-design-system.md`, `mockup/home-wireframe-v3.html` | Không | Không | Không |
| T1 | Khung: `CustomizeLayout` (breadcrumb, `CustomizeSplit`), tuyến mục 3, chuyển hướng cũ, sider con, SuperSearch | `customize/shell/*`, `Router.tsx`, `SettingsSider.tsx`, `localCorpus.ts` | Cập nhật `capabilitiesTabs.dom.test.tsx` thành test tuyến + chuyển hướng; test thuần cho bảng ánh xạ `?tab=` | `customize.nav.*` (6 mục, breadcrumb) ×9 | T0 |
| T2 | Thành phần chung: `CustomizeStatusRow`, `FromPluginBadge`, `OriginFilterChips`, kiểu `CustomizeItem` | `customize/shared/*`, `tomni-ui.css` (chỉ thêm) | Đơn vị thuần + DOM cho từng trạng thái, mục bị khóa | `customize.status.*`, `customize.origin.*`, `customize.filter.*` ×9 | T1 |
| T3 | Trang Plugin (bỏ ba tab trong, chi tiết bên phải; nút "Tải lại từ Store" thành liên kết sang chi tiết gói trong Store, bỏ `redownloadPlugin`) | `customize/plugins/*` (bọc `HubPluginCard`... trong `CapabilityKindUi.tsx`), `PluginsSettingsTab.tsx` | Cập nhật `pluginPackageCluster`, `quarantinedPluginCard`, `capabilityPlugins`, `capabilityRemove` | tái dùng khóa cũ + `customize.plugins.*` | T2 |
| T4 | Trang Kỹ năng (bộ lọc 3 chip, huy hiệu "Từ plugin X", chuyển tới plugin) | `customize/skills/*` (bọc `SkillsHubSettings`) | Cập nhật `SkillsHubSettings.dom.test.tsx` + e2e `skills/core-ui.e2e.ts`; test lọc | `customize.skills.*`, `fromPlugin`, khóa `extensionSkills*` thiếu ×9 | T2 |
| T4b | Lệnh trong trang Kỹ năng | cần kênh Main liệt kê lệnh (Integrator) | Hợp đồng IPC (schema, người gửi, giới hạn) + DOM | `customize.commands.*` ×9 | T4; **BLOCKED**: chưa có danh sách lệnh phía Main (chưa kiểm) |
| T5 | Trang Hook (danh sách/chi tiết, chip lọc, giữ duyệt/nhật ký) | `customize/hooks/*` (bọc `HooksPage`, `HookRow`) | `hookSettingsBridge.test.ts` không đổi; DOM mới cho chip/liên kết plugin | `hooks.title`→"Hook", `customize.hooks.*` ×9 | T2 |
| T6 | Trang Kết nối: danh sách gộp (có sẵn, của tôi, từ plugin), chi tiết, vùng Nâng cao (MCP thô, nhập JSON, cổng ngoài) | `customize/connections/*` (bọc `ToolsModalContent`, `ExternalMcpGatewaySettings`) | DOM; kiểm máy chủ thuộc gói hiện đúng huy hiệu, không công tắc | `customize.connections.*` + sửa các hàng 5-14, 22-23, 29-30 ×9 | T2 |
| T7 | Phát hiện ứng dụng + thẻ "Đã cài — Kết nối" (chỉ đọc trước) | `customize/connections/DetectedAppCard`, dùng kênh `core.connectors.*` hiện có | DOM + test phát hiện bằng probe giả | `customize.connections.detected.*` ×9 | T6 |
| T8 | Nút một lần bấm: cài add-on, khởi động máy chủ, xác minh; viết lại chuỗi `guid.hubHome.connectors.intro/serverStart/hint.portClosed` và ghi chú đầu `setup.ts`, `ConnectorSetupSection.tsx` (đang nói "không bao giờ tự khởi động") | `process/connectors/` thêm 2-3 tệp (hiện 7, tối đa 10), kênh IPC mới (Integrator), `guid.json` ×9 | Hợp đồng/tích hợp với Blender socket giả + MCP giả; ghi và hoàn tác; bằng chứng máy sạch cài/gỡ; lệch băm bị chặn; **đúng một hộp xác nhận** (liệt kê cài add-on đã ghim, khởi động máy chủ cục bộ, mở cổng loopback; một nút Tiếp tục và một nút Hủy; Hủy thì không làm gì; không nhắc thêm nào khác ngoài đồng ý từng lần gọi công cụ chạy mã/phá hủy; kiểm bằng DOM); khai báo bảy điểm AGENTS mục 6 | `customize.connections.oneClick.*` (gồm hộp xác nhận) + sửa các chuỗi trên ×9 | T7, tệp add-on thật. **BLOCKED** (không còn chờ quyết định X1) |
| T9 | Trang Nhân vật + trang Tiện ích (một danh sách duy nhất; `/store/extensions` chuyển hướng) | `customize/characters/*` (bọc `AssistantSettings`), `customize/extensions/*` (bọc `ExtensionsTab`, không nút Thêm), `Router.tsx` (chuyển hướng), `ExtensionStrip.tsx`, `ExtensionSettingsPage.tsx` (i18n các chuỗi viết cứng) | DOM; giữ `ExtensionSettingsPage.dom.test.tsx`; test strip dẫn tuyến mới | `customize.characters.*`, `customize.extensions.*` ×9 | T2 |
| T10 | Rà thuật ngữ: sửa bảng kiểm kê (hàng 3-30, 36; hàng 15 giữ nguyên, hàng 18 "Linh vật UCON", hàng 27 "Thành phần"), bổ sung `tabCustomize`/`tabAiCore` cho 6 ngôn ngữ còn thiếu | các `settings.json`, `common.json`, `conversation.json`, `guid.json`, `mcp.json`, `externalMcp.json`, `tools.json` ×9 | `node scripts/check-i18n.js`; test chuỗi quan trọng (menu chat) | Toàn bộ | T3-T9 |
| T11 | Store tách quản lý: bỏ khỏi trang Store công tắc kết nối, dịch vụ/nhật ký, bí mật, thiết lập kết nối, gỡ khỏi máy và tab "Tiện ích" nhúng; thay bằng "Đã cài — Mở trong Tùy chỉnh" và liên kết. Store giữ tải, đăng (`publisherSubmission`), Ngừng phát triển (T13) | `HubWorkspacePage.tsx`, `StoreProductDetail/index.tsx`, `StoreProductDetail/connections/*` (chỉ đổi nơi gắn, không chuyển tệp) | DOM: trang Store không có công tắc/gỡ mà có liên kết; gỡ qua `packageClient.uninstall` chạy được từ Tùy chỉnh; chạy lại test Store hiện có (tên tệp **chưa kiểm**) | `customize.store.openInCustomize`, `customize.store.installedHere` ×9; chuyển chỗ `guid.hubHome.sync.uninstallNotice` | T3, T6, T9 (quản lý phải có ở Tùy chỉnh trước) |
| T12 | Gỡ cũ: bỏ `CapabilitiesSettings.tsx` 4 tab, `resolveCapabilitiesTab` thừa; xóa khóa mồ côi (qua MTUI); cập nhật `docs/FEATURE_STATUS.md` | `CapabilitiesSettings.tsx` | Chạy đủ `lint`, `format:check`, `tsc --noEmit`, `test` | Xóa khóa không dùng ×9 + `.d.ts` | T10, T11 và một bản phát hành chuyển tiếp |
| T13 | **Ngừng phát triển** (rút cả sản phẩm, một nút; bản đã cài giữ nguyên; người dùng mới không tải được): kênh IPC mới, route và migration store-api, cờ chính sách `redownloadAfterWithdraw`, khu "Đã đăng của tôi" ở Store. Chi tiết, bảy điểm AGENTS mục 6 và kiểm thử ở 9.1 | `electron.ts`, `preload/main.ts`, `packageBridge.ts`, `publisherSubmissionBoundary.ts`, `HubWorkspacePage.tsx`; store-api `config.ts`, `index.ts`, `repositories.ts`, `artifactRepository.ts`, `migrations/025_*.sql` | Hợp đồng IPC, DOM, store-api (quyền, idempotent, catalog, vé tải theo cờ, audit, migration), **bản đã cài vẫn chạy** (9.1) | `guid.hubHome.storeDetail.withdraw*` ×9 + `i18n-keys.d.ts` bằng tay | Độc lập T1-T12; cần Integrator cho IPC/migration; Q17 chờ pháp lý (mặc định an toàn có sẵn) |

### 9.1 T13 Ngừng phát triển (rút cả sản phẩm khỏi Store; hành động hướng ra ngoài, phá hủy)

Việc này **độc lập với T1-T12** và không đụng phần Store/Tùy chỉnh gỡ-cập nhật chưa được chủ sở hữu xác nhận. Tệp thuộc Integrator (AGENTS mục 8): `electron.ts`, `preload/main.ts`, `packageBridge.ts`, migration. Chủ sở hữu quyết định: Q14 = làm.

| Hạng mục | Nội dung |
| -------- | -------- |
| **Hiện có (đã đọc)** | Desktop: một kênh `package-platform.publisher-submission.pick-and-submit`, `PublisherSubmissionNativeAPI` chỉ có `pickAndSubmit` (`electron.ts:318-364`, `preload/main.ts:501`, `packageBridge.ts:1632`); không có danh sách "của tôi". Store-api (`packages/store-api/src/index.ts`): `/v1/publishers/enroll`, `/v1/publisher-artifacts/stage`, `/v1/submissions`, `/v1/reviews/:id/approve|reject`, `/v1/catalog/publications`, `GET /v1/catalog`; **không có route ngừng phát triển**. DB: `catalog_entries.state` chỉ nhận `published` hoặc `revoked` (`002_store_domain.sql`), vé tải bỏ qua mục không `published` (`artifactRepository.ts`), nhưng không thấy mã nào đặt trạng thái. `publisher_members.role` gồm `publisher`, `reviewer`, `administrator`; hiện chỉ reviewer/administrator được đăng catalog (`authorizeCatalogPublication`). |
| **Bản đã cài** | `reconcileCatalogRevocations` (`PackageManagerService.ts:1018`) chỉ cách ly khi catalog có `entry.revocation` khớp đúng artifact. Mục chỉ biến mất khỏi catalog không kích hoạt nó (đã đọc vòng lặp: `continue` khi không có `revocation`). Vì vậy trạng thái mới `withdrawn` **không được phát ra thành `revocation` ký**; bản đã cài giữ nguyên. Cập nhật/tải lại sau đó: chưa kiểm. |
| **Máy chủ (store-api)** | Migration mới `025` thêm `withdrawn` vào CHECK của `catalog_entries` (không xóa dòng, không xóa `package_artifacts`). Cấp sản phẩm: một giao dịch đặt `withdrawn` cho **mọi** phiên bản của gói, không cần bảng mới. `repositories.ts`: `withdrawProduct(packageId)`, `listPublisherPackages`; `index.ts`: `POST /v1/catalog/:packageId/withdraw` (không có phiên bản), `GET /v1/publisher/packages`; `config.ts` (`StoreApiConfig`): trường `redownloadAfterWithdraw`, đọc từ biến môi trường (đề xuất `REDOWNLOAD_AFTER_WITHDRAW`, mặc định `allow`), đổi bằng cấu hình/triển khai lại, không sửa mã; chỗ lưu cuối cùng do vận hành và pháp lý chọn. `artifactRepository.ts`: `issueDownloadTicket` (và `assertArtifactDownloadable`, chi tiết chưa kiểm) nhận cờ: mục `withdrawn` chỉ được cấp vé khi cờ = `allow` **và** tài khoản có quyền sở hữu `active` (`entitlements`) đúng gói/phiên bản; ngược lại trả `ARTIFACT_NOT_PUBLISHED`. Gói miễn phí có dòng `entitlements` hay không: **chưa kiểm**. Tăng `catalogRevision`; ghi `audit_events`; `statusForStoreError` thêm mã lỗi. Chào bán lại chỉ bằng phiên bản mới qua duyệt hiện có (Q19). `store-api/src` (34), `store-api/test` (50) và `migrations` (24) đã vượt 10: **không thêm tệp nguồn**, chỉ thêm vào tệp có sẵn; migration và tệp test mới là bắt buộc, báo là vượt tồn đọng. UPDATE trên `catalog_entries` được cấp ở `002_store_domain.sql` dòng 19; các migration sau (004, 007, 017) có chặn đổi trạng thái hay không: **chưa kiểm**. |
| **Desktop** | `electron.ts` (kênh `list-mine`, `withdraw`, kiểu kết quả, mã lỗi ổn định), `preload/main.ts`, `packageBridge.ts` (đăng ký, xác thực người gửi), `publisherSubmissionBoundary.ts` (thêm vào tệp, vì `package-manager` đã 13 con), `HubWorkspacePage.tsx` (chỉ thêm khu "Đã đăng của tôi"; không đổi nút gỡ/cập nhật). |
| **Website** | Không thấy mã trang web Store công khai trong repo (`packages/web-host` là host WebUI, không phải Store): **chưa kiểm**. Trang đó phải đọc `GET /v1/catalog` nên mục `withdrawn` biến mất; việc này thuộc kho/đội trang web, ghi vào bàn giao. |
| **Kiểm thử** | store-api: ma trận quyền (chủ gói là `publisher`/`administrator` đang `active` được; nhà đăng khác, `reviewer`, thành viên `suspended` không), lặp lại idempotent, mọi phiên bản của gói đều biến khỏi catalog và tăng revision, **vé tải theo cờ** (người mới bị chặn ở cả hai giá trị; chủ sở hữu `active` tải lại được khi `allow`, bị chặn khi `deny`; đổi cờ không cần sửa mã), gửi lại cùng số phiên bản bị từ chối (Q19), dòng `audit_events`, migration 025 trên DB sạch và DB có dữ liệu. Desktop: hợp đồng IPC cạnh `tests/integration/catalog/publisherSubmissionBoundary.test.ts` (người gửi không tin cậy, cần tài khoản, payload sai/quá lớn, mã lỗi ổn định, không lộ token); DOM cạnh `tests/unit/package-manager/HubWorkspacePage.publisherSubmission.dom.test.tsx` (một nút "Ngừng phát triển", hộp xác nhận, mặc định Hủy, phải gõ lại mã gói). **Bản đã cài**: cài gói mẫu, đặt mục catalog `withdrawn`, làm mới catalog, khẳng định gói vẫn `installed`/đang bật và runtime không bị dừng (dùng test `PackageManagerService`; tên tệp chưa kiểm). |
| **i18n** | Khóa mới `guid.hubHome.storeDetail.withdraw*` (tiêu đề, nội dung xác nhận, nhãn gõ lại mã, thành công, không đủ quyền, không tìm thấy, thất bại, tiêu đề khu "Đã đăng của tôi", rỗng) cạnh `publisherSubmission*` trong `guid.json` ×9 + `i18n-keys.d.ts` bằng tay. vi: "Ngừng phát triển"; en-US: "Discontinue". |

**Bảy điểm AGENTS mục 6 (tiêu chí nghiệm thu):**

| # | Điểm | Yêu cầu |
| - | ---- | ------- |
| 1 | Danh tính và nguồn gốc | Main lấy tài khoản từ phiên đã đăng nhập (như `publisherSubmissionAccountSession.requireOnlineSession`); renderer chỉ gửi `packageId`, khóa idempotency; máy chủ tự suy ra nhà đăng sở hữu gói từ `packages.publisher_id`; xác thực người gửi IPC. |
| 2 | Quyền yêu cầu | Chỉ thành viên `active` của nhà đăng sở hữu gói với vai trò `publisher` hoặc `administrator`. `reviewer` không rút bản của người khác (đề xuất; cột chủ sở hữu và quy tắc vai trò **chưa kiểm** đủ). Không có quyền suy ra từ hiểu người dùng. Cờ `redownloadAfterWithdraw` chỉ do vận hành Store/pháp lý đổi, không có điều khiển trong app và nhà đăng không đổi được. |
| 3 | Duyệt và đồng ý | Hộp xác nhận: tên sản phẩm, hậu quả ("sản phẩm không còn được chào bán; người dùng mới không tải được; bản đã cài vẫn chạy; người đã sở hữu tải lại theo chính sách hiện hành; muốn chào bán lại phải gửi phiên bản mới"), gõ lại mã gói, nút mặc định là Hủy; không có "luôn đồng ý". |
| 4 | Ranh giới bí mật | Token và khóa ký chỉ ở Main; renderer nhận mã lỗi ổn định, không văn bản thô của máy chủ. |
| 5 | Đích ra | Chỉ điểm cuối Store-API đã cấu hình (cùng điểm với `submissions`), không URL do renderer đưa; không đường SSRF mới; cấu hình egress của `publisherSubmission` hiện tại: **chưa kiểm**. |
| 6 | Hủy, timeout, giới hạn | Timeout; payload chỉ vài trường ngắn; khóa idempotency để bấm lặp không gây hai tác động; giới hạn tần suất theo tài khoản; một giao dịch DB nên không có trạng thái treo. |
| 7 | Kiểm toán và khôi phục | `audit_events` (append-only, CURRENT) ghi ai, lúc nào, gói, giá trị cờ `redownloadAfterWithdraw` lúc đó, lý do; tăng `catalogRevision`; không xóa artifact nên quản trị viên Store có thể khôi phục (Q19). Việc đổi cờ cũng cần dấu vết (cách kiểm toán thay đổi cấu hình: **chưa kiểm**). Bản đã cài: giữ nguyên, không kill từ xa, chứng minh bằng test ở trên. |

### 9.2 Checklist trước khi ra mắt Ngừng phát triển (T13)

| Xong | Việc | Chủ trì |
| ---- | ---- | ------- |
| [ ] | **Pháp lý rà soát điều khoản rút sản phẩm, tải lại sau khi rút và hoàn tiền trong thỏa thuận nhà đăng và EULA** (Q17). Cho đến khi có kết luận, giữ mặc định an toàn: bản đã cài vẫn chạy, người mới bị chặn, chủ sở hữu đã có tải lại được (`allow`). | Chủ sở hữu chỉ định |
| [ ] | Ghi giá trị cờ `redownloadAfterWithdraw` theo kết luận pháp lý vào tài liệu này và vào cấu hình triển khai. | Vận hành + pháp lý |
| [ ] | Nếu pháp lý yêu cầu, thêm nội dung điều khoản vào hộp xác nhận của nhà đăng (chưa biết có cần). | Pháp lý + T13 |
| [ ] | Test vé tải xanh ở cả hai giá trị cờ; test bản đã cài vẫn chạy xanh. | T13 |

## 10. Xung đột, rủi ro, chưa kiểm

| Mã | Điều | Xử lý |
| -- | ---- | ----- |
| X1 | (đã gỡ 2026-10-25) Điều cấm "không tự khởi động/không cài" không còn là xung đột: chủ sở hữu bỏ nó, xác nhận hộp thoại của "Kết nối" là sự đồng ý. | Còn lại: sửa connectors-design 4.4/4.6 (T0), viết lại chuỗi/ghi chú mã tương ứng (T8), và vẫn khai báo bảy điểm AGENTS mục 6 cho đường thực thi mới (tiêu chí nghiệm thu T8, không phải xung đột). |
| X2 | AGENTS mục 7 yêu cầu `bun run i18n:types` khi đổi chuỗi; chủ sở hữu yêu cầu sửa `i18n-keys.d.ts` bằng tay. | Làm bằng tay + `check-i18n.js`; ghi vào bàn giao. |
| X3 | repotopackage-design mục 14 (S2, S9, S10) mô tả "Store → Tiện ích", "Cài đặt → MCP/Hooks"; extension-model mục 2 nói "tab Tiện ích dưới Store". Thiết kế này đổi chỗ. | Sửa ở T0. |
| X4 | `PackageSecretsSection.tsx` nhập `StoreProductDetail.module.css` (trái AGENTS mục 5); chi tiết quyền ở trang mới sẽ muốn dùng lại. | Không tái dùng kiểu CSS module; bọc dữ liệu, kiểu mới vào `tomni-ui.css`. |
| U1 | Máy chủ `/api/extensions` và việc tab cài đặt cũ có sống lại không. | Chưa kiểm. |
| U2 | Cách xác định chủ gói của một tiện ích; nút Thêm của tab Tiện ích là TARGET. | Chưa kiểm. |
| U3 | Mọi chuỗi ở Titlebar, tooltip, `AgentModeSelector.tsx`, `Sider/`. | Chưa đọc; T10 quét lại. |
| U4 | Không có Blender hay `uvx` thật để thử; cài add-on tự động chưa đo. | Chưa kiểm. |
| F1 | **Việc tách riêng, ngoài phạm vi:** hình UCON xấu vì vẽ từ HTML (theo chủ sở hữu; cách vẽ thực tế **chưa kiểm**, `ucon.animateHint` nhắc "animation Canvas"). | Ghi nhận để làm sau; tài liệu này không đổi UCON ngoài nhãn "Linh vật UCON". |
| X5 | **Ngừng phát triển khác Thu hồi (revocation):** mã hiện có chỉ biết thu hồi, vốn cách ly và vô hiệu bản đã cài (`PACKAGE_CATALOG_REVOKED`). Trộn hai thứ sẽ biến "ngừng phát triển" thành kill từ xa, trái quyết định. | Hai trạng thái riêng (`withdrawn` không có `revocation` ký); test bản đã cài ở 9.1. |
| U5 | Trang web Store công khai; cột/quy tắc chủ sở hữu gói; migration 004/007/017 có chặn đổi trạng thái; số người đã cài; cập nhật/tải lại bản đã ngừng phát triển. | Chưa kiểm (xem 9.1). |
| L1 | **OPEN-LEGAL (Q17):** quyền tải lại sau khi rút, hoàn tiền và điều khoản nhà đăng/EULA phụ thuộc luật từng khu vực; chưa có kết luận pháp lý. | Mặc định `allow` qua cờ `redownloadAfterWithdraw` (giả định sản phẩm, không phải tư vấn pháp lý); checklist 9.2. |

## 11. Câu hỏi mở (kèm đề xuất)

| Q | Câu hỏi | Đề xuất |
| - | ------- | ------- |
| Q1 | Bỏ hay giữ nhãn "Cổng MCP Tool"/cổng cho ứng dụng ngoài ở trang chính? | Chuyển vào Nâng cao của Kết nối; hàng nền trong Hệ thống chỉ liên kết sang đó. |
| Q2 | (đã chốt) "Tác vụ Agent", "Agent" ở sidebar, "Tác nhân CLI" có đổi thành Nhân vật không? | Không, giữ nguyên; lý do ở bảng 2.2. |
| Q3 | Kỹ năng có sẵn của Tomny nằm ở chip nào? | Giữ ba chip như đã chốt; mục có sẵn xuất hiện ở "Tất cả" với nhãn "Có sẵn", không thuộc "Của tôi". |
| Q4 | (đã chốt) Cụm "Kết nối" ở chi tiết Store (mọi thành phần của gói) đổi thành gì? | "Thành phần" (`guid.hubHome.connections.title`), để "Kết nối" chỉ còn nghĩa MCP/ứng dụng ngoài. |
| Q5 | (đã chốt) Đổi "UCON · Nhân vật" thành gì? | "Linh vật UCON" (UCON là linh vật đại diện của app, khác Nhân vật). en-US hiện là "Avatars": đề xuất "UCON mascots". Hình UCON xấu: xem F1. |
| Q6 | (đã chốt) Tiện ích có hai chỗ (Store và Tùy chỉnh)? | Một danh sách duy nhất ở Tùy chỉnh; Store chỉ liên kết tới (nút Thêm: Q13). |
| Q7 | Sider con hay thanh nhỏ trong trang? | Sider con (giữ trang rộng); nếu sider thu gọn thì breadcrumb dẫn đường. |
| Q8 | Chữ trong dòng công cụ chat ("Công cụ MCP: x")? | "Công cụ kết nối: x"; MCP chỉ còn ở nhật ký/Nâng cao. |
| Q9 | Plugin là gói `agent-capsule` (mã) hay "không phải loại gói riêng" (extension-model mục 1)? | Giữ định nghĩa của mã; sửa extension-model mục 1 ở T0. |
| Q10 | Khi một nhân vật thuộc plugin bị tắt plugin thì ẩn khỏi bộ chọn nhân vật? | Ẩn khỏi bộ chọn, vẫn hiện ở trang Nhân vật với trạng thái "Plugin đang tắt". |
| Q11 | "Gỡ khỏi máy" chỉ nằm ở Cài đặt (Tùy chỉnh)? | **Có (đề xuất).** Hiện Store cũng gỡ được (`HubWorkspacePage.tsx:283`, `StoreProductDetail/index.tsx:128`); T11 bỏ hai chỗ đó. Store chỉ hiện "Đã cài" + liên kết. Cần chủ sở hữu xác nhận. |
| Q12 | Gói loại app (IDE, Browser, Calculator...) không thuộc sáu trang; gỡ ở đâu khi Store không còn nút gỡ? | Một trang "Ứng dụng đã cài" trong Cài đặt (ngoài Tùy chỉnh). Chưa kiểm `ManagementPage` (`/manager`) có phải chỗ này không. |
| Q13 | Việc thêm (nút Thêm tiện ích từ GitHub/thư mục/`.crx`/Web Store; "thêm từ repo" của Kết nối) đặt ở Store? | Có, đó là lấy về. Tùy chỉnh chỉ giữ "tạo/nhập của tôi" (nhập thư mục kỹ năng, dán JSON MCP, tạo hook) vì không tải từ ngoài; chủ sở hữu xác nhận ranh giới này. |
| Q14 | (đã chốt 2026-10-26) Xóa bản đã đăng của mình ở Store: làm hay không, nằm ở đâu? | **Làm**, tên "Ngừng phát triển": Store › "Đã đăng của tôi", có hộp xác nhận; bản đã cài giữ nguyên, không kill từ xa. Hiện chỉ có upload (`publisherSubmission.pickAndSubmit`); không có mã rút bản (tìm `unpublish/withdraw/retract`), nên là task T13 (9.1), gồm phần máy chủ `packages/store-api`. |
| Q15 | (đã chốt 2026-10-26) Bấm "Kết nối" có hộp xác nhận không? | **Có, đúng một hộp** liệt kê cài add-on đã ghim, khởi động máy chủ cục bộ, mở cổng loopback, với một nút Tiếp tục (và Hủy). Không còn nhắc nào khác ngoài đồng ý từng lần gọi công cụ chạy mã/phá hủy. Mọi bước vào nhật ký; "Ngắt kết nối" hoàn tác. |
| Q16 | Duyệt kết nối lúc cài (`InstallApprovalHost`) thuộc Store hay Tùy chỉnh? | Giữ lúc cài (là một phần của "lấy về"); bật/tắt và duyệt lại ở Tùy chỉnh. Cách tách trong mã **chưa kiểm**. |
| Q17 | **OPEN-LEGAL (chờ pháp lý, không tự quyết):** sau Ngừng phát triển, chủ sở hữu đã có (nhất là đã mua) có được tải lại không? | **Mặc định an toàn cho MVP (giả định sản phẩm, KHÔNG phải tư vấn pháp lý):** bản đã cài vẫn chạy (không kill từ xa); người dùng mới bị chặn; chủ sở hữu đã có quyền sở hữu `active` vẫn tải lại được, điều khiển bằng một cờ phía máy chủ `redownloadAfterWithdraw` (mặc định `allow`), vì từ chối người đã mua có thể vi phạm luật tiêu dùng ở một số khu vực. Pháp lý đổi được cờ mà không sửa mã. Điều kiện vé tải đổi ở `artifactRepository.ts` (hiện yêu cầu mục `published`). Xem checklist 9.2. |
| Q18 | (đã chốt 2026-10-26) Ngừng theo phiên bản hay cả gói? | **Cả sản phẩm**: một nút "Ngừng phát triển" cho nhà đăng, không có nút theo phiên bản hay "Ngừng cả gói". Sản phẩm không còn được chào bán; **người dùng mới không tải được**. Trạng thái `withdrawn`, tách khỏi `revoked`; bản đã cài giữ nguyên. |
| Q19 | (đã chốt 2026-10-26) Có đăng lại cùng số phiên bản? | **Không.** Phải gửi phiên bản mới (qua quy trình duyệt hiện có). Hiểu theo cách này, chào bán lại sản phẩm = một phiên bản mới được duyệt và đăng, không bật lại phiên bản cũ (diễn giải của tôi, cần xác nhận). Khóa chính `catalog_entries(package_id, version)` đã chặn trùng số phiên bản; hành vi khi dòng đang `withdrawn`: **chưa kiểm**. |
