# Thiết kế trước đây: Tool Map + Batch Search (đã hủy triển khai trùng lặp)

**SUPERSEDED / rollback (2026-10-30).** Theo quyết định mới nhất của owner, các nhánh `capabilityMap/batchSearch.ts`, `mapBuilder.ts`, `sessionCache.ts`, `fingerprint.ts` được gỡ bỏ vì chồng lấn ToolSelector hoặc chưa kết nối runtime. `tools_search` quay lại hợp đồng `{query}` với shortlist top-k, `tools_guide` dùng renderer built-in hiện hữu. Không triển khai tiếp T1–T13 theo thiết kế bên dưới khi chưa có quyết định kiến trúc mới. Những mô tả CURRENT/PARTIAL/TARGET ở phần còn lại chỉ là bản thiết kế lịch sử, **không còn phản ánh code hiện tại**.

**CURRENT sau rollback:** ToolSelector (`toolselect/toolSelector.ts`), `tools_search`, `tools_guide`, `tools_recall`, `skills_*`, plugin map/connect và các cổng permission cũ vẫn giữ. `registryCatalog.ts` vẫn cung cấp metadata MCP cho catalog gốc thông qua `toolselect/wiring.ts`; khám phá metadata không tự cấp quyền, không tự kết nối. Schema của CLI cần ToolSearch hiện hữu. Không có bảo đảm proxy `tools_call`.

Đường dẫn tính từ `packages/desktop/src/`, dạng `file:dòng` (đọc 2026-10-28). Nhãn CURRENT/PARTIAL/TARGET theo `AGENTS.md` mục 2.

## 1. Quyết định của owner và nguyên tắc

1. Model **luôn** nhận một "map" gọn trong context cho mọi nguồn khả dụng: tool built-in, tool MCP/kết nối, skill, mục do plugin/package cung cấp, command. Mỗi dòng = TÊN CHÍNH XÁC + KHI NÀO DÙNG (hướng dẫn dùng, không phải schema).
2. Model gọi **một** tool tìm kiếm **một lần** với nhiều tên/truy vấn (kiểu `select:a,b,c` cộng văn bản tự do). Một phản hồi trả đủ để dùng: schema tool, thân skill (có ngân sách), schema tool MCP, ghi chú approval.
3. Mọi thứ đã lấy được **cache theo phiên** (hội thoại), không lấy lần hai.
4. Không còn bậc thang nhiều bước (nay: `tools_search` -> `plugin map` -> `plugin connect` -> `ToolSearch`).

Ràng buộc an toàn (không thương lượng): map và search **không cấp quyền**. Mọi lần chạy tool vẫn qua đúng cổng dùng chung (`connectors/gate.ts` + hook + permission mode). Mô tả tool của bên thứ ba là dữ liệu không tin cậy. Hiểu người dùng không phải ủy quyền (AGENTS mục 4).

### Luồng đích

```
 Lượt chat bắt đầu
   |  Main dựng MAP (tĩnh: tool built-in trong system prompt; động: skill/MCP/plugin/command
   |  trong prelude của lượt, sắp theo Laya toolSchema + độ liên quan)        [mục 3]
   v
 Model đọc map, chọn tên cần dùng
   |  MỘT lần: tools_search { select:[...], queries:[...] }                   [mục 4]
   v
 Main (selector host) ---> SessionCache (theo hội thoại) --hit--> trả ngay    [mục 6]
   |  miss: lấy schema (ToolMap sống / cache registry), đọc SKILL.md (ngân sách), gói/command
   |  luôn TÍNH LẠI: state (enabled/connected), approval (gate), phạm vi (toolPatterns)
   v
 Phản hồi 1 JSON: items[{schema|body, state, approval, how}], missing[], blocked[], budget
   |
   +-- how=direct ........... tool đã gắn vào run: model gọi thẳng (qua cổng như cũ)
   +-- how=via_tools_call .... tools_call{id,arguments} -> authorizeToolCall (CÙNG cổng)
   |                           -> McpClientPool -> kết quả                     [mục 5]
   +-- how=doc ............... skill/command: chỉ là chỉ dẫn, không chạy gì
```

## 2. Hiện trạng (kiểm chứng bằng đọc code) và phần tái dùng

| Mảnh | File:dòng | Hành vi hiện tại | Quyết định |
| --- | --- | --- | --- |
| Kiểu nguồn catalog | `toolselect/catalogTypes.ts:16,23` | `CatalogSource = 'skill' or 'mcpTool'`; entry chỉ id/name/description/keywords/server | MỞ RỘNG |
| Catalog | `toolselect/catalog.ts:72-105` | Cache một mảng; hai loader; skill thắng khi trùng id; có hook `persist` nhưng wiring không dùng | TÁI DÙNG |
| Tool built-in | `toolselect/builtinToolCatalog.ts:18-561` | Hơn 100 mục tĩnh, mô tả ngắn + keywords (vi/en) | TÁI DÙNG làm nguồn "khi nào dùng" |
| Nhóm/guide | `builtinToolCatalog.ts:564-714` | `GUIDE_GROUPS`, `renderToolNameGuide` (:644), `renderSurfaceToolGuide` (:693, cắt mục đích 48 ký tự), `toolNameAllowed` (:668) | TÁI DÙNG group/allow; THAY bộ render bằng map builder |
| Wiring catalog | `toolselect/wiring.ts:313-343` | `loadMcpTools` chỉ trả tool built-in (:328): **tool MCP của registry/package KHÔNG có trong catalog** | THAY (thêm nguồn tool MCP) |
| Pool ứng viên | `wiring.ts:126-187`, `capabilitySelect.ts:28` | Skill, package, server MCP, hook; có `enabled/approved/runsCode/attached` | TÁI DÙNG (state) |
| Bộ chọn | `toolselect/toolSelector.ts:98-125` | keyword top-5 (+semantic tuỳ chọn) | TÁI DÙNG `shortlist` cho `queries` |
| `tools_search` | `resources/builtinMcp/toolSelectorServer.ts:92-139` | Input `query`; trả mảng `{id,name,source,score,reason}` (:113-119), KHÔNG schema/thân | MỞ RỘNG (mục 4) |
| `tools_guide`, `tools_recall` | `toolSelectorServer.ts:141,154` | Tên tool theo nhóm / nhớ lựa chọn cũ | GIỮ (guide thành alias của map) |
| `skills_*` | `toolSelectorServer.ts:189-294` | `skills_read` đọc SKILL.md/resource; `skills_select` giữ `selected` theo kết nối SSE (:85) | GIỮ `skills_read`; `skills_select` thành alias |
| `plugin` map/connect | `toolSelectorServer.ts:296`, `builtinMcp/capabilityFallback.ts:99,158,193` | Map 4096B (:20); connect chỉ ghi activation, **có hiệu lực lượt sau** (:32-47) | THAY; giữ alias một phiên bản |
| Làm sạch text | `capabilityFallback.ts:62` (`safeCatalogText`) | Bỏ control char, che secret, cắt độ dài | TÁI DÙNG (chuyển sang module chung) |
| Laya toolSchema | `chatPipeline/stages/toolSchemaStage.ts:78-137` | Chọn nhóm (`capabilityIds`, ngưỡng 0.85 :53, tối đa 16 :31), thêm hint tên tool (:120-123) | TÁI DÙNG làm tín hiệu SẮP XẾP/mở rộng map; bỏ hint riêng |
| Gắn plugin | `capabilitySelect.ts:311,404`, `nativeConversation/bridge.ts:405-419` | Tối đa 4 server gắn eager/lượt; text bậc thang (`PROTOCOL_LINE` :232,:239) | THAY text bậc thang bằng map |
| System prompt Tomny CLI | `experimentalCore/adapters/tomnyCoreAdapter.ts:1400-1455` | Guide tên tool (:1406,:1444); "nạp schema bằng MỘT ToolSearch" (:1425) | THAY guide bằng lớp map tĩnh |
| Prelude mọi adapter | `experimentalCore/experimentalCoreRuntime.ts:2306-2334` (`surfacePrelude`) | Ghép contract, harness, memory, hook vào đầu prompt cho mọi giao thức | ĐIỂM TIÊM lớp map động |
| Cổng connector | `connectors/gate.ts:71`, `consent.ts:119`, `toolClass.ts:43`, `toolIndex.ts:80` | read/write/destructive/code-execution; fail-closed; **chỉ phân loại tool của server `pkgconn:`** (toolIndex.ts:82-92), còn lại trả `none` | TÁI DÙNG nguyên trạng |
| Cổng dùng chung | `experimentalCoreRuntime.ts:1368-1452` (`hookedPermission`) | Native: `preToolUse` (:1435); khác: đầu `requestPermission` (:1394). Cổng connector chạy trước hook | TRÍCH `authorizeToolCall` (T7) |
| Dispatcher workflow | `agentRuntime/agentMesh/workflow/dispatcher.ts:21,29,116-204` | Chỉ loopback; `describe` cắt 12000B (:181); `invoke` timeout 60s (:199); cấm `tools_*`, `workflow_*`, `agent_*`, `tomny_secret_*` | MẪU cho McpClientPool |
| Host selector | `toolselect/toolSelectorMcpHost.ts:26-62`, `experimentalCore/electronSurfaceCapabilityHosts.ts:111-130`, `toolScope.ts:12` | Một host loopback có bearer; mỗi kết nối SSE mang `scope` + `conversation`; tối đa 256 scope | TÁI DÙNG (chỗ đặt cache/run registry) |
| Registry MCP | `common/config/storage.ts:726-778`, `resources/mcpRegistry/packageMcpSync.ts:151-256` | `IMcpServer.tools[]` có `input_schema`; id `pkgconn:<pkg>:<conn>`; **không có sự kiện thay đổi** | Dùng `tools[]` làm nguồn schema; cần fingerprint |
| Omni gateway | `omni-gateway/omniBootstrap.ts:29` | `COMPACT_GUIDE` 7 dòng | Ngoài P1 (T13 tuỳ chọn) |

Xung đột với tài liệu chuẩn: `docs/core/tool-vocabulary.md` (đoạn CURRENT 2026-10-07) nói schema nạp bằng **một ToolSearch** của CLI và `tools_search` chỉ là helper. Thiết kế này đổi vai trò đó; cập nhật tài liệu trong cùng thay đổi (T12).

## 3. Đặc tả MAP

### 3.1 Định dạng dòng theo nguồn

| Nguồn | Dòng | Ghi chú |
| --- | --- | --- |
| Tool built-in | `ten_chinh_xac: khi nào dùng` (<= 64 B) | Gom theo nhóm `GUIDE_GROUPS`, tiêu đề `## <label> (n)` |
| Tool MCP/kết nối | `mcp__<server>__<tool>: khi nào dùng` (<= 72 B) | Tiêu đề server: `## <server> [pkg:<id>] <state> (n tools)`; state = `connected`, `not-connected`, `needs-approval` |
| Skill | `skill:<name>: khi nào dùng` (<= 100 B) | Skill của package xếp dưới dòng `package:<id>` |
| Package/plugin | `package:<id> (a skill, b tool, c hook, d cmd): mô tả` | Hook chỉ đếm (tự chạy theo sự kiện, model không gọi) |
| Command | `cmd:<pkg>/<chương trình>: khi nào dùng` | Chương trình CLI do package cung cấp (`tomny_package_cli`, `agentMesh/mcp/coreWorkspaceServer.ts:513`) |

- Cờ cuối dòng (thông tin, KHÔNG phải cấp quyền): `!` = hỏi mỗi lần (destructive/code-execution), `w` = hỏi một lần/hội thoại (write); không cờ = read hoặc permission mode quyết định. Chỉ gắn cho tool đã được gate phân loại.
- "Khi nào dùng" lấy từ mô tả ngắn có sẵn (built-in) hoặc câu đầu mô tả (bên thứ ba, đã làm sạch, mục 7). Không chứa URL, command, header, env.

### 3.2 Ngân sách và tràn

Hai lớp để prompt cache ổn định:

| Lớp | Nội dung | Vị trí tiêm | Mềm / cứng |
| --- | --- | --- | --- |
| S (tĩnh) | Tool built-in theo `toolPatterns` của surface | System prompt (`tomnyCoreAdapter.ts:1444`) | 2.5 KB / 3.5 KB |
| D1 | Server MCP + tool, package | Prelude lượt (`experimentalCoreRuntime.ts:2323`) | 1.5 KB / 2.5 KB |
| D2 | Skill | Prelude lượt | 1.5 KB / 2 KB |
| D3 | Command + mục khác | Prelude lượt | 0.5 KB / 1 KB |
| Tổng | | | **6 KB / 8 KB** (nay 4096 B, chỉ skill/plugin/hook) |

Các số là đề xuất, chưa đo token thật (U7). Lớp S phải là hàm thuần của (surface, patterns) để giữ cache prompt.

Thuật toán tràn (theo thứ tự, dừng khi vừa trần):
1. Nén dòng: bỏ phần "khi nào" của mục ít liên quan (chỉ tên), giữ tên chính xác.
2. Gom theo server/package: tiêu đề + đếm + tên tool (không mô tả) cho nhóm không nằm trong `capabilityIds` của Laya toolSchema (`toolSchemaStage.ts:34`) và không `attached`.
3. Top-N theo liên quan: skill và tool MCP xếp theo điểm (`keywordFilter` + tín hiệu Laya) với yêu cầu của lượt; N mặc định 12 skill, 8 tool/server; phần còn lại thành `... +k mục nữa (tìm: server:<tên>)`.
4. Mục `attached`/ghim bởi assistant giữ trước (theo `ATTACHED_LIMITS`, `capabilitySelect.ts:69`).
5. Không cắt giữa dòng; dòng đuôi luôn có số mục ẩn (như `capabilityFallback.ts:123`).

### 3.3 Khi nào dựng lại

| Sự kiện | Cách phát hiện | Hành động |
| --- | --- | --- |
| Đầu mỗi lượt | luôn | Dựng lại lớp D từ snapshot catalog (rẻ); lớp S chỉ đổi khi hash patterns đổi |
| Server MCP thêm/xoá/bật/tắt/cập nhật; kết nối package bật/tắt | fingerprint registry (6.3) | Lượt kế tiếp thấy map mới |
| Skill thêm/xoá/sửa; `exclude_auto_inject_skills` đổi | fingerprint thư mục skill | như trên |
| Surface/toolPatterns đổi | hash patterns (`toolScope.ts:13`) | Dựng lại lớp S |
| Laya toolSchema trả nhóm khác | mỗi lượt | Chỉ đổi THỨ TỰ/mở rộng nhóm, không thêm khả năng |

### 3.4 Nơi tiêm theo runtime

| Runtime | Lớp S | Lớp D |
| --- | --- | --- |
| Tomny CLI (`tomny-json-stream`) | `tomnySurfaceSystemPrompt` (:1400) | `surfacePrelude` (:2323) |
| ACP (Claude Code...), Codex app-server | Chưa thấy system prompt do Tomny sở hữu (U2) -> đưa cả S vào `surfacePrelude` | `surfacePrelude` |
| Chat thường (native conversation) | như Tomny CLI | thay `capabilityTurn.hint`, `attachedHint`, `packageAttachment.hint` (`bridge.ts:419`) bằng một khối map; tránh tiêm đôi (U6) |
| Omni gateway (client IDE ngoài) | không đổi P1 | không đổi P1 |

Một hàm duy nhất ở Main, `buildCapabilityMap({conversationId, patterns, request, layaCapabilityIds})`; mọi điểm tiêm gọi hàm này.

## 4. Đặc tả SEARCH (batch)

### 4.1 Tên tool: khuyến nghị mở rộng `tools_search`

| Phương án | Ưu | Nhược |
| --- | --- | --- |
| **Mở rộng `tools_search` (khuyến nghị)** | Tên đã nằm trong patterns (`agentRuntime/surfaceRegistry/defaults.ts:67`), preflight (`tomnyCoreAdapter.ts:919`), danh sách cấm của workflow (`dispatcher.ts:23`), `experimentalCore/preActionDecisionGate.ts:29`, harness và prompt; không va tên `ToolSearch` gốc của CLI | Đổi dạng trả về |
| Tên mới (`tools_fetch`) | Hợp đồng sạch | Phải sửa mọi danh sách trên và dạy lại thói quen model |

Tương thích: input cũ `{query}` vẫn hợp lệ (= `queries:[query]`). Output đổi từ mảng sang object nhưng mỗi kết quả giữ `id,name,source,score,reason`; grep `src/` không thấy code nào parse output này ngoài model.

### 4.2 Input

```
tools_search({
  select?:  string[],   // tên chính xác, tối đa 16; cũng nhận chuỗi "select:a,b,c" trong query
  queries?: string[],   // văn bản tự do, tối đa 6, mỗi cái <= 200 ký tự
  query?:   string,     // tương thích cũ
  refresh?: boolean,    // bỏ stub "đã giao", gửi lại đầy đủ (không bỏ cache nguồn)
  max_bytes?: number    // <= 64 KB, mặc định 32 KB
})
```

Ngữ pháp `select`: tên tool trần (`tomny_read`), `mcp__server__tool`, `server:<tên>` (mọi tool của server; > 4 tool thì chỉ trả tên + mô tả ngắn), `skill:<name>`, `package:<id>`, `cmd:<pkg>/<prog>`, `group:<alias>` (`ide`, `browser`...). `select` khớp chính xác (gợi ý gần đúng kiểu `closeMatches`); `queries` xếp hạng bằng `shortlist` (top 3/query, gộp, khử trùng). Ưu tiên ngân sách: `select` trước, rồi `queries`.

### 4.3 Output

```
{ items:[{ id, kind, name, source, score?, reason?,
           state: ready | needs_approval | disabled | not_connected | schema_unknown,
           how:   direct | via_tools_call | doc,
           approval: { class: read|write|destructive|code-execution|unclassified,
                       ask: never|once_per_conversation|every_call|permission_mode,
                       source: manifest|annotation|default|none },
           origin: { type: builtin|custom|extension|package|registry, packageId?, trust? },
           untrusted: true, schema?, body?, resources?, cached, delivered?, truncated? }],
  missing:[{ ask, reason, closest:[] }],  blocked:[{ id, state, hint }],
  budget:{ used, max, deferredIds:[] }, notes:[] }
```

| Loại | Nội dung trả | Ngân sách và cắt |
| --- | --- | --- |
| Tool (built-in và MCP) | mô tả (<= 600 B, làm sạch), `inputSchema`; `approval` từ gate (`classifyConnectorTool`) hoặc `unclassified/permission_mode` khi tool không thuộc connector (toolIndex.ts:82-92) | Schema <= 8 KB: nếu vượt, rút `description` thuộc tính còn 120 B, bỏ `examples`; vẫn > 12 KB thì `schemaOmitted:true` (như `dispatcher.ts:181`) |
| Skill | thân `SKILL.md` + `resources[]` (đường dẫn tương đối được liên kết trong thân, <= 12; đọc tiếp bằng `skills_read name+resource`) | 12 KB/skill (24 KB nếu chỉ một skill); trần đọc 128 KB (`resources/nativePlatform/skillCatalog.ts:37`); vượt thì cắt ở ranh giới dòng + `truncated:{bytes}` |
| Command | chương trình CLI của package: tên, tham số cố định, `ask:every_call`; lệnh prompt dành cho người dùng chỉ ghi `how:doc` (Q5) | <= 1 KB/mục |
| Package | danh sách thành viên (skill, tên tool, đếm hook), không thân | <= 1 KB/mục |
| Hook | chỉ đếm, không bao giờ trả nội dung | |

Tổng phản hồi: mặc định 32 KB, cứng 64 KB (~16k token). Khi hết: mục còn lại vào `budget.deferredIds` ("gọi lại với select:[...]"). Mỗi mục được yêu cầu luôn có tối thiểu `id,state,approval` kể cả khi thân bị bỏ; không cắt âm thầm.

Báo thiếu/bị chặn, KHÔNG bật hộ:
- `disabled` / `needs_approval` / `not_connected` / `schema_unknown`: trả tên + state + gợi ý ("người dùng bật/duyệt/Test kết nối trong Settings"). Không schema. Không gọi `activateCapability`.
- Ngoài `toolPatterns` hoặc không tồn tại: cùng một thông báo `missing` (không phân biệt, tránh dò quyền). Gợi ý gần đúng chỉ lấy từ tập tên đã được phép.

Giữ `tools_guide` (alias của map nhóm), `tools_recall`, `skills_read`. `plugin` thành alias: `map` trả map; `connect` trả như `select` kèm ghi chú "không cần connect" (bỏ ở T10).

## 5. Dùng tool đã lấy trong cùng lượt

### 5.1 Từng runtime (đã đọc code)

| Runtime | Cách tool đến model | Thêm giữa lượt? | Hệ quả |
| --- | --- | --- | --- |
| Tomny CLI (`tomny-json-stream`) | `add_mcp_server` lúc `ready` (`tomnyCoreAdapter.ts:1816-1830`), `deferred` mặc định true (:1386); `ToolSearch` gốc nạp schema deferred và giữ trong lượt (`surfaceRegistry/harnesses.ts:32`). Mọi `tool_request` đi qua host (:1852) | Thêm server giữa lượt: U1. `ToolSearch` gốc nạp được trong lượt | Server đã gắn eager (`nativeConversation/service.ts:370`): gọi thẳng. Tool built-in deferred: phải nạp bằng `ToolSearch` gốc (lần gọi thứ hai) hoặc đi qua `tools_call` |
| ACP (Claude Code...) | `newSession({mcpServers})` (`adapters/acpCoreAdapter.ts:398`); Tomny chỉ thấy tool qua permission request (`experimentalCoreRuntime.ts:1364`) | Không theo giao thức tạo phiên (U2) | Tool ngoài danh sách gắn: bắt buộc `tools_call` |
| Codex app-server | `config.mcp_servers` lúc bắt đầu (`adapters/codexAppServerAdapter.ts:76,229`) | Không (U2) | như ACP |
| loopback-openai, remote, openclaw | chưa đọc (U3) | không rõ | coi như cần `tools_call` |

Kết luận: cần proxy `tools_call` cho mọi tool không gắn sẵn vào run, ở cả ba nhóm. Tool đã gắn sẵn thì `how:direct` (không qua proxy, tránh hai đường chạy cho một tool). Với Tomny CLI, tool built-in deferred: P1 trả kèm chuỗi nạp sẵn `loadWith:"ToolSearch ten1 ten2"` hoặc `how:via_tools_call`; chốt sau spike S-1 (T9, Q6).

### 5.2 `tools_call({ id, arguments })`

Thứ tự bắt buộc (lỗi ở bước nào dừng ở bước đó, trả lý do cho model):
1. `id` phải là mục `tools_search` đã trả `state:ready, how:via_tools_call` trong hội thoại này (sổ "đã giao", mục 6) và còn trong `toolPatterns`; không thuộc tập cấm `tools_*`, `tools_call`, `workflow_*`, `agent_*`, `tomny_secret_*` (như `dispatcher.ts:21`).
2. Kiểm `arguments` theo schema đã cache; `hasPlaceholderRef(arguments)` bị từ chối ở v1 (như `dispatcher.ts:198`).
3. **`authorizeToolCall(requestId, {tool:'mcp__srv__tool', input})`** = logic ở `experimentalCoreRuntime.ts:1394-1431`: `connectorGate.evaluate` -> PreToolUse hook -> permission mode/grant/prompt (danh tính của tool bên trong) -> `recordAnswer`. Áp cho CẢ adapter native, vì `preToolUse` (:1435) chỉ thấy tên `tools_call`, không thấy tool bên trong. Prompt hiển thị tên tool bên trong và `previewConnectorCall`.
4. Chỉ sau khi được duyệt mới kết nối: `McpClientPool` (Main) dựng transport từ registry, không từ đầu vào của model; secret qua `resolvePackageMcpTransport` (`packageMcpSync.ts:308`); connect 10s, call 60s, hủy theo `AbortSignal` của run; stdio chỉ cho server `enabled` và `connected` ở lần test; đóng khi nhàn rỗi 5 phút hoặc hết hội thoại; tối đa 4 client/hội thoại.
5. Trước khi chạy so hash schema sống với hash đã giao; lệch thì từ chối và bảo `tools_search select` lại (chống đổi mô tả sau duyệt).
6. Kết quả: cắt <= 32 KB, che secret (`redactSecretText`), phát sự kiện `tool-call`/`tool-result` mang tên tool bên trong (như `onStep` workflow, runtime :2142), PostToolUse, ghi audit.

Run không có người (cron, workflow): cổng đã từ chối `code-execution`/`destructive` qua `automationRun` (`gate.ts:77`); `tools_call` thừa hưởng nguyên trạng.

## 6. Cache theo phiên

### 6.1 Hai thứ khác nhau

| Thứ | Ý nghĩa | Tồn tại |
| --- | --- | --- |
| Cache nguồn (SourceCache) | Nội dung bất biến lấy từ nguồn: schema, mô tả, thân SKILL.md, tools/list sống | Cả hội thoại |
| Sổ "đã giao" (DeliveredLedger) | Mục nào đã gửi cho model; chọn lại trả stub `{id,state,approval,delivered:true}`, trừ `refresh:true` | Theo kết nối CLI hiện tại (`createToolSelectorServer`, `toolSelectorMcpHost.ts:46`); reset khi CLI khởi động lại |

### 6.2 Khoá, nội dung, giới hạn

- Khoá: `conversationId` (Main suy ra, `toolSelectorMcpHost.ts:49`; không có thì `run:<sessionId>`) / `scopeHash` (`toolScope.ts:13`) / `kind:id` / `fingerprint` nguồn.
- Nội dung: `{payload, bytes, fetchedAt, fingerprint, descHash}`. **Không** cache: trạng thái bật/kết nối, approval class, cờ consent (tính lại mỗi lần từ registry và gate vì "Allow scripts" hay ghi nhớ write đổi giữa chừng, `consent.ts:97-103`).
- Giới hạn: mỗi mục <= 128 KB; mỗi hội thoại <= 1 MB / 256 mục (LRU); tối đa 32 hội thoại (cùng kiểu `MAX_SCOPES`, `MAX_CACHED_POOLS`); nhàn rỗi 2 giờ thì bỏ.
- Chỉ ở bộ nhớ Main, không ghi đĩa, cô lập theo hội thoại.
- Không secret: chỉ lưu schema/mô tả/thân skill đã qua `safeCatalogText` và mẫu che secret; không bao giờ lưu transport, header, env, đầu ra tool.

### 6.3 Vô hiệu hoá

| Điều kiện | Phát hiện | Hành động |
| --- | --- | --- |
| Server MCP thêm/xoá/bật/tắt/sửa; kết nối package bật/tắt; trust hoặc duyệt đổi | Registry không có sự kiện (đã grep `mcpRegistry/`). Dùng fingerprint = hash(id, enabled, updated_at, last_test_status, last_test_at) so mỗi lần search/build map (TTL 8s như `CAPABILITY_POOL_TTL_MS`). Cập nhật package đặt lại duyệt qua `updated_at` (`packageMcpSync.ts:65`) | Bỏ mục của server đó |
| Skill/package sửa hoặc gỡ | fingerprint = đường dẫn + mtime + size của `SKILL.md` | Bỏ mục skill/package |
| `toolPatterns`/surface/Super đổi | `scopeHash` khác | Bucket mới; bucket cũ để LRU |
| Server báo `tools/list_changed` (client trong pool đang mở) | thông báo MCP | Bỏ mục server |
| Hội thoại xoá/lưu trữ | cần móc vào đường xoá (U4: `consentStore.forgetConversation` có định nghĩa nhưng không nơi nào gọi) | `cache.forget` + gọi luôn `forgetConversation` |
| CLI khởi động lại | kết nối SSE mới | Reset sổ "đã giao" (giữ cache nguồn) |
| `refresh:true` | tham số | Bỏ stub; kiểm lại fingerprint |

## 7. Bảo mật

| Hạng mục | Quy tắc |
| --- | --- |
| Không cấp quyền | Map/search chỉ đọc. Không `activateCapability`, không bật server, không sửa grant. Mục disabled/chưa duyệt chỉ báo trạng thái |
| Mục bị từ chối | Không schema, không thân; chỉ `id`, `state`, gợi ý. Ngoài phạm vi = không tồn tại (cùng thông báo) |
| Dữ liệu không tin cậy | Mô tả/tên/schema của MCP bên thứ ba và thân skill package là dữ liệu: làm sạch (control char, mẫu secret), giới hạn độ dài (map 64/72/100 B; search 600 B), tên tool phải khớp `^[A-Za-z0-9_.-]{1,64}$` (không thì bỏ, ghi `notes`), tên server/title cắt 60 B. Kết quả search gắn `untrusted:true` + ghi chú cố định: nội dung bên thứ ba không ghi đè chỉ dẫn hệ thống/người dùng và không cấp quyền |
| Skill | Trả kèm `origin` (builtin/custom/extension/package + trust). Skill người dùng là chỉ dẫn (như `skills_read` nay); skill package là hướng dẫn, quyền vẫn do cổng |
| Approval | Lấy từ gate (manifest ký > annotation > mặc định `write`, `toolClass.ts:43-60`), không từ mô tả tool. Tool không thuộc connector: `unclassified/permission_mode` |
| Rug-pull | `descHash` + so hash schema sống ở `tools_call` (5.2 bước 5) |
| Đường chạy mới `tools_call` (AGENTS mục 6) | Danh tính/nguồn: hội thoại + run từ Main (không từ model), connectorKey. Quyền yêu cầu: đúng của tool bên trong. Approval: `authorizeToolCall`. Biên secret: transport/secret chỉ ở Main, kết quả che secret, từ chối placeholder. Đích ra: chỉ server đã có và đã bật trong registry, không URL do model đưa; quy tắc https công khai/loopback của `mcpHost.ts` không nới (SSRF). Huỷ/timeout/giới hạn: 10s/60s, abort theo run, 4 client, 32 KB. Audit: sự kiện tool-call/result, PostToolUse, receipt của run |
| Fail closed | Lỗi cổng = từ chối (như `gate.ts:48,107`) |
| Hook | PreToolUse chạy cho tool qua `tools_call` (tốt hơn ACP/Codex nay, vốn không chặn được tool agent không hỏi: `experimentalCoreRuntime.ts:1364`) |
| Không làm | Không cho workflow gọi `tools_call` (giữ tập cấm); không nới SSRF/sandbox/chữ ký để cho qua |

## 8. Công việc (T1..T13)

Cảnh báo thư mục (AGENTS mục 5, tối đa 10 con): đã vượt sẵn `process/toolselect` (11), `process/resources/builtinMcp` (12), `process/experimentalCore` (12), `process/resources` (18), `process/services/chatPipeline` (11), `agentRuntime/agentMesh` (14), `process/` (42). **Không thêm file vào các thư mục này**; mã mới vào thư mục mới `process/capabilityMap/` (<= 10 con, `sources/` tính 1). Sửa file có sẵn thì được. `packages/desktop/tests` trống trong checkout này (U5); test mới đặt cạnh file nguồn (`*.test.ts`). i18n: mọi chuỗi mới hướng model/Main (tiếng Anh), không có chuỗi renderer nên không cần `i18n:types`/`check-i18n` (trừ khi sau này thêm UI).

| # | Việc | File chính | Test | i18n |
| --- | --- | --- | --- | --- |
| T1 | Mở rộng `CatalogSource` (`builtinTool`, `pluginTool`, `command`, `package`); loader tool MCP từ `IMcpServer.tools` (registry, package) | `toolselect/catalogTypes.ts`, `catalog.ts`, `wiring.ts:328` | unit: id không trùng; tool của server tắt không vào | không |
| T2 | Map builder: kiểu, ngân sách, nén/gom/top-N, làm sạch (chuyển `safeCatalogText`) | MỚI `capabilityMap/mapBuilder.ts`, `mapBudget.ts`, `sanitize.ts` | unit: tất định, tràn, làm sạch, tên sai bị bỏ, sắp theo Laya | không |
| T3 | Tiêm map: lớp S ở system prompt, lớp D ở `surfacePrelude`; bỏ text bậc thang và hint trùng; Laya chỉ còn sắp thứ tự | `tomnyCoreAdapter.ts:1400`, `experimentalCoreRuntime.ts:2323` (Integrator sở hữu), `capabilitySelect.ts:232,239`, `bridge.ts:419`, `toolSchemaStage.ts:120` | contract: mỗi runtime nhận map đúng một lần | không |
| T4 | SessionCache + DeliveredLedger + fingerprint | MỚI `capabilityMap/sessionCache.ts`, `fingerprint.ts` | unit: LRU, cô lập hội thoại, vô hiệu hoá, không lưu secret | không |
| T5 | Nguồn dữ liệu: schema (ToolMap sống của host loopback của run + cache registry), skill (`readSkill` + ngân sách + resource hint), command, package | MỚI `capabilityMap/sources/*` | unit + MCP in-memory | không |
| T6 | `tools_search` batch (select/queries/refresh/budget), missing/blocked đồng nhất; sửa preflight (`query` không bắt buộc khi có `select`) | `toolSelectorServer.ts:92`, `tomnyCoreAdapter.ts:919`; logic ở MỚI `capabilityMap/search.ts` | contract MCP: input cũ vẫn chạy; vượt ngân sách -> `deferredIds`; ngoài phạm vi giống không tồn tại | không |
| T7 | Run registry (requestId/conversationId -> servers, patterns, `authorizeToolCall`) nạp sau `resolveCapabilityHosts` (:2112); trích `authorizeToolCall` khỏi `hookedPermission` (:1368) cho cả hai đường | `experimentalCoreRuntime.ts` (Integrator), `toolselect/toolScope.ts` | contract: hành vi `hookedPermission` không đổi | không |
| T8 | `McpClientPool` + `tools_call` (nhạy cảm bảo mật, theo 5.2 và 7) | MỚI `capabilityMap/clientPool.ts`, `toolsCall.ts`; dùng chung `connect` với `dispatcher.ts:42` | contract + integration: từ chối khi disabled/ngoài phạm vi/hash lệch/placeholder; ask với write/destructive/code; không bypass hook/gate; timeout/huỷ; che secret | không |
| T9 | Spike S-1 (chỉ bằng chứng): CLI có nạp tool/server giữa lượt không; ACP/Claude Code có search deferred gốc không; chốt Q6 | ghi kết quả vào mục 10 | chạy tay + log | không |
| T10 | Bỏ `plugin connect`/activations sau một phiên bản; giữ alias `map` | `capabilityFallback.ts:29-47,158` | test alias | không |
| T11 | Hook kết thúc hội thoại: `cache.forget` + `forgetConversation` | đường xoá hội thoại (cần tìm, U4) | unit | không |
| T12 | Cập nhật tài liệu chuẩn: `core/tool-vocabulary.md` (đoạn CURRENT 2026-10-07), `core/chat-pipeline.md`, `FEATURE_STATUS.md`, `architecture/current.md` | docs | không | không |
| T13 | (Tuỳ chọn) map gọn cho Omni gateway qua `omni_get_active_guide`/`COMPACT_GUIDE` (:29) | `omni-gateway/*` | contract | không |

Thứ tự: T1 -> T2 -> T4 -> T5 -> T6 (search dùng được cho `how:doc`/`how:direct`) -> T3 (bật map) -> T9 -> T7 -> T8 (`tools_call`) -> T10/T11/T12. Mỗi bước cần bằng chứng riêng (AGENTS mục 7): `bun run lint`, `format:check`, `bunx tsc --noEmit`, `bun run test`; T7/T8 cần contract/integration test, không chỉ unit. Theo AGENTS mục 8: `experimentalCoreRuntime.ts` một chủ sở hữu (Integrator) trong một checkpoint.

## 9. Câu hỏi mở và khuyến nghị

| # | Câu hỏi | Khuyến nghị |
| --- | --- | --- |
| Q1 | Mở rộng `tools_search` hay tên mới? | Mở rộng (4.1) |
| Q2 | Chọn lại mục đã giao: gửi lại hay stub? Sau nén context model có thể mất schema | Stub + `refresh:true`; reset sổ khi CLI khởi động lại; tìm tín hiệu nén context (chưa kiểm chứng) |
| Q3 | Trần map 6/8 KB; đưa cả lớp S vào system prompt? | Có; đo token thật ở T2 rồi chỉnh |
| Q4 | Server stdio trong registry: proxy tự spawn bản thứ hai hay gắn native? | Gắn native tối đa 4 như nay; ngoài đó `tools_call` spawn SAU khi duyệt và chỉ khi đã `connected` ở lần test; schema lấy từ `IMcpServer.tools`, thiếu thì báo `schema_unknown` (không spawn để dò) |
| Q5 | Slash command có vào map không? | Không (người dùng gõ, Main khai triển, `common/chat/slash/types.ts:62`); chỉ đưa chương trình CLI của package |
| Q6 | Có ẩn `ToolSearch` gốc của Tomny CLI? | Giữ đến khi S-1 xong; nếu CLI nạp được giữa lượt thì host tự nạp sau `tools_search` (thật sự một lần gọi) |
| Q7 | Laya toolSchema có quyền ẩn mục khỏi map? | Không: chỉ sắp thứ tự/mở rộng; mọi mục được phép vẫn tìm được theo tên (nguyên tắc của `toolSchemaStage.ts:60-64`) |
| Q8 | Cache thân skill dùng chung giữa hội thoại? | Không (cô lập theo hội thoại); đọc lại rẻ |
| Q9 | Lớp D vào system prompt để cache prompt tốt hơn? | Không: đổi theo lượt; chỉ lớp S |

## 10. Chưa kiểm chứng (UNVERIFIED)

- U1: Mã nguồn Tomny CLI không có trong repo: chưa biết có nhận `add_mcp_server`/nạp tool giữa lượt, có chặn model gọi tên chưa nạp, và cách xếp hạng top-8 của `ToolSearch`.
- U2: Hành vi tìm tool/nạp deferred gốc và thêm MCP giữa phiên của Claude Code/Codex (chỉ thấy tham số lúc tạo phiên); ACP/Codex có system prompt do Tomny sở hữu hay không.
- U3: Adapter `loopback-openai`, `remote`, `openclaw-gateway` chưa đọc.
- U4: Đường xoá/lưu trữ hội thoại; `forgetConversation` không có nơi gọi.
- U5: `packages/desktop/tests` trống; không tìm thấy test hiện có cho toolselect/gate/capabilityFallback theo tên.
- U6: Chat thường có nhận cả hint ở `bridge.ts:419` lẫn `surfacePrelude` (:2323) hay chỉ một.
- U7: Kích thước schema thật của server built-in và số token; các trần là đề xuất.
- U8: Omni gateway có lộ selector hay không (chỉ đọc `omniBootstrap.ts`, đầu `omniGatewayProfile.ts`).
- U9: Độ tươi của `IMcpServer.tools` (điền khi test kết nối; chưa đọc `mcpRegistry.ts`).
- U10: Điểm gọi PostToolUse cho tool qua `tools_call` (cơ chế ở runtime :1454 chưa theo dõi hết).
- Phương pháp: đọc bằng Read/Grep/Glob gốc, không dùng `mtui map` (AGENTS mục 3 khuyến nghị cho file lớn); mọi thao tác ghi qua MTUI.
