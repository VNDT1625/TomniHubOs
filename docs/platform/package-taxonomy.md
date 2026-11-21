# Hệ Thống Phân Loại & Đặc Tả Toàn Diện Các Loại Package (Package Taxonomy & Architecture)

**Trạng thái:** `TARGET / CANONICAL SPECIFICATION`  
**Chủ đề:** Chuẩn hóa toàn bộ danh mục Package trong hệ sinh thái Store, cơ chế phân loại Repo-to-Package và ma trận quyền hạn Least Privilege.  
**Tài liệu liên quan:** [`docs/platform/packages.md`](packages.md), [`docs/core/chat-pipeline.md`](../core/chat-pipeline.md), [`docs/future/5-y-tuong-kien-truc-dot-pha.md`](../future/5-y-tuong-kien-truc-dot-pha.md), [`packages/desktop/src/process/automation/automationTypes.ts`](../../packages/desktop/src/process/automation/automationTypes.ts).

---

> **Hiện trạng host (CURRENT):** bản hiện tại chạy được gói `web-surface-app`, `ui-theme`, `ide-viewer`, `mcp-tool-server` và `agent-skill` (xem mục Agent Skill bên dưới). MCP server không có runtime riêng: gói khai báo `contributions.mcpServers` (một công thức `npx`/`uvx` kèm quyền `mcp.server.stdio`) và host thêm nó vào danh mục MCP ở trạng thái tắt cho người dùng tự bật. Các runtime của manifest vẫn chỉ là `sandboxed-web` và `trusted-react`. `/repotopackage` vẫn nhận diện các archetype còn lại nhưng từ chối đóng gói thay vì tạo một gói không chạy được. Chi tiết ở [Feature status](../FEATURE_STATUS.md).

## 0. Mô hình phân loại thống nhất (TARGET — quyết định thiết kế 2026-10-30)

**Một Package không có một nhãn phân loại duy nhất.** Không được trộn bốn trục sau:

| Trục                             | Trả lời                                                       | Nguồn dữ liệu                                                                                                                               | Tính chất                                                                                                |
| -------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Package type**                 | Artifact thuộc họ kỹ thuật nào?                               | `manifest.type`                                                                                                                             | **Một giá trị**, CURRENT: `app`, `ui`, `agent-capsule`                                                   |
| **Operational archetype**        | Package chạy/đóng góp theo cơ chế nào?                        | Phân tích source + contribution/ABI đã được host chấp nhận                                                                                  | Có thể nhiều vai trò; 7 nhóm ở mục 2 là **archetype thiết kế**, không phải bảy giá trị hợp lệ của `type` |
| **App categories**               | Người dùng tìm thấy app ở những lĩnh vực nào trong Store?     | Đề xuất: `presentation.categories`, `primaryCategory?` trong manifest v2; hiệu lực: `categories` trong mục catalog do Store ký (**TARGET**) | **Nhiều category đồng thời**                                                                             |
| **Capabilities / file handlers** | Core hay app khác có thể yêu cầu app thực hiện hành động nào? | Mục `provides` kind `file-handler`, `capability` (và các kind khác) của manifest v2 (**TARGET**)                                            | Nhiều capability độc lập, cần kiểm tra quyền và runtime                                                  |

Hình dạng manifest, các registry và quy tắc đọc/ghi thuộc [Chuẩn Manifest gói](package-manifest-standard.md). `tags` hiện có phục vụ từ khóa/tìm kiếm; không phải category được chuẩn hóa, capability hay permission. Quyền (`requires.permissions` trong v2) là lời xin có `reason` và `usedBy`; không phải bằng chứng cho khả năng chỉnh sửa. `modules` là vị trí ứng dụng có thể chạy; không đồng nghĩa với chức năng mà nó cung cấp. `aiAccess` v1 (trong v2 là `capability` có `exposure: agent`) chỉ mô tả các thao tác AI có thể đề nghị và **không tự cấp quyền AI**.

### 0.1. Multi-category cho App Package

- **TARGET:** `categories` là mảng mã category ổn định (tối đa 3 trong manifest); một app được liệt kê ở nhiều nhóm, không có quan hệ độc quyền. `primaryCategory` là mã **tùy chọn**, nếu có phải thuộc `categories`, chỉ dùng để chọn vị trí đại diện.
- Manifest chỉ mang category **đề xuất** của publisher. Category **hiệu lực** nằm trong mục catalog do Store ký, nên Store đổi hay gộp category mà không cần ký lại gói ([Chuẩn Manifest gói](package-manifest-standard.md) D15).
- Category thuộc **taxonomy registry được Store/Core quản trị và phiên bản hóa** (ID ổn định, tên hiển thị được địa phương hóa, trạng thái deprecated/alias). Không lấy chuỗi category tùy ý từ một package không tin cậy để tạo quyền hệ thống hoặc tự tạo nhóm chính thức.
- Một App Package có nhiều module vẫn dùng category ở mức **ứng dụng người dùng nhìn thấy**; chi tiết module/handler có `moduleId` riêng. `type: ui` hoặc `agent-capsule` không bắt buộc có app categories.
- Bộ category khởi đầu để khám phá Store (có thể bổ sung sau khi review): `productivity`, `documents`, `development`, `design-media`, `web-research`, `automation`, `data-knowledge`, `communication`, `utilities`. Đây là **đề xuất danh mục**, không phải dữ liệu registry đang chạy.
- Ví dụ: Tomny Editor thuộc `["documents", "productivity"]`; IDE thuộc `["development", "productivity"]`. Category không quyết định app có mở được `.docx` hay không.
- Khi không biết category, giữ nguyên metadata và hiển thị ở “Khác” thay vì coi unknown là quyền hợp lệ. Cài/gỡ app không đổi category của app khác.

### 0.2. Khả năng công khai khác với tính năng nội bộ

- **Public capability:** hành động mà Hub, app khác hoặc Agent có thể khám phá và gọi qua **ABI có version, schema và lifecycle**. ID hoặc là interface chung trong registry Core (ví dụ `document.export-pdf`, schema do Tomni sở hữu), hoặc là capability riêng `<packageId>/<tên>`. Khai báo capability không tạo ra khả năng chạy nếu host chưa chấp nhận handler tương ứng.
- **File handler:** đóng góp chuyên biệt gồm định dạng được hỗ trợ và `actions` (`view`/`edit`/`create`; xuất/chuyển đổi là capability), tham chiếu `moduleId`, phiên bản hợp đồng mở file, mức hỗ trợ (`fidelity`) và trạng thái sẵn sàng. Chỉ handler có `edit` mới đủ điều kiện cho nút **Edit**, sau khi host kiểm tra thực thi và quyền.
- **Internal feature:** toolbar, in đậm, shortcut, theme editor, bộ lọc trong ứng dụng... do app sở hữu. Không bắt buộc đưa từng nút vào Manifest.
- **Permission:** giấy phép thao tác tài nguyên, là lớp **khác** capability; ví dụ `workspace.write` không chứng minh app có UI Edit. ID quyền thuộc registry quyền của Core; chuỗi không có trong registry không bao giờ được cấp. AI còn cần capability có `exposure: agent` và consent/broker riêng.
- Khả năng đăng ký phải có hợp đồng kiểm tra được; host không suy đoán `edit` theo tên app, category, tags hoặc quyền ghi.

### 0.3. Ví dụ phân loại một ứng dụng (TARGET, rút gọn)

Bốn trục của Tomny Editor đọc từ một manifest v2:

| Trục                  | Giá trị                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| Package type          | `type: "app"`                                                                                                   |
| Operational archetype | IDE / Document Viewer (mục 2, nhóm 3), chạy như một Package App Surface                                         |
| App categories        | đề xuất `["documents", "productivity"]`, `primaryCategory: "documents"`; hiệu lực do Store gán                  |
| Capabilities          | `provides`: `app:document`, `file-handler:office` (`.docx`, `.xlsx`, `.pptx`), `capability:document.export-pdf` |

Manifest đầy đủ ở [Chuẩn Manifest gói §14](package-manifest-standard.md), ví dụ A. Schema strict v1 hiện tại chưa nhận các trường này. Đổi tên hiển thị thành **Tomny Editor** không mặc nhiên đổi package ID `com.tomni.document-studio`: mọi đổi ID cần kế hoạch nâng cấp/migration để không làm mất dữ liệu, trạng thái cài đặt hoặc liên kết.

**Chủ sở hữu hợp đồng:** [Chuẩn Manifest gói](package-manifest-standard.md) định nghĩa hình dạng manifest và các registry; [Package ABI](packages.md) định nghĩa registration, security và file-opening UX; [Product vision](../product/vision.md) định nghĩa hành vi người dùng; bảng bảy archetype phía dưới tiếp tục phục vụ Repo-to-Package, **không thay thế app categories**.

---

## 1. Nguyên Tắc Thiết Kế Cốt Lõi (Core Design Invariants)

Hệ sinh thái ứng dụng của TomniHubOS được xây dựng trên 3 ranh giới kỹ thuật bất di bất dịch:

1. **Phân định rõ ràng: "Text thuần" vs "Package thực thi (.tomny)":**
   - Những nội dung chỉ là văn bản (Prompt, Persona đóng vai, hướng dẫn Markdown) **tuyệt đối không đóng gói thành file nhị phân `.tomny`**. Chúng được gọi là **`Prompt Preset`** hoặc **`Persona Profile`** (lưu dạng file `.json`/`.md` nhẹ, dễ chia sẻ, không cần cài đặt).
   - Thứ được đóng gói thành `.tomny` **bắt buộc phải chứa mã nguồn, tài nguyên đồ họa, hoặc logic/quy trình thực thi (Executable Logic / State Machine / Code Assets)**.

2. **Tường lửa Cô lập (Sandbox Isolation & Least Privilege):**
   - Mã nguồn tải về từ bên ngoài (Store bên thứ ba, GitHub Repo) luôn được xem là **Untrusted Input**.
   - Mặc định 100% ứng dụng có giao diện phải chạy trong **`sandboxed-web`** (Iframe có cờ bảo vệ, zero quyền truy cập Node.js/Electron API của máy chủ). Quyền `trusted-react` chỉ dành riêng cho các thành phần First-Party cốt lõi đã qua kiểm duyệt an ninh.

3. **Tính Độc lập của Base Bundle:**
   - Nhân hệ điều hành TomniHubOS giữ kích thước siêu nhẹ. Mọi ứng dụng mở rộng (từ bảng vẽ, công cụ chat, trạm dữ liệu đến theme giao diện) đều tồn tại dưới dạng Package độc lập, có vòng đời cài đặt (`install`), cập nhật (`update`), tắt (`disable`) và gỡ bỏ (`uninstall`) sạch sẽ.

---

## 2. Bảy operational archetype của Repo-to-Package (không phải App Category)

Bảng dưới mô tả **cách chạy/đóng góp** theo ba tầng kỹ thuật. Nó không phải taxonomy Store, không bắt buộc một app chỉ thuộc một nhóm và **không bổ sung giá trị mới cho `manifest.type`**. Một số archetype còn là TARGET hoặc chưa được host chấp nhận; không được đóng gói/gán runtime giả để đi vòng qua schema hiện tại:

```text
┌────────────────────────────────────────────────────────────────────────┐
│ TẦNG 1: GIAO DIỆN & KHÔNG GIAN LÀM VIỆC (SURFACES & UI)                │
│  1. Web Surface App       ─── Ứng dụng độc lập có Icon trên Dock       │
│  2. UI Theme & Shell      ─── Tùy biến Theme, Skin, Layout của OS      │
│  3. IDE / Document Viewer ─── Subtab nhúng xem file trong Workspace    │
├────────────────────────────────────────────────────────────────────────┤
│ TẦNG 2: XỬ LÝ CHAT & TRÍ TUỆ AI (PIPELINE & AGENTS)                    │
│  4. Chat Stage Package    ─── Trạm kéo thả trong thanh Chat Pipeline   │
│  5. MCP Tool Server       ─── Cung cấp Function Calling cho AI         │
│  6. Workflow Capsule      ─── n8n-style Workflow: Code tuần tự + AI    │
├────────────────────────────────────────────────────────────────────────┤
│ TẦNG 3: DỊCH VỤ HỆ THỐNG (SYSTEM SERVICES & DAEMONS)                   │
│  7. Service Daemon        ─── Tiến trình nền mở cổng mạng (Admin Only) │
│  [X] Unsupported Native   ─── C++ kernel/driver ➔ TỪ CHỐI AN TOÀN      │
└────────────────────────────────────────────────────────────────────────┘
```

---

### Chi Tiết Từng Nhóm Package

#### 1. Web Surface App (`type: "app"`, `runtime: "sandboxed-web"`)

- **Bản chất:** Ứng dụng độc lập có giao diện người dùng hoàn chỉnh (Single Page Application - SPA).
- **Nơi xuất hiện:** Xuất hiện Icon trên thanh Dock / Menu ứng dụng của TomniHubOS; khi bấm vào sẽ mở một Tab/Surface độc lập.
- **Ví dụ thực tế:**
  - `excalidraw/excalidraw`: Bảng vẽ sơ đồ tư duy & kiến trúc.
  - `gchq/CyberChef`: Công cụ mã hóa, giải mã, hash, nén dữ liệu.
  - `AykutSarac/jsoncrack.com`: Trực quan hóa cấu trúc JSON thành đồ thị node.
  - `gabrielecirulli/2048`, `Calculator`: Mini app tiện ích và giải trí nhẹ.
- **Entrypoint & Runtime:** `index.html` trong Iframe `sandboxed-web`.
- **Quyền hạn mặc định:** `[]` (Chạy offline, zero-permission; tùy chọn xin `clipboard.read/write`).

#### 2. UI Theme & Shell Package (`type: "ui"`; data-only contribution, không có manifest runtime `in-process`)

- **Bản chất:** Gói tùy biến giao diện, diện mạo, bảng màu và bố cục của chính hệ điều hành TomniHubOS.
- **Nơi xuất hiện:** Áp dụng trực tiếp vào Shell của Hub OS (Menu Cài đặt Giao diện).
- **Tác động kỹ thuật:**
  - Ghi đè CSS Variables và Semantic Tokens của UnoCSS/Arco Design.
  - Tùy biến icon pack, phông chữ hệ thống.
  - Tùy biến bố cục thanh Sidebar, thanh Dock, hoặc nhúng thêm Widget đo tài nguyên CPU/RAM vào thanh trạng thái.
- **Ví dụ thực tế:** _Dracula Theme, Tokyo Night Dark, Retro MacOS 9 Skin, Cyberpunk Neon Layout_.
- **Quyền hạn:** `ui.theme` (Không có quyền can thiệp vào dữ liệu chat hay file của người dùng).

#### 3. IDE / Document Viewer (archetype; không đồng nghĩa với Home File Handler)

- **Bản chất:** Trình xem hoặc editor có thể tích hợp vào một workspace. `contributions.ide.subtabs` là hook riêng của IDE, **không** là hợp đồng xử lý file toàn Hub.
- **Nơi xuất hiện:** Với IDE extension, host IDE có thể mở subtab theo hợp đồng riêng; **Home Explorer** dùng File Handler Registry của Core và Quick View mặc định, editor chuyên dụng mở **Package App Surface**. Không suy luận tất cả file đều mở trong IDE.
- **TARGET:** `contributions.fileHandlers` cho ứng dụng khai báo định dạng/hành động và điểm mở, độc lập với IDE; xem [Package ABI](packages.md).
- **Ví dụ thực tế:**
  - `mermaid-js/mermaid-live-editor`: Xem và render đồ họa file sơ đồ `.mmd`, `.mermaid`.
  - `mrdoob/three.js Viewer`: Xem và xoay lật mô hình 3D cho các file `.stl`, `.gltf`, `.obj`.
  - `SheetJS Viewer`: Xem và lọc dữ liệu file bảng tính `.xlsx`, `.csv`.
- **Quyền hạn:** viewer cần quyền đọc trong phạm vi file được cấp; editor muốn lưu thay đổi cần quyền ghi **riêng biệt** và giao thức commit an toàn. Không phải cứ có `workspace.write` là tự động trở thành editor.

#### 4. Chat Stage Package (archetype TARGET; `chat-stage-package` chưa phải giá trị `manifest.type` hợp lệ)

- **Bản chất:** Trạm trung chuyển (Middleware Stage) can thiệp và làm giàu dữ liệu trên dây chuyền Chat Pipeline.
- **Nơi xuất hiện:** **Không có icon trên Dock!** Xuất hiện dưới dạng một thẻ chức năng trong ngăn kéo **Chat Pipeline Drawer** của cửa sổ chat. Người dùng có thể kéo thả để thay đổi thứ tự thực thi hoặc gạt công tắc bật/tắt.
- **Bốn Pha Thực Thi (`StagePhase`):**
  1. `pre_query`: Làm sạch dữ liệu, khử teencode, quét bảo mật che mật khẩu/PII (_Laya Security Stage_).
  2. `retrieve`: Kéo tài liệu SDK mới nhất (_Context7 Docs Retriever_), tra cứu cơ sở tri thức RAG nội bộ, tìm kiếm web.
  3. `pre_model`: Tối ưu và nén prompt (_Token Compressor_), điều hướng chọn đúng tool (_Auto-Skill Router_).
  4. `post_model`: Hậu kiểm duyệt phản hồi từ LLM (_Code Syntax Linter_, _Fact Checker_).
- **Hợp đồng Code (`IChatStage`):**
  ```typescript
  export interface IChatStage {
    readonly id: string;
    readonly displayName: string;
    readonly phase: StagePhase; // 'pre_query' | 'retrieve' | 'pre_model' | 'post_model'
    execute(input: ChatStageInput): Promise<ChatStageOutput>;
  }
  ```
- **Quyền hạn:** Tùy thuộc vào pha (Ví dụ: Context7 cần `network.access` để cào tài liệu; Laya chạy offline 100% không cần quyền).

#### 5. MCP Tool Server (`type: "agent-capsule"`, `contributions.mcpServers`; `loopback-mcp` không phải manifest runtime)

- **Bản chất:** Máy chủ cung cấp các công cụ thực thi (Tools / Function Calling) cho AI Agent thông qua giao thức chuẩn Model Context Protocol.
- **Nơi xuất hiện:** Hiển thị trong danh mục Tool của Agent trong hộp thoại Chat; Agent tự động kích hoạt khi cần giải quyết tác vụ.
- **Ví dụ thực tế:**
  - `SQLite MCP Server`: Cho phép Agent đọc cấu trúc và truy vấn dữ liệu từ file database `.db`.
  - `Git MCP Server`: Cho phép Agent xem diff, kiểm tra log commit, tạo branch.
  - `Brave Search MCP`: Cho phép Agent tra cứu thông tin thời sự mới nhất trên Internet.
- **Quyền hạn:** `workspace.read`, `workspace.write`, `network.access` (cần khai báo rõ ràng).

#### 6. Workflow Capsule Package (`type: "agent-capsule"`; quy trình thực thi do host quản trị, không dùng manifest runtime `automation`)

- **Bản chất cốt lõi (Kiến trúc n8n-style Workflow Pipeline):**
  - **Không phải đưa cho Agent một prompt khổng lồ rồi để Agent tự bơi!**
  - Thực chất, Capsule là một **Workflow Pipeline (tương tự mô hình n8n)** chia thành chuỗi các Node/Bước thực thi có cấu trúc chặt chẽ.
  - **Nguyên lý "Chỉ gọi AI khi thực sự cần" (Deterministic-First, AI-on-Demand):**
    - **80% các bước là Deterministic Nodes (`action.code`, `action.filesystem`, `action.transform`):** Chạy thẳng bằng mã nguồn hệ thống (đọc file template HTML, parse dữ liệu, thay thế chuỗi regex, ghi file ra ổ đĩa, chạy lệnh git). Các bước này chạy trong **1ms, tốn 0 token, đạt độ chính xác 100% không bao giờ sinh lỗi cú pháp hay vỡ layout**.
    - **20% các bước là AI Nodes (`action.ai`):** Hệ thống **chỉ đánh thức LLM ở đúng bước thực sự đòi hỏi tư duy sáng tạo hoặc lập luận** (ví dụ: _"Viết đoạn văn bản quảng cáo cho phần Header dựa trên thông tin người dùng nhập"_). LLM nhận input nhỏ, sinh output ngắn, tốn chưa đầy 100-200 token rồi lập tức tắt.
  - **So sánh hiệu năng:**
    - _Để AI tự bơi từ A-Z:_ Tốn 15.000 - 30.000 tokens, mất 45 giây, nguy cơ vỡ layout hoặc lỗi cú pháp 50%.
    - _Chạy qua Workflow Capsule (n8n-style):_ Tốn đúng 150 tokens cho bước AI duy nhất, mất 1.5 giây, độ chính xác 100% vì 80% công việc là code định trước (deterministic)!
- **Nội dung bên trong một Workflow Capsule (`.tomny`):**
  - File định nghĩa quy trình `workflow.json` (tương thích trực tiếp với engine [`packages/desktop/src/process/automation/automationTypes.ts`](../../packages/desktop/src/process/automation/automationTypes.ts)).
  - Schema Form tham số hóa đầu vào (`inputSchema`).
  - Thư viện templates mã nguồn mẫu (HTML/CSS/JS boilerplate).
  - Cấu hình các Node Deterministic và Prompt tối ưu cho các Node AI.
- **Phân Loại 2 Dòng Workflow Capsule:**
  1. **Instant Run Capsule (Chạy Tức Thì - Zero Config):**
     - Bấm chạy là pipeline tự động kích hoạt tuần tự các node từ đầu đến cuối không cần hỏi thêm.
     - _Ví dụ:_ "Workflow Tối ưu hóa Code & Dọn rác dự án chuẩn Google".
  2. **Parametric Wizard Capsule (Viên nang Tham số hóa có Form nhập liệu):**
     - Hiển thị Form UI để người dùng điền nhanh các thông số (như ví dụ YouTuber tạo Landing Page):
       - _Tên sản phẩm:_ `[ Khóa học AI Pro ]`
       - _Màu sắc chủ đạo:_ `[ Xanh Neon & Dark ]`
       - _Đối tượng khách hàng:_ `[ Sinh viên CNTT ]`
     - Bấm **[Kích hoạt]** $\rightarrow$ Hệ thống đưa các biến số qua các Node Deterministic (nạp template), sau đó Node AI điền nội dung sáng tạo, và Node cuối tự động xuất bản file.
- **Khả năng Tùy biến:** Người dùng luôn có thể bấm **[Mở Workflow Editor / Mở Code]** để kéo thả thêm bớt các node, chỉnh sửa prompt của Node AI hoặc thay đổi mã script của Node Deterministic.

#### 7. Service Daemon Package (archetype TARGET; `service` và `supervised-process` chưa phải manifest type/runtime hợp lệ)

- **Bản chất:** Ứng dụng máy chủ chạy ngầm liên tục, mở cổng mạng nội bộ TCP để phục vụ các phần mềm bên ngoài kết nối vào.
- **Ví dụ thực tế:**
  - _9Router Gateway_: Mở port HTTP `20128` để nhận request từ Cursor, Claude Code, Aider.
  - _Vector Database Daemon_: Máy chủ tìm kiếm véc-tơ cục bộ.
- **Quy chuẩn an toàn:**
  - Bắt buộc phải có sự kiểm duyệt và xác nhận đặc quyền của người dùng (**Explicit Admin Approval**).
  - Cấm tuyệt đối việc tự động cài ngầm từ các repo GitHub lạ để chống nguy cơ tạo Backdoor/Botnet trên máy tính.

---

## 3. Quy Trình Tự Động Phân Loại Repo-to-Package (Detection Pipeline)

Khi người dùng dán một liên kết GitHub bất kỳ vào TomniHubOS, bộ máy **Heuristic Code Scanner** sẽ duyệt cây thư mục và file cấu hình theo thứ tự ưu tiên sau:

```mermaid
graph TD
    RepoInput["Dán Link GitHub Repo"] --> ScanStructure["Scanner Quét Cây Thư Mục & Dependencies"]

    ScanStructure --> CheckMCP{"Có mcp.json hoặc import<br/>@modelcontextprotocol/sdk?"}
    CheckMCP -- "CÓ" --> ResMCP["➔ Phân loại: 5. MCP Tool Server<br/>(runtime: loopback-mcp)"]

    CheckMCP -- "KHÔNG" --> CheckStage{"Có export hàm IChatStage<br/>hoặc khai báo pipeline phase?"}
    CheckStage -- "CÓ" --> ResStage["➔ Phân loại: 4. Chat Stage Package<br/>(phase: pre_query | retrieve...)"]

    CheckStage -- "KHÔNG" --> CheckCapsule{"Có chứa workflow.json (n8n-style),<br/>schema form tham số & steps?"}
    CheckCapsule -- "CÓ" --> ResCapsule["➔ Phân loại: 6. Workflow Capsule<br/>(Deterministic Nodes + AI on Demand)"]

    CheckCapsule -- "KHÔNG" --> CheckTheme{"Chỉ chứa css tokens,<br/>themes, icons, uno.config?"}
    CheckTheme -- "CÓ" --> ResTheme["➔ Phân loại: 2. UI Theme & Shell"]

    CheckTheme -- "KHÔNG" --> CheckWeb{"Có index.html hoặc config<br/>Vite / Webpack / Next / CRA / Flutter Web?"}
    CheckWeb -- "CÓ" --> CheckSubtab{"Có metadata định dạng file<br/>(3D, Mermaid, CSV Viewer)?"}
    CheckSubtab -- "CÓ" --> ResViewer["➔ Phân loại: 3. IDE / Document Viewer"]
    CheckSubtab -- "KHÔNG" --> ResApp["➔ Phân loại: 1. Web Surface App<br/>(runtime: sandboxed-web)"]

    CheckWeb -- "KHÔNG" --> CheckDaemon{"Có code mở cổng TCP Server<br/>(Express, Fastify, Go HTTP)?"}
    CheckDaemon -- "CÓ" --> ResDaemon["➔ Cảnh báo: 7. Service Daemon<br/>(Yêu cầu quyền Admin)"]
    CheckDaemon -- "KHÔNG" --> ResReject["➔ TỪ CHỐI: Native C++ Kernel / Heavy Unsupported"]
```

---

#### Agent Skill (`type: "agent-capsule"`, không có module, không có runtime)

Repo có thư mục chứa `SKILL.md` (ví dụ `skills/<tên>/SKILL.md`, định dạng Agent Skills của Claude Code, Codex, Droid) là một bộ **hướng dẫn và mẫu cho agent**, không phải ứng dụng. `/repotopackage` nhận diện nó trước các kiểm tra web (repo skill thường kèm trang HTML mẫu).

- Gói theo [cấu trúc chuẩn](package-shell-layout.md): nguyên repo trong `source/`, còn `adapter/adapter.json` liệt kê các thư mục skill (chỉ output build bị loại). Script bảo trì và manifest plugin của host khác nằm trong `source/` nhưng không được dùng.
- Không có quyền nào (`permissions: []`); không có gì được chạy khi cài.
- Sau khi tạo gói, `/repotopackage` giải nén các thư mục skill và nhập vào kho skill (`NativeSkillCatalog.import`). Skill cùng tên xuất hiện nhiều lần trong một repo (mỗi plugin host một bản) chỉ cài một lần, ưu tiên bản ở thư mục ngoài cùng; skill trùng tên với skill đã có bị thay bằng bản mới. Stage lọc skill của pipeline chat chọn skill khi cần, như với mọi skill khác.
- Nếu repo vừa có MCP server chạy được vừa có skill, MCP server được ưu tiên.

## 4. Bảng So Sánh Quyền Hạn Hệ Thống (Least Privilege Matrix)

**Lưu ý:** bảng dưới là **ma trận archetype định hướng**, không phải các quyền mặc định tự cấp khi cài. Các dòng chưa có ABI được host triển khai là **TARGET**; mọi quyền thực tế phải qua manifest schema hợp lệ, review và consent. Với MCP source package hiện tại, quyền đăng ký dùng `mcp.server.stdio`, không phải một `mcp.tool` runtime tùy ý. Tên quyền trong bảng theo registry quyền của [Chuẩn Manifest gói §5.2](package-manifest-standard.md) (ví dụ `network.access`; `network.egress` chỉ còn là alias khi đọc); `clipboard.read/write` và `chat.stage` là TARGET, chưa có nơi thực thi trong mã.

| Nhóm Package               |   Quyền Mặc Định   |                Quyền Tối Đa Có Thể Xin                |             Môi Trường Thực Thi             |
| :------------------------- | :----------------: | :---------------------------------------------------: | :-----------------------------------------: |
| **1. Web Surface App**     |    `[]` (Zero)     |                `clipboard.read/write`                 |          `sandboxed-web` (Iframe)           |
| **2. UI Theme & Shell**    |     `ui.theme`     |                      `ui.theme`                       |        `in-process` (CSS Variables)         |
| **3. IDE Document Viewer** |  `workspace.read`  |                   `workspace.read`                    |          `sandboxed-web` (Iframe)           |
| **4. Chat Stage Package**  |    `chat.stage`    |          `network.access` (nếu cần cào docs)          | `worker-thread` / `in-process` (Timeout 5s) |
| **5. MCP Tool Server**     | `mcp.server.stdio` | `workspace.read`, `workspace.write`, `network.access` |       `loopback-mcp` (Child Process)        |
| **6. Workflow Capsule**    |    `[]` (Zero)     |     `workspace.write` (nếu sinh code vào project)     |   `automation-pipeline` (Node Execution)    |
| **7. Service Daemon**      |  `network.listen`  |         `network.listen`, `process.keepalive`         |  `supervised-process` (Cần Admin Confirm)   |

---

## 5. Kết Luận & Quy Ước Phát Triển

Hệ thống phân loại trên bảo đảm:

1. **Rõ ràng và minh bạch:** Người dùng và lập trình viên luôn biết một package sẽ chạy ở đâu (Dock, Chat, hay IDE) và có quyền làm những gì.
2. **Loại bỏ nhập nhằng:** Chấm dứt tình trạng coi text prompt là package; xác lập giá trị thực tế của **Workflow Capsule** theo kiến trúc n8n-style: 80% Deterministic Code + 20% AI on Demand để tối ưu 95% token và chống ảo giác.
3. **Bảo mật tuyệt đối:** Ngăn chặn triệt để mọi nguy cơ mã độc xâm nhập thông qua cơ chế Sandbox lồng kính và rào cản Admin với các Service mở cổng mạng.
