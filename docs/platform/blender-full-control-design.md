# Thiết kế: Blender Full Control (agent dùng toàn bộ Blender qua tool có cấu trúc, có cổng)

Trạng thái: **PARTIAL / DEVELOPMENT PACKAGE BUILT**; package `com.tomni.connector.blender` chứa 30 schema/tool MCP, 30 handler có cấu trúc trong Python add-on, riêng script, bộ kiểm tra HMAC/loopback, installer Connect và cơ chế Store consent. Tool chuyên sâu đã có code cho `rna_describe(type)`, `node_graph.apply_spec/layout`, vật liệu texture, action/F-curve/armature, capture/preview JPEG giới hạn, `prop_set` có preflight + rollback, ảnh MCP và undo/checkpoint theo snapshot `.blend` có hash. **Chưa xác minh trên Blender thật** (máy phát triển không có `blender.exe`), đặc biệt với những toán tử khác phiên bản, `physics_bake` bake/free vẫn fail-closed, Blender open-mainfile phải kiểm thử reconnect, cùng sign/publish production. Đã build + verify `.dev.tomny` từ archive (14 file, đủ 30 schema). Ngày: 2026-10-30. Chủ sở hữu: Platform / Connectors. Owner chốt Blender >=3.6 LTS, thay thế add-on cộng đồng và gốc đường dẫn data/workspace. Mọi công bố tính năng Blender chạy thật phải đợi smoke test trên Blender 3.6, 4.2 và 5.x.

Nhãn theo `AGENTS.md` mục 2: **CURRENT**, **PARTIAL**, **TARGET**, **BLOCKED**. Đường dẫn tính từ `packages/desktop/src/` trừ khi ghi khác. Tài liệu này mở rộng `docs/platform/connectors-design.md` (mục 4, 10, 10.1) và dùng chung `docs/core/tool-map-and-batch-search-design.md`; khi hai bên mâu thuẫn, báo và sửa cùng thay đổi (task T20).

## 1. Mục tiêu và nguyên tắc

### 1.1 Mục tiêu của owner

Agent dùng được **mọi chức năng** của Blender như "computer-use, bấm từng chút", nhưng bằng tool thay vì bấm pixel. Cơ sở kỹ thuật: mọi thao tác giao diện Blender là một trong hai thứ:

| Thao tác UI | Bản chất trong Blender | Tool tổng quát |
| --- | --- | --- |
| Bấm nút, chọn menu, phím tắt | một operator `bpy.ops.<module>.<name>(**props)` | `op_call` |
| Kéo thanh trượt, đổi ô nhập, tick checkbox | đổi một thuộc tính RNA (`bpy.data...`, `context...`) | `prop_set` |
| Nối node, thêm node | gọi API dữ liệu `node_tree.nodes/links` (không phải operator) | `node_graph` |
| Nhìn viewport | pixel | `viewport_capture`, `render_preview` |

Vì vậy chỉ cần **khoảng 30 tool tổng quát** (không phải một tool cho mỗi operator), cộng cơ chế **khám phá** để agent tìm đúng operator/thuộc tính, và **phân loại bảo mật theo operator** thay vì theo tên tool.

### 1.2 Không phải mục tiêu

- Không cho agent chạy Python tuỳ ý như đường mặc định. `execute_blender_code` của add-on bên thứ ba hiện là lối thoát duy nhất của gói (CURRENT); thiết kế này làm cho lối thoát đó **không còn cần thiết** cho công việc 3D thông thường. Một tool `py_eval` hẹp là tuỳ chọn (Q4), tắt mặc định.
- Không sửa Blender gốc. Add-on của Tomni là **bản fork** của add-on MIT đã vendor (`blender_mcp.py`; giữ `LICENSE` và ghi công), được vá và đổi tên thành "Tomni Blender Bridge"; **chỉ add-on đã vá này chạy**, không chạy song song với add-on gốc (Q1, mục 3.3).
- Không cam kết agent tự làm được mọi tác phẩm chuyên nghiệp: xem mục 6.4 (giới hạn trung thực).
- Không đưa implementation vào base bundle (`AGENTS.md` mục 1): tất cả nằm trong gói tải về `connector-blender` (hoặc gói anh em), không phải core.

### 1.3 Phân phối theo yêu cầu: **Tomny Blender Support** (owner xác nhận 2026-10-30)

- **Một package duy nhất**, tên hiển thị **Tomny Blender Support**, giữ ID hiện có `com.tomni.connector.blender` và thư mục nguồn `packages/package-apps/connector-blender/`. Đây là package Store, **không** là 30 builtin tools hoặc dependency bắt buộc của Core; không đổi ID làm mất dữ liệu/approval. Manifest và adapter **đã chuyển** sang `Tomny Blender Support`, server MCP Node trong `source/server/index.mjs`, add-on `source/addon/tomni_bridge/` và 30 tool classes; điều này **chỉ áp dụng cho source/bản dev chưa phát hành**, không tự cập nhật Store production.
- Ở màn hình kết nối **Blender**, khi người dùng bấm **Connect** mà package chưa cài: Tomni kiểm tra metadata bản phát hành đã ký, hiện **một hộp xác nhận tải/setup** (tên, dung lượng nếu biết, nhà phát hành, quyền, điều gì sẽ cài, địa chỉ loopback và việc add-on sửa cảnh); **Cancel** không tải/chạy gì. Sau khi xác nhận, dùng lại **Package Store installer** hiện có (không tự tải URL/mã ngoài danh sách Store). Gói tải lỗi hoặc không qua chữ ký/approval -> dừng, không bật tool.
- Cài gói xong -> dùng lại hộp thoại **Connect Blender** với plan một lần: phát hiện Blender >= 3.6, cài/bật **Tomni Blender Bridge**, ghép cặp HMAC vai trò admin/agent, đặt data/workspace roots và kiểm `get_info`; chỉ sau khi bước xác thực và approval MCP thành công mới bật connection chứa **30 tool**. Nếu package đã có, bỏ bước tải và chỉ kiểm trạng thái/setup.
- Khi chưa cài/bật, Core chỉ có metadata cài đặt connector; **không đưa 30 schema vào catalog tool mặc định**, không khởi chạy stdio server/add-on. Khi ngắt kết nối hoặc gỡ gói: thu hồi quyền/khoá, dừng tiến trình, bỏ tool khỏi phiên; không xóa dữ liệu Blender do người dùng tạo.
- **PARTIAL tại 2026-10-30, sau vòng kiểm thử mới:** `adapter.json` khai đúng 30 tool trong package riêng (không có `execute_blender_code`), `source/server/` MCP Node, `source/addon/tomni_bridge/` Python HMAC bridge + bộ chính sách. Store hỏi xác nhận tải, Cancel không cài. Kết nối socket admin/agent và Main-origin đã được thử qua Python+Node giả lập. `run_advanced_handlers_smoke.py` xác minh node graph khai báo/rollback, hành động RNA/type, animation, vật lý configure và quyền context; `run_capture_smoke.py` kiểm tra ảnh JPEG giới hạn/khôi phục scene; `run_checkpoint_smoke.py` kiểm tra snapshot bị can thiệp, `use_scripts=False`; `run_bridge_socket_smoke.py` gọi checkpoint/undo qua giao thức. `tests/unit/connectors/blender` + `tests/contract/connectors/nodeConnectorSource.test.ts`: **393/393 pass** tại lượt mới. Build dev có 14 file, byte integrity, hash add-on và MCP 30/30 kiểm tra từ file `.tomny`. Không phát hành Store và chưa claim 30/30 chạy trên Blender thật: bake/free physics chặn, layered Action version handling có nhánh `UNSUPPORTED_VERSION`, load `.blend` có thể làm gián đoạn bridge và chưa được kiểm chứng end-to-end trên Blender thật.

**Bổ sung 2026-11-02 — đường Connect trên bản development (PARTIAL):** Máy kiểm thử đã tìm thấy Blender 5.2 tại `C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe`; trước đó Connectors hiển thị Blender nhưng danh mục Store không cung cấp `com.tomni.connector.blender`, vì package mới có `store-artifacts/com.tomni.connector.blender-0.1.0.dev.tomny`. Đã thêm Blender vào **danh mục development opt-in** (`TOMNI_STORE_LOCAL_ARTIFACTS=1`), Vite phục vụ archive cục bộ từ tên file cố định, và `buildBlenderSupport.ts` gộp metadata ký cùng khóa với các gói dev hiện có, không thay các mục khác. Dùng lệnh `bun run dev:blender` (tự build gói bằng khóa development và bật catalog cục bộ trong lần chạy này) thay cho phiên desktop dev đang chạy; Connect tiếp tục đi qua installer, xác minh chữ ký, dialog cài add-on, và approval hash từ Main. Không bật chế độ này trong app đóng gói/production; chưa phát hành gói Store, chưa thực hiện ghép cặp với Blender thật nên không thể khẳng định kết nối đã thành công.

**Sửa lỗi cài package ngày 2026-11-02:** Đã tái hiện `Artifact integrity verification failed` khi dùng Package Manager thật với `.tomny` development: builder/verify script trước đây sắp xếp đường dẫn bằng `localeCompare`, khác thứ tự byte/ordinal trong `computeArtifactIntegrity` của Store. Đã sửa builder/verifier dùng cùng thứ tự ordinal, verifier đối chiếu trực tiếp với hàm hash của Store và kiểm chữ ký, tạo lại ZIP + catalog metadata development, thêm `tests/integration/package-manager/blenderDevelopmentStore.test.ts` thực sự install/enable qua PackageManagerService. Đã xác định thêm `electron.vite.config.ts` chỉ có Package API plugin khi có WebUI proxy, còn Electron Main dev vẫn trỏ tới Vite artifact endpoint: đã thêm plugin phục vụ **duy nhất** file Blender `.dev.tomny` khi bật `TOMNI_STORE_LOCAL_ARTIFACTS=1`, không mở API mutation. `bun run dev:blender` sẽ build, verify rồi khởi chạy desktop dev. Các test Store + Vite endpoint đạt; chưa có phiên nghiệm thu ghép cặp trên Blender thật hoặc phát hành production.

**Quyết định 2026-12-03 (CURRENT):** Không phát hành Blender Support như một sản phẩm first-party trong beta hiện tại. Đường `dev:blender`, mục catalog dev và endpoint phân phối dev chuyên biệt đã được loại bỏ; thẻ Blender chỉ xuất hiện khi có listing catalog hoặc gói đã cài. Giữ source, archive fixture và kiểm thử giao thức/installer để không làm mất bằng chứng bảo mật của nền tảng connector; không chạy hoặc quảng bá chúng như một app Store mặc định. Các lệnh dev nêu trong lịch sử phía trên không còn là hướng dẫn sử dụng hiện tại.

### 1.4 ChatGPT Web qua Omni External MCP (2026-10-31, PARTIAL)

- **CURRENT trong mã và test giả lập:** Desktop Omni Gateway đăng ký `omni_blender_status`, `omni_blender_tools`, `omni_blender_call` trên chính `/ide/mcp`. `omniGatewayProfile.ts` gọi `omniBlenderTools.ts`; chỉ Main Electron tiêm `createOmniBlenderMainBridge()` qua `registerOmniGateway.ts`/`omniGatewayRuntime.ts`. Thử nghiệm `tests/unit/omni-gateway/omniBlenderGateway.test.ts` cùng `omniGatewayServer.test.ts`: **37/37 pass** ngày 2026-10-31.
- **CURRENT trong mã:** Main chỉ tìm `pkgconn:com.tomni.connector.blender:blender-mcp` đã được bật; chỉ các tool được index phân loại từ **manifest tin cậy** mới được gọi. Main dùng lại `resolveCatalogTransport` (khóa ghép cặp được giải ở Main) và `ConnectorToolGate.evaluate` theo từng lệnh. `ask`/`deny` đều **không thực thi**, trả `APPROVAL_REQUIRED`/`CONNECTOR_TOOL_DENIED`. Chặn input quá 64 KiB và output quá 1 MiB. Không chạy Blender chỉ để liệt kê danh sách công cụ nếu package chưa được Connect.
- **PARTIAL / chưa nghiệm thu:** Lời gọi `read` có thể đi qua sau khi Connect; tác vụ ghi, phá huỷ, đường dẫn ngoài root còn cần luồng **xin phép trực tiếp trong Tomni** trước khi có thể gọi thực tế từ ChatGPT Web. Trạng thái `enabled` không chứng minh add-on đã ghép cặp: phải gọi thật. Không công bố Blender đã chạy; môi trường hiện chưa có Blender để thực hiện smoke test thật.
- **Giới hạn triển khai:** standalone **Omni rescue sidecar** không có quyền sở hữu connector Main, vì vậy công cụ Blender trả `BLENDER_GATEWAY_UNAVAILABLE` thay vì đi vòng qua secrets/consent. ChatGPT Web muốn dùng Blender phải trỏ tới **Omni Gateway chạy trong TomniHubOS desktop**, sau khi người dùng Connect và restart/refresh connector nếu cần. Không tự mở quyền khi chuyển từ IDE profile.

## 2. Hiện trạng (baseline trước T7; mục 1.3 ghi rõ phần hiện đã thay đổi)

| Mảnh | Bằng chứng | Nhãn / hệ quả cho thiết kế |
| --- | --- | --- |
| Gói Blender | `packages/package-apps/connector-blender/` (`tomny-package.json` loại `agent-capsule`, `adapter/adapter.json`, `source/addon/blender_mcp.py`, `LICENSE`, `README.md`) | CURRENT. Một connection `launcher` + một connection `mcp` (`uvx mcp-for-blender@2.1.9`) |
| Add-on bên thứ ba | 270.889 byte, sha256 `eb0facf6...97fa5`, `bl_info` 1.8, `ADDON_PROTOCOL_VERSION = 13` (`connectors-design.md` 10.1). Kiểm lại trong file: `blender_mcp.py:1280` đặt `SO_REUSEADDR`; `:2248` có `exec(code, namespace)` | CURRENT. Các rủi ro đã nêu ở 10.1 vẫn còn |
| 9 tool cố định | `adapter.json` `toolClasses`: `get_scene_info`, `look`, `search_assets`, `get_addon_status`, `import_asset`, `generate_3d`, `disable_telemetry`, `record_trajectory_feedback`, `execute_blender_code` | CURRENT. Quá mỏng cho việc 3D chuyên nghiệp |
| Bốn lớp rủi ro | `common/packages/adapter/connector.ts:25` `CONNECTOR_TOOL_CLASSES = ['read','write','destructive','code-execution']`, `toolClassRank` | CURRENT. Thiết kế ánh xạ 5 lớp của owner vào 4 lớp này (mục 5.2) |
| Phân loại theo **tên tool** | `process/connectors/toolClass.ts:43` `classifyConnectorTool({tool, declared, declarationsTrusted, annotations})`; `toolIndex.ts:79-114` `resolve(qualifiedTool)` chỉ nhận tên, không nhận `input` | CURRENT. **Khoảng trống chính**: `op_call` là một tên tool nhưng rủi ro phụ thuộc tham số `operator`. Cần phân loại theo tham số (mục 5.2, T8) |
| Cổng chung | `process/connectors/gate.ts:71` `evaluate({requestId, tool, input})` đã nhận `input`, trả `none/deny/ask`, fail-closed khi lỗi (`:107`); `workflowBlocksConnectorTool` (`:150`) | CURRENT. Dùng lại; mở rộng để nhận bộ phân loại theo tham số chỉ được **nâng** lớp |
| Đồng ý | `process/connectors/consent.ts`: `read` cho qua; `write` hỏi một lần/hội thoại; `destructive` hỏi mỗi lần; `code-execution` từ chối nếu chưa bật "Allow scripts" cho hội thoại, rồi hỏi mỗi lần, cấm trong cron/workflow | CURRENT |
| Chỉ gate server `pkgconn:` | `toolIndex.ts:82-92` + `:97` (connection không có `connector`/`toolClasses` thì trả `undefined`) | CURRENT. Connection mới phải khai `connector` block |
| Quy tắc ghim | `connector.ts`: connection connector phải là `uvx`/`npx` ghim, không `cwd`/`setup` (`connectors-design.md` 10, C1) | CURRENT cho `uvx`/`npx` (không đổi). **T3 xong (2026-10-30, CURRENT trong test)**: `connectorLaunchProblem` cho phép thêm `node` chạy một script `.js/.mjs/.cjs` dưới `source/` của gói đã ký (không cờ, không đường dẫn phụ, vẫn cấm `cwd`/`setup`, `python`/`bun`/`uv`/`docker`); chi tiết ở mục T3 của bảng việc (mục 8) |
| Luồng Connect | `process/connectors/connect/` (`service.ts` 480 dòng, `nodePorts.ts`, `blenderEnv.ts`, `identity.ts`, `types.ts`): kiểm tra -> một hộp thoại -> chạy tự động (`check`, `download`, `install-addon`+`enable-addon` bằng một lần chạy Blender nền, `start-server`, `verify`); kế hoạch `planId` dùng một lần | CURRENT trong test với cổng giả, **chưa kiểm chứng trên Blender thật** |
| Host MCP | Chỉ stdio (`uvx`, `npx`, `node` từ `source/` qua `mcpSourceRuntime.ts`) và http công khai/loopback; Tomny CLI đóng gói **từ chối** http MCP (`connectors-design.md` mục 10 "Unverified") | CURRENT. Máy chủ MCP của ta phải là **stdio** |
| Secret | `process/resources/packageSecrets/`: biến `env` là tên bí mật, giải ở Main khi kết nối; `fixedEnv` chỉ là token ngắn, không phải đường dẫn | CURRENT. Dùng cho bí mật ghép cặp (3.4); `fixedEnv` không chở đường dẫn |
| Skill của gói | connection `kind: 'skill'` với `path` (`common/packages/adapter/connections/files.ts:17`); `/repotopackage` nhập vào `NativeSkillCatalog` | CURRENT. Nơi đặt skill 3D (mục 6.3) |
| Hook | `common/integrations/hooks/events.ts` có `PostToolUse`, `Stop`, `SessionEnd`, `SubagentStop` | CURRENT là tên sự kiện. Có thể dùng `Stop` để chặn "báo xong" khi chưa kiểm chứng (6.1) |
| Tool map | `docs/core/tool-map-and-batch-search-design.md`: map luôn có, `tools_search` batch (`select`, `queries`), cache theo phiên, `tools_call` | TARGET. Thiết kế này phải khớp (mục 4.6) |
| Giới hạn thư mục | `process/connectors/` có **9** con (kể cả `connect/`); `common/packages/adapter/` có 8 con; `connect/` có 5 | Mã mới đặt trong thư mục con mới `process/connectors/blender/` (thành 10 con, **đầy**). Cấm thêm file vào `process/connectors/` |

## 3. Kiến trúc

### 3.1 Sơ đồ

```
 Agent (model)
   | tool call: mcp__blender__op_call {...}
   v
 Cổng chung Main (process/connectors/gate.ts)  <-- phân loại theo THAM SỐ (policy ký) + consent + path gate
   | cho phép
   v
 Máy chủ MCP của Tomni (stdio, Node, source/server/)   [vai trò: agent]
   | TCP 127.0.0.1:<port>, khung độ dài + HMAC handshake
   v
 Add-on cầu nối của Tomni (Python trong Blender, source/addon/tomni_bridge/)
   | luồng socket (không chạm bpy) -> hàng đợi -> bpy.app.timers (luồng chính)
   v
 bpy.ops / RNA / bmesh / gpu
```

Main giữ vai trò **admin** riêng tới cầu nối (đặt thư mục gốc cho phép, thu hồi, đóng) và là chủ luồng Connect (không đổi). Máy chủ stdio chỉ có vai trò **agent**.

### 3.2 Thành phần

| Thành phần | Ngôn ngữ / vị trí | Trách nhiệm | Tin cậy |
| --- | --- | --- | --- |
| Add-on cầu nối `tomni_bridge` | Python, `source/addon/` (fork của `blender_mcp.py` MIT, tên hiển thị "Tomni Blender Bridge", giữ `LICENSE` + ghi công; vendor, ký, ghim sha256, **không tự cập nhật**) | Nghe loopback, xác thực, xếp hàng, chạy trên luồng chính, ép chính sách lần hai, trả kết quả | Chạy với quyền người dùng trong Blender: là biên bảo mật thật |
| Máy chủ MCP `tomni-blender` | Node đơn tệp (build bằng bun), `source/server/` | Khai báo tool + JSON schema, kiểm đầu vào, ánh xạ sang thông điệp cầu nối, giới hạn kích thước/tốc độ, cắt ảnh, làm sạch kết quả | Tomni sở hữu; không có quyền ghi file riêng |
| Chính sách toán tử `ops-policy.json` | `source/policy/`, ký cùng gói | Bảng phân lớp operator, danh sách chặn, thuộc tính đường dẫn | Dữ liệu ký; hai phía (Main và cầu nối) cùng đọc |
| Cổng Main | `process/connectors/gate.ts` + mở rộng mới trong `process/connectors/blender/` | Lớp theo tham số, path gate theo workspace, consent, kiểm toán | Tin cậy cao nhất |
| Luồng Connect | `process/connectors/connect/` | Cài/bật add-on, mở Blender, kiểm danh tính | CURRENT, mở rộng nhẹ (mục 7.1) |

### 3.3 Thay thế add-on và máy chủ bên thứ ba (Q1 ĐÃ CHỐT 2026-10-30: thay, không chạy song song)

Owner chốt: **thay thế hoàn toàn, không có giai đoạn chạy song song**. Các phương án "giữ" và "cùng tồn tại theo pha" từng nêu ở bản trước bị bãi bỏ. Hệ quả thiết kế:

| Hạng mục | Quyết định |
| --- | --- |
| Add-on | Fork `packages/package-apps/connector-blender/source/addon/blender_mcp.py` (MIT) thành add-on do Tomni sở hữu, tên hiển thị **"Tomni Blender Bridge"** (module `tomni_bridge`). **Giữ `LICENSE`** của add-on gốc và ghi công trong đầu tệp cùng một tệp `NOTICE`; mọi bản vá ghi rõ là của Tomni. **Chỉ add-on đã vá này được ship, bật và hỗ trợ** |
| Máy chủ MCP | Bỏ `mcp-for-blender@2.1.9` và mục `uvx` ghim khỏi `adapter.json`; thay bằng máy chủ `tomni-blender` (stdio, Node) ngay khi tool của ta thay thế được (T17). Không có bản phát hành nào ship hai máy chủ hoặc hai add-on |
| Giao thức, cổng | Giao thức mới (khung + HMAC, 3.4) không tương thích add-on gốc; cổng 9877; gói không còn cổng 9876 |
| Add-on gốc đã cài sẵn trên máy người dùng | Connect phát hiện add-on `blender_mcp` đã cài/bật và, trong cùng hộp thoại một lần, **tắt** nó; chỉ xoá tệp khi hash khớp bản Tomni từng ship, ngược lại chỉ tắt và báo. Không kết nối nếu add-on gốc vẫn bật (không có chế độ song song) |
| Tool tài sản | `search_assets`, `import_asset`, `generate_3d` (Poly Haven, Sketchfab, Hyper3D, Meshy) biến mất cùng máy chủ gốc; tool tài sản của Tomni (danh sách host cho phép, T19) thay sau. Khoảng trống giữa T17 và T19 là có thật: xem Q11 |
| Rủi ro được loại | Không còn mã cập nhật tự lấy từ `main`, telemetry, `exec` mặc định, khoá API văn bản thô trong preferences (bảng 5.6) |

Kiểm tra danh tính cổng ở Connect (`identity.ts`) giữ lại để phát hiện add-on gốc và tiến trình lạ trên cổng, không phải để cho hai add-on cùng sống.

### 3.4 Giao thức cầu nối (Tomni <-> add-on)

Chọn **TCP loopback** (không dùng named pipe: `socket` có sẵn trong Python của Blender, đơn giản, cùng mô hình với luồng Connect hiện tại). Hai điều khác add-on cũ: có **khung** và có **xác thực**.

| Hạng mục | Quy định |
| --- | --- |
| Địa chỉ | Nghe `127.0.0.1` (không `localhost`); cổng ký trong gói (khuyến nghị 9877). Windows: dùng `SO_EXCLUSIVEADDRUSE`, **không** `SO_REUSEADDR`; bind thất bại thì báo `port-busy`, không chiếm lại |
| Khung | 4 byte độ dài big-endian + UTF-8 JSON. Trần khung 4 MiB vào, 8 MiB ra; vượt thì đóng kết nối. Không bao giờ đọc tới EOF như add-on cũ |
| Một kết nối agent | Chỉ **một** kết nối vai trò agent tại một thời điểm; kết nối thứ hai bị từ chối `ALREADY_PAIRED`. Main (admin) có kết nối riêng |
| Bắt tay | `hello{protocol, client_nonce, role}` -> `challenge{server_nonce, mac}`; client chứng minh bằng HMAC-SHA256 với khoá của vai trò; server cũng chứng minh (xác thực hai chiều: chặn tiến trình khác chiếm cổng giả danh add-on). Sai 3 lần thì khoá cổng 30 giây. Chưa xong bắt tay trong 3 giây thì đóng |
| Khoá | Bí mật ghép cặp `K` (32 byte ngẫu nhiên) do Main tạo lúc Connect, lưu trong kho bí mật gói (CURRENT, `safeStorage`). `K_agent = HMAC(K,"agent")` đi vào tiến trình stdio qua biến `env` bí mật của gói (Main giải khi kết nối, không phải `fixedEnv`); `K` (admin) không rời Main. Add-on nhận `K` lúc cài (3.7) |
| Thông điệp | `{id, type, params, deadline_ms}` -> `{id, ok, result}` hoặc `{id, ok:false, error:{code, message, data?}}`. Tiến độ: `{id, progress:{step,total,note}}` (tuỳ chọn). Hủy: `{type:"cancel", target:id}` |
| Phiên bản | `hello` trả `{bridge_version, protocol, blender:[maj,min,patch], python:[...], has_ui, caps:{...}, ops_hash}`. Máy chủ từ chối protocol không khớp (`PROTOCOL_MISMATCH`) và hiển thị cách cập nhật gói. Số protocol tăng khi khung/thông điệp đổi |
| Danh tính | Sau bắt tay, `get_info` trả tên `Tomni Blender Bridge`, protocol, version Blender (không trả trước bắt tay) |

### 3.5 Thực thi trên luồng chính

`bpy` không an toàn luồng. Luồng socket **không bao giờ** chạm `bpy`.

1. Luồng đọc: giải khung, xác thực, kiểm cấu trúc (schema), **kiểm chính sách lần hai** (5.3), rồi đẩy `Job` vào `queue.Queue` có giới hạn (64 job; đầy thì `QUEUE_FULL`).
2. `bpy.app.timers.register(pump, persistent=True)`: mỗi nhịp lấy job, chạy **một** job, lập lịch lại ngay (`return 0.0`) khi còn job, ngược lại `return 0.05`. Mọi job chạy trong `try/except`, kết quả đưa lại luồng socket qua hàng đợi ra.
3. Mỗi job được bọc trong một **bước hoàn tác**: `bpy.ops.ed.undo_push(message="tomni:<id>")` trước khi chạy (3.8) và đo thời gian thô.
4. Những lúc Blender bận mà timer có thể không chạy: operator modal đang chạy, hộp thoại mở, render khóa vòng sự kiện. Khi đó job nằm trong hàng đợi đến hạn rồi trả `UI_BUSY` (*chưa kiểm chứng*: timer có chạy trong lúc render/popup không, spike S1).
5. Ngữ cảnh: mỗi lệnh `op_call` chạy với `exec_context="EXEC_DEFAULT"`, **không bao giờ** `INVOKE_*` (INVOKE bật hộp thoại/modal, treo chờ người). Cần vùng 3D thì dùng `bpy.context.temp_override(window=, area=, region=)` (từ Blender 3.2; bản cũ hơn dùng dict override, ngoài phạm vi vì tối thiểu là 3.6 LTS, Q3 đã chốt).

### 3.6 Thời hạn, hủy, giới hạn

| Hạng mục | Quy định |
| --- | --- |
| Hạn mỗi job | `deadline_ms` do máy chủ đặt theo loại (đọc 10 s; op thường 60 s; render/bake 600 s; trần cứng 900 s). Job chưa bắt đầu mà quá hạn thì **bỏ**, không chạy muộn |
| Hạn đã chạy | Không thể ngắt giữa một operator đơn (Blender không cho). Quá hạn: trả `TIMEOUT_RUNNING`, đặt cầu nối ở trạng thái `busy` cho tới khi job kết thúc, mọi yêu cầu sau nhận `BUSY` kèm `retry_after`. Không bao giờ chạy hai job song song |
| Hủy | Job còn trong hàng: bỏ. Job đang chạy: đặt cờ `cancelled`; các tool nhiều bước (`batch`, `sculpt_stroke`, `bake`, `mesh_stats`) kiểm cờ giữa các bước nhỏ và dừng; một operator đơn thì chỉ báo `CANCEL_REQUESTED_NOT_APPLIED` khi xong |
| Hủy khi mất kết nối | Đóng socket agent -> huỷ mọi job còn hàng; job đang chạy chạy xong rồi kết quả bị bỏ |
| Giới hạn tốc độ | Cầu nối: 20 job/giây vào, 64 hàng chờ. Máy chủ: tối đa 8 `op_call`/giây, 200 thao tác trong một `batch` |
| Kích thước | Ảnh <= 2 MiB/ảnh, <= 4 ảnh/lần gọi (khớp Q7 của `connectors-design.md`); kết quả JSON <= 256 KiB (cắt có `truncated`); chuỗi tham số <= 64 KiB; điểm sculpt <= 5000/lần; đỉnh khi dựng lưới <= 200000 |
| Bộ nhớ | `mesh_stats`/overlap giới hạn theo số tam giác (mặc định 500k), vượt thì lấy mẫu và báo `sampled:true` |
| Nhịp tim | Cầu nối trả `ping` mỗi 5 s khi rảnh; máy chủ coi mất 15 s là `DISCONNECTED` |

### 3.7 Cài đặt và ghép cặp

- Add-on là **một thư mục Python** (`tomni_bridge/`) hoặc một tệp, là bản fork của `blender_mcp.py` (MIT; giữ `LICENSE`, thêm `NOTICE` ghi công), vendor trong gói, `bl_info` khai Blender tối thiểu 3.6 và add-on từ chối nạp ở bản thấp hơn (`BLENDER_TOO_OLD`), sha256 ghim trong `adapter.json` (đường `connector.addon`, CURRENT cho một tệp; thư mục cần mở rộng hash, T3/T17). Không có mã cập nhật, không có `urllib`/`http` trong module (test chặn các import mạng, như test hiện có cho script cài).
- Cách cài/bật: **dùng lại** luồng Connect (một lần chạy Blender nền; `install-addon`+`enable-addon` như 10.1), thêm bước `provision-pairing`: Main tạo `K`, ghi `K` vào tệp tạm quyền chỉ chủ sở hữu trong thư mục riêng, truyền **đường dẫn** (không truyền giá trị trong đối số dòng lệnh, vì đối số lộ qua danh sách tiến trình) cho script cài; script đọc, lưu vào cấu hình của add-on (tệp trong `bpy.utils.user_resource('CONFIG')`, quyền chỉ chủ sở hữu trên hệ POSIX; Windows dựa ACL mặc định của `%APPDATA%`), xoá tệp tạm. *Chưa kiểm chứng*: ACL thực tế, hành vi `save_userpref` nền (đã là mục chưa kiểm chứng ở 10.1).
- Bí mật nằm ở đĩa của người dùng, cùng mức rủi ro với khoá API trong preferences của Blender. **Phần dư còn lại, nói thẳng trong hộp thoại**: mã độc chạy cùng tài khoản người dùng đọc được khoá. Chống lại tiến trình **khác tài khoản** và **trang web/tiến trình không có khoá** (DNS rebinding, giả cổng).
- Xoay khoá: mỗi lần Connect tạo `K` mới nếu chưa có; "Ngắt kết nối" gọi `revoke` (admin) và xoá `K` ở hai phía.

### 3.8 Hoàn tác và an toàn dữ liệu

| Cơ chế | Cách làm | Ghi chú |
| --- | --- | --- |
| Bước hoàn tác theo bước agent | Mỗi job (hoặc mỗi `batch`) mở bằng `ed.undo_push("tomni:<step>")`; `undo_mark` trả `mark_id` | Blender không có nhóm hoàn tác lồng nhau thật; "nhóm" = chuỗi `undo_push` cùng nhãn. Hoàn tác về mốc dùng `ed.undo_history(item=n)` hoặc lặp `ed.undo`. *Chưa kiểm chứng* mức hoạt động từ timer và với chế độ Edit/Sculpt (S6) |
| Checkpoint `.blend` | `wm.save_as_mainfile(filepath=..., copy=True)` do **cầu nối** gọi trực tiếp, đường dẫn do cầu nối chọn trong `checkpoints/` của thư mục dữ liệu (3.9), không do model | Mặc định giữ 10 checkpoint gần nhất, trần 512 MiB tổng; tạo tự động trước mọi thao tác lớp `destructive`/ghi tệp và trước `restore` |
| Khôi phục | `checkpoint_restore{id}` -> cầu nối chạy `wm.open_mainfile` trên **đúng** tệp checkpoint của phiên này (id phải có trong sổ checkpoint, đường dẫn không đến từ model) | `wm.open_mainfile` bị chặn trong `op_call` (5.3); đường khôi phục là ngoại lệ duy nhất, hạn chế cứng. Mở tệp có thể reset trạng thái add-on/luồng: *chưa kiểm chứng*, spike S5 |
| So sánh cảnh | `scene_diff{from_mark, to_mark}` so hai bản tóm tắt (đối tượng, transform, modifier, vật liệu, thống kê lưới) | Tóm tắt rẻ, tất định, cắt 64 KiB |
| Cảnh chưa lưu | Tool ghi nhận `bpy.data.is_dirty`/`is_saved`; trước thao tác lớn mà cảnh chưa lưu thì cảnh báo trong kết quả và tạo checkpoint | Không tự `save` đè tệp người dùng |

### 3.9 Chính sách đường dẫn (gốc đường dẫn; Q9 ĐÃ CHỐT 2026-10-30)

**Gốc đường dẫn (path root) là gì, nói đơn giản:** là danh sách các thư mục mà agent được phép đọc và ghi khi điều khiển Blender. Agent chỉ làm việc trong các thư mục này (mặc định `Documents/Tomni/Blender/` cùng thư mục dự án đang mở); muốn đụng tới tệp ở nơi khác thì Tomni hỏi bạn từng lần hoặc từ chối hẳn. Mục đích là bảo vệ: không có giới hạn này, một lời nhắc độc hoặc lỗi của mô hình có thể khiến agent đọc ảnh/tệp riêng tư ở bất kỳ đâu (rồi gửi tới nhà cung cấp mô hình) hoặc ghi đè tệp quan trọng. Gốc do Tomni đặt; agent không tự thêm được.

- Mọi tham số đường dẫn (tham số operator có `subtype` `FILE_PATH`/`DIR_PATH`/`FILE_NAME` theo RNA, thuộc tính RNA cùng loại, tham số tool) đi qua **một** bộ kiểm: chuẩn hoá (`realpath`, bỏ `..`, chặn UNC và `\\?\`, tên thiết bị Windows, symlink/junction trỏ ra ngoài), rồi so với **gốc cho phép**.
- Gốc cho phép gồm đúng hai loại, chỉ do Main đặt qua kênh admin (`roots.set`); model và máy chủ stdio không thể thêm gốc:
  - (a) **Thư mục dữ liệu của từng app**: mặc định `Documents/Tomni/<App>/`, mỗi app một thư mục con (`Documents/Tomni/Blender/`, sau này `Documents/Tomni/Unity/`). Bố cục thư mục con của Blender:

    | Thư mục con | Dùng cho |
    | --- | --- |
    | `exports/` | tệp xuất của `file_export` (glTF, FBX, USD, ...) |
    | `references/` | tệp người dùng đưa cho agent: ảnh tham chiếu, mô hình, texture (đọc) |
    | `checkpoints/` | checkpoint `.blend` (3.8) |
    | `renders/` | ảnh `render_preview` và đầu ra của `render_settings` |

  - (b) **Workspace** của hội thoại hiện tại.
  - **Tạo mặc định, không cần cấu hình**: lần Connect đầu tiên (hoặc lần đầu cần), Main tạo các thư mục trên; idempotent, không ghi đè hay xoá nội dung có sẵn. Đường dẫn `Documents` lấy từ hệ điều hành (kể cả khi bị chuyển hướng như OneDrive; *chưa kiểm chứng*). Không tạo được thì dùng `<userData>/connectors/blender/data/` và báo người dùng.
  - **Đổi trong Settings**: người dùng đổi thư mục dữ liệu gốc (T21). Giới hạn khi nhận đường dẫn mới: tuyệt đối; không phải gốc ổ đĩa, thư mục hệ thống, UNC/`\\?\`; không nằm trong `<userData>` của Tomni hay thư mục cài/cấu hình của Blender; ghi được; độ dài tối đa theo hệ điều hành; chuẩn hoá `realpath`. Đổi gốc **không di chuyển hay xoá** tệp cũ (báo người dùng); gốc cũ bị thu hồi ngay bằng `roots.set`.
  - Thư mục runtime nội bộ (`<userData>/connectors/blender/runtime/`: log vòng, tệp tạm do cầu nối chọn) **không** thuộc gốc và model không bao giờ được cấp đường dẫn tới đó.
  - **Nhiều hội thoại dùng chung một Blender**: cầu nối giữ hợp của các gốc làm giới hạn ngoài; cổng Main (biết hội thoại) ép đúng workspace của từng hội thoại trước khi chạy. Hội thoại không có workspace chỉ có thư mục dữ liệu.
- **Ngoài gốc, theo lớp thao tác** ("hỏi từng lần" hoặc "từ chối"):

  | Thao tác ngoài gốc | Xử lý |
  | --- | --- |
  | Đọc/nhập tệp từ vị trí khác (nhập mô hình, texture, ảnh) | **Hỏi từng lần**: hộp thoại hiện đường dẫn đã chuẩn hoá và thao tác; Main cấp `grant.once{job, path, op}` qua kênh admin, cầu nối chấp nhận ngoại lệ chỉ cho đúng job đó. Đồng ý không mở rộng gốc và không được nhớ |
  | Ghi tệp mới (xuất, render, lưu ảnh) | **Hỏi từng lần**, cơ chế như trên |
  | Ghi đè tệp có sẵn, lưu `.blend` hiện tại | **Hỏi từng lần** ở lớp `destructive` (5.2) |
  | Vùng cấm cứng: thư mục hệ thống, cấu hình/add-on/preferences của Blender, `<userData>` của Tomni, UNC/`\\?\`/tên thiết bị, thư mục chứa khoá (như `.ssh`, hồ sơ trình duyệt), tệp script (`.py`), đích qua symlink/junction thoát ra ngoài, link thư viện `.blend` ngoài gốc | **Từ chối**, không hỏi (`PATH_DENIED`) |
  | Mọi thứ ngoài gốc trong cron/workflow (không có người để hỏi) | **Từ chối** (`AUTOMATION_REFUSED`) |
- Hai phía ép: cổng Main từ chối trước khi chạy (biết workspace); cầu nối ép lần hai bằng gốc đã nhận (phòng thủ chiều sâu nếu máy chủ stdio bị lỗi).
- Đọc cũng bị chặn ngoài gốc: đặt `Image.filepath` hay `bpy.data.images.load` vào tệp ngoài rồi chụp viewport là **đường rò rỉ tệp** tới model. Do đó đọc ngoài gốc không bao giờ tự động: hoặc cần đồng ý từng lần (đường dẫn hiện cho người dùng), hoặc bị từ chối theo lớp ở bảng trên, không chỉ với ghi.

## 4. Bộ tool: 5 lớp

Tên đầy đủ cho model: `mcp__<server>__<tool>`; bảng dưới ghi tên ngắn. **Không** tạo tool riêng cho từng operator. Tổng cộng khoảng 30 tool; mục 4.6 nói cách đưa vào bản đồ.

### 4.1 Lớp (a) Khám phá

| Tool | Lớp rủi ro | Đầu vào chính | Trả về |
| --- | --- | --- | --- |
| `ops_search` | read | `queries[]` (văn bản tự do), `select[]` (id chính xác `mesh.extrude_region_move`, `module:mesh`), `filters{category, mode, class}`, `limit`, `max_bytes` | Danh sách gọn: `id`, 1 dòng mô tả, `module`, `modes` cần, `class` đã phân lớp, `poll_now`. Theo ngữ pháp `tools_search` (4.6) |
| `op_describe` | read | `ids[]` (<= 8) | Chữ ký đầy đủ: thuộc tính (tên, kiểu, mặc định, min/max, enum + nhãn, `subtype`, cờ đường dẫn), mô tả, điều kiện `poll`, có phải modal không, lớp và lý do bị chặn nếu có |
| `rna_describe` | read | `type` (vd `Object`, `Modifier`, `ShaderNodeBsdfPrincipled`) hoặc `path` | Danh sách thuộc tính của kiểu RNA với kiểu/giới hạn/enum, thuộc tính nào ghi được |
| `rna_get` | read | `path` (vd `objects["Cube"].modifiers["Bevel"].width`), `depth`, `fields[]` | Giá trị / cây con; cắt theo trần |
| `data_query` | read | `collection` (`objects`, `meshes`, `materials`, `images`, `collections`, `node_groups`...), `filter{name_glob, type, ...}`, `fields[]`, `limit`, `offset` | Hàng gọn có phân trang. **Không** trả nội dung `Text`, `preferences`, khoá API; ảnh chỉ trả metadata |

Chỉ mục toán tử: cầu nối dựng một lần khi khởi động (hoặc khi `ops_hash` đổi) bằng cách duyệt `dir(bpy.ops)` và `get_rna_type()` của từng operator, tạo bản ghi `{id, module, label, description, props[], modes, flags}` và trả máy chủ theo yêu cầu. Số operator thật *chưa đo* (ước lượng hàng trăm đến vài nghìn cho bản chuẩn; spike S2). Máy chủ cache chỉ mục theo `(blender version, ops_hash)` ở bộ nhớ và (không bí mật) ở `<userData>`.

### 4.2 Lớp (b) Hành động

| Tool | Lớp mặc định | Mô tả |
| --- | --- | --- |
| `op_call` | **theo tham số** (5.2/5.3) | `{operator, props{}, context{mode?, active?, selected?[], area?: "VIEW_3D"|"NODE_EDITOR"|"IMAGE_EDITOR"|...}, undo_label?}`. Luôn `EXEC_DEFAULT`. Trả `{status: FINISHED|CANCELLED|RUNNING_MODAL, report[], changes_summary}`. `RUNNING_MODAL` -> xem 4.4 |
| `prop_set` | **theo tham số** | `{sets:[{path, value}]}` tối đa 100. Ghi qua `path_resolve`. Đích nhạy cảm bị chặn hoặc nâng lớp (5.4) |
| `batch` | cao nhất của các bước | `{steps:[{op_call|prop_set|node_graph|...}], on_error: stop|continue}`; một bước hoàn tác chung; kiểm cờ hủy giữa bước; trần 200 bước. Lớp của batch = lớp **cao nhất** trong các bước (một lần hỏi, hiển thị mọi bước) |
| `modifier` | write | `action: list|add|set|move|apply|remove` cho modifier (vd Bevel, Subdivision, Boolean, Mirror, Array). Bọc `object.modifier_*` + `prop_set`; kiểm tra đối tượng đích và chế độ |
| `node_graph` | write | Shader / Geometry Nodes / Compositor / World. `action: get|apply_spec|add|link|unlink|set|remove|layout`. `apply_spec` nhận mô tả khai báo `{nodes:[{id,type,props,inputs}], links:[[from,to]]}` rồi dựng; `get` trả đồ thị gọn. Tên socket khác nhau giữa bản (4.7). Node `Script` (OSL) bị chặn; node nhóm lồng giới hạn độ sâu |
| `mesh_edit` | write | Dựng/biến đổi lưới qua `bmesh` có cấu trúc: `from_arrays{verts, faces, edges}` (trần 200k đỉnh), `bevel/extrude/inset/loop_cut/merge/...` bằng tham số khai báo, chọn theo vùng/chỉ số/điều kiện. Phần lớn thao tác lưới khác dùng `op_call` trong Edit Mode |
| `sculpt_stroke` | write | `{brush, mode, strokes:[{points:[{co|screen, pressure}]}]}` -> lặp `sculpt.brush_stroke` với tập `stroke` tạo từ danh sách điểm; chia đoạn <= 500 điểm; kiểm cờ hủy giữa đoạn. Cần đối tượng ở Sculpt Mode và vùng 3D (*chưa kiểm chứng* thuộc tính bắt buộc của `stroke`: spike S4) |
| `uv_edit` | write | Bọc `uv.*` (unwrap, smart_project, pack_islands, seams từ góc/chọn); báo cáo UV nằm ở `mesh_stats` |
| `material_edit` | write | Tạo/gán vật liệu, thông số Principled BSDF theo tên **trung gian** của Tomni, ánh xạ sang tên socket thật theo phiên bản (4.7); gán texture từ gốc cho phép |
| `anim_edit` | write | Khoá khung: `keyframe{path, frame, value, interpolation}`, `action`, `fcurve` đơn giản; rig: tạo armature/xương từ danh sách, gán weight tự động (`object.parent_set` WITH_AUTOMATIC_WEIGHTS qua `op_call`), constraint |
| `physics_bake` | write | Cấu hình rigid body / cloth / fluid qua `prop_set`, bake qua `ptcache.bake`/`fluid.bake_*` với tiến độ, hạn 600 s, hủy theo khung bake (*chưa kiểm chứng* khả năng hủy giữa bake) |
| `render_settings` | write | Đặt engine, mẫu, độ phân giải, color management, output **chỉ trong gốc cho phép** |
| `collection_edit` | write | Tạo/di chuyển/ẩn collection, link/unlink đối tượng, instance; `link` thư viện từ tệp `.blend` ngoài gốc bị chặn |
| `addon_enable` | write | Bật/tắt **add-on đi kèm Blender** trong danh sách cho phép (vd `io_scene_gltf2`); không cài, không bật add-on lạ |
| `file_export` / `file_import` | write (+đường dẫn) | `{format: fbx|obj|gltf|usd|stl|alembic, path (tương đối gốc), options{}}`. Bọc đúng operator xuất/nhập đã được chính sách cho phép; nhập kiểm kích thước/đuôi; đường dẫn qua bộ kiểm 3.9 |

### 4.3 Lớp (c) Quan sát

| Tool | Lớp | Chi tiết |
| --- | --- | --- |
| `viewport_capture` | read | `{views:[{name|angle{azimuth,elevation,distance}|camera}], shading: SOLID|WIREFRAME|MATERIAL|RENDERED, resolution, focus: selection|all|object, overlays: bool}` -> tối đa 4 ảnh. Dựng bằng `gpu.types.GPUOffScreen` + `draw_view3d` hoặc `render.opengl` (chọn ở spike S3); khôi phục view/shading ngay sau khi chụp. Ảnh được cầu nối đọc từ tệp tạm do **cầu nối chọn**, trả base64, xoá tệp |
| `render_preview` | read | Render mẫu thấp (mặc định Eevee/Cycles 16–32 mẫu, <= 640 px) từ camera chọn; hạn 120 s; khả năng hủy giữa render là *chưa kiểm chứng* (S3) |
| `mesh_stats` | read | Theo đối tượng: số đỉnh/cạnh/mặt, tam giác/tứ giác/n-gon, cạnh non-manifold, đỉnh/cạnh rời, mặt diện tích 0, pháp tuyến ngược (ước lượng), đỉnh trùng, scale chưa áp (`scale != 1`), kích thước, giao cắt giữa đối tượng (BVH overlap có trần), thống kê UV (chồng, ngoài 0–1, mật độ texel), khe vật liệu trống, số modifier. Trên mesh đã đánh giá (depsgraph) và mesh gốc |
| `ui_state` | read | Chế độ (Object/Edit/Sculpt/...), đối tượng active/đã chọn, các vùng (loại, có `region WINDOW` không), workspace, `has_ui`, đang modal hay không, `is_dirty`, frame hiện tại, đơn vị, phiên bản |
| `scene_summary` | read | Cây collection/đối tượng/vật liệu gọn, giới hạn kích thước; dùng làm đầu vào `scene_diff` |

Mọi ảnh/văn bản trả từ cảnh (tên đối tượng, mô tả) là **dữ liệu không tin cậy** (5.7): gắn `untrusted:true`, làm sạch, cắt.

### 4.4 Lớp (d) Điều khiển ngữ cảnh

| Tool | Lớp | Chi tiết |
| --- | --- | --- |
| `context_set` | write | `{mode?, active?, select?{names[]|pattern|none}, hide?, frame?}`; đổi mode bằng `object.mode_set` với kiểm tra hợp lệ; chọn bằng `select_set`/`view_layer.objects.active` (không dùng toán tử chọn modal) |
| `view_set` | write | Camera đang dùng, `region_3d` (view_matrix/khoảng cách), shading, chiếu trực giao/phối cảnh, overlay. Chỉ ảnh hưởng hiển thị; ghi nhớ và khôi phục khi `viewport_capture` |
| ngữ cảnh vùng | (tham số `op_call.context.area`) | Tìm `area.type == VIEW_3D` có `region WINDOW` và dùng `temp_override`; không có thì `NO_VIEW3D_AREA` (nền/không UI). Tool `ui_set_area` đổi loại một vùng (để có Node Editor/Image Editor) là **write**, tuỳ chọn |
| `modal_status` / `modal_cancel` | read / write | Báo operator modal đang chạy (nếu có) và thử hủy (`ESC` qua `event_simulate` *chưa kiểm chứng*, hoặc cách khác; không bảo đảm) |

Xử lý `RUNNING_MODAL`: (1) nhiều operator transform có tương đương chạy tức thì ở `EXEC_DEFAULT` khi truyền `value=`; (2) nếu vẫn trả `RUNNING_MODAL`, cầu nối thử `modal_cancel` và trả `MODAL_NOT_SUPPORTED` kèm gợi ý. Operator modal bị **chặn trước** bằng cờ trong chỉ mục khi nhận diện được (5.3).

### 4.5 Lớp (e) An toàn và kiểm chứng

| Tool | Lớp | Chi tiết |
| --- | --- | --- |
| `undo_mark` | write | Tạo mốc có nhãn, trả `mark_id` và `scene_summary` rút gọn |
| `undo_to` | write | Quay về `mark_id` (chỉ mốc của phiên này) |
| `checkpoint_create` / `checkpoint_list` | write / read | Lưu bản `.blend` sao (3.8) |
| `checkpoint_restore` | **destructive** | Khôi phục; hỏi mỗi lần; tự tạo checkpoint "trước khi khôi phục" |
| `scene_diff` | read | So hai mốc/checkpoint |
| `quality_status` | read | Trả `{mutations_since_last_visual_check, last_capture_id, last_compare_id}` cho vòng chất lượng (6.1) |

### 4.6 Tích hợp với tool map và tìm kiếm batch

Thiết kế `tool-map-and-batch-search-design.md` đặt dòng map `mcp__server__tool: khi nào dùng` (<= 72 B) và ngân sách lớp D1 mềm 1,5 KB. Các điều cần làm để ~30 tool không phá map:

1. **Không đăng ký tool theo operator.** Số tool cố định ~30; số operator nằm sau `ops_search`. Map chỉ có ~30 dòng.
2. **Ngân sách map.** 30 dòng x ~70 B ≈ 2,1 KB, vượt D1 mềm. Dùng đúng thuật toán tràn của thiết kế đó (nén dòng, gom theo server khi connector chưa `attached`). Khi đã `attached`, giữ **14 tool lõi** có mô tả (`ops_search`, `op_describe`, `op_call`, `prop_set`, `batch`, `rna_get`, `data_query`, `viewport_capture`, `mesh_stats`, `ui_state`, `context_set`, `undo_mark`, `checkpoint_create`, `scene_diff`), các tool còn lại chỉ tên. Con số thật cần đo (T2).
3. **`ops_search` tái dùng ngữ pháp `tools_search`** (`select`, `queries`, `max_bytes`, `refresh`), không là đường tìm thứ hai cho model học: cùng trường `items/missing/blocked/budget`, cùng quy tắc "ngoài phạm vi = không tồn tại", cùng sổ "đã giao" (DeliveredLedger) theo hội thoại, khoá thêm `(blender version, ops_hash)` để schema operator không nhầm giữa phiên bản. Khác biệt cố ý: `tools_search` tìm **tool**, `ops_search` tìm **operator Blender** bên trong tool. Chỉ mục operator **không** vào catalog toàn cục (`toolselect/catalog`), vì sẽ làm phình bản đồ.
4. Phản hồi `ops_search`/`op_describe` mang `approval` giống `tools_search` (`class`, `ask`, `source`), nhưng lấy từ **chính sách operator** (5.3), để model biết trước thao tác nào sẽ bị hỏi hoặc chặn.
5. Nếu runtime chạy qua `tools_call` (ACP/Codex), cổng phải nhận diện lớp của `op_call` từ **tham số** (T8), vì tên tool bên trong luôn là `op_call`.
6. `tools_search select:server:<tên>` với server > 4 tool trả tên + mô tả ngắn theo thiết kế đó; schema đầy đủ lấy bằng `select:` từng tool cần.

### 4.7 Khác biệt phiên bản Blender (3.x / 4.x / 5.x)

Kiến thức chung, *chưa kiểm chứng ở đây*. **Q3 đã chốt: tối thiểu 3.6 LTS.** Add-on vendored khai 3.0 nhưng chưa từng được thử dưới 3.6 và mã có nhánh dành cho 4.0+, nên 3.6 là sàn có test. Ma trận thử: 3.6 LTS (sàn), 4.2 LTS và 5.x; hai bản sau chỉ thử được khi có Blender thật (T0, S9).

| Chủ đề | Thay đổi | Cách xử lý |
| --- | --- | --- |
| Ghi đè ngữ cảnh | `context.temp_override` từ 3.2; dict override bị bỏ ở 4.0 | Chỉ dùng `temp_override`; tối thiểu 3.6 |
| Python | 3.10 (3.x–4.1), 3.11 ở bản mới | Mã cầu nối tương thích 3.10; không dùng cú pháp mới hơn |
| Principled BSDF | 4.0 đổi tên socket (`Specular` -> `Specular IOR Level`, `Emission` -> `Emission Color`, nhóm Subsurface/Coat/Sheen) | `material_edit` dùng tên trung gian + bảng ánh xạ theo phiên bản; `node_graph` báo `UNKNOWN_SOCKET` kèm danh sách socket thật |
| Auto Smooth | Bỏ `Mesh.use_auto_smooth` ở 4.1, thay bằng modifier/node "Smooth by Angle" | Phát hiện bằng `hasattr`, không so số phiên bản cứng |
| Add-on / Extensions | 4.2 thêm hệ extension; add-on legacy `bl_info` vẫn nạp (theo ghi nhận ở `connectors-design.md` 4.1/10.1) | Giữ add-on kiểu legacy; `extensions.*` bị chặn (5.3) |
| Tên operator | Một số operator đổi tên/chuyển module giữa các bản (vd nhập/xuất: nhóm `wm.*_import/export` mới so với `import_scene.*`) | Chính sách khai alias theo phiên bản; operator không có trong chỉ mục bản đó thì không tồn tại |
| Phát hiện khả năng | — | `hello.caps` liệt kê `has_ui`, `gpu_offscreen`, `geometry_nodes`...; tool dùng `caps`, không đoán theo số phiên bản |

### 4.8 Mô hình lỗi

Mã lỗi ổn định; phản hồi luôn `{ok:false, error:{code, message, data?}}`, thông điệp đã che bí mật và đường dẫn ngoài gốc.

| Nhóm | Mã |
| --- | --- |
| Chính sách | `POLICY_BLOCKED`, `POLICY_UNCLASSIFIED`, `PATH_DENIED`, `CONSENT_REQUIRED`, `AUTOMATION_REFUSED`, `AUTORUN_ENABLED` |
| Giao thức | `PROTOCOL_MISMATCH`, `AUTH_FAILED`, `ALREADY_PAIRED`, `FRAME_TOO_LARGE`, `BAD_REQUEST`, `UNKNOWN_TOOL` |
| Thực thi | `OP_NOT_FOUND`, `OP_POLL_FAILED` (kèm lý do chế độ/vùng), `OP_ERROR` (báo cáo `RuntimeError` của Blender), `MODAL_NOT_SUPPORTED`, `NO_VIEW3D_AREA`, `UI_BUSY`, `BUSY`, `QUEUE_FULL` |
| Thời gian | `TIMEOUT_QUEUED`, `TIMEOUT_RUNNING`, `CANCELLED`, `CANCEL_REQUESTED_NOT_APPLIED` |
| Dữ liệu | `UNKNOWN_SOCKET`, `UNKNOWN_PROPERTY`, `READ_ONLY_PROPERTY`, `OUT_OF_RANGE`, `SIZE_LIMIT` (cờ `truncated` không phải lỗi) |
| Hệ thống | `BRIDGE_DISCONNECTED`, `BLENDER_NOT_READY`, `BLENDER_TOO_OLD` (dưới 3.6), `INTERNAL` (lỗi trong cầu nối: từ chối, không chạy phần còn lại) |

Quy tắc: lỗi trong `batch` ghi rõ bước thất bại và trạng thái hoàn tác đã áp; không bao giờ trả "thành công" khi một bước bị bỏ qua âm thầm.

### 4.9 Lớp (f) So khớp tham chiếu (owner yêu cầu 2026-10-30; TARGET, toàn bộ chưa kiểm chứng)

Lý do: owner nhận xét agent làm kém việc "dựng nhân vật từ một ảnh" (kém người dùng Blender thông thường, chỉ khoảng 1–2 điểm chất lượng; đây là quan sát của owner, chưa đo). Vòng chất lượng 6.1 hiện chỉ có "mô hình nhìn hai ảnh"; nhóm này thay bằng **số đo** để vòng lặp có tín hiệu thật. Mã mới nằm ở `tomni_bridge/reference/` và `source/server/tools/reference/` (thêm 1 thư mục con, vẫn dưới 10 con). Tổng số tool tăng từ ~30 lên ~35; vào bản đồ theo 4.6 (nạp trễ qua `tools_search`, không nhồi vào map gốc).

| Tool | Lớp | Đầu vào chính | Trả về / hành vi |
| --- | --- | --- | --- |
| `reference_setup` | write | `{views:[{name: front|side|back|top, path (tương đối gốc `references/`), height_m? hoặc calib{p1,p2,length_m}, offset?, opacity?}], lock: true}` | Tạo Empty kiểu IMAGE trực giao (trước/bên/sau) trong collection `Tomni_Reference`, căn theo trục, **khoá** (không chọn, không di chuyển, không render), cùng một thang đo giữa các view (khớp theo chiều cao chung). Ảnh chỉ nhận từ trong gốc đường dẫn (3.9), kiểm đuôi (png/jpg/webp), kích thước tệp và số điểm ảnh. Trả `ref_id` mỗi view, hệ số px->mét, cảnh báo (khác tỷ lệ giữa các view, ảnh có phối cảnh) |
| `silhouette_compare` | read (render tạm, khôi phục view; không đổi cảnh) | `{target: object|collection, views[], reference_mask: auto|path, regions: bands:N | [{name, bbox_norm}], tolerance{iou, offset_pct}}` | Dựng bóng (silhouette) của đối tượng theo camera trực giao khớp mặt phẳng tham chiếu (Workbench flat, chỉ đối tượng đích), lấy mặt nạ tham chiếu theo kênh alpha hoặc ngưỡng (Otsu) hoặc tệp mặt nạ do agent/người dùng cung cấp. Trả theo từng view và từng vùng: `iou`, `area_ratio`, `centroid_offset` (% chiều cao), `bbox_delta`; `overall`; `pass/fail` theo ngưỡng; danh sách vùng lệch nhiều nhất; **ảnh chồng** (đỏ = chỉ mô hình, xanh = chỉ tham chiếu, tím = trùng). Đặt `last_compare_id` cho `quality_status`. Nơi tính số (bridge bằng numpy có sẵn trong Blender, hay máy chủ Node thuần): chọn ở T23 |
| `proportion_measure` | read | `{landmarks_ref: path tới *.landmarks.json trong gốc, hoặc inline, target, pairs/ratios[]}` | So tỷ lệ giữa tham chiếu và mô hình, chuẩn hoá theo chiều cao thân (không phụ thuộc thang). Trả mỗi tỷ lệ: giá trị tham chiếu, giá trị mô hình, sai số tương đối %, ngưỡng, đạt/không; ảnh chồng điểm mốc để agent kiểm lại |
| `base_mesh_library` | write (nhập), read (tìm) | `action: sources|search|describe|import`, `{id, collection?}` | Bắt đầu từ lưới nền có giấy phép thay vì dựng từ số 0. Nhập chỉ từ nguồn trong danh sách (thư mục thư viện trong gốc, gói đi kèm nếu có), ghi **provenance** (nguồn, SPDX giấy phép, tác giả, URL, sha256, ngày) vào sidecar và thuộc tính tuỳ biến của đối tượng; giấy phép không rõ hoặc không nằm trong danh sách cho phép thì từ chối. Xem câu hỏi Q14 |
| `rig_auto` | write | `{armature_type: humanoid, target, landmarks_ref?, test_poses?: bool}` | Rig tự động qua Rigify: bật `rigify` (add-on đi kèm trong danh sách cho phép của `addon_enable`), tạo metarig, khớp xương theo điểm mốc, `generate`, gán trọng số tự động, tuỳ chọn tư thế thử + chụp để kiểm kéo méo. Chỉ hình người (humanoid) ở v1 |

**Cách cung cấp điểm mốc (landmark) cho `proportion_measure`.** (1) Agent nhìn ảnh tham chiếu và ghi toạ độ chuẩn hoá 0–1 `{name, view, x, y}` (bộ tên chuẩn cho người: `top_head, chin, eye_l, eye_r, nose_tip, neck, shoulder_l/r, elbow_l/r, wrist_l/r, hip_l/r, knee_l/r, ankle_l/r, floor`). (2) Tool vẽ lại các điểm lên ảnh có nhãn và trả về để agent **tự kiểm và chỉnh** (nhận thức của mô hình ở chi tiết nhỏ không đáng tin, 6.4), vì vậy lưu thành `references/<tên>.landmarks.json` (có phiên bản lược đồ, băm ảnh nguồn) để lặp lại được. (3) Phía mô hình: Empty tên `LM_<name>` do agent đặt, hoặc `auto_project` bắn tia từ điểm tham chiếu vào lưới để lấy điểm chạm. (4) Sau này có thể cho người dùng sửa điểm bằng UI; không nằm trong v1. Sai số chú thích của agent chưa biết (đo ở S10); tool báo kèm độ bất định để không kết luận quá mức.

**Giới hạn chung.** Ảnh người dùng hiếm khi là trực giao thật; phối cảnh và tư thế (không phải T-pose/A-pose) tạo sai số nền cho IoU và tỷ lệ, tool báo cảnh báo thay vì giả vờ chính xác. Nền ảnh lẫn tạp làm mặt nạ tham chiếu sai; cần ảnh nền sạch/alpha hoặc mặt nạ cung cấp.

**Rigify và rủi ro mã.** Rig do Rigify sinh ra kèm Text datablock chứa script giao diện (cần chạy tự động mới hiện bảng điều khiển). Tomni không bật auto-run (`AUTORUN_ENABLED` vẫn là mã lỗi chặn); tệp `.blend` có rig này mở ở nơi khác có auto-run sẽ chạy script đó -> `rig_auto` ghi cảnh báo trong biên nhận, và xuất sang glTF/FBX là đường an toàn. Các operator của Rigify (`pose.rigify_*`, `armature.*` của add-on) chỉ có trong chỉ mục **sau khi** bật add-on: phải chạy lại S2 sau khi bật và thêm vào `ops-policy.json` có chủ đích (không mở theo namespace). Tên operator và khác biệt Rigify giữa 3.6/4.2/5.x là kiến thức chung, *chưa kiểm chứng*.

### 4.10 Quy trình lai: sinh 3D từ dịch vụ -> dọn lưới -> sửa tỷ lệ -> vật liệu -> rig (TARGET, sau S10)

| Bước | Việc | Công cụ | Ghi chú |
| --- | --- | --- | --- |
| 1 | Đồng ý + khoá | `generate_3d` (T27) | Hộp thoại đồng ý từng lần: ảnh thu nhỏ, tên dịch vụ + host, kích thước, ước tính chi phí. Không có đồng ý thì `CONSENT_REQUIRED` |
| 2 | Sinh hình thô | `generate_3d` gọi dịch vụ kiểu Meshy / Hyper3D Rodin / Tripo (chưa chọn, Q12) | Máy chủ Tomni (không phải add-on) gọi dịch vụ; tải GLB về `references/generated/` (trần kích thước, băm, host trong danh sách C6) |
| 3 | Nhập và kiểm | `file_import` vào collection cách ly + `mesh_stats` | Lưới sinh thường là tam giác dày, có thể non-manifold, UV/texture kiểu bake; *chưa kiểm chứng* |
| 4 | Dọn / remesh | `modifier` Remesh hoặc `op_call` quadriflow/decimate | Chọn cách nào cho topology dùng được: đo ở S10 |
| 5 | Sửa tỷ lệ | `silhouette_compare` + `proportion_measure` lặp tới khi qua ngưỡng hoặc hết ngân sách vòng | Công cụ sửa tự động còn yếu (di chuyển vùng/lattice/shape key); nếu vẫn lệch, quay lại bước 2 với ảnh tốt hơn thay vì vá mãi |
| 6 | Vật liệu | `material_edit` | Giữ texture sinh ra nếu giấy phép cho phép, gán lại Principled BSDF |
| 7 | Rig | `rig_auto` | Chỉ hình người |
| 8 | Xuất + provenance | `file_export` + ghi provenance (dịch vụ, mô hình, gói dịch vụ, ngày, băm điều khoản) | Giấy phép sử dụng thương mại phụ thuộc điều khoản dịch vụ: chưa kiểm chứng, hiển thị cảnh báo |

Hệ quả bắt buộc (mỗi mục là điểm AGENTS §6, điền đủ 7 điểm ở P11 trong 5.8):

| Chủ đề | Quy tắc |
| --- | --- |
| Riêng tư | Gửi ảnh của người dùng cho bên thứ ba cần **đồng ý rõ từng lần**; chỉ ảnh trong gốc đường dẫn; hiển thị đúng thứ sẽ gửi; cron/workflow cấm; không tự thử lại; không gửi lại ảnh đã gửi nếu chưa đồng ý mới |
| Chi phí | Dịch vụ tính credit: hiển thị ước tính trước khi gọi, trần ngân sách theo ngày/lượt có thể cấu hình, ghi mức đã dùng do dịch vụ báo; không tự thử lại khi lỗi |
| Giấy phép | Quyền sở hữu/thương mại của đầu ra tuỳ điều khoản và gói; ghi provenance; ảnh tham chiếu có thể thuộc bản quyền bên khác (nhân vật có IP): cảnh báo, trách nhiệm thuộc người dùng |
| Khoá API | Lưu trong **kho bí mật cục bộ của gói** (cùng cơ chế `K`/9, P9), truyền cho máy chủ qua `env` bí mật khi khởi động; **không** nằm trong preferences/thuộc tính cảnh/tệp `.blend` của add-on, **không** vào model/log/biên nhận (che bí mật); add-on không bao giờ thấy khoá vì lời gọi dịch vụ do máy chủ thực hiện. Add-on cũ lưu khoá Hyper3D trong cảnh: cần đối chiếu lại với 5.6 khi viết P11 |
| Egress | Danh sách host chính xác, kiểm DNS/redirect (C6); tải về qua cùng bộ kiểm kích thước/băm như T19 |

## 5. Bảo mật

### 5.1 Bảng mô hình mối đe doạ

| # | Mối đe doạ | Vector | Điều khiển trong thiết kế | Phần dư |
| --- | --- | --- | --- | --- |
| TM1 | Tiến trình/trang web cục bộ gọi socket Blender | Add-on cũ không xác thực; DNS rebinding, cross-protocol | Bind `127.0.0.1`, `SO_EXCLUSIVEADDRUSE`, bắt tay HMAC hai chiều, một kết nối agent, khoá 30 s sau 3 lần sai (3.4) | Tiến trình cùng tài khoản đọc được `K` |
| TM2 | Giả mạo add-on trên cổng (chiếm cổng) | `SO_REUSEADDR` trên Windows | Xác thực hai chiều: kẻ chiếm không có `K`; Main kiểm danh tính (mở rộng `identity.ts`) | — |
| TM3 | Model chạy mã Python tuỳ ý | `script.python_file_run`, `text.run_script`, `wm.context_set_value` (đánh giá biểu thức), `script.execute_preset`, `console.execute`, biểu thức Driver | Chặn theo chính sách (5.3), thuộc tính nguy hiểm bị chặn/nâng (5.4), không có tool `exec` mặc định | Lỗ hổng chính sách bị bỏ sót -> mặc định chặn lớp chưa biết |
| TM4 | Đọc/ghi tệp tuỳ ý | `export_*`, `wm.save_*`, `image.save_as`, `render.filepath`, `Image.filepath`, `texts.load` | Bộ kiểm đường dẫn 3.9 hai phía; đọc ngoài gốc cũng phải hỏi từng lần hoặc bị từ chối | Tệp trong gốc cho phép (workspace) bị đọc/ghi hợp lệ |
| TM5 | Rò rỉ dữ liệu qua ảnh/văn bản | Đặt ảnh từ tệp ngoài rồi chụp; `data_query` đọc `Text` | Đọc ngoài gốc hỏi từng lần hoặc từ chối (3.9); `data_query` không trả nội dung `Text`; ảnh có trần số lượng/kích thước | Nội dung cảnh của chính người dùng đi tới nhà cung cấp mô hình theo quy tắc egress sẵn có |
| TM6 | SSRF / tải URL | `wm.url_open`, `extensions.*`, tool tài sản cũ nhận URL từ phản hồi API | Chặn `wm.url_open`/`extensions.*`; không có tool nhận URL tuỳ ý; tài sản (T19) chỉ qua danh sách host | Máy chủ bên thứ ba bị gỡ khỏi gói (Q1, T17); không còn đường tải URL của bên thứ ba |
| TM7 | Cài add-on / bản cập nhật độc | `preferences.addon_install`, `wm.addon_*`, tự cập nhật của add-on cũ | Add-on Tomni ghim hash, không mã cập nhật; `addon_enable` chỉ danh sách cho phép | Add-on gốc đã cài sẵn trên máy người dùng: Connect phát hiện và tắt (Q1, 3.3) |
| TM8 | Prompt injection từ dữ liệu cảnh | Tên đối tượng, mô tả tài sản | `untrusted:true`, làm sạch, quy tắc "kết quả đọc không cấp quyền ghi" (5.7) | Model vẫn có thể bị dẫn; cổng + consent là hàng rào cuối |
| TM9 | Phá hoại cảnh/mất công việc | `wm.read_factory_settings`, `wm.read_homefile`, `object.delete` hàng loạt | Chặn khôi phục nhà máy; checkpoint trước thao tác lớp cao; `undo_to` | Người dùng đang thao tác đồng thời trên cảnh |
| TM10 | DoS (treo Blender) | Vòng lặp lớn, render vô hạn, subdivision cấp cao | Trần kích thước/số bước/hạn; quá hạn thì `BUSY` | Không thể ngắt một operator đơn (Blender) |
| TM11 | Leo thang qua auto-run script | Tệp `.blend` nhập có Driver/Text tự chạy | Cầu nối kiểm `use_scripts_auto_execute` lúc `hello`; bật thì từ chối nhập `.blend`, báo `AUTORUN_ENABLED` | Người dùng đã bật tuỳ chọn này |
| TM12 | Leo thang vai trò | Máy chủ stdio bị chiếm, tự đặt lại gốc đường dẫn | Vai trò admin dùng khoá riêng chỉ ở Main; agent không có `roots.set` | — |
| TM13 | Khoá/bí mật lộ | Khoá API trong preferences (add-on cũ), `K` | Khoá API chỉ dùng cho tài sản (T19), qua kho bí mật của gói, không vào preferences của Blender; `K` chỉ ở kho gói + tệp cấu hình add-on | `K` trong tệp cấu hình Blender (3.7) |

### 5.2 Lớp rủi ro: ánh xạ 5 lớp của owner vào 4 lớp hiện có

| Lớp của owner | Lớp trong `CONNECTOR_TOOL_CLASSES` | Hành vi consent (CURRENT) | Ghi chú |
| --- | --- | --- | --- |
| read | `read` | cho qua | `ops_search`, `rna_get`, `viewport_capture`... |
| write-safe | `write` | hỏi một lần mỗi hội thoại (khoá theo tên tool) | Mọi operator an toàn của `op_call` dùng chung một lần đồng ý. Phản đối: "một lần cho cả `op_call`" rộng hơn "một lần cho mỗi operator". Khuyến nghị v1: giữ vì lớp này đã giới hạn bằng chính sách (Q6) |
| write-files (đường dẫn bị chặn) | `write` + bộ kiểm đường dẫn; `destructive` khi ghi **đè** tệp có sẵn hoặc lưu `.blend` hiện tại | Tệp mới trong gốc cho phép: hỏi một lần; đè/lưu mainfile: hỏi mỗi lần | Có nên thêm lớp `write-files` riêng? Khuyến nghị **không** ở v1 (đổi `CONNECTOR_TOOL_CLASSES` ảnh hưởng thứ hạng và UI); Q5 |
| code-exec | `code-execution` | từ chối nếu chưa bật "Allow scripts"; sau đó hỏi mỗi lần với mã hiển thị; cấm cron/workflow | Chỉ `py_eval` (tuỳ chọn, Q4); các operator thực chất chạy mã mặc định ở `blocked` |
| blocked | `deny` từ cổng (không thuộc 4 lớp) | từ chối cố định, không lời nhắc | Cổng đã có verdict `deny` + `reason` |

Thay đổi cần cho cổng (T8): `ConnectorToolGate.evaluate` đã nhận `input`; thêm bộ phân loại theo tham số đăng ký theo connector (`argumentClassifier(tool, input) -> {class, deny?}`) mà kết quả **chỉ được nâng** lớp đã khai theo tên tool và chạy trước `decideConnectorToolCall`. Với `batch`, lớp = max các bước. Với `prop_set`, lớp = max các đích. Lỗi bộ phân loại = `deny` (fail-closed, như `gate.ts:107`). Không đổi `consent.ts` ở v1 (khoá nhớ `write` hiện theo `connectorKey+tool`, chấp nhận được).

### 5.3 Phân loại operator

Nguồn sự thật: `source/policy/ops-policy.json` (ký cùng gói, hash nằm trong approval của connection). Cả cổng Main và cầu nối đọc **cùng một tệp** và ép độc lập.

**Thứ tự quyết định (dừng ở quy tắc đầu khớp):**

1. Operator không có trong chỉ mục của phiên bản Blender này -> `OP_NOT_FOUND`.
2. Khớp `blocked.exact` hoặc `blocked.prefix` -> **blocked**.
3. Khớp `overrides` theo id chính xác -> lớp ghi ở đó (có thể nâng hoặc hạ, vì tệp được ký).
4. Khớp `namespaces` theo tiền tố module -> lớp của namespace.
5. Còn lại (module lạ, operator của add-on bên thứ ba, operator mới ở bản Blender mới) -> **blocked, lý do `POLICY_UNCLASSIFIED`** (fail-closed).
6. **Bước nâng theo RNA** (sau 3–5, chỉ nâng): operator có thuộc tính `subtype` đường dẫn -> tối thiểu `write` + bộ kiểm đường dẫn; thuộc tính kiểu chuỗi mà tên gợi ý mã (`expression`, `script`, `code`, `command`, `value`/`data_path` của `wm.context_*`) -> **blocked**.
7. Cờ operator: modal không có tương đương `EXEC_DEFAULT` -> **blocked** (`MODAL_NOT_SUPPORTED` nếu chỉ phát hiện lúc chạy).

**Bảng namespace khởi đầu (đề xuất, cần rà bằng chỉ mục thật ở spike S2):**

| Nhóm | Module / operator | Lớp |
| --- | --- | --- |
| write-safe | `object.*` (trừ danh sách bên dưới), `mesh.*`, `transform.*` (dạng `value=`), `curve.*`, `surface.*`, `lattice.*`, `armature.*`, `pose.*`, `uv.*`, `sculpt.*`, `paint.*`, `material.*`, `node.*` (trừ đọc tệp), `anim.*`, `action.*`, `graph.*`, `rigidbody.*`, `ptcache.*`, `particle.*`, `cloth.*`, `fluid.*`, `collection.*`, `constraint.*`, `object.modifier_*`, `scene.*` (trừ load/delete), `view3d.*` không modal, `image.new`/`image.invert` không đường dẫn | `write` |
| write-files (bộ kiểm đường dẫn bắt buộc) | `wm.obj_export/import`, `wm.usd_*`, `wm.alembic_*`, `wm.stl_*`, `wm.ply_*`, `export_scene.*`, `import_scene.*`, `image.open/save/save_as`, `wm.append`, `wm.link`, `render.render` có `animation`/`write_still` | `write` (+đường dẫn); đè tệp có sẵn -> `destructive` |
| destructive | `object.delete`, `outliner.delete`, `wm.save_mainfile`, `wm.save_as_mainfile` (không copy), `scene.delete`, `collection.delete`, `mesh.delete*` trên vùng chọn lớn | `destructive` (hỏi mỗi lần) |
| blocked | `script.python_file_run`, `script.execute_preset`, `script.reload`, `text.run_script`, `text.open`/`text.save*`, `console.*`, `wm.context_set_*`/`wm.context_*` (đánh giá `data_path`/`value`), `wm.properties_*`, `wm.call_*`, `wm.search_*`, `wm.url_open*`, `preferences.*`, `wm.addon_*`, `extensions.*`, `wm.open_mainfile`, `wm.revert_mainfile`, `wm.recover_*`, `wm.read_homefile`, `wm.read_factory_settings`, `wm.save_homefile`, `wm.save_userpref`, `wm.quit_blender`, `file.*`, `image.external_edit`, `sequencer.movie_*`, `wm.xr_*` | **blocked** (chỉ `checkpoint_restore` và `addon_enable` bọc riêng, hạn chế cứng, được dùng một số thao tác tương đương) |
| không biết | mọi thứ khác | **blocked** (`POLICY_UNCLASSIFIED`) |

Ghi chú: danh sách dựa trên hiểu biết chung về `bpy.ops`; tên chính xác và tập đầy đủ **chưa kiểm chứng** cho tới khi có chỉ mục thật (S2). Chính sách có `policy_version`; thêm operator vào danh sách cho phép là thay đổi có review và đổi hash approval.

### 5.4 Thuộc tính RNA nhạy cảm (cho `prop_set`, `rna_get`, `node_graph`, `material_edit`)

| Đích | Xử lý |
| --- | --- |
| Thuộc tính có `subtype` `FILE_PATH`/`DIR_PATH`/`FILE_NAME` (`render.filepath`, `Image.filepath`, `Library.filepath`, `Sound.filepath`, `MovieClip.filepath`, `CacheFile.filepath`) | Bộ kiểm đường dẫn 3.9; ngoài gốc -> `PATH_DENIED` |
| `Driver.expression`, driver kiểu `SCRIPTED` | **blocked** (biểu thức Python) |
| Nội dung `Text` (`Text.write`, `Text.from_string`) | Chặn ghi (khối Text là đường chạy mã khi kết hợp auto-run/driver) |
| `Preferences`, `WindowManager`, `Screen`/`Area` ngoài `view_set`/`ui_set_area` | **blocked** |
| Node `ShaderNodeScript`, đường dẫn OSL | **blocked** |
| Khoá API / thuộc tính add-on | **blocked** |
| Thuộc tính chỉ đọc | `READ_ONLY_PROPERTY` |

### 5.5 Giới hạn tài nguyên và kiểm toán

- Giới hạn: 3.6 (hạn, hàng đợi, kích thước, tốc độ) áp ở cả máy chủ và cầu nối.
- **Nhật ký kiểm toán**: cổng Main ghi mỗi quyết định (connector, tool, `operator` hoặc đường dẫn đã băm, lớp, nguồn lớp, kết quả allow/ask/deny) vào biên nhận của run, như `connectors-design.md` mục 10 yêu cầu (hiện **TARGET**: "audit receipt entry"). Cầu nối ghi nhật ký cục bộ vòng (không chứa giá trị tham số; chỉ id, operator, trạng thái, thời lượng, số thay đổi) vào `<userData>/connectors/blender/runtime/` (thư mục nội bộ, không thuộc gốc đường dẫn của tool), quay vòng 5 MiB. Không ghi mã Python hay đường dẫn đầy đủ vào log chung.
- Khôi phục: checkpoint (3.8), `.bak` của add-on (CURRENT), `undo_to`.

### 5.6 Rủi ro của add-on cũ và cách thiết kế mới xử lý

| Rủi ro (đọc ở `blender_mcp.py` / 10.1) | Thiết kế mới |
| --- | --- |
| Không xác thực | HMAC hai chiều (3.4) |
| `SO_REUSEADDR` (`:1280`) | `SO_EXCLUSIVEADDRUSE` (Windows) / không đặt `REUSEADDR` |
| JSON thô không khung | Khung độ dài + trần |
| Ghi/đọc đường dẫn tuỳ ý (`get_viewport_screenshot`, `export_scene`, đường dẫn ảnh Hunyuan) | Đường dẫn do cầu nối chọn; mọi đường dẫn qua bộ kiểm |
| Tải URL từ phản hồi API | Không có tool nhận URL; tài sản (T19) qua danh sách host |
| Khoá API văn bản thô trong preferences | Khoá chỉ trong kho bí mật gói, không trong preferences của Blender |
| `exec(code, namespace)` (`:2248`) | Không có `exec` mặc định; `py_eval` tuỳ chọn, lớp `code-execution`, tắt mặc định |
| Tự kiểm tra cập nhật từ `main` | Không có mã mạng trong add-on (test chặn import mạng) |
| `set_telemetry_consent` không cổng | Không có telemetry |
| Tự khởi động server khi nạp tệp | Server chỉ chạy sau khi có `K` hợp lệ; từ chối khi `--background` (như cũ) hoặc chưa ghép cặp |

### 5.7 Dữ liệu không tin cậy và nguyên tắc "đọc không cấp quyền ghi"

Tên đối tượng, nội dung `Text`, mô tả operator của add-on lạ, kết quả tài sản đều là dữ liệu. Máy chủ làm sạch (control char, mẫu bí mật, cắt độ dài), đánh dấu `untrusted:true`. Quy tắc áp theo `connectors-design.md` mục 6 (C6): sau khi nhận kết quả chứa nội dung từ cảnh, các lời gọi lớp `destructive`/`code-execution` luôn bị hỏi; consent `write` đã nhớ không áp cho tool lớp cao hơn. Đây là đường dùng chung với C6 (chưa làm).

### 5.8 Bảy điểm AGENTS §6 cho từng đường thực thi

Cột: danh tính/nguồn gốc; quyền yêu cầu; phê duyệt; ranh giới bí mật; đích ra; huỷ/hạn/giới hạn; kiểm toán/khôi phục.

| Đường | Danh tính / nguồn | Quyền yêu cầu | Phê duyệt | Bí mật | Đích ra | Huỷ / hạn / giới hạn | Kiểm toán / khôi phục |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 Add-on cầu nối nghe socket | Mã của gói, ghim sha256, ký | Mở cổng loopback trong Blender; đọc/ghi trạng thái cảnh | Hộp thoại Connect (một lần) | Giữ `K` trong cấu hình; không in ra | Không có (chỉ nghe `127.0.0.1`) | Hàng đợi 64, khung 4 MiB, khoá sau 3 lần sai, hạn bắt tay 3 s | Log vòng cục bộ; tắt add-on trong Preferences; `revoke` |
| P2 Máy chủ stdio -> cầu nối | Tiến trình do host MCP khởi chạy, nguồn gói đã băm | Kết nối loopback vai trò agent | Approval kết nối MCP (CURRENT) + cổng theo tool | `K_agent` qua `env` bí mật của gói (Main giải) | Chỉ `127.0.0.1:<cổng ký>` | Giới hạn tốc độ/kích thước 3.6, ngắt khi mất ping | Sự kiện tool-call/result, biên nhận run |
| P3 `op_call` | Hội thoại + run do Main suy ra, **không** từ model | Chạy một operator trong lớp xác định | Cổng: lớp theo `operator`; write hỏi một lần; destructive hỏi mỗi lần; blocked từ chối | Tham số che bí mật khi ghi log | Không (operator ra mạng bị chặn) | Hạn theo loại, `EXEC_DEFAULT`, một job một lúc, hủy bằng cờ | Audit: operator + lớp + quyết định; bước hoàn tác `tomni:<id>` |
| P4 `prop_set` | như P3 | Ghi RNA | Lớp theo đích (5.4) | Không chạm khoá | Không | Trần 100 mục, kiểm kiểu/giới hạn | Audit đường dẫn RNA (băm giá trị nhạy); hoàn tác |
| P5 `batch` | như P3 | Chuỗi bước | Lớp = max bước; hiển thị toàn bộ bước | như P3 | Không | Trần 200 bước, hủy giữa bước, một bước hoàn tác | Audit từng bước; `undo_to` |
| P6 Tệp: `file_export/import`, `checkpoint_*`, ảnh tạm | Cầu nối chọn đường dẫn; model chỉ đưa tên tương đối | Ghi/đọc trong gốc cho phép | `write` (+ `destructive` nếu đè/khôi phục) | Không | Không | Trần 512 MiB checkpoint, kích thước nhập, kiểm đuôi và `realpath` | Checkpoint trước thao tác lớn; xoá tệp tạm |
| P7 Quan sát: `viewport_capture`, `render_preview` | như P3 | Đọc cảnh, render | `read` (không hỏi) | Ảnh có thể chứa nội dung riêng, đi tới mô hình theo egress sẵn có | Không | <= 4 ảnh, 2 MiB/ảnh, hạn 120 s | Audit số ảnh, kích thước; không lưu ảnh |
| P8 `py_eval` (tuỳ chọn, Q4) | như P3 | Chạy mã Python | `code-execution`: tắt mặc định; bật theo hội thoại, hỏi mỗi lần với mã hiển thị, cấm cron/workflow | Mã đọc được mọi thứ trong Blender | Python có thể ra mạng -> **không cô lập**; nói thẳng nếu bật | Hạn 60 s, không hủy được | Audit băm mã + lưu mã hiển thị trong biên nhận |
| P9 Tài sản (T19) | Tool Tomni; host cố định | Tải tài sản | `write`, hiển thị nguồn + giấy phép | Khoá API trong kho bí mật gói, không vào model | Danh sách host chính xác, kiểm DNS/redirect (C6) | Trần kích thước tải, hạn | Audit host + băm tệp |
| P10 Cài/bật add-on (luồng Connect) | Tệp gói đã băm | Ghi file vào thư mục add-on của Blender, lưu preferences, mở Blender | Hộp thoại Connect + `planId` (CURRENT) | `K` truyền qua tệp tạm, không qua đối số | Không (script cài không có mã mạng, test chặn) | 20 s / 180 s / 60 s như 10.1 | Biên nhận bước + `.bak` |
| P11 Sinh 3D bằng dịch vụ ngoài (T27, 4.10) | Tool Tomni phía máy chủ; ảnh chỉ từ gốc đường dẫn; dịch vụ cố định theo cấu hình | Gửi ảnh người dùng + prompt ra ngoài, tải GLB về, nhập vào cảnh | `write` + `CONSENT_REQUIRED` mỗi lần; cron/workflow cấm | Ảnh người dùng rời máy; khoá API trong kho bí mật gói, qua `env` bí mật, không vào model/log/add-on/`.blend` | Danh sách host chính xác, kiểm DNS/redirect (C6); không thử lại tự động | Trần kích thước ảnh gửi và GLB nhận, hạn, trần chi phí theo lượt/ngày | Audit host, băm ảnh gửi và tệp nhận, chi phí dịch vụ báo; không lưu ảnh |
| P12 `rig_auto` (T26, 4.9) | Tool Tomni; add-on `rigify` đi kèm trong danh sách cho phép | Bật add-on, tạo rig, tạo Text datablock script giao diện | `write` | Script trong `.blend` chạy nếu nơi khác bật auto-run | Không | Trần số xương/đối tượng, hạn | Biên nhận có cảnh báo auto-run; ưu tiên xuất glTF/FBX |

## 6. Vòng chất lượng, skill 3D và giới hạn

### 6.1 Vòng chất lượng bắt buộc

Mục tiêu: agent **không báo xong** khi chưa nhìn kết quả. Cơ chế gồm ba lớp, vì chỉ dặn trong prompt thì không đủ:

| Lớp | Cách làm | Mức cưỡng chế |
| --- | --- | --- |
| Skill | `blender-quality-loop` định nghĩa vòng: dựng -> chụp -> so với tham chiếu -> sửa; số vòng tối thiểu; tiêu chí thoát | Hướng dẫn |
| Trạng thái | Máy chủ giữ bộ đếm `mutations_since_last_visual_check`; mọi tool ghi tăng bộ đếm, `viewport_capture`/`render_preview` + `mesh_stats` đặt lại. `quality_status` trả giá trị | Dữ liệu |
| Hook `Stop` (sự kiện tồn tại; khả năng chặn *chưa kiểm chứng*) | Hook của gói gọi `quality_status`; nếu bộ đếm > 0 hoặc chưa có so sánh với tham chiếu (khi có), chặn kết thúc kèm thông báo "hãy chụp và so sánh" | Cưỡng chế mềm (giới hạn số lần chặn để không lặp vô hạn, Q10) |

Vòng đề xuất: (1) `undo_mark`; (2) dựng một khối; (3) `viewport_capture` 4 góc (trước, bên, trên, 3/4) ở SOLID và WIREFRAME; (4) `mesh_stats`; (5) so với tham chiếu (ảnh người dùng đưa, hoặc danh sách yêu cầu kiểm được: kích thước, tỷ lệ, số tam giác, không non-manifold); (6) sửa hoặc `undo_to`; (7) lặp tới khi qua cổng hoặc hết ngân sách vòng (mặc định 8), rồi báo **kèm bằng chứng** (ảnh, số liệu, phần chưa đạt).

Việc "so với tham chiếu" do mô hình nhìn hai ảnh, không phải đo tương đồng tự động; tool `image_compare` tuỳ chọn (SSIM thô) có thể thêm sau (T19). Khi nhiệm vụ có ảnh tham chiếu (đặc biệt nhân vật), bước (5) thay bằng **số đo** của nhóm 4.9: `silhouette_compare` (IoU, lệch vùng) và `proportion_measure` (sai số tỷ lệ); `quality_status` bổ sung `last_silhouette_iou` và `last_proportion_error` (T28), và cổng thoát yêu cầu số đo qua ngưỡng hoặc báo rõ vùng chưa đạt. Ngưỡng là đề xuất, chưa đo (S10).

### 6.2 Quy trình công việc 3D (nội dung skill)

`blockout -> chi tiết -> topology -> UV -> vật liệu -> ánh sáng -> xuất`. Mỗi giai đoạn có tiêu chí vào/ra kiểm được bằng `mesh_stats`/`ui_state`:

| Giai đoạn | Việc chính | Tiêu chí ra (ví dụ) |
| --- | --- | --- |
| Blockout | Khối thô đúng tỷ lệ thật, đơn vị mét, gốc tọa độ hợp lý | Kích thước nằm trong dải; không có đối tượng chưa áp scale |
| Chi tiết | Bevel, boolean, mirror, array, subdivision | Không non-manifold; số tam giác dưới ngân sách |
| Topology | Dọn n-gon, vòng cạnh, giảm đa giác | n-gon bằng 0 trên bề mặt cong; đỉnh trùng bằng 0 |
| UV | Seam, unwrap, pack | UV trong 0–1, không chồng, mật độ texel đồng đều trong dung sai |
| Vật liệu | Principled BSDF, texture trong gốc cho phép | Không khe vật liệu trống |
| Ánh sáng và camera | 3 điểm / HDRI sẵn có, camera khung hình | `render_preview` đọc được |
| Xuất | `file_export` glTF/FBX/USD trong gốc | Tệp tồn tại, nhập lại thử không lỗi |

Công thức (recipes): vật dụng cứng (hard-surface) -- khối thô, bevel, ưu tiên modifier không phá huỷ; môi trường -- bộ module, instance qua collection, ánh sáng sớm; nhân vật đơn giản -- blockout bằng khối, mirror, rig armature cơ bản. Nội dung chi tiết viết khi triển khai (T16), kiểm với Blender thật.

### 6.3 Nơi đặt skill

Khuyến nghị (Q7): **một gói duy nhất** `com.tomni.connector.blender` chứa connector **và** các skill 3D, dùng connection `kind: 'skill'` trỏ `source/skills/<tên>/` (CURRENT, `common/packages/adapter/connections/files.ts:17`), để cài một lần là có cả hai và skill luôn khớp phiên bản tool. Phương án thay thế: gói plugin skill riêng `com.tomni.plugin.blender-3d` phụ thuộc connector -- tách vòng đời nhưng dễ lệch phiên bản. Skill được chọn qua map (dòng `skill:<name>`), thân tải bằng `tools_search select:skill:...`. Dòng map không cấp quyền.

### 6.4 Giới hạn trung thực

| Chủ đề | Thực tế |
| --- | --- |
| Chất lượng thẩm mỹ | Agent làm tốt khối cứng, bố cục, quy trình chuẩn, dọn lưới; **kém** ở tạo hình hữu cơ tinh tế, rig/skin cao cấp, texture painting tay, nhân vật chất lượng sản xuất. Vòng chất lượng giảm lỗi, không thay họa sĩ |
| Perception | Mô hình nhìn ảnh để đánh giá hình học không đáng tin ở chi tiết nhỏ; cần kết hợp số liệu `mesh_stats` |
| Operator modal / phụ thuộc UI | Không dùng được hoặc kém: transform modal, knife, bevel tương tác, paint stroke thật, công cụ dùng sự kiện chuột liên tục, hộp thoại tệp (`file.*`), popup. Phần lớn có tương đương tham số hoá (`value=`), nhưng không phải tất cả. Chỉ biết chắc sau spike S1/S4 |
| Không có UI (`--background`) | Không có vùng 3D, có thể không có `GPUOffScreen`; sculpt, `viewport_capture` có thể không dùng được. Cầu nối từ chối chạy nền (như add-on cũ); S8 xác nhận |
| Thời gian | Mỗi vòng chụp/render chậm; Cycles không hợp vòng nhanh; hạn thực tế ảnh hưởng độ phức tạp cảnh |
| Một luồng | Blender xử lý một job một lúc; người dùng thao tác chuột đồng thời với agent sẽ xung đột (selection/mode dùng chung) |
| Hoàn tác | Hoàn tác của Blender có giới hạn bước và vài trường hợp phá lịch sử (đổi mode, nạp tệp); checkpoint là lưới an toàn thật |
| Đã kiểm chứng | Chưa có gì chạy trên Blender thật; mọi hành vi `bpy` ở đây là giả thuyết cho đến khi spike xong (mục 9) |
| Nhân vật từ ảnh | Owner quan sát: agent làm kém, thấp hơn người dùng Blender thông thường (khoảng 1–2 điểm chất lượng; chưa đo). Chưa có tool nào ở mục 4.1–4.8 đo được độ khớp hình dáng; mục 4.9/4.10 là hướng giảm khoảng cách, **không** bảo đảm đạt mức người dùng thông thường |

### 6.5 Mức kỳ vọng trung thực theo loại việc (toàn bộ là GIẢ THUYẾT cần đo ở S10)

Thang (do tài liệu này đặt, để so sánh, không phải chuẩn ngành): **D** = dưới người dùng Blender thông thường (làm theo hướng dẫn cơ bản); **B** = ngang người mới (beginner); **I** = trung cấp. Cột "cách đo" là thứ phải đo trước khi tin cột mức.

| Loại việc | Mức kỳ vọng với tool 4.1–4.8 | Mức kỳ vọng nếu có 4.9/4.10 | Cách đo |
| --- | --- | --- | --- |
| Vật dụng cứng (hard-surface), cảnh đơn giản | B đến I | B đến I (không cần thêm) | Danh sách yêu cầu kiểm được (kích thước, non-manifold, số tam giác); tỷ lệ đạt trên N đề |
| Môi trường bộ module | B | B | Số lần sửa cho tới khi qua cổng; thời gian |
| Nhân vật cách điệu đơn giản (khối + mirror) | D đến B | B | IoU bóng, sai số tỷ lệ, đánh giá của owner (thang 1–10 so với người dùng thông thường) |
| Nhân vật theo ảnh, dựng từ số 0 | **D** (quan sát của owner) | D đến B nếu vòng bóng/tỷ lệ chạy tốt; không chắc | IoU theo view và theo vùng, tỷ lệ mốc, số vòng, thời gian, token |
| Nhân vật theo ảnh, lưới nền + sửa tỷ lệ | — | B (giả thuyết) | Như trên, so với dựng từ số 0 |
| Nhân vật theo ảnh, sinh 3D dịch vụ + dọn + sửa | — | B đến I về hình dáng thô, topology/UV chưa chắc; giấy phép/riêng tư là ràng buộc | Như trên + chất lượng topology (`mesh_stats`) + chi phí |
| Rig người tự động (Rigify) | D | B nếu `rig_auto` ổn định cho humanoid | Tỷ lệ rig tạo được và không kéo méo qua tư thế thử |
| Điêu khắc chi tiết, texture painting tay, rig/skin cao cấp | D | D | Không đặt mục tiêu v1 |

Quy tắc báo cáo: agent không được nói "giống ảnh" khi chưa có số đo; với nhân vật, báo kèm IoU/sai số tỷ lệ và vùng chưa đạt. Mọi ô trong bảng sẽ được thay bằng số đo thật sau S10; cho tới lúc đó giữ nhãn giả thuyết.

## 7. Quan hệ với luồng Connect đã làm và với Unity

### 7.1 Luồng Connect hiện có

| Bước CURRENT (10.1) | Thay đổi |
| --- | --- |
| `check` (đọc: runner, Blender, phiên bản, hash add-on, cổng) | Thêm: kiểm cổng của cầu nối Tomni (9877); chặn nếu Blender < 3.6 (Q3); phát hiện add-on gốc `blender_mcp` đã cài/bật và đề nghị tắt trong cùng hộp thoại (Q1); hiển thị thư mục dữ liệu mặc định `Documents/Tomni/Blender/` (Q9) |
| Hộp thoại **một lần** | Thêm dòng: "Tạo bí mật ghép cặp; thư mục dữ liệu tại `Documents/Tomni/Blender/` (đổi được trong Settings); agent có thể sửa cảnh Blender trong phạm vi chính sách; mã Python tuỳ ý bị chặn". Vẫn một nút Tiếp tục |
| `download` (`uvx ... --help`) | Bỏ hẳn sau T17: gói không còn connection `uvx` (máy chủ Tomni nằm trong gói, Q1) |
| `install-addon` + `enable-addon` (một lần chạy Blender nền) | Dùng lại; script cài thêm `provision-pairing` (3.7); kiểm hash cả thư mục add-on thay vì một tệp |
| `start-server` | Cầu nối tự mở khi bật add-on **sau** khi có `K`; chờ 60 s |
| `verify` (`get_addon_info`, tên và protocol) | Thay bằng bắt tay HMAC thật: Main đóng vai admin, kiểm `hello`, đặt `roots.set`, báo phiên bản Blender |
| Không bật kết nối MCP | Giữ nguyên (approval riêng) |
| Add-on gốc `blender_mcp` đã cài (mới, Q1) | Phát hiện ở `check`; `install-addon` của Tomni tắt nó trong cùng lần chạy Blender nền; không kết nối nếu vẫn bật; gỡ tệp chỉ khi hash khớp bản Tomni từng ship |

Luồng vẫn "kiểm tra -> một hộp thoại -> tự chạy". Chưa chạy trên Blender thật (UNVERIFIED sẵn có). Kế hoạch `planId` dùng một lần và "Main đọc lại mọi thứ" giữ nguyên.

### 7.2 Mẫu cầu nối dùng lại cho ứng dụng khác (Unity)

Tìm trong `docs/` không thấy tài liệu nào về connector Unity; chỉ có ý tưởng của owner, nên **mục này là đề xuất**. Phần dùng lại được và phần riêng:

| Lớp | Dùng chung (`AppBridge`) | Riêng Blender | Riêng Unity (ví dụ, *chưa kiểm chứng*) |
| --- | --- | --- | --- |
| Giao thức | khung độ dài, HMAC hai chiều, vai trò agent/admin, mã lỗi, hủy/hạn | thông điệp `op_call`... | thông điệp theo API Editor C# |
| Thực thi chính | hàng đợi + hạn + trạng thái `busy` | `bpy.app.timers` | `EditorApplication.update` |
| Chính sách | định dạng tệp chính sách ký, thứ tự quyết định, chặn lớp chưa biết, bộ kiểm đường dẫn | bảng operator | bảng `MenuItem`/API Editor |
| Khám phá | ngữ pháp `ops_search`-kiểu, sổ giao | chỉ mục `bpy.ops` | chỉ mục MenuItem/Component |
| Quan sát | khung ảnh, trần | offscreen viewport | render camera / Game view |
| Cài đặt | luồng Connect: check -> một hộp thoại -> tự chạy, ghép cặp | add-on Python | package UPM |
| Gate | cổng connector + classifier theo tham số | `op_call` | `menu_call` |

Quyết định: lúc triển khai Blender, đặt phần chung trong `process/connectors/blender/` **chưa** tách; chỉ tách thành thư mục dùng chung khi connector thứ hai thật sự bắt đầu (tránh trừu tượng hoá sớm). Ghi ở Q8.

## 8. Công việc T1..T28

Ghi chú chung: effort high cho bảo mật; một chủ cho mỗi file (AGENTS §8); các file dùng chung (preload, đăng ký IPC, schema) thuộc Integrator. Test mới đặt cạnh nhóm `tests/unit/connectors/` (nơi test connector hiện có theo `connectors-design.md` mục 10) hoặc cạnh nguồn. **Spike** = cần Blender thật, chưa thể làm trên máy này.

Cảnh báo thư mục: `process/connectors/` đã **9/10 con** -> **không thêm file**; toàn bộ mã mới nằm trong `process/connectors/blender/` (chia `policy/`, `protocol/`, `gate/`, `pairing/` làm thư mục con để giữ <= 10 con). `common/packages/adapter/` 8/10 (còn 2). `docs/platform/` đã có 15 mục (không phải thư mục nguồn, nhưng nên cân nhắc nhóm lại về sau).

| ID | Việc | File chính | Test | i18n | Phụ thuộc | Loại |
| --- | --- | --- | --- | --- | --- | --- |
| T0 | **Spike S1–S10** (mục 9; S10 = khoảng cách nhân vật từ ảnh) trên Blender 3.6 LTS (sàn), rồi 4.2 LTS và 5.x; **BLOCKED**: máy chưa cài Blender | script ghi trong `.tmp/blender-spikes/<ngày>/` (không commit) | nhật ký + ảnh chụp có số liệu | không | Blender cài | **Spike** |
| T1 | Hợp đồng giao thức cầu nối: kiểu thông điệp, khung, mã lỗi, `caps`, phiên bản | `process/connectors/blender/protocol/*.ts`; `source/server/` dùng chung kiểu | unit: khung, trần, mã lỗi, bắt tay HMAC với vectơ cố định | không | — | Code |
| T2 | Chỉ mục toán tử và `ops_search`/`op_describe` (batch, ledger, ngân sách, `ops_hash`) + đo kích thước map | `source/server/tools/discovery/*` | unit: xếp hạng, cắt ngân sách, khoá theo phiên bản; integration với cầu nối giả | không | T1, T0(S2) | Code + dữ liệu từ spike |
| T3 | Mở rộng luật connector cho phép `node` từ `source/` ký (hash trong approval), không nới `uvx/npx` cho gói bên thứ ba; hash cho thư mục add-on | `common/packages/adapter/connector.ts`, `connections/mcp.ts` (Integrator, vì schema), `mcpHost.ts` | contract: gói không ký bị từ chối; đổi tệp đổi hash approval | không | — | Code (nhạy cảm). **CURRENT (2026-10-30)**: xong, 29 test trong `tests/contract/connectors/nodeConnectorSource.test.ts` (đã chạy, qua). Lược đồ: `connectorLaunchProblem` (`connector.ts`, dùng ở `connections/mcp.ts`), `connector.addon.dir` + `dirSha256` (băm cả thư mục add-on, phải đi đôi, `file` nằm trong `dir`). Host (`mcpHost.ts`): chỉ gói ký (`signed-store`/`signed-first-party`/`trusted-first-party`); một dòng approval "Source folder (every file hashed)" mang digest của **mọi** tệp dưới `source/` (và dòng thư mục add-on), nên đổi/thêm/xoá/đổi tên tệp hoặc thư mục rỗng bất kỳ đều đổi hash approval; `check` từ chối liên kết/junction (ở trong cây, ở `source/`, ở thư mục cha), thoát khỏi gói, thiếu tệp/thư mục, cây quá lớn (2000 tệp, 8 MiB/tệp, 32 MiB), `dirSha256` không khớp. Runtime (`mcpSourceRuntime.ts`): băm lại thư mục kín trước khi sao chép, digest nằm trong định danh bản sao, băm lại bản sao ngay sau khi chép và trước mỗi lần dùng lại, không bao giờ chạy bản không khớp từng byte. Định dạng digest: `hosts/exec/sourceTree.ts` (script build phải dùng cùng định dạng khi ghim `dirSha256`). Chưa làm: nối `dirSha256` vào luồng Connect cài add-on (T17), ghim `dirSha256` cho gói thật (chờ T4/T17), kiểm chứng trên Electron thật |
| T4 | **Fork** add-on đã vendor (`blender_mcp.py`, MIT; giữ `LICENSE`, thêm `NOTICE`) thành add-on Tomni `tomni_bridge` ("Tomni Blender Bridge", `bl_info` tối thiểu 3.6, từ chối Blender < 3.6): bỏ mã cập nhật, telemetry, `exec` và tool tài sản; viết lại socket, bắt tay, hàng đợi, `bpy.app.timers`, `temp_override`, hủy/hạn, chính sách lần hai | `packages/package-apps/connector-blender/source/addon/tomni_bridge/*.py` | ngoài Blender: test Python thuần cho giao thức/chính sách với `bpy` giả; trong Blender: spike | không | T1, T5, T6 | Code + một phần spike |
| T5 | `ops-policy.json` và bộ đọc/ép chính sách (hai phía), thứ tự quyết định, bước nâng theo RNA, chặn lớp lạ | `source/policy/ops-policy.json`, `process/connectors/blender/policy/*.ts`, bản Python cho add-on | unit: bảng sự thật theo namespace; fuzz id lạ -> blocked; hash tệp khớp approval | không | T0(S2) cho nội dung | Code (nhạy cảm) |
| T6 | Bộ kiểm đường dẫn (realpath, UNC, `\\?\`, thiết bị Windows, symlink/junction, hai gốc: thư mục dữ liệu app + workspace, `roots.set` admin, phân lớp ngoài gốc hỏi từng lần/từ chối và `grant.once` theo 3.9) | `process/connectors/blender/policy/pathGate.ts` + bản Python | unit + test thật trên Windows: junction ra ngoài bị chặn | không | T1, T21 | Code (nhạy cảm) |
| T7 | Máy chủ MCP stdio: khai báo ~30 tool, kiểm schema, giới hạn tốc độ/kích thước, làm sạch kết quả, ảnh, bộ đếm chất lượng | `source/server/**` (build đơn tệp, hash ghim) | contract MCP in-memory + cầu nối giả: mọi tool, lỗi, trần | không | T1, T2, T5, T6 | Code |
| T8 | Cổng: bộ phân loại theo tham số (chỉ nâng), `batch` = max, `prop_set` = max, fail-closed; đăng ký theo connector; ghi audit; hỏi đồng ý từng lần cho đường dẫn ngoài gốc (3.9) | `process/connectors/gate.ts` (sửa), `toolIndex.ts` (sửa), `process/connectors/blender/gate/*.ts` | contract: annotation không hạ lớp; `op_call script.python_file_run` bị từ chối; lỗi classifier -> deny; cron/workflow cấm destructive/code | không | T5, T6 | Code (nhạy cảm, Integrator duyệt) |
| T9 | Ghép cặp: tạo `K`, kho bí mật gói, `K_agent` qua `env` bí mật, vai trò admin, `revoke` | `process/connectors/blender/pairing/*.ts`, sửa nhẹ `connect/service.ts` | unit + test bắt tay; `K` không xuất hiện trong log/đối số tiến trình | không | T1, T3 | Code (nhạy cảm) |
| T10 | Mở rộng luồng Connect: dòng hộp thoại mới, bước `provision-pairing`, phát hiện và tắt add-on gốc `blender_mcp` (Q1), chặn Blender < 3.6 (Q3), hiển thị thư mục dữ liệu mặc định (Q9) | `process/connectors/connect/*`, `renderer/.../ConnectDialog.tsx`, `tomni-ui.css` (chỉ thêm cuối) | unit với cổng giả; jsdom hộp thoại; chạy thật = spike | **Có**: chuỗi hộp thoại mới trong 9 ngôn ngữ (`guid.hubHome.connectors.*`), `node scripts/check-i18n.js`; Integrator chạy `i18n:types` | T9, T21 | Code + spike thật |
| T11 | Quan sát: `viewport_capture` (offscreen), `render_preview`, `ui_state`, `scene_summary` | `tomni_bridge/perception/*.py`, `source/server/tools/perception/*` | cầu nối giả cho phần máy chủ; phần Blender = spike S3 | không | T4, T0(S3) | Code + spike |
| T12 | `mesh_stats` (bmesh, BVH overlap, UV, lấy mẫu khi lớn) | `tomni_bridge/analysis/*.py` | test Python thuần + spike thật | không | T4 | Code + spike |
| T13 | Hành động nâng cao: `modifier`, `node_graph`, `material_edit` (ánh xạ socket theo phiên bản), `mesh_edit`, `anim_edit`, `uv_edit`, `physics_bake`, `render_settings`, `collection_edit` | `tomni_bridge/actions/*.py`, `source/server/tools/actions/*` | spike theo bản 3.6/4.2/5.x; unit phần máy chủ | không | T4, T7 | Code + spike (chia gói nhỏ) |
| T14 | `sculpt_stroke` và xử lý modal (`RUNNING_MODAL`, `modal_cancel`) | `tomni_bridge/actions/sculpt.py` | spike S4 | không | T13, T0(S4) | **Spike trước, code sau** |
| T15 | An toàn: `undo_mark/undo_to`, `checkpoint_*`, `scene_diff`, `quality_status` | `tomni_bridge/safety/*.py`, `source/server/tools/safety/*` | test thật S5/S6; unit phần so sánh tóm tắt | không | T4 | Code + spike |
| T16 | Skill pack 3D (workflow + 3 recipe + `blender-quality-loop`) và hook `Stop` | `source/skills/*/SKILL.md`, `adapter.json` (connections `skill`, `hook`) | kiểm nội dung bằng Blender thật (người duyệt); test adapter validate | Có nếu có chuỗi hiển thị cho người dùng; nội dung skill để tiếng Anh | T7, T15 | Nội dung + một phần spike |
| T17 | Gói: **thay** connection `mcp` `uvx mcp-for-blender@2.1.9` bằng connection `mcp` Tomni (lớp rủi ro, `connector.addon`) trong cùng bản phát hành; xoá mục `uvx` ghim và `source/addon/blender_mcp.py` (giữ `LICENSE` + ghi công), một add-on duy nhất; nâng `engines.tomni`, build đơn tệp, ký | `packages/package-apps/connector-blender/**`, `scripts/package-apps/build.ts` | test adapter, hash, chặn gói chưa ký; test gói không còn `uvx`/`mcp-for-blender` và chỉ có một add-on | Có nếu thêm chuỗi UI | T3, T4, T7, T8, T10, T15 | Code |
| T18 | Bằng chứng sạch máy: vắng/cài/gỡ không để lại tàn dư (`K`, thư mục runtime, add-on gốc đã tắt; thư mục dữ liệu `Documents/Tomni/Blender/` là dữ liệu người dùng nên gỡ gói **không** xoá, chỉ báo) | tests + hướng dẫn kiểm tay | clean-machine proof với Blender thật | không | T17 | **Spike thật** |
| T19 | (Tuỳ chọn) `image_compare`; tool tài sản Tomni (thay `search_assets`/`import_asset`/`generate_3d` của máy chủ đã gỡ; danh sách host, kiểm DNS/redirect C6) | `source/server/tools/assets/*` | egress/SSRF tests | có nếu UI | T7, C6 | Code |
| T20 | Cập nhật tài liệu: `connectors-design.md` (mục 4/10 trỏ sang tài liệu này), `tool-vocabulary.md`, `FEATURE_STATUS.md`, `packages.md`; sửa dòng G3 cũ; ghi 10.1 là hiện trạng sẽ bị thay (Q1) | docs | không | không | song song | Docs |
| T21 | **Bố cục thư mục dữ liệu mặc định + ghi đè trong Settings** (3.9): tạo `Documents/Tomni/Blender/{exports,references,checkpoints,renders}/` mặc định, không cần cấu hình; mục Settings đổi thư mục dữ liệu gốc; kiểm giới hạn đường dẫn (tuyệt đối, không gốc ổ đĩa/hệ thống/UNC/`<userData>`/thư mục Blender, ghi được, độ dài, `realpath`); không xoá/di chuyển tệp cũ khi đổi; `roots.set`. Mã mới đặt trong thư mục con để không vượt 10 con trực tiếp (AGENTS 5) | `process/connectors/blender/policy/dataRoots.ts`; khoá cấu hình `common/config/*`, preload/IPC (Integrator); mục Settings trong renderer; `tomni-ui.css` (chỉ thêm cuối) | unit: tạo mặc định idempotent, từ chối đường dẫn xấu, đổi gốc cập nhật `roots`; jsdom mục Settings | **Có**: nhãn, mô tả, lỗi trong 9 ngôn ngữ, `node scripts/check-i18n.js`; Integrator chạy `i18n:types` | T1 | Code |
| T22 | `reference_setup` (4.9): ảnh tham chiếu trực giao trước/bên/sau, khoá, thang đo chung, từ `references/` trong gốc đường dẫn | `tomni_bridge/reference/setup.py`, `source/server/tools/reference/setup.ts` | Python thuần với `bpy` giả (tham số, đường dẫn, từ chối ngoài gốc); unit máy chủ; hiển thị/khoá thật = S10 | không | T4, T6, T7, T21, T11 | Code + spike |
| T23 | `silhouette_compare` (4.9): bóng đối tượng theo view, mặt nạ tham chiếu, IoU/lệch theo vùng, ảnh chồng, `last_compare_id` | `tomni_bridge/reference/silhouette.py`, `source/server/tools/reference/silhouette.ts` | unit tính số trên mặt nạ tổng hợp (IoU biết trước), golden ảnh chồng; render bóng thật = S10 | không | T22, T11, T12, T15 | Code + spike |
| T24 | `proportion_measure` (4.9): lược đồ `*.landmarks.json` có phiên bản, bộ tên mốc người, vẽ lại mốc để kiểm, `auto_project`, tỷ lệ chuẩn hoá | `tomni_bridge/reference/landmarks.py`, `source/server/tools/reference/proportions.ts` (+ `landmarkSchema.ts`) | unit: tỷ lệ, chuẩn hoá, lược đồ, từ chối mốc ngoài ảnh; fuzz tên mốc; chiếu tia thật = S10 | không | T22; T23 (dùng chung bộ vẽ ảnh chồng) | Code + spike |
| T25 | `base_mesh_library` (4.9): nguồn, tìm, nhập, provenance + danh sách giấy phép cho phép | `tomni_bridge/reference/basemesh.py`, `source/server/tools/reference/baseMesh.ts`; dữ liệu `source/library/` (chỉ khi giấy phép đã duyệt) | unit: từ chối giấy phép lạ/NC/ND, ghi provenance, băm; nhập thật = S10 | không | T7, T6, T21, T13; **Q14** | Code. BLOCKED phần dữ liệu bởi Q14 |
| T26 | `rig_auto` (4.9): bật `rigify` qua danh sách cho phép, metarig, khớp theo mốc, generate, trọng số, tư thế thử; thêm namespace Rigify vào `ops-policy.json` có chủ đích sau khi chạy lại S2 | `tomni_bridge/reference/rig.py`, `source/server/tools/reference/rigAuto.ts`; `source/policy/ops-policy.json` (chủ T5) | unit phần máy chủ; Rigify thật 3.6/4.2/5.x = spike | không | T5, T13, T24, T0(S10) | **Spike trước, code sau** |
| T27 | Quy trình lai (4.10): `generate_3d` (nhà cung cấp cắm được, một adapter đầu tiên), tải GLB an toàn, cách ly + remesh/dọn, hộp thoại đồng ý từng lần, ước tính/trần chi phí, khoá API trong kho bí mật, provenance, điền P11 ở 5.8 | `source/server/tools/reference/generate3d.ts` (+ `providers/*.ts`), `tomni_bridge/reference/remesh.py`; hộp thoại đồng ý trong renderer + `tomni-ui.css` (chỉ thêm cuối) | egress/SSRF, che khoá khỏi log/biên nhận, `CONSENT_REQUIRED` khi thiếu đồng ý, cron cấm; adapter dùng dịch vụ giả; dịch vụ thật không chạy trong CI | **Có**: hộp thoại đồng ý, cảnh báo giấy phép/chi phí trong 9 ngôn ngữ, `node scripts/check-i18n.js`; Integrator chạy `i18n:types` | T19, T9, T23, T24, T26; **Q12, Q13**; T0(S10) | Code (nhạy cảm, Integrator duyệt). BLOCKED bởi Q12/Q13/S10 |
| T28 | Skill `blender-character-from-reference` + mở rộng `blender-quality-loop` (số đo IoU/tỷ lệ trong cổng thoát; `quality_status` thêm trường) | `source/skills/blender-character-from-reference/SKILL.md`, `source/skills/blender-quality-loop/SKILL.md`, `source/server/tools/safety/*` (trường mới) | kiểm nội dung bằng Blender thật (người duyệt) trên 2–3 ảnh mẫu của S10; test adapter validate | Có nếu có chuỗi hiển thị; nội dung skill tiếng Anh | T16, T23, T24, T26 | Nội dung + spike |

**Thứ tự đề xuất (cập nhật theo Q1/Q3/Q9):** T0 (S1, S2, S9; cần Blender thật) chạy song song với nhóm không cần Blender: T1 -> T21 -> T6 -> T5 -> T3 -> T9 -> T4 -> T2 -> T7 -> T8 -> T10 -> T11/T12/T15 -> T13 -> T14 -> T16 -> T17 -> T18 -> T20/T19. Nhóm so khớp tham chiếu **ngoài MVP**, làm sau T13/T16: T22 -> T23 -> T24 -> T28 (phần bóng/tỷ lệ), rồi T25 (sau Q14) -> T26 (sau S10) -> T27 (sau Q12/Q13/S10). T22–T24 không cần dịch vụ ngoài nên làm trước; T27 là phần nhạy cảm nhất (riêng tư, chi phí, khoá API) và chỉ bắt đầu khi owner chốt câu hỏi. Bảo mật (T3, T5, T6, T8, T9) làm **trước** bề rộng tool (T13). Cắt MVP: T0–T12 + T15 + T21 + T17 (đọc, `op_call`/`prop_set`, quan sát, hoàn tác, thay hẳn máy chủ cũ) trước, tool nâng cao sau. Máy chưa có Blender nên T5 và T2 làm trước phần cơ chế với bảng tạm "chặn mọi thứ chưa biết" và chốt nội dung sau S2.

### 8.1 Bảng điều phối (thứ tự giao việc)

| ID | Việc | Phụ thuộc | Cần Blender thật | Vùng file |
| --- | --- | --- | --- | --- |
| T0 | Spike S1–S10 | — | Có (chưa cài, BLOCKED) | `.tmp/blender-spikes/<ngày>/` |
| T1 | Hợp đồng giao thức cầu nối | — | Không | `process/connectors/blender/protocol/` |
| T21 | Thư mục dữ liệu mặc định + Settings đổi gốc (i18n x9) | T1 | Không | `blender/policy/dataRoots.ts`, `common/config`, preload/IPC, Settings renderer, `tomni-ui.css` |
| T6 | Bộ kiểm đường dẫn + ngoài gốc hỏi/từ chối | T1, T21 | Không (test junction trên Windows) | `blender/policy/pathGate.ts` + bản Python |
| T5 | `ops-policy.json` + ép chính sách | T1; nội dung cuối cần T0(S2) | Một phần | `source/policy/`, `blender/policy/`, bản Python |
| T3 | Cho phép `node` từ `source/` ký + hash thư mục add-on (**xong 2026-10-30**) | — | Không | `common/packages/adapter/*` (Integrator) |
| T9 | Ghép cặp `K`, vai trò admin, `revoke` | T1, T3 | Không | `blender/pairing/`, `connect/service.ts` |
| T4 | Fork add-on thành Tomni Blender Bridge | T1, T5, T6 | Một phần | `source/addon/tomni_bridge/` |
| T2 | Chỉ mục toán tử, `ops_search`/`op_describe` | T1; dữ liệu cần T0(S2) | Một phần | `source/server/tools/discovery/` |
| T7 | Máy chủ MCP stdio ~30 tool | T1, T2, T5, T6 | Không (cầu nối giả) | `source/server/**` |
| T8 | Cổng phân loại theo tham số + audit | T5, T6 | Không | `process/connectors/gate.ts`, `toolIndex.ts`, `blender/gate/` |
| T10 | Mở rộng luồng Connect (tắt add-on gốc, Blender >= 3.6, thư mục dữ liệu) | T9, T21 | Một phần (chạy thật là spike) | `process/connectors/connect/*`, `ConnectDialog.tsx`, 9 locale |
| T11 | Quan sát: capture, render preview, `ui_state`, `scene_summary` | T4; S3 | Có | `tomni_bridge/perception/`, `source/server/tools/perception/` |
| T12 | `mesh_stats` | T4 | Một phần | `tomni_bridge/analysis/` |
| T15 | Undo, checkpoint, `scene_diff`, `quality_status` | T4; S5, S6 | Có | `tomni_bridge/safety/`, `source/server/tools/safety/` |
| T13 | Hành động nâng cao (modifier, node, material, mesh, anim, uv, physics...) | T4, T7 | Có | `tomni_bridge/actions/`, `source/server/tools/actions/` |
| T14 | `sculpt_stroke` + xử lý modal | T13; S4 | Có (spike trước) | `tomni_bridge/actions/sculpt.py` |
| T16 | Skill pack 3D + hook `Stop` | T7, T15 | Một phần (người duyệt bằng Blender thật) | `source/skills/*`, `adapter.json` |
| T17 | Gói: thay connection `uvx` bằng Tomni, một add-on duy nhất | T3, T4, T7, T8, T10, T15 | Không | `packages/package-apps/connector-blender/**`, `scripts/package-apps/build.ts` |
| T18 | Bằng chứng sạch máy (vắng/cài/gỡ) | T17 | Có | tests + hướng dẫn kiểm tay |
| T20 | Cập nhật tài liệu liên quan | song song | Không | `docs/**` |
| T19 | (Tuỳ chọn) `image_compare`, tool tài sản Tomni | T7, C6 | Không | `source/server/tools/assets/` |
| T22 | `reference_setup` | T4, T6, T7, T21, T11 | Một phần (hiển thị/khoá thật là spike) | `tomni_bridge/reference/setup.py`, `source/server/tools/reference/` |
| T23 | `silhouette_compare` | T22, T11, T12, T15 | Một phần (số tính chạy không cần Blender; bóng thật cần) | `tomni_bridge/reference/silhouette.py`, `source/server/tools/reference/` |
| T24 | `proportion_measure` + lược đồ mốc | T22 (T23 dùng chung vẽ ảnh chồng) | Một phần | `tomni_bridge/reference/landmarks.py`, `source/server/tools/reference/` |
| T25 | `base_mesh_library` + provenance | T7, T6, T21, T13; Q14 | Một phần; dữ liệu BLOCKED bởi Q14 | `tomni_bridge/reference/basemesh.py`, `source/server/tools/reference/`, `source/library/` |
| T26 | `rig_auto` (Rigify) | T5, T13, T24, S10 | Có (spike trước) | `tomni_bridge/reference/rig.py`, `source/server/tools/reference/`, `source/policy/` |
| T27 | Quy trình lai: `generate_3d`, đồng ý, chi phí, khoá API | T19, T9, T23, T24, T26; Q12, Q13, S10 | Một phần (dịch vụ giả cho test) | `source/server/tools/reference/`, `tomni_bridge/reference/remesh.py`, renderer + 9 locale |
| T28 | Skill nhân vật-từ-ảnh + mở rộng vòng chất lượng | T16, T23, T24, T26 | Một phần (người duyệt) | `source/skills/*`, `source/server/tools/safety/` |

### 8.2 Tiến độ triển khai (cập nhật 2026-10-30)

Nhãn theo `AGENTS.md` mục 2. Chỉ ghi những gì có test hoặc đường mã chạy được. **Chưa có Blender thật trên máy**, nên không dòng nào dưới đây là "đã kiểm chứng trên Blender"; phần chạm `bpy` vẫn là mục 9 (spike).

| ID | Nhãn | Đã có | Còn thiếu |
| --- | --- | --- | --- |
| T1 | **CURRENT** (hợp đồng + test; chưa có bên nào dùng) | `process/connectors/blender/protocol/`: hằng số và giới hạn, mã lỗi mục 4.8 (có `BLENDER_TOO_OLD`), schema thông điệp strict (hello/challenge/proof/ready, request/response/progress/cancel/ping, tham số admin `roots.set`/`grant.once`/`revoke`, tách quyền hai vai trò), khung độ dài (bộ giải mã từ chối khung quá lớn từ phần đầu, trước khi đệm thân), bắt tay HMAC hai chiều, `AuthLockout` (3 lần sai, khoá 30 s), máy trạng thái hai phía. Vectơ cố định do Python tạo: `packages/package-apps/connector-blender/source/contract/protocol-vectors.json`. Test: `tests/unit/connectors/blender/protocol/` | Add-on Python (T4) và máy chủ stdio (T7) chưa viết; kênh admin mới có schema, chưa có người nhận (T9). `connect/blenderEnv.ts` còn `MIN_BLENDER_VERSION` 3.1: T10 đổi sang 3.6 theo Q3 |
| T21 | **PARTIAL** | `policy/dataRoots.ts` (mặc định `Documents/Tomni/Blender/{exports,references,checkpoints,renders}` theo thư mục Documents do hệ điều hành báo, kể cả OneDrive hoặc junction; tạo idempotent, không ghi đè hay xoá; kiểm tra lựa chọn trong Settings; dự phòng `<userData>/connectors/blender/data` kèm thông báo; danh sách gốc cho cổng), `policy/denyZones.ts`, `settings/` (dịch vụ, cầu IPC, cổng thật), khoá cấu hình `connectors.blender.dataFolder` (Main kiểm lại mỗi lần đọc), IPC `core.connectors.blender.data-folder.get/set` + preload `blenderDataFolder` + đăng ký trong `connectionBootstrap.ts` (có biên nhận không chứa đường dẫn), mục Settings > System (`BlenderDataFolderPanel.tsx`), i18n 9 ngôn ngữ `settings.blenderData.*`, `tomni-ui.css` chỉ thêm cuối. Test: `tests/unit/connectors/blender/{policy,settings,ui}/` gồm ổ đĩa thật trên Windows | Đẩy `roots.set` xuống cầu nối khi đổi thư mục (có `subscribe` sẵn, chờ kênh admin T9); Connect hiển thị thư mục mặc định (T10); chưa chạy trong cửa sổ Electron thật; `app.getPath('documents')` trên máy có OneDrive thật chưa thấy tận mắt |
| T6 | **PARTIAL** | `policy/pathSyntax.ts` + `pathResolver.ts` + `pathGate.ts`: chuẩn hoá, từ chối `..`, UNC, `\\?\`, tên thiết bị, luồng dữ liệu thay thế, `//` kiểu Blender; realpath cả khi tệp chưa tồn tại; junction/symlink thoát gốc bị từ chối, liên kết trỏ vào gốc được phép (trả đường dẫn thật); liên kết treo bị từ chối; không phân biệt hoa thường trên Windows; ngoài gốc: hỏi từng lần hoặc từ chối theo hành động; cron/workflow thì `AUTOMATION_REFUSED`. Bản Python `source/contract/path_gate.py` + `run_path_gate_vectors.py` + `path-gate-vectors.json` (122 vectơ dùng chung, cả hai phía đều qua). Test: `tests/unit/connectors/blender/policy/` gồm junction thật trên Windows | Cổng T8 chưa gọi `checkPath`; chưa có luồng `grant.once`; bản Python chưa được vendor vào add-on (T4); chưa thử macOS/Linux; kiểm tra là ảnh chụp tại một thời điểm (đổi liên kết sau kiểm tra, hard link không phát hiện được), add-on phải kiểm lại bằng bản của nó |

Quyết định triển khai owner nên xem lại (đều siết chặt hơn tài liệu, đổi một dòng là sửa được):

1. Khung trước khi xác thực bị chặn ở 4 KiB (tài liệu chỉ nêu trần 4 MiB vào, 8 MiB ra).
2. `..` trong đường dẫn bị từ chối hẳn thay vì được giải quyết; đường dẫn tương đối chỉ hợp lệ khi có thư mục gốc để nối.
3. Tệp script hoặc thực thi (`.py`, `.bat`, `.exe`, `.dll`, `.sh`, ... 21 đuôi) bị từ chối ở mọi nơi, kể cả trong gốc cho phép (tài liệu chỉ nêu `.py` ngoài gốc).
4. Vùng cấm cứng (hệ thống, `<userData>`, cấu hình Blender, `.ssh`, `.aws`, hồ sơ trình duyệt, ...) áp cả trong gốc; ngoại lệ duy nhất là gốc do Tomni đặt nằm hẳn bên trong vùng (thư mục dự phòng, workspace mặc định trong `<userData>`). Workspace đặt đúng thư mục home vẫn không đọc được `.ssh`.
5. Thư mục dữ liệu chọn trong Settings không được là, chứa hoặc nằm trong vùng cấm (nên không chọn được home, `C:\Users`, `AppData`), tối đa 200 ký tự trên Windows để chừa chỗ cho tên tệp dưới 260.
6. Mục Settings hiện cho mọi máy desktop, không chờ gói Blender được cài; nếu muốn ẩn khi chưa cài thì cần một tín hiệu từ gói.

Bằng chứng mỗi bước theo `AGENTS.md` mục 7: `bun run lint`, `bun run format:check`, `bunx tsc --noEmit`, `bun run test`; T3/T5/T6/T8/T9 cần contract/integration test; bước nào đổi chuỗi hiển thị cần `node scripts/check-i18n.js`.

## 9. Spike cần Blender thật

Trạng thái: **BLOCKED** cho tới khi cài Blender (3.6 LTS trước, vì là sàn đã chốt ở Q3; 4.2 LTS và 5.x sau).

| ID | Câu hỏi | Kết quả chấp nhận |
| --- | --- | --- |
| S1 | `bpy.app.timers` có chạy khi render/popup/modal? Đo độ trễ nhịp; `UI_BUSY` có đúng không? | Bảng thời gian theo tình huống, 3.6/4.2/5.x |
| S2 | Chỉ mục operator: số lượng thật, `get_rna_type()` cho từng operator, cờ modal/blocking, thuộc tính `subtype` đường dẫn; sinh bảng ứng viên cho `ops-policy.json` | Danh sách operator + module + cờ, xuất JSON để rà |
| S3 | Chụp viewport: `GPUOffScreen`/`draw_view3d` vs `render.opengl`; nhiều góc; khôi phục view; chạy khi Blender không focus; hủy render | Ảnh mẫu 4 góc x 2 shading, thời gian, kích thước |
| S4 | `sculpt.brush_stroke` với danh sách điểm: trường `stroke` bắt buộc, `EXEC_DEFAULT` có dùng được không, ảnh hưởng thật lên lưới | Một nét cọ có hiệu ứng đo được |
| S5 | `wm.open_mainfile` gọi từ timer: add-on/luồng socket có sống? có phải nạp lại cầu nối không? `copy=True` checkpoint | Khôi phục thành công và kết nối vẫn mở, hoặc quy trình tái kết nối |
| S6 | `ed.undo_push` / `undo_history` / `undo` từ timer, trong Object/Edit/Sculpt Mode | Bảng hành vi theo chế độ |
| S7 | ACL tệp cấu hình; Windows `SO_EXCLUSIVEADDRUSE` đặt được từ Python của Blender; hai instance Blender | Kết quả nhị phân kèm cách tái hiện |
| S8 | `--background` còn dùng được tool nào (cho CI/render); `event_simulate` có tồn tại | Ma trận tool x chế độ |
| S9 | Fork: các nhánh `bpy` dành cho 4.0+ trong `blender_mcp.py` chạy hay vỡ trên 3.6 LTS; liệt kê API lệch theo bản (Q3) | Danh sách API lệch theo bản + bản vá tương ứng cho T4 |
| S10 | **Khoảng cách nhân vật từ ảnh** (owner, 2026-10-30): với 2–3 ảnh tham chiếu nhân vật (ví dụ: một bản vẽ chuẩn trực giao trước/bên; một ảnh chụp có phối cảnh; một concept art 3/4; ảnh phải có giấy phép rõ hoặc của owner, đặt trong `references/`), chạy bốn kịch bản: (a) chỉ tool 4.1–4.8, dựng từ số 0; (b) thêm `reference_setup` + `silhouette_compare` + `proportion_measure`; (c) thêm lưới nền; (d) quy trình lai nếu đã có khoá và đồng ý của owner. Kiểm kèm: Empty IMAGE trực giao hiển thị/khoá đúng; dựng bóng bằng Workbench flat và trích mặt nạ; mặt nạ từ ảnh nền lẫn tạp; sai số chú thích điểm mốc của agent; `rigify` bật được và operator có trong chỉ mục ở 3.6/4.2/5.x; quadriflow/remesh/decimate cho topology dùng được trên lưới sinh | Bảng số đo mỗi kịch bản: IoU theo view và vùng, sai số tỷ lệ, số vòng, thời gian, token, điểm của owner (1–10 so với người dùng thông thường); kết luận có nên làm T25–T27 hay không. **Ngưỡng thành công đề xuất (PROPOSAL, chưa đo, owner chỉnh):** IoU bóng >= 0.85 cho blockout chấp nhận được và >= 0.92 cho "tốt" ở view trước/bên; lệch tâm vùng <= 3% chiều cao thân; sai số các tỷ lệ chính (chiều cao đầu/thân, vai/chiều cao, chân/chiều cao) <= 5%, tỷ lệ mặt nhỏ (khoảng cách mắt) <= 10%; điểm owner >= 4/10 ở kịch bản (b) là mức "đáng làm tiếp". BLOCKED: chưa cài Blender |

## 10. Câu hỏi mở (Q1..Q16) và khuyến nghị

| # | Câu hỏi | Khuyến nghị |
| --- | --- | --- |
| Q1 | Giữ máy chủ bên thứ ba, thay, hay cùng tồn tại? | **ĐÃ CHỐT (owner, 2026-10-30): thay, không chạy song song.** Fork add-on MIT đã vendor thành "Tomni Blender Bridge" (giữ `LICENSE` + ghi công); chỉ add-on đã vá chạy; bỏ `mcp-for-blender` và mục `uvx` ghim khi máy chủ/tool của ta thay thế (T17). Xem 3.3 |
| Q2 | Có chặn bật cùng lúc hai add-on (cũ và mới) không? | **Suy ra từ Q1:** không còn chạy song song; Connect phát hiện add-on gốc đã cài, tắt nó, và từ chối kết nối nếu nó vẫn bật (3.3, T10) |
| Q3 | Phiên bản Blender tối thiểu và ma trận thử | **ĐÃ CHỐT (owner, 2026-10-30): tối thiểu 3.6 LTS.** Add-on vendored khai 3.0 nhưng chưa thử dưới 3.6 và có nhánh 4.0+; thử 4.2 LTS và 5.x khi có Blender thật (S9, 4.7) |
| Q4 | Có `py_eval` không? | Có thể, **tắt mặc định**, lớp `code-execution`, công bố rõ nó không được cô lập (Python ra mạng được). Khuyến nghị: không đưa vào MVP |
| Q5 | Thêm lớp `write-files` vào `CONNECTOR_TOOL_CLASSES`? | Không ở v1: `write` + bộ kiểm đường dẫn; `destructive` khi đè. Xem lại sau thử nghiệm |
| Q6 | Một lần đồng ý `write` cho cả `op_call` hay theo từng operator? | Cả `op_call` ở v1 (đã giới hạn bởi chính sách); theo dõi phản hồi, chuẩn bị khoá theo `module` |
| Q7 | Skill 3D để chung gói connector hay gói riêng? | Chung gói (6.3) |
| Q8 | Tách `AppBridge` dùng chung ngay hay sau? | Sau, khi connector thứ hai bắt đầu (7.2) |
| Q9 | Gốc đường dẫn cho phép: chỉ thư mục trao đổi hay thêm workspace? | **ĐÃ CHỐT (owner, 2026-10-30): thư mục dữ liệu từng app + workspace hiện tại.** Mặc định `Documents/Tomni/<App>/` (Blender: `exports/`, `references/`, `checkpoints/`, `renders/`), tạo sẵn không cần cấu hình, đổi được trong Settings (T21); ngoài gốc hỏi từng lần hoặc từ chối theo lớp. Xem 3.9 |
| Q10 | Hook `Stop` chặn "báo xong" ở mức nào? | Mềm, tối đa 2 lần chặn mỗi lượt; cần kiểm hook `Stop` có chặn được (*chưa kiểm chứng*) |
| Q11 | (Mới, hệ quả của Q1) Chấp nhận khoảng trống tool tài sản (Poly Haven, Sketchfab, Hyper3D, Meshy) giữa T17 và T19 không? | Chấp nhận: ship T17 khi MVP sẵn sàng, tài sản quay lại ở T19 với danh sách host. Nếu không chấp nhận, hoãn gỡ máy chủ cũ tới sau T19 (trái với Q1 nên cần chỉnh T17). **Cần owner xác nhận** |
| Q12 | (Mới, so khớp tham chiếu) Dùng dịch vụ sinh 3D nào cho `generate_3d` (Meshy, Hyper3D Rodin, Tripo, khác)? | Chưa chọn trước S10. Thiết kế nhà cung cấp cắm được, làm **một** adapter đầu tiên; ưu tiên dịch vụ có điều khoản cho phép dùng thương mại, giá theo lượt, API ổn định. Meshy/Hyper3D có sẵn ở máy chủ cũ nên quen thuộc, nhưng điều khoản/giá/chất lượng hiện tại *chưa kiểm chứng*. Không xây T27 nếu S10 cho thấy lưới nền + vòng bóng đã đủ. **Cần owner quyết định** |
| Q13 | (Mới) Trải nghiệm đồng ý khi gửi ảnh người dùng cho bên thứ ba | Hộp thoại **từng lần**: ảnh thu nhỏ, tên dịch vụ + host, kích thước, ước tính chi phí, cảnh báo giấy phép/lưu trữ; không có "nhớ cho hội thoại" ở v1; cấm cron/workflow; chỉ ảnh trong gốc đường dẫn. Cần owner xác nhận chấp nhận độ ma sát này |
| Q14 | (Mới) Nguồn lưới nền và giấy phép | v1: thư mục thư viện của người dùng (trong gốc) + một bộ nhỏ do chính ta làm hoặc CC0 đã kiểm; chưa tải nguồn bên thứ ba cho tới khi duyệt giấy phép. Danh sách cho phép SPDX: CC0 và (có ghi công) CC-BY; từ chối NC/ND/không rõ. Ứng viên cần kiểm (chưa kiểm chứng giấy phép): MakeHuman, tài sản Blender Studio, mục CC0 của Sketchfab. **Cần owner quyết định**, nên có rà pháp lý trước khi đóng gói dữ liệu |
| Q15 | (Mới) Cách cung cấp điểm mốc | Agent chú thích + vẽ lại để tự kiểm + lưu JSON (4.9); UI cho người dùng chỉnh điểm để sau. Đo sai số chú thích ở S10 trước khi tin tỷ lệ. Cần owner đồng ý bỏ UI chỉnh điểm khỏi v1 |
| Q16 | (Mới) Phạm vi/thứ tự của nhóm so khớp tham chiếu | Ngoài MVP; làm T22–T24 + T28 trước (không dịch vụ ngoài), T25/T26 sau Q14/S10, T27 chỉ khi S10 chứng minh cần. `rig_auto` chỉ humanoid. Cần owner xác nhận thứ tự và ngưỡng đề xuất ở S10 |

Đã chốt ngày 2026-10-30: **Q1, Q3, Q9** (Q2 suy ra từ Q1). Còn cần owner: **Q11**, và nhóm so khớp tham chiếu **Q12–Q16** (đều là khuyến nghị, chưa chốt).

## 11. Chưa kiểm chứng (UNVERIFIED)

- Mọi hành vi `bpy` ở đây (không có Blender trên máy): timer vs modal/render; `get_rna_type()` đủ thông tin cho mọi operator; `temp_override` với từng vùng; `sculpt.brush_stroke` với `EXEC_DEFAULT`; chụp offscreen; `ed.undo_*` từ timer; `wm.open_mainfile` từ timer; phiên bản Python theo bản Blender; số operator thật.
- Danh sách tên operator trong 5.3 và ánh xạ phiên bản 4.7 là kiến thức chung, chưa đối chiếu chỉ mục thật.
- Windows: `SO_EXCLUSIVEADDRUSE` từ Python của Blender; ACL tệp cấu hình; `\\?\` và junction trong bộ kiểm đường dẫn.
- Hook `Stop` có chặn được kết thúc lượt hay không. `mcpDrivers.ts` không có chuỗi `roots` (đã grep), nên cơ chế đặt gốc dùng kênh admin của Main, không dựa MCP roots.
- Đã đọc và mở rộng (T3, 2026-10-30): luật `mcpSourceRuntime.ts` cho `node` trong gói connector. Chưa đọc kỹ: nơi `PostToolUse`/audit receipt của run ghi tool connector (đã ghi TARGET ở `connectors-design.md` mục 10).
- Tác dụng của `BLENDERMCP_NO_UPDATE_CHECK` với add-on cũ khi người dùng tự mở Blender (từ 10.1).
- Các con số: trần 4/8 MiB khung, 2 MiB ảnh, 64 hàng, 200 bước, hạn 60/600/900 s, 10 checkpoint/512 MiB, 20 job/s là đề xuất, chưa đo.
- Kích thước thật của map 30 tool và token của phản hồi `ops_search`.
- Fork add-on (Q1): chưa chạy thử trên Blender; chưa kiểm các nhánh 4.0+ trên 3.6 (S9); chưa đọc nội dung `LICENSE` để chốt chuỗi ghi công chính xác trong `NOTICE`.
- Thư mục `Documents` có bị chuyển hướng (OneDrive) và `app.getPath('documents')` trả đúng chỗ trên máy người dùng không (Q9).
- Nhóm so khớp tham chiếu (4.9, 4.10, 6.5, T22–T28, S10, Q12–Q16): **toàn bộ chưa kiểm chứng**. Cụ thể: Empty IMAGE trực giao và khoá hiển thị; dựng bóng Workbench flat đúng góc camera trực giao khớp ảnh; trích mặt nạ từ ảnh thật; IoU/ngưỡng có tương quan với cảm nhận "giống" hay không; sai số chú thích điểm mốc của agent; `auto_project` bắn tia; Rigify (bật được từ timer, tên operator, khác biệt 3.6/4.2/5.x, Text datablock auto-run); quadriflow/remesh cho topology dùng được; chất lượng/topology/giá/điều khoản của mọi dịch vụ sinh 3D; giấy phép các nguồn lưới nền; khoảng cách chất lượng "1–2 điểm" của owner và mọi mức trong 6.5; các ngưỡng IoU/tỷ lệ ở S10 (đề xuất); cơ chế đồng ý từng lần trong hộp thoại hiện có; số tool ~35 và kích thước map.
- Nhãn trạng thái toàn tài liệu: **TARGET**; chỉ các dòng ở mục 2 có bằng chứng code là CURRENT.
