# Chuẩn Manifest gói Tomny (schema v2)

**Trạng thái:** `TARGET` — người dùng đã duyệt thiết kế ngày 2026-10-30; spike MS-1…MS-5 đã giao (prompt ở §15.10). Câu hỏi Q1–Q5 vẫn theo đề xuất mặc định cho tới khi người dùng chốt. Chưa có mã. Mọi dòng `CURRENT` dưới đây đã được đối chiếu mã cùng ngày, kèm đường dẫn.
**Chủ đề:** Một quy định duy nhất, dùng lâu dài, cho việc một gói khai báo **nó là ai, nó cần gì, nó cung cấp gì**. Tài liệu này sở hữu hình dạng manifest, các registry (quyền, loại cung cấp, host API, runtime, nhu cầu bên ngoài, category) và quy tắc ghi/đọc.
**Ranh giới với tài liệu khác:** [Packages](packages.md) sở hữu trình cài, chữ ký, vòng đời, ABI syscall và UX mở tệp; [Package taxonomy](package-taxonomy.md) sở hữu các trục phân loại; [Repotopackage design](repotopackage-design.md) và [Package shell layout](package-shell-layout.md) sở hữu chi tiết công thức trong `adapter/adapter.json`; [Product vision](../product/vision.md) sở hữu hành vi người dùng. Chỗ nào nói về hình dạng manifest mà khác tài liệu này thì tài liệu này thắng.

---

## 0. Tóm tắt một trang

1. **Manifest là lời khai và lời xin, không phải giấy phép.** Không trường nào tự cấp quyền; host quyết, người dùng đồng ý.
2. **Sáu phần cố định:** `identity`, `presentation`, `requires`, `modules`, `provides`, `artifact`. Khung này được đóng băng; dự kiến không bao giờ cần `schemaVersion: 3`.
3. **Mở rộng bằng registry, không bằng schema.** Loại chức năng mới, quyền mới, host API mới, runtime mới, loại nhu cầu mới đều là một ID thêm vào registry do Core sở hữu. Manifest không đổi.
4. **Mọi nhu cầu đều gắn mục đích:** mỗi quyền, bí mật, công cụ ngoài ghi rõ `reason` và `usedBy` (chức năng nào cần nó). Không có quyền "cho cả gói" mà không ai dùng.
5. **Ghi chặt, đọc rộng, nhưng an toàn:** publisher và Store không bao giờ ký thứ không có trong registry; host cũ gặp thứ mới thì phần đó **tắt** kèm lý do, không bao giờ chạy đoán, không làm vỡ phần còn lại.
6. **Catalog cô lập từng mục:** một gói host không hiểu không bao giờ làm hỏng cả Store.
7. **Gói v1 vẫn cài và chạy**, được chuẩn hóa khi đọc, không phải ký lại.

```text
manifest v2
├─ identity      ai: id, publisher, version, type, bundleKind
├─ presentation  hiển thị: tên, mô tả, icon, ảnh, category đề xuất, tags  (không bao giờ là quyền)
├─ requires      cần gì: host, hostApis, packages, permissions, secrets, resources, storage
├─ modules       chạy thế nào: đơn vị mã + runtime
├─ provides      cung cấp gì: danh sách mục { kind, id, apiVersion, ... }
└─ artifact      toàn vẹn: digest, kích thước, chữ ký
```

---

## 1. Mục tiêu và tiêu chí "dùng lâu dài"

| Mã  | Mục tiêu                                                         | Đo bằng                                                                                                 |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| G1  | Thêm một loại app/chức năng mới không đổi khung manifest         | Thêm kind mới = sửa registry + đặc tả kind; `schemaVersion` vẫn là 2; test khung không đổi              |
| G2  | Host cũ gặp gói mới: không vỡ Store, không chạy phần không hiểu  | Fixture "gói từ tương lai" (kind, quyền, host API lạ): catalog vẫn đọc, mục đó `inert` kèm lý do        |
| G3  | Trước khi tải, host và người dùng biết gói cần gì và cung cấp gì | Trang Store chỉ dùng catalog (chưa tải) mà hiện đủ quyền, bí mật, công cụ ngoài, dung lượng, chức năng  |
| G4  | Không trường nào tự cấp quyền                                    | Test: manifest khai quyền nhưng chưa có grant thì mọi broker từ chối                                    |
| G5  | Một từ vựng chung cho gói Store, first-party và gói từ repo      | `contributions` v1, `mainContributions`, `aiAccess` và kết nối `adapter.json` đều ánh xạ vào `provides` |
| G6  | Gói v1 hiện có tiếp tục chạy, không ký lại                       | Mọi manifest v1 trong `catalog.ts` và fixture chuẩn hóa ra mô hình v2 với ngữ nghĩa giữ nguyên          |
| G7  | Quyền thực thi được phải trung thực                              | Registry ghi quyền nào được **thực thi** và quyền nào **chỉ khai báo**; UI hiện đúng như vậy            |

---

## 2. Hiện trạng (đối chiếu mã ngày 2026-10-30)

### 2.1 Đã có và giữ lại (CURRENT)

- Manifest v1 (`packages/desktop/src/common/packages/types.ts:319`): `schemaVersion: 1`, `id`, `publisherId`, `name`, `description`, `type` (`app` | `ui` | `agent-capsule`, `types.ts:10`), `bundleKind` (`single` | `suite`), `version`, `engines.tomni`, `modules` (runtime `sandboxed-web` | `trusted-react`, `types.ts:117`), `permissions: string[]`, `dependencies`, `aiAccess?`, `contributions?`, `mainContributions?`, `tags`, `screenshots?`, `artifact?`.
- Zod `.strict()` ở mọi cấp (`common/packages/manifest.ts`); `type` là enum đóng (`manifest.ts:270`); MCP bắt buộc quyền `mcp.server.stdio` (`manifest.ts:46`, `:487`).
- Chữ ký Ed25519 phủ toàn bộ manifest đã chuẩn hóa JSON trừ `signature.value` (`packageSignaturePayload`, `manifest.ts:564`; `canonicalize`, `manifest.ts:555`).
- `contributions` v1 (`types.ts:224`): `apps`, `realtimeWidgets`, `mcpServers`, `themes`, `avatarSkins`, `ide { hostApiVersion, activityGroups, subtabs, commands, settings }`. Mọi app trong `catalog.ts` hiện có đúng **một** mục `apps` (khớp luật C1 "một Package App một Surface").
- `mainContributions` (`types.ts:247`): danh sách cố định `browser-host-v1`, `design-viu-v1`, `terminal-host-v1`, có bản sao ký bởi catalog.
- `adapter/adapter.json` (`common/packages/adapter/`): 15 loại kết nối (`connections/index.ts`): `mcp`, `skill`, `tool`, `cli`, `web-embed`, `launcher`, `bridge`, `command`, `agent`, `hook`, `rules`, `extension`, `knowledge`, `service`, `vscode`; 13 loại có host cài được (`ADAPTER_INSTALLABLE_KINDS`, `adapter/schema.ts`). Quy tắc **ghi chặt / đọc rộng** đã có cho adapter ([package-shell-layout.md §12](package-shell-layout.md)).
- Broker quyền native có phiên bản ABI và lease: 4 capability `host.runtime.info`, `notifications.post`, `sessions.report`, `model.invoke` (`common/packages/capability.ts:13`) ánh xạ sang quyền `host.ipc`, `notifications.show`, `sidebar.sessions`, `model.invoke` (`process/resources/packageCapability/broker.ts:16`).
- Gọi gói-sang-gói qua broker có kiểm grant (`process/resources/packageCapability/packageCallBroker.ts:73`, `:103`).
- ABI editor phía renderer có phiên bản: `EditorSurfaceAdapterProps` (`types.ts:34`).
- Kiểu grant sandbox có phạm vi: `readRoots`, `writeRoots`, `allowedOrigins`, `methods` (`types.ts:348`–`380`).
- Store đã tính chênh lệch quyền khi cập nhật (`process/extensions/package-manager/packageHttpApi.ts:311`).

### 2.2 Vấn đề (gốc của thiết kế này)

| Mã  | Vấn đề                                                                                                                                                                                                              | Bằng chứng                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Quyền là chuỗi tự do: chỉ kiểm regex, viết sai vẫn hợp lệ, không có bảng nghĩa chung                                                                                                                                | `manifest.ts:34`, `:67`                                                                                                             |
| P2  | Tên quyền lệch giữa tài liệu và mã: `network.egress`, `clipboard.read` có trong tài liệu nhưng 0 tệp mã dùng; mã dùng `network.access`                                                                              | [package-taxonomy.md](package-taxonomy.md) mục 2 và 4; `catalog.ts:172`, `:219`                                                     |
| P3  | Quyền không có phạm vi, lý do, mức rủi ro, tùy chọn; UI hiện chuỗi kỹ thuật thô                                                                                                                                     | `renderer/pages/hub/StoreProductDetail/index.tsx:655`–`661`                                                                         |
| P4  | Không khai được nhu cầu tài nguyên/công cụ ngoài. Ví dụ Document Studio chỉ khai `workspace.read`, `workspace.write` nhưng dùng Docker + OnlyOffice Document Server + cổng HTTP cục bộ                              | `catalog.ts:123`; `packages/package-apps/document-studio/src/process/onlyOfficeBridge.ts` (`ensureDocumentServer`, `getServerPort`) |
| P5  | Hai từ vựng "cung cấp gì" song song: `manifest.contributions` (7 nhóm) và `adapter.json` (15 loại), cộng `mainContributions` và `aiAccess` riêng                                                                    | `types.ts:224`; `adapter/connections/index.ts`; `adapter/read.ts:184` (`adapterFromManifest` chỉ chuyển `mcpServers`)               |
| P6  | **Catalog cả-hoặc-không:** một mục có manifest host không parse được làm hỏng toàn bộ catalog. Cộng với `.strict()`, thêm **bất kỳ** trường nào vào manifest một gói sẽ làm Store của mọi client cũ ngừng hoạt động | `process/extensions/package-manager/remoteCatalog.ts:1063`–`1069`                                                                   |
| P7  | Chữ ký được kiểm trên manifest **đã parse**. Nếu chỉ đổi parser sang "đọc rộng" (bỏ trường lạ) thì chữ ký sẽ sai hoặc, tệ hơn, ai đó kiểm trên bản đã cắt                                                           | `artifactSecurity.ts:152`; `manifest.ts:564`                                                                                        |
| P8  | Bản ghi đã cài lưu manifest và parse lại khi khởi động; hạ phiên bản Tomni sẽ gặp manifest mới hơn mà chưa có quy tắc                                                                                               | `contributionRegistry.ts:100`, `:315`, `:358`                                                                                       |
| P9  | Không có nơi khai "ABI nào gói được viết dựa trên" ngoài `ide.hostApiVersion` riêng của IDE                                                                                                                         | `types.ts:233`–`239`                                                                                                                |
| P10 | Catalog từ xa chưa phát hành (release `tomni-store-v1` không tồn tại, ghi nhận 2026-10-16). Đây là **thời điểm rẻ nhất** để chốt manifest: chưa có client nào ngoài thực tế phụ thuộc vào catalog v1 từ xa          | [packages.md](packages.md), mục "Account app library", dòng BLOCKED release distribution                                            |

---

## 3. Quyết định

Các quyết định D1–D18 là chuẩn. D19–D23 ghi lại kết luận của buổi duyệt ngày 2026-10-30 (người dùng: "làm toàn bộ", chấp nhận các đề xuất), áp dụng cho tài liệu liên quan.

- **D1. Lời xin, không phải giấy phép.** Manifest khai báo; Main quyết định dựa trên registry, chính sách tin cậy, kiểm tra runtime và sự đồng ý của người dùng. `presentation`, `categories`, `tags` không bao giờ ảnh hưởng quyền.
- **D2. Khung đóng băng.** Sáu phần ở mục 0, cộng `schemaVersion`. Thêm một phần cấp cao mới, thêm khối vào `requires` hoặc đổi nghĩa một trường đã có mới cần `schemaVersion: 3`. Mọi mở rộng khác đi qua registry, `apiVersion` của từng kind, `hints`, hoặc trường hiển thị trong `presentation`.
- **D3. Registry do Core sở hữu và có phiên bản.** Quyền, kind, host API, runtime, loại nhu cầu ngoài, category, data class là các bảng ID đóng nằm trong mã Core. Manifest chỉ tham chiếu ID. Mỗi ID có `status` (`current` | `partial` | `target` | `reserved` | `deprecated`) và có thể có `aliases`.
- **D4. Ghi chặt.** Packager, công cụ publisher và Store review dùng schema chặt và registry hiện hành; không bao giờ ký một manifest có ID, trường hoặc kind không có trong registry của chính công cụ đó.
- **D5. Đọc rộng có ranh giới an toàn.** Host gặp thứ không hiểu thì phần liên quan thành `inert` (giữ trong gói, tắt, có lý do), không bao giờ chạy theo phỏng đoán. Chi tiết ở mục 8.
- **D6. Trường "gợi ý" và trường "có nghĩa".** Mỗi trường của một kind được đánh dấu trong đặc tả: `hint` (host cũ bỏ qua vẫn an toàn, ví dụ thứ tự, icon) hoặc `semantic` (bỏ qua có thể làm gói mạnh hơn hoặc chạy sai). Tập trường cấp mục của một `apiVersion` là cố định. Gợi ý thêm về sau **chỉ** được đặt trong đối tượng `hints` (mọi mục, mọi phần tử của `requires` đều có thể có `hints`); host bỏ qua khóa lạ trong `hints`. Thêm hoặc đổi trường ngoài `hints` bắt buộc tăng `apiVersion` của kind.
- **D7. Kiểm chữ ký trên bản gốc.** Chữ ký được kiểm trên JSON gốc đã chuẩn hóa **trước** khi đọc rộng. Bước đọc rộng chỉ được bỏ bớt, không bao giờ thêm hoặc sửa giá trị.
- **D8. Catalog cô lập từng mục.** Chữ ký catalog vẫn phủ toàn bộ; nhưng một mục không đọc được chỉ trở thành mục `unsupported` ("Cần bản Tomni mới hơn"), không làm hỏng các mục khác. Catalog từ xa đầu tiên được phát hành là catalog v2 (P10).
- **D9. Một từ vựng `provides`.** `contributions` v1, `mainContributions`, `aiAccess` và mọi loại kết nối của `adapter.json` đều là `kind` trong cùng registry. Loại nào có công thức chạy nặng (lệnh, tiến trình, tệp trong `source/`) thì chi tiết nằm trong `adapter/adapter.json`, còn manifest giữ **mục lục có chữ ký** (kind, id, apiVersion, required, nhu cầu). Tập khóa `kind:id` của hai bên phải khớp tuyệt đối.
- **D10. `requires` gồm đúng bảy khối:** `host`, `hostApis`, `packages`, `permissions`, `secrets`, `resources`, `storage`. Loại nhu cầu mới đi vào `resources.external[].kind` qua registry, không thêm khối.
- **D11. Mọi nhu cầu gắn mục đích.** Mỗi quyền, bí mật, nhu cầu ngoài có `reason` (bắt buộc với mức rủi ro từ `medium`) và `usedBy` (khóa `kind:id` trong `provides`). Quyền không ai dùng bị từ chối khi ghi. Host chỉ kích hoạt grant khi chức năng dùng nó được bật.
- **D12. `required` có nghĩa rõ ràng.** Ở `provides`: mục `required: true` mà host không hỗ trợ thì cả gói `incompatible`; mục không bắt buộc thì chỉ mục đó `inert`. Ở `requires`: nhu cầu `required: false` không bao giờ chặn; gói phải chạy được ở chế độ thiếu nó.
- **D13. Module là "chạy thế nào", provides là "cung cấp gì".** `runtime` của module là ID trong registry runtime, không còn là enum trong schema. Runtime mới (plugin runtime trong [package-shell-layout.md §5](package-shell-layout.md)) thêm vào registry.
- **D14. Một Package App, một Surface.** Mỗi gói `type: app` có tối đa một mục `kind: app` (luật C1 trong [mvp-plan.md](../execution/mvp-plan.md)). Chức năng khác là kind khác.
- **D15. Category: đề xuất và hiệu lực.** `presentation.categories` trong manifest là category **đề xuất** của publisher. Category **hiệu lực** do Store gán trong mục catalog đã ký, có thể đổi mà không ký lại gói.
- **D16. Interface dùng chung và capability riêng.** ID capability hoặc là interface chung có trong registry (ví dụ `document.export-pdf`, schema do Tomni sở hữu), hoặc là capability riêng dạng `<packageId>/<tên>` với schema do gói mang theo. Không gói nào được chiếm ID chung với schema riêng.
- **D17. Trung thực về thực thi.** Mỗi dòng của registry quyền ghi `enforcement` theo runtime: `enforced` (broker hoặc sandbox chặn thật) hoặc `declared` (chỉ là lời khai, ví dụ origin mạng của một tiến trình ngoài sandbox). UI phải hiện đúng mức này.
- **D18. Hạ cấp an toàn.** Manifest đã cài có `schemaVersion` hoặc kind mới hơn host thì gói thành không chạy được với lý do `host-too-old`; không quarantine, không xóa, không đổi trạng thái lưu.
- **D19 (Quick View).** Quick View ở Home dùng lại engine QuickView đang có của Core (`process/resources/quickView*.ts`, `renderer/components/chat/AttachmentQuickView.tsx`), đã đọc được PDF, DOCX, PPTX (trang văn bản), ảnh, video, văn bản. Hub File Viewer (`/file-viewer`) hợp nhất vào cùng engine. XLSX trong Core preview là `TARGET`. Không có engine Quick View thứ ba.
- **D20 (category).** Theo D15.
- **D21 (Edit UX).** Mỗi phần mở rộng tệp có **một** liên kết: `quick-view` (mặc định) | handler của một gói | ứng dụng hệ thống | hỏi mỗi lần. Nút Edit dùng editor **dùng gần nhất** cho phần mở rộng đó (trạng thái tự nhớ, không phải cài đặt). Thay hộp hỏi "đặt làm mặc định?" bằng một mục bật/tắt trong menu Edit: "Luôn mở .docx bằng <app>".
- **D22 (phạm vi).** Đợt tính năng đầu chỉ làm `file-handler`; `capability` được **đặc tả ngay** (để khung manifest không phải đổi) nhưng triển khai ở đợt sau, trên `packageCallBroker` đã có.
- **D23 (kế hoạch).** Task nằm trong tài liệu này (mục 15) và được đăng ký ở checkpoint C1 của [mvp-plan.md](../execution/mvp-plan.md).

---

## 4. Cấu trúc manifest v2 (chuẩn)

Kiểu dưới đây là đặc tả, không phải mã. Mọi giới hạn số là giá trị khởi đầu; spike MS-2 xác nhận.

```ts
type PackageManifestV2 = {
  schemaVersion: 2;

  // 4.1 identity
  id: PackageId; // như v1: reverse-DNS, namespace được bảo vệ (com.tomni.*) giữ nguyên quy tắc
  publisherId: PublisherId;
  version: SemVer;
  type: 'app' | 'ui' | 'agent-capsule' | 'library'; // 'library' là reserved (TARGET), chưa được nhận cài
  bundleKind: 'single' | 'suite';

  // 4.2 presentation (không bao giờ là quyền)
  presentation: {
    name: string; // ≤ 80
    description: string; // ≤ 4000
    icon?: PackagePath;
    screenshots?: Array<{ path?: PackagePath; url?: HttpsUrl; alt?: string }>; // ≤ 12
    categories?: CategoryId[]; // đề xuất, ≤ 3, thuộc registry category
    primaryCategory?: CategoryId; // nếu có phải thuộc categories
    tags?: string[]; // ≤ 50, chỉ để tìm kiếm
    locales?: { default: Bcp47; directory: PackagePath }; // TARGET: tệp locale của chính gói cho *Key
    links?: { homepage?: HttpsUrl; support?: HttpsUrl; privacy?: HttpsUrl; license?: SpdxId };
  };

  // 4.3 requires (cần gì)
  requires: {
    host: { tomni: SemverRange; platforms?: Array<'win32' | 'darwin' | 'linux'>; arch?: Array<'x64' | 'arm64'> };
    hostApis?: HostApiRequirement[]; // ≤ 32
    packages?: PackageRequirement[]; // ≤ 100
    permissions?: PermissionRequest[]; // ≤ 64
    secrets?: SecretRequirement[]; // ≤ 32
    resources?: ResourceRequirements;
    storage?: StorageDeclaration;
  };

  // 4.4 modules (chạy thế nào)
  modules: Array<{
    id: ModuleId;
    title: string;
    surface: string;
    pinnable: boolean;
    runtime: RuntimeId; // registry runtime
    entrypoint?: PackagePath;
    styleEntrypoint?: PackagePath;
  }>; // ≤ 32

  // 4.5 provides (cung cấp gì)
  provides: ProvidesEntry[]; // ≤ 256

  // 4.6 artifact (như v1)
  artifact?: {
    integrity: string;
    sizeBytes: number;
    signature: { algorithm: 'ed25519'; keyId: string; value: string };
  };
};
```

### 4.1 `identity`

- Giữ nguyên quy tắc v1 cho `id`, `publisherId`, `version`, namespace được bảo vệ và mức tin cậy (xem [packages.md](packages.md) "Package identity and trust").
- `type` là họ kỹ thuật, một giá trị, enum đóng trong schema. Registry kind quy định kind nào được phép với `type` nào. `library` được giữ chỗ cho gói không có giao diện dùng làm phụ thuộc (font, codec, dữ liệu dùng chung); cho tới khi có đặc tả, host đọc thấy `library` thì gói `incompatible`.

### 4.2 `presentation`

- Chỉ dùng để hiển thị và tìm kiếm. Mọi chuỗi có bản literal bắt buộc; `*Key` (ví dụ `titleKey`) là tùy chọn và chỉ được tra trong tệp locale của chính gói (TARGET) hoặc i18n của host với gói first-party (như v1).
- `categories` là đề xuất (D15). Host dùng category hiệu lực từ catalog nếu có; nếu không, dùng category đề xuất sau khi lọc theo registry; ID không có trong registry bị bỏ và gói hiện ở "Khác".

### 4.3 `requires`

```ts
type HostApiRequirement = {
  id: HostApiId; // registry host API, ví dụ 'surface-bridge', 'file-session', 'package-call'
  version: number; // số nguyên, phiên bản chính của ABI mà mã được viết theo
  required?: boolean; // mặc định true
  usedBy?: EntryKey[]; // mặc định: mọi mục có module
};

type PackageRequirement = { id: PackageId; version: SemverRange; required?: boolean; usedBy?: EntryKey[] };

type PermissionRequest = {
  id: PermissionId; // registry quyền; alias được chuẩn hóa về ID chính
  reason: string; // ≤ 200; bắt buộc khi level ≥ medium
  reasonKey?: string;
  required?: boolean; // mặc định true
  scope?: PermissionScope; // hình dạng do registry quy định cho quyền đó
  usedBy: EntryKey[]; // ≥ 1
};

type PermissionScope =
  | { kind: 'granted-file' } // chỉ tệp người dùng mở bằng gói này
  | { kind: 'roots'; roots: Array<'workspace' | 'package-data' | 'documents' | 'downloads'> } // gốc tượng trưng, không bao giờ là đường dẫn tuyệt đối
  | { kind: 'origins'; origins: HttpsOrigin[] } // ≤ 32
  | { kind: 'loopback'; ports?: number[] } // không có ports = cổng do hệ điều hành cấp
  | { kind: 'ids'; ids: string[] } // ví dụ ID gói hay ID capability cụ thể, ≤ 32
  | { kind: 'any' }; // chỉ quyền nào registry cho phép; nâng level lên tối thiểu 'high'

type SecretRequirement = {
  id: EnvKey; // /^[A-Z][A-Z0-9_]*$/ như adapter
  required: boolean;
  hint?: string; // nơi lấy khóa, ≤ 200, không phải giá trị
  destinations: HttpsOrigin[]; // nơi giá trị được phép gửi tới
  usedBy: EntryKey[];
};

type ResourceRequirements = {
  diskMB?: number; // dung lượng sau cài, ước lượng để hiển thị
  memoryMB?: number;
  network?: 'none' | 'optional' | 'required'; // gói có chạy offline được không
  gpu?: 'none' | 'optional' | 'required';
  external?: ExternalRequirement[]; // ≤ 32
};

type ExternalRequirement = {
  kind: ExternalKindId; // registry: 'runtime' | 'tool' | 'container-image' | 'system-app' | ...
  id: string; // ID trong danh mục của kind đó (ví dụ 'node', 'docker', 'onlyoffice/documentserver')
  version?: string;
  required: boolean;
  reason: string; // ≤ 200
  sizeMB?: number; // dung lượng tải ước lượng, chỉ hiển thị
  usedBy?: EntryKey[];
};

type StorageDeclaration = {
  namespaces?: Array<{ id: string; purpose: string; onUninstall: 'delete' | 'ask' }>; // ≤ 16
  maxMB?: number;
};
```

Quy tắc:

- `EntryKey` là `"<kind>:<id>"`, phải trỏ tới một mục có thật trong `provides`.
- Quyền mà kind ngầm cần (registry kind, cột `impliedPermissions`, ví dụ `mcp` cần `mcp.server.stdio`) phải được khai rõ với `usedBy` gồm các mục đó. Đây là tổng quát hóa quy tắc `manifest.ts:487` của v1.
- Bí mật không bao giờ có giá trị trong manifest hay gói. Biến `env` trong `adapter.json` phải là tập con của `requires.secrets` (khóa không khai thì không được hỏi người dùng).
- Gói không chạy được khi thiếu mạng thì phải khai `network: 'required'`; Store dùng nó để báo trước.
- `storage`: dữ liệu trong namespace của gói bị xóa khi gỡ, trừ khi khai `ask` thì hỏi người dùng. Tệp của người dùng (tài liệu họ mở, sửa) không bao giờ thuộc `storage` của gói và không bao giờ bị xóa khi gỡ.

### 4.4 `modules`

- Giữ trường v1. `runtime` là ID registry (mục 5.5). Module có runtime host không hỗ trợ thì mọi mục `provides` trỏ tới nó thành `inert`.
- `trusted-react` vẫn chỉ cho gói first-party đã ký (giữ quy tắc hiện có). Registry runtime ghi `trustFloor` để kiểm tự động.

### 4.5 `provides`

```ts
type ProvidesEntryBase = {
  kind: KindId; // registry kind
  id: EntryId; // /^[a-z0-9][a-z0-9._-]{0,63}$/, duy nhất trong cùng kind; capability dùng quy tắc ID riêng (mục 6.3)
  apiVersion: number; // phiên bản đặc tả của kind mà mục này theo
  required?: boolean; // mặc định false (D12)
  moduleId?: ModuleId; // bắt buộc nếu registry nói kind này chạy trong module
  title?: string; // hint
  titleKey?: string; // hint
  activation?: 'on-use' | 'on-startup'; // hint; 'on-startup' chỉ là đề nghị, host vẫn cần người dùng bật "tự bật"
  order?: number; // hint
  hints?: Record<string, BoundedJson>; // ≤ 4 KiB; gợi ý thêm sau này (D6), host bỏ qua khóa lạ
};
// Mỗi kind thêm trường riêng theo đặc tả ở mục 6.
```

- Kind có `detail: adapter` trong registry chỉ mang trường chỉ mục ở manifest; công thức chạy nằm trong `adapter/adapter.json` với cùng khóa (mục 6.7).
- Khóa `kind:id` duy nhất trong gói. Hai gói khác nhau có thể dùng cùng `kind:id`; host luôn gắn `packageId` (như `RegisteredPackageContribution` của v1).

### 4.6 `artifact`

Giống v1. Payload ký = JSON gốc đã chuẩn hóa, bỏ `artifact.signature.value` (giữ `packageSignaturePayload`). Bắt buộc với mọi gói phát hành qua Store; gói `local-built` ký bằng khóa cục bộ như hiện nay.

### 4.7 Giới hạn

- Manifest chuẩn hóa ≤ **256 KiB**, kiểm trước khi parse. Mảng và chuỗi có trần như ghi ở trên; trường đã có từ v1 giữ trần v1.
- Bất kỳ giới hạn nào bị vượt: khi ghi là lỗi; khi đọc là gói `invalid` (không phải `inert`), vì đây là dấu hiệu tấn công tài nguyên.

---

## 5. Registry (Core sở hữu)

### 5.1 Quy tắc chung

- Registry là dữ liệu tĩnh trong mã Core, có `REGISTRY_REVISION` (số nguyên tăng dần). Manifest **không** ghi revision; quan hệ được suy từ `requires.host.tomni`.
- Mỗi dòng có `id`, `status`, `since` (revision), `aliases?`, `deprecatedSince?`, `replacedBy?`. ID đã phát hành không bao giờ đổi nghĩa và không bao giờ được dùng lại.
- Alias chỉ để đọc (chuẩn hóa khi đọc); công cụ ghi luôn ghi ID chính. Alias tồn tại tối thiểu 12 tháng sau khi deprecate.
- Thêm dòng vào registry là thay đổi của Integrator, kèm test bất biến (ID duy nhất, alias trỏ tới ID tồn tại, không chu trình).

### 5.2 Quyền (revision 1, khởi đầu)

Cột: **level** (`low` | `medium` | `high` | `critical`), **scope** (hình dạng phạm vi được phép), **consent** (`install` = hiện trong tóm tắt khi cài; `enable` = hộp duyệt khi bật chức năng; `use` = hỏi lúc dùng; `first-party` = chỉ gói first-party), **enforcement** (D17), **nơi dùng trong mã**. Spike MS-1 xác minh từng dòng; dòng nào không xác minh được giữ `target`.

| ID                   | Level    | Scope                        | Consent     | Enforcement                                                                | Status  | Nơi dùng hiện tại (2026-10-30)                        |
| -------------------- | -------- | ---------------------------- | ----------- | -------------------------------------------------------------------------- | ------- | ----------------------------------------------------- |
| `workspace.read`     | medium   | `granted-file` \| `roots`    | install     | enforced ở cổng tệp native (MS-1)                                          | partial | catalog, `repoClassifier.ts`, tệp native              |
| `workspace.write`    | high     | `granted-file` \| `roots`    | enable      | enforced (`governedWorkspaceMutation.ts`, MS-1)                            | partial | catalog và 29 tệp mã                                  |
| `clipboard.read`     | medium   | —                            | use         | —                                                                          | target  | chỉ tài liệu                                          |
| `clipboard.write`    | low      | —                            | install     | —                                                                          | target  | chỉ tài liệu                                          |
| `network.access`     | high     | `origins` \| `any`(critical) | enable      | enforced cho `sandboxed-web` (MS-1); declared cho tiến trình ngoài sandbox | partial | `catalog.ts:172`, `:219`; alias đọc: `network.egress` |
| `network.listen`     | high     | `loopback`                   | enable      | declared (MS-1)                                                            | partial | `repoClassifier.ts`                                   |
| `process.keepalive`  | high     | —                            | enable      | declared (MS-1)                                                            | partial | `repoClassifier.ts`                                   |
| `process.spawn`      | high     | —                            | enable      | —                                                                          | target  | chưa có; MS-1 xác định cli/tool/service hiện dùng gì  |
| `mcp.server.stdio`   | high     | —                            | enable      | enforced (hộp duyệt kết nối)                                               | current | `manifest.ts:46`                                      |
| `model.invoke`       | high     | —                            | enable      | enforced (broker)                                                          | current | `broker.ts:20`, `capability.ts:17`                    |
| `notifications.show` | low      | —                            | install     | enforced (broker)                                                          | current | `broker.ts:18`                                        |
| `sidebar.sessions`   | low      | —                            | install     | enforced (broker)                                                          | current | `broker.ts:19`                                        |
| `host.ipc`           | medium   | —                            | install     | enforced (broker, `host.runtime.info`)                                     | current | `broker.ts:17`                                        |
| `ui.theme`           | low      | —                            | install     | enforced (theme contribution)                                              | current | `repoClassifier.ts`                                   |
| `chat.stage`         | high     | —                            | enable      | —                                                                          | target  | `repoClassifier.ts` (nhận diện), chưa có host         |
| `browser.control`    | critical | —                            | first-party | enforced (vòng đời Browser host)                                           | current | `catalog.ts:219`                                      |
| `scheduler.manage`   | high     | —                            | first-party | MS-1                                                                       | current | `catalog.ts` (Automation Studio)                      |
| `automation.execute` | high     | —                            | first-party | MS-1                                                                       | current | `catalog.ts` (Automation Studio)                      |
| `agent.invoke`       | high     | —                            | first-party | MS-1                                                                       | current | `catalog.ts` (Automation Studio)                      |
| `credentials.manage` | critical | —                            | first-party | MS-1                                                                       | current | `catalog.ts` (Automation Studio)                      |

Quy tắc quyền:

- Host gặp ID quyền không có trong registry: không bao giờ cấp; nếu `required` thì các mục trong `usedBy` thành `inert` (D12).
- Host gặp `scope.kind` không biết: coi như quyền đó bị từ chối (đóng an toàn).
- `any` chỉ hợp lệ với quyền mà registry cho phép, luôn nâng level lên ít nhất `high`, và gói `signed-store` dùng `any` bắt buộc review thủ công (`human-approved`).
- Grant chỉ được kích hoạt khi một mục trong `usedBy` đang bật (D11). Broker kiểm cả quyền lẫn danh tính mục gọi (task M1.4).

### 5.3 Kind (revision 1)

Cột: **types** (`type` gói được phép), **detail** (`inline` = đủ trong manifest; `adapter` = công thức trong `adapter.json`), **module** (cần `moduleId`), **max** (số mục tối đa mỗi gói), **implied** (quyền ngầm cần), **trust** (mức tin cậy tối thiểu).

| Kind                 | Ý nghĩa                                                     | Types              | Detail  | Module   | Max | Implied                        | Trust              | Status   | Từ v1 / nguồn                             |
| -------------------- | ----------------------------------------------------------- | ------------------ | ------- | -------- | --- | ------------------------------ | ------------------ | -------- | ----------------------------------------- |
| `app`                | Surface mở được của Package App                             | app                | inline  | có       | 1   | —                              | mọi                | current  | `contributions.apps`                      |
| `file-handler`       | Mở/sửa/tạo một số định dạng tệp                             | app                | inline  | có       | 8   | `workspace.*` theo action      | mọi                | target   | mới (mục 6.2)                             |
| `capability`         | Thao tác công khai gọi được bởi người dùng, gói khác, agent | app, agent-capsule | inline  | có       | 64  | —                              | mọi                | target   | mới; thay `aiAccess` (mục 6.3)            |
| `contribution`       | Đóng góp vào điểm mở rộng của một gói khác                  | mọi                | inline  | tùy điểm | 64  | —                              | mọi                | current  | `contributions.ide.*` (mục 6.4)           |
| `contribution-point` | Điểm mở rộng mà gói này mở cho gói khác                     | app                | inline  | có       | 16  | —                              | mọi                | target   | mới (mục 6.4)                             |
| `theme`              | Bộ màu/giao diện                                            | ui                 | inline  | không    | 32  | `ui.theme`                     | mọi                | current  | `contributions.themes`                    |
| `avatar-skin`        | Skin avatar dạng dữ liệu                                    | ui                 | inline  | không    | 32  | —                              | mọi                | partial  | `contributions.avatarSkins`               |
| `realtime-widget`    | Thẻ dữ liệu Realtime từ nguồn Main quản lý                  | app, ui            | inline  | không    | 16  | —                              | mọi                | current  | `contributions.realtimeWidgets`           |
| `host-binding`       | Nối dây cố định phía Main (danh sách đóng)                  | app                | inline  | không    | 4   | —                              | signed-first-party | current  | `mainContributions`                       |
| `mcp`                | MCP server                                                  | agent-capsule, app | adapter | không    | 32  | `mcp.server.stdio` (stdio)     | mọi                | current  | `contributions.mcpServers`, adapter `mcp` |
| `skill`              | Thư mục `SKILL.md`                                          | agent-capsule      | adapter | không    | 128 | —                              | mọi                | current  | adapter `skill`                           |
| `tool`               | Hàm gọi từ chat                                             | agent-capsule      | adapter | không    | 64  | `process.spawn` (MS-1)         | mọi                | current  | adapter `tool`                            |
| `command`            | Mẫu prompt (lệnh `/`)                                       | agent-capsule      | adapter | không    | 128 | —                              | mọi                | current  | adapter `command`                         |
| `agent`              | Định nghĩa Assistant                                        | agent-capsule      | adapter | không    | 32  | —                              | mọi                | current  | adapter `agent`                           |
| `rules`              | Tệp quy tắc cho agent                                       | agent-capsule      | adapter | không    | 32  | —                              | mọi                | current  | adapter `rules`                           |
| `knowledge`          | Tài liệu nhập kho tri thức                                  | agent-capsule      | adapter | không    | 32  | —                              | mọi                | current  | adapter `knowledge`                       |
| `hook`               | Hook vòng đời agent                                         | agent-capsule      | adapter | không    | 64  | `process.spawn` (MS-1)         | mọi                | current  | adapter `hook`                            |
| `cli`                | Chương trình dòng lệnh                                      | agent-capsule, app | adapter | không    | 32  | `process.spawn` (MS-1)         | mọi                | current  | adapter `cli`                             |
| `service`            | Tiến trình nền có giám sát                                  | agent-capsule, app | adapter | không    | 16  | `process.keepalive`            | mọi                | partial  | adapter `service`                         |
| `web-embed`          | Giao diện web (URL ngoài hoặc tiến trình cục bộ)            | app                | adapter | không    | 8   | `network.access` (nguồn `url`) | mọi                | partial  | adapter `web-embed`                       |
| `launcher`           | Mở app native đã cài                                        | app                | adapter | không    | 8   | —                              | mọi                | partial  | adapter `launcher`                        |
| `extension`          | Tiện ích trình duyệt cho gói Browser                        | agent-capsule, app | adapter | không    | 32  | —                              | mọi                | current  | adapter `extension`                       |
| `bridge`             | Giao diện dựng lại nối vào backend gốc                      | app                | adapter | không    | 8   | —                              | mọi                | target   | adapter `bridge` (chưa có host)           |
| `vscode`             | Đóng góp dạng VS Code (theme, grammar, snippet)             | ui, agent-capsule  | adapter | không    | 32  | —                              | mọi                | target   | adapter `vscode` (chưa có host)           |
| `chat-stage`         | Stage trong Chat Pipeline                                   | agent-capsule      | inline  | có       | 8   | `chat.stage`                   | mọi                | target   | archetype 4 của taxonomy                  |
| `workflow`           | Quy trình nhiều bước do host chạy                           | agent-capsule      | adapter | không    | 32  | —                              | mọi                | target   | archetype 6 của taxonomy                  |
| `link-handler`       | Mở một mẫu URL hoặc giao thức                               | app                | inline  | có       | —   | —                              | —                  | reserved | chưa đặc tả                               |
| `share-target`       | Nhận nội dung chia sẻ từ chat/app khác                      | app                | inline  | có       | —   | —                              | —                  | reserved | chưa đặc tả                               |
| `locale-pack`        | Gói ngôn ngữ cho giao diện                                  | ui                 | inline  | không    | —   | —                              | —                  | reserved | chưa đặc tả                               |
| `model-provider`     | Bộ chuyển đổi nhà cung cấp mô hình                          | agent-capsule      | inline  | có       | —   | —                              | —                  | reserved | chưa đặc tả                               |

Kind `reserved` có ID để publisher và host cũ không hiểu nhầm, nhưng chưa có đặc tả: công cụ ghi từ chối, host đọc thấy thì mục `inert`.

### 5.4 Host API

| ID                  | Phiên bản | Ý nghĩa                                           | Status  | Nguồn                                             |
| ------------------- | --------- | ------------------------------------------------- | ------- | ------------------------------------------------- |
| `surface-bridge`    | 1         | Kênh tin nhắn capability giữa Surface và host     | current | `PackageAppHost` (xem [packages.md](packages.md)) |
| `native-capability` | 1         | Syscall native qua lease (`host.runtime.info`, …) | current | `PACKAGE_CAPABILITY_ABI_VERSION`, `broker.ts`     |
| `package-call`      | 1         | Gọi capability của gói khác qua broker            | partial | `packageCallBroker.ts`                            |
| `ai-access`         | 1         | Thao tác AI qua consent C4                        | partial | `surfaceAiAccessBroker.ts`                        |
| `editor-surface`    | 1         | ABI editor phía renderer                          | current | `EditorSurfaceAdapterProps` (`types.ts:34`)       |
| `file-session`      | 1         | Phiên mở tệp bằng tham chiếu mờ, lưu có xác nhận  | target  | mới; dựng từ `editor-surface` (spike MS-4)        |
| `ide-host`          | 1         | Điểm mở rộng của IDE                              | current | `contributions.ide.hostApiVersion`                |

Chính sách hỗ trợ: host hỗ trợ phiên bản hiện tại và phiên bản trước đó của mỗi host API trong tối thiểu 12 tháng sau khi phát hành phiên bản mới. Gói đòi phiên bản host không có: nếu `required` thì các mục `usedBy` `inert`.

### 5.5 Runtime

| ID                | Ý nghĩa                                         | Trust tối thiểu    | Status  |
| ----------------- | ----------------------------------------------- | ------------------ | ------- |
| `sandboxed-web`   | Iframe sandbox, không Node                      | mọi                | current |
| `trusted-react`   | React trong renderer có đặc quyền               | signed-first-party | current |
| `isolated-worker` | Tiến trình/worker có giám sát, sandbox nền tảng | mọi (theo sandbox) | target  |

### 5.6 Nhu cầu bên ngoài (`resources.external[].kind`)

| Kind              | `id` lấy từ                                                                                                                | Host kiểm bằng                  | Status  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------- |
| `runtime`         | Danh mục `runtimeProbe` (`node`, `python`, `uv`, `git`, `bun`, …; [repotopackage-design.md §9.3](repotopackage-design.md)) | `runtimeProbe`                  | partial |
| `tool`            | Danh mục công cụ (`docker`, `git-bash`, `cargo`, `go`, …)                                                                  | `runtimeProbe`                  | partial |
| `container-image` | Tên image dạng `namespace/name`                                                                                            | Chỉ hiển thị; host không tự kéo | target  |
| `system-app`      | Tên tệp chạy (như `launcher.target.installed`)                                                                             | Dò app đã cài (launcher host)   | partial |

Kind ngoài không biết: `required: true` thì gói `incompatible` trên host đó; `required: false` thì bỏ qua kèm chẩn đoán.

### 5.7 Category

Bộ khởi đầu lấy từ [package-taxonomy.md §0.1](package-taxonomy.md): `productivity`, `documents`, `development`, `design-media`, `web-research`, `automation`, `data-knowledge`, `communication`, `utilities`. Store sở hữu nhãn hiển thị và alias.

### 5.8 Data class và đích dữ liệu

Giữ nguyên từ `aiAccess` v1 (`types.ts:138`): `workspace`, `conversation`, `personal`, `artifact`, `secret-handle`. Đích (`destinationIds`) giữ cơ chế v1.

---

## 6. Đặc tả từng kind

### 6.0 Khung đặc tả bắt buộc cho mọi kind

Không kind nào được đổi trạng thái từ `target` sang `current` khi chưa có đủ:

1. Mục đích và nơi xuất hiện trong UI.
2. `types` được phép, `detail`, có cần module không, `max`, quyền ngầm, mức tin cậy tối thiểu.
3. Bảng trường: tên, kiểu, giới hạn, `hint` hay `semantic` (D6).
4. Quy tắc kiểm khi ghi và khi đọc; xử lý va chạm giữa nhiều gói.
5. Vòng đời: cài, bật, tắt, cập nhật, gỡ, thu hồi; điều gì bị dọn.
6. Đồng ý: hộp duyệt hiện gì (dựa trên `describe` của host như [repotopackage-design.md §9.4](repotopackage-design.md)).
7. Host API mà mã của gói dùng.
8. Lịch sử `apiVersion`.

### 6.1 `app` (apiVersion 1)

| Trường     | Kiểu     | Loại     | Ghi chú                  |
| ---------- | -------- | -------- | ------------------------ |
| `moduleId` | ModuleId | semantic | module có runtime hợp lệ |
| `title`    | string   | hint     | ≤ 80                     |
| `titleKey` | string   | hint     |                          |
| `order`    | number   | hint     |                          |

Ánh xạ 1-1 từ `contributions.apps` v1. Tối đa một mục mỗi gói (D14).

### 6.2 `file-handler` (apiVersion 1)

| Trường               | Kiểu                               | Loại     | Ghi chú                                                                        |
| -------------------- | ---------------------------------- | -------- | ------------------------------------------------------------------------------ |
| `moduleId`           | ModuleId                           | semantic | module mở tệp                                                                  |
| `types[]`            | mảng ≤ 16                          | semantic |                                                                                |
| `types[].extensions` | string[] ≤ 32                      | semantic | chữ thường, có dấu chấm, ≤ 16 ký tự; trùng lặp bị từ chối                      |
| `types[].mimeTypes`  | string[] ≤ 16                      | hint     | host vẫn kiểm nội dung khi cần                                                 |
| `types[].actions`    | `('view' \| 'edit' \| 'create')[]` | semantic | xuất/chuyển đổi là `capability`, không phải action                             |
| `types[].fidelity`   | `'full' \| 'partial'`              | hint     | `partial` thì menu Edit ghi "có thể mất định dạng"                             |
| `types[].maxBytes`   | number                             | semantic | tệp lớn hơn thì host không mở bằng handler này                                 |
| `rank`               | `'primary' \| 'alternate'`         | hint     | chỉ để sắp xếp danh sách chọn; không bao giờ thắng liên kết người dùng đã chọn |

- Cần host API `file-session@1` (**PARTIAL** trong code v1: Main hỗ trợ open/read/stage/commit/abort/renew/status/close cho một file sẵn có; phạm vi view/create, Office save migration và chứng nhận cross-platform vẫn **TARGET**, xem spike MS-4), quyền `workspace.read` với scope `granted-file` cho `view`, và `workspace.write` với scope `granted-file` cho `edit` hoặc `create`.
- Khai `edit` là lời khai: mục chỉ hiện ở nút Edit sau khi qua kiểm thử hợp đồng lưu (xem [packages.md](packages.md) "Runtime and trust contract").
- Cài gói không bao giờ đổi liên kết tệp của người dùng (D21).

### 6.3 `capability` (apiVersion 1)

| Trường            | Kiểu                                                    | Loại     | Ghi chú                                                                         |
| ----------------- | ------------------------------------------------------- | -------- | ------------------------------------------------------------------------------- |
| `id`              | interface chung trong registry hoặc `<packageId>/<tên>` | semantic | D16                                                                             |
| `moduleId`        | ModuleId                                                | semantic |                                                                                 |
| `input`, `output` | PackagePath tới JSON Schema ≤ 64 KiB                    | semantic | bỏ qua (dùng schema registry) khi `id` là interface chung                       |
| `exposure`        | `('user' \| 'package' \| 'agent')[]`                    | semantic | mỗi đối tượng cần cổng riêng: người dùng (UI), `package-call`, `ai-access` (C4) |
| `effects`         | `'read-only' \| 'writes-local' \| 'external'`           | semantic | mức tác động, quyết định hộp duyệt                                              |
| `data`            | `{ classes: DataClass[]; destinations: string[] }`      | semantic | bắt buộc khi `exposure` có `agent` (thay `aiAccess.operations`)                 |
| `appliesTo`       | `{ fileTypes: string[] }`                               | hint     | hiện trong menu chuột phải của Explorer và menu "Thêm" của Quick View           |
| `idempotent`      | boolean                                                 | hint     |                                                                                 |

- `aiAccess` v1 được chuẩn hóa thành `capability` có `exposure: ['agent']`, giữ nguyên các khóa ràng buộc consent của C4 (danh tính gói, phiên bản, thao tác, capability, data class, đích). Ánh xạ chính xác nằm ở task M0.3.
- Triển khai ở đợt sau (D22) trên `packageCallBroker` và `surfaceAiAccessBroker`; không tạo broker mới.

### 6.4 `contribution` và `contribution-point` (apiVersion 1)

`contribution` đóng góp vào điểm mở rộng của một gói chủ (mô hình [package-shell-layout.md §14](package-shell-layout.md) mục 6):

| Trường         | Kiểu                      | Loại     | Ghi chú                                                                                                 |
| -------------- | ------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `host`         | PackageId                 | semantic | gói chủ; phải có trong `requires.packages` (thường `required: false`: không có gói chủ thì mục `inert`) |
| `point`        | string ≤ 64               | semantic | ID điểm mở rộng của gói chủ                                                                             |
| `pointVersion` | number                    | semantic | phiên bản của điểm                                                                                      |
| `moduleId`     | ModuleId                  | semantic | nếu điểm yêu cầu mã                                                                                     |
| `data`         | JSON có giới hạn ≤ 16 KiB | semantic | được kiểm bằng schema của điểm                                                                          |

- Điểm của IDE first-party (`com.tomni.ide`: `ide.activity-groups`, `ide.subtabs`, `ide.commands`, `ide.settings`) có schema trong Core, kiểm chặt như v1 (`manifest.ts:506`–`522`). `contributions.ide.*` v1 chuẩn hóa thành các mục này, `pointVersion` lấy từ `hostApiVersion`.
- `contribution-point` (TARGET) cho gói bên thứ ba mở điểm mở rộng: `id`, `pointVersion`, `schema` (PackagePath tới JSON Schema ≤ 64 KiB), `maxContributions`. Core chỉ kiểm giới hạn và JSON Schema; dữ liệu đóng góp được giao cho gói chủ qua host API, Core không bao giờ chạy nó.

### 6.5 `theme`, `avatar-skin`, `realtime-widget` (apiVersion 1)

Giữ nguyên trường và quy tắc v1 (`PackageThemeContribution`, `PackageAvatarSkinContribution`, `PackageRealtimeWidgetContribution` trong `types.ts`). Chỉ thêm khung chung (`kind`, `id`, `apiVersion`).

### 6.6 `host-binding` (apiVersion 1)

`id` thuộc danh sách đóng của `PackageMainContribution` (`browser-host-v1`, `design-viu-v1`, `terminal-host-v1`). Chỉ `signed-first-party`. Catalog vẫn phải mang bản sao giống hệt (quy tắc hiện có của `mainContributions`).

### 6.7 Kind có chi tiết trong `adapter.json`

Với `mcp`, `skill`, `tool`, `cli`, `web-embed`, `launcher`, `bridge`, `command`, `agent`, `hook`, `rules`, `extension`, `knowledge`, `service`, `vscode`, `workflow`:

- Manifest chỉ mang trường chỉ mục: khung chung cộng các trường tóm tắt mà Store cần hiển thị trước khi tải: `mcp.transport` (`stdio` | `http` | `sse`), `service.headless`, `web-embed.source` (`url` | `process`), `extension.format`.
- Chi tiết (lệnh, đối số, `env`, `setup`, tiến trình, matcher hook…) theo [repotopackage-design.md §6](repotopackage-design.md) và mã `common/packages/adapter/connections/`.
- **Khớp khóa:** tập `kind:id` của các mục `detail: adapter` trong manifest phải **bằng đúng** tập `connectionKey` của `adapter.json`. Lệch thì từ chối cài (`adapter-mismatch`). Skill không có `id` trong adapter: khóa của nó là `skill:<id>` với `id` lấy từ trường `id` của adapter nếu có, nếu không thì từ hàm cố định `skillIdFromPath(path)` (spike MS-5 xác nhận không trùng).
- `env` của adapter ⊆ `requires.secrets`; quyền ngầm của kind phải có trong `requires.permissions`.

---

## 7. Quy tắc ghi (packager, công cụ publisher, Store review)

- **W1.** Schema chặt: trường lạ, kind lạ, ID quyền/host API/runtime/category/nhu cầu ngoài lạ đều là lỗi; khóa trong `hints` phải có trong đặc tả kind hiện hành.
- **W2.** Kind `reserved` hoặc `deprecated` là lỗi với bài nộp mới; ID có alias luôn được ghi bằng ID chính.
- **W3.** `kind` phải được phép với `type` gói; mức tin cậy của người ký phải đạt `trust` của kind và runtime.
- **W4.** Mỗi `moduleId` phải tồn tại; mỗi module phải có ít nhất một mục dùng nó.
- **W5.** Khóa `kind:id` duy nhất; ID theo regex; `primaryCategory` ∈ `categories`.
- **W6.** Mỗi `usedBy` trỏ tới mục có thật; mỗi quyền, bí mật có `usedBy` không rỗng.
- **W7.** Mọi quyền ngầm của các kind đã dùng được khai rõ.
- **W8.** `reason` bắt buộc với quyền level ≥ `medium` và mọi nhu cầu ngoài.
- **W9.** `scope` đúng hình dạng registry cho quyền đó; `any` chỉ khi registry cho phép.
- **W10.** `file-handler`: phần mở rộng chuẩn hóa, không trùng trong cùng gói; action `edit`/`create` đi kèm `workspace.write` scope `granted-file`.
- **W11.** `capability`: ID chung phải có trong registry interface và không mang schema riêng; ID riêng phải có tiền tố `<packageId>/`; `exposure` có `agent` thì có `data`.
- **W12.** `contribution`: `host` có trong `requires.packages`; `data` qua schema của điểm.
- **W13.** Khớp khóa manifest ↔ `adapter.json` (mục 6.7); `env` ⊆ `secrets`.
- **W14.** Giới hạn mục 4.7.
- **W15.** Store review: quyền `any`, quyền `critical`, kind chạy mã và `trusted-react` đi qua quy tắc review hiện có (`catalog-federation/validation.ts`), cộng cờ mới cho các nhu cầu ngoài `required`.
- **W16.** Gói đã phát hành không được đổi ngữ nghĩa ở cùng `version`; mọi thay đổi là phiên bản mới, ký mới.

## 8. Quy tắc đọc (host)

Thứ tự bắt buộc:

1. **R1.** Kiểm kích thước thô ≤ 256 KiB.
2. **R2.** Kiểm chữ ký trên JSON gốc đã chuẩn hóa (D7). Sai chữ ký: dừng, không đọc tiếp.
3. **R3.** Đọc `schemaVersion`: `1` thì đi bộ chuẩn hóa v1 (mục 13); `2` thì tiếp; lớn hơn thì gói `incompatible` lý do `newer-schema` (gói trong catalog thì mục `unsupported`).
4. **R4.** Khung, theo từng phần:
   - `identity`, `modules`, `artifact`, cấp cao nhất: trường lạ là `invalid` (D2: khung không đổi trong v2).
   - `presentation`: trường lạ bị bỏ qua (chỉ để hiển thị, không bao giờ ảnh hưởng quyền).
   - `requires.host`: trường lạ làm gói `incompatible` (host không đánh giá được điều kiện chạy).
   - Phần tử của `requires.permissions`, `requires.secrets`: trường lạ ngoài `hints` làm phần tử đó bị coi là quyền/bí mật lạ (đóng an toàn, R6).
   - `requires.resources`, `requires.storage`: trường lạ bị bỏ qua kèm chẩn đoán (chỉ để tư vấn; nhu cầu chặn được nằm trong `external[]` có registry riêng).
5. **R5.** Từng mục `provides`: kind lạ hoặc `apiVersion` không hỗ trợ thì mục `inert` (`unknown-kind`, `unsupported-api-version`). Với kind đã biết cùng `apiVersion`, tập trường là cố định (D6), nên trường lạ ngoài `hints` làm **mục đó** `inert` (`invalid-entry`), không bỏ qua im lặng. Khóa lạ trong `hints` bị bỏ qua.
6. **R6.** Từng nhu cầu: quyền, host API, runtime, nhu cầu ngoài lạ được xử lý như mục 5.2–5.6.
7. **R7.** Tính `CompatibilityReport` (mục 10.3). Mục `required` bị `inert` thì cả gói `incompatible`.
8. **R8.** Chỉ mục `runnable` mới được đăng ký vào registry đóng góp; mục `inert` vẫn hiện trong trang gói với lý do người đọc được.
9. **R9.** Không bao giờ chạy, hiển thị như "đã hỗ trợ", hoặc cấp quyền cho bất cứ thứ gì host không hiểu.

Mã chẩn đoán (ổn định, an toàn để hiển thị, không chứa đường dẫn hay URL):

| Mã                          | Mức            | Ý nghĩa                                           |
| --------------------------- | -------------- | ------------------------------------------------- |
| `newer-schema`              | gói            | `schemaVersion` mới hơn host                      |
| `invalid`                   | gói            | khung sai, vượt giới hạn, hoặc chữ ký sai         |
| `unknown-kind`              | mục            | kind không có trong registry của host             |
| `unsupported-api-version`   | mục            | kind biết nhưng `apiVersion` không hỗ trợ         |
| `invalid-entry`             | mục            | mục sai hình dạng hoặc có trường lạ               |
| `unknown-permission`        | mục (`usedBy`) | quyền không có trong registry                     |
| `unknown-scope`             | mục (`usedBy`) | dạng scope không biết, quyền coi như bị từ chối   |
| `missing-host-api`          | mục / gói      | host không có host API hoặc phiên bản đòi         |
| `unknown-runtime`           | module         | runtime không có trong registry                   |
| `missing-external`          | mục / gói      | máy thiếu công cụ/runtime bắt buộc                |
| `missing-dependency`        | mục / gói      | gói phụ thuộc thiếu, tắt, hoặc sai phiên bản      |
| `platform`                  | gói            | hệ điều hành hoặc kiến trúc không hỗ trợ          |
| `adapter-mismatch`          | gói            | manifest và `adapter.json` lệch khóa              |
| `host-too-old`              | gói đã cài     | manifest đã cài mới hơn host sau khi hạ cấp (D18) |
| `legacy-permission-unbound` | gói v1         | quyền v1 không có `usedBy`, được gắn cho mọi mục  |

## 9. Tiến hóa phiên bản

| Thay đổi                                                        | Cần làm                                                   | Ảnh hưởng gói cũ / host cũ                                   |
| --------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| Thêm quyền, host API, runtime, category, nhu cầu ngoài          | Thêm dòng registry, tăng `REGISTRY_REVISION`              | Không; host cũ thấy ID lạ và xử lý theo R6                   |
| Thêm kind                                                       | Đặc tả theo mục 6.0 + dòng registry                       | Host cũ: mục `inert`                                         |
| Thêm gợi ý cho một kind                                         | Khóa mới trong `hints`, ghi vào đặc tả kind               | Không đổi `apiVersion`; host cũ bỏ qua khóa lạ trong `hints` |
| Thêm trường `presentation`                                      | Ghi vào tài liệu này                                      | Không đổi `schemaVersion`; host cũ bỏ qua                    |
| Thêm hoặc đổi trường cấp mục (ngoài `hints`)                    | `apiVersion` + 1; host hỗ trợ N và N−1 tối thiểu 12 tháng | Gói có thể khai hai mục cho hai phiên bản khi chuyển         |
| Thêm dạng `scope` cho quyền                                     | Registry                                                  | Host cũ: quyền bị từ chối (đóng an toàn)                     |
| Deprecate ID                                                    | `deprecatedSince`, `replacedBy`, alias ≥ 12 tháng         | Đọc vẫn được; bài nộp mới bị từ chối (W2)                    |
| Thêm phần cấp cao, thêm khối `requires`, đổi nghĩa trường đã có | `schemaVersion: 3` (dự kiến không xảy ra)                 | Host cũ: `newer-schema`                                      |

## 10. Catalog, cài đặt và tương thích

### 10.1 Catalog v2

- Tài liệu catalog từ xa có `schemaVersion: 2`, vẫn ký Ed25519 toàn bộ như v1.
- Mỗi mục: `manifest` (v1 hoặc v2), `delivery`, `trust`, `categories` (hiệu lực, D15), `offer?`, `revocation?`, `publicationReview?`, bản sao `host-binding` (thay bản sao `mainContributions`).
- Parse từng mục độc lập (D8): mục lỗi thành `PackageListing` trạng thái `unsupported` với mã chẩn đoán; trùng `id` vẫn là lỗi cả catalog (dấu hiệu catalog bị sửa).
- Catalog tĩnh trong mã (`catalog.ts`) có thể chứa cả v1 và v2 trong giai đoạn chuyển.

### 10.2 Bản ghi đã cài

- Lưu manifest gốc (để kiểm lại chữ ký) cùng bản chuẩn hóa hoặc tính lại khi đọc.
- Hạ cấp Tomni: theo D18 và R3.
- Cập nhật: so sánh hai manifest đã chuẩn hóa: quyền mới, quyền tăng level hoặc mở rộng scope, bí mật mới, nhu cầu ngoài `required` mới, kind chạy mã mới đều cần đồng ý lại; phần còn lại cập nhật im lặng như hiện nay.

### 10.3 `CompatibilityReport`

```ts
type CompatibilityReport = {
  package: 'compatible' | 'incompatible';
  reasons: Diagnostic[]; // mã ở mục 8
  entries: Record<EntryKey, 'runnable' | 'inert' | 'needs-grant' | 'needs-external' | 'needs-secret'>;
  external: Array<{ kind: string; id: string; required: boolean; present: boolean | 'unknown' }>;
};
```

Main tính trước khi tải (từ catalog) và tính lại sau khi cài (có `adapter.json`, có `runtimeProbe`). Renderer chỉ đọc qua IPC có schema.

## 11. "Gói cần gì": hiển thị và đồng ý

- **Trang Store** (chỉ dùng catalog, chưa tải):
  - **Cần gì:** quyền nhóm theo level, mỗi dòng là nhãn dễ hiểu + `reason` + chức năng dùng nó; dòng `declared` ghi "khai báo, Tomny chưa kiểm soát được"; bí mật cần nhập (tên, nơi lấy, gửi tới đâu); công cụ ngoài với trạng thái trên máy này (có / thiếu / chưa biết) và dung lượng; dung lượng cài; cần mạng hay chạy offline; hệ điều hành.
  - **Cung cấp gì:** tóm tắt theo kind bằng lời: "Mở và sửa .docx", "1 MCP server", "10 skill", "Thêm tab vào IDE".
  - **Tương thích:** gói chạy được không, chức năng nào sẽ tắt và vì sao.
- **Khi cài:** một màn hình tóm tắt các quyền consent `install`; quyền `enable` được hỏi khi bật chức năng dùng nó (hộp duyệt hiện có); quyền `use` được hỏi lúc dùng.
- **Khi cập nhật:** hiện phần chênh lệch (mở rộng `permissionChange` hiện có thành chênh lệch đầy đủ của `requires` và `provides`).
- **Cài đặt → Ứng dụng → <gói>:** danh sách grant theo chức năng, bật/tắt quyền tùy chọn, thu hồi.
- Mọi chuỗi đi qua i18n; nhãn quyền lấy từ registry, không hiện ID thô trừ ở chế độ chi tiết.

## 12. Mô hình an toàn

| Mối đe dọa                                           | Biện pháp                                                                                          |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Xin thừa quyền                                       | `usedBy` bắt buộc, quyền không ai dùng bị từ chối (W6), `reason` bắt buộc, grant theo chức năng    |
| Host cũ bỏ qua một trường hạn chế nên gói mạnh hơn   | D6: trường `semantic` mới bắt buộc tăng `apiVersion`; trường lạ làm mục `inert` (R5)               |
| Cắt hoặc chèn trường để lách chữ ký                  | D7: kiểm trên bản gốc trước khi đọc; bước đọc chỉ bỏ bớt                                           |
| Nhầm kind hoặc nhầm type                             | Registry kind quy định `types` và `trust`; `host-binding`, `trusted-react` chỉ first-party         |
| Chiếm ID capability chung                            | D16: ID chung chỉ từ registry với schema của Tomni                                                 |
| Gói chiếm định dạng tệp                              | Cài không đổi liên kết; `rank` chỉ là gợi ý (D21)                                                  |
| Giả mạo category hay tên                             | `presentation` không phải quyền; category hiệu lực do Store ký                                     |
| Hạ cấp hoặc rollback                                 | D18; manifest rollback vẫn được kiểm lại chữ ký (quy tắc hiện có)                                  |
| Manifest khổng lồ                                    | Trần 256 KiB trước khi parse; mọi mảng có trần                                                     |
| Người dùng tin nhầm một giới hạn không được thực thi | D17: cột `enforcement`, UI ghi "chỉ khai báo"                                                      |
| Rò bí mật                                            | Không có giá trị trong manifest; `destinations` cho từng bí mật; giá trị chỉ ở Main (AGENTS.md §4) |
| Nhầm gói phụ thuộc                                   | `requires.packages` theo `id` + khoảng phiên bản; quy tắc namespace được bảo vệ giữ nguyên         |

Mỗi đường thực thi mới do một kind mở ra vẫn phải đủ bảy điểm của AGENTS.md §6 trước khi kind đó thành `current`.

## 13. Chuyển từ v1

Gói v1 không bao giờ bị viết lại trên đĩa hay ký lại; host chuẩn hóa khi đọc.

| v1                                           | Mô hình v2                                                                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `description`, `tags`, `screenshots` | `presentation.*`                                                                                                                                                                  |
| `engines.tomni`                              | `requires.host.tomni`                                                                                                                                                             |
| `dependencies`                               | `requires.packages` (`required: true`)                                                                                                                                            |
| `permissions: string[]`                      | `requires.permissions[]`: ID qua alias, `required: true`, `reason` rỗng, `usedBy` = mọi mục; chẩn đoán `legacy-permission-unbound`. ID không có trong registry: không bao giờ cấp |
| `modules[].runtime`                          | `modules[].runtime` (ID registry)                                                                                                                                                 |
| `contributions.apps`                         | `app`                                                                                                                                                                             |
| `contributions.realtimeWidgets`              | `realtime-widget`                                                                                                                                                                 |
| `contributions.mcpServers`                   | `mcp` (chỉ mục) + chi tiết qua `adapterFromManifest` đang có                                                                                                                      |
| `contributions.themes`, `avatarSkins`        | `theme`, `avatar-skin`                                                                                                                                                            |
| `contributions.ide.*` + `hostApiVersion`     | `contribution` với `host: com.tomni.ide`, `point: ide.*`, `pointVersion` = `hostApiVersion` (phần chính)                                                                          |
| `mainContributions`                          | `host-binding`                                                                                                                                                                    |
| `aiAccess.operations`                        | `capability` với `exposure: ['agent']`, `data` từ `dataClasses`/`destinationIds`                                                                                                  |
| `adapter/adapter.json` của gói `local-built` | Mục chỉ mục `provides` sinh từ các kết nối khi cài                                                                                                                                |

Lộ trình:

1. Đợt 0 phát hành bộ đọc v2, chuẩn hóa v1 và catalog cô lập từng mục trước khi có bất kỳ gói v2 nào.
2. Catalog từ xa đầu tiên được phát hành là catalog v2 (P10). Không bao giờ phát hành catalog từ xa v1.
3. Công cụ first-party (`scripts/package-apps/build.ts`) và `/repotopackage` chuyển sang ghi v2.
4. Bỏ nhánh đọc v1 chỉ khi đồng thời: không còn gói v1 trong catalog, và đã có tối thiểu hai bản phát hành Tomni đọc được v2 (câu hỏi Q1).

## 14. Ví dụ

Giá trị đánh dấu `(MS-x)` chưa được xác minh và chỉ để minh họa hình dạng.

**A. Tomny Editor** (`com.tomni.document-studio`, đổi tên hiển thị, giữ ID):

```json
{
  "schemaVersion": 2,
  "id": "com.tomni.document-studio",
  "publisherId": "com.tomni",
  "version": "2.0.0",
  "type": "app",
  "bundleKind": "single",
  "presentation": {
    "name": "Tomny Editor",
    "description": "Soạn thảo tài liệu, bảng tính và trình chiếu.",
    "categories": ["documents", "productivity"],
    "primaryCategory": "documents",
    "tags": ["office", "docx", "xlsx", "pptx"]
  },
  "requires": {
    "host": { "tomni": ">=0.0.0", "platforms": ["win32"] },
    "hostApis": [
      { "id": "surface-bridge", "version": 1 },
      { "id": "file-session", "version": 1, "usedBy": ["file-handler:office"] }
    ],
    "permissions": [
      {
        "id": "workspace.read",
        "scope": { "kind": "granted-file" },
        "reason": "Mở tệp bạn chọn",
        "usedBy": ["file-handler:office"]
      },
      {
        "id": "workspace.write",
        "scope": { "kind": "granted-file" },
        "reason": "Lưu thay đổi vào đúng tệp bạn đang mở",
        "usedBy": ["file-handler:office", "capability:document.export-pdf"]
      },
      {
        "id": "network.listen",
        "scope": { "kind": "loopback" },
        "reason": "Máy chủ tài liệu cục bộ cho chế độ giữ nguyên định dạng (MS-3)",
        "required": false,
        "usedBy": ["file-handler:office"]
      }
    ],
    "resources": {
      "diskMB": 400,
      "network": "optional",
      "external": [
        {
          "kind": "tool",
          "id": "docker",
          "required": false,
          "reason": "Chạy OnlyOffice để sửa giữ nguyên định dạng (MS-3)",
          "usedBy": ["file-handler:office"]
        },
        {
          "kind": "container-image",
          "id": "onlyoffice/documentserver",
          "required": false,
          "sizeMB": 3000,
          "reason": "Máy chủ tài liệu OnlyOffice (MS-3)"
        }
      ]
    },
    "storage": { "namespaces": [{ "id": "recent", "purpose": "Danh sách tệp gần đây", "onUninstall": "delete" }] }
  },
  "modules": [
    {
      "id": "document",
      "title": "Tomny Editor",
      "surface": "document",
      "pinnable": true,
      "runtime": "trusted-react",
      "entrypoint": "dist/index.js"
    }
  ],
  "provides": [
    { "kind": "app", "id": "document", "apiVersion": 1, "moduleId": "document", "title": "Tomny Editor" },
    {
      "kind": "file-handler",
      "id": "office",
      "apiVersion": 1,
      "moduleId": "document",
      "types": [
        { "extensions": [".docx"], "actions": ["view", "edit", "create"], "fidelity": "full" },
        { "extensions": [".xlsx"], "actions": ["view", "edit"], "fidelity": "partial" },
        { "extensions": [".pptx"], "actions": ["view", "edit"], "fidelity": "partial" }
      ]
    },
    {
      "kind": "capability",
      "id": "document.export-pdf",
      "apiVersion": 1,
      "moduleId": "document",
      "exposure": ["user", "package"],
      "effects": "writes-local",
      "appliesTo": { "fileTypes": [".docx", ".pptx"] }
    }
  ],
  "artifact": {
    "integrity": "sha256-…",
    "sizeBytes": 0,
    "signature": { "algorithm": "ed25519", "keyId": "tomni-store-2026-02", "value": "…" }
  }
}
```

**B. Gói tạo từ repo** (kiểu `upstash/context7`; chi tiết lệnh nằm trong `adapter/adapter.json`):

```json
{
  "schemaVersion": 2,
  "id": "<id do /repotopackage cấp>",
  "publisherId": "<publisher cục bộ>",
  "version": "1.0.0",
  "type": "agent-capsule",
  "bundleKind": "single",
  "presentation": { "name": "Context7", "description": "Tra tài liệu thư viện mới nhất cho agent." },
  "requires": {
    "host": { "tomni": ">=0.0.0" },
    "permissions": [
      { "id": "mcp.server.stdio", "reason": "Chạy MCP server Context7 trên máy bạn", "usedBy": ["mcp:context7"] },
      { "id": "process.spawn", "reason": "Chạy lệnh ctx7 trong Terminal", "usedBy": ["cli:ctx7"] }
    ],
    "secrets": [
      {
        "id": "CONTEXT7_API_KEY",
        "required": false,
        "hint": "context7.com/dashboard",
        "destinations": ["https://context7.com"],
        "usedBy": ["mcp:context7"]
      }
    ],
    "resources": {
      "network": "required",
      "external": [
        {
          "kind": "runtime",
          "id": "node",
          "required": true,
          "reason": "Chạy npx",
          "usedBy": ["mcp:context7", "cli:ctx7"]
        }
      ]
    }
  },
  "modules": [],
  "provides": [
    { "kind": "mcp", "id": "context7", "apiVersion": 1, "required": true, "title": "Context7", "transport": "stdio" },
    { "kind": "skill", "id": "find-docs", "apiVersion": 1 },
    { "kind": "cli", "id": "ctx7", "apiVersion": 1 }
  ]
}
```

**C. Theme** (`type: ui`):

```json
{
  "schemaVersion": 2,
  "id": "com.example.tokyo-night",
  "publisherId": "com.example",
  "version": "1.0.0",
  "type": "ui",
  "bundleKind": "single",
  "presentation": { "name": "Tokyo Night", "description": "Bộ màu tối.", "categories": ["design-media"] },
  "requires": {
    "host": { "tomni": ">=0.0.0" },
    "permissions": [{ "id": "ui.theme", "reason": "Đổi màu giao diện", "usedBy": ["theme:tokyo-night"] }]
  },
  "modules": [],
  "provides": [{ "kind": "theme", "id": "tokyo-night", "apiVersion": 1, "name": "Tokyo Night", "css": "…" }]
}
```

**D. Đóng góp vào IDE** (một mục trong `provides`, gói chủ là tùy chọn):

```json
{
  "kind": "contribution",
  "id": "mermaid-preview",
  "apiVersion": 1,
  "host": "com.tomni.ide",
  "point": "ide.subtabs",
  "pointVersion": 1,
  "moduleId": "viewer",
  "data": { "activityGroupId": "codebase", "activation": "on-open", "title": "Mermaid" }
}
```

---

## 15. Task cho agent con

### 15.1 Quy ước

- Theo AGENTS.md §8: Integrator giữ hợp đồng dùng chung (schema, registry, IPC/preload, catalog, trạng thái tài liệu). Agent con chỉ sửa tệp trong danh sách cho phép, không commit trừ khi Integrator giao.
- Mọi ghi tệp đi qua MTUI (AGENTS.md §3).
- Mã mới của Core đặt ở `packages/desktop/src/common/integrations/manifest/` (thư mục mới; `common/packages/` đã có 18 mục con nên không thêm vào đó). Test mới ở `tests/contract/manifest/` và `tests/unit/integrations/manifest/`.
- Mức effort: `high` cho task có dấu ⚠ (chữ ký, quyền, broker, catalog); `medium` cho phần còn lại.
- "Xong" = test nêu trong task chạy qua với exit code 0, `bun run lint`, `bun run format:check`, `bunx tsc --noEmit` qua cho tệp đã đổi, cộng báo cáo bàn giao theo AGENTS.md §8.
- Tệp cấm với mọi agent con (trừ task ghi rõ): `common/packages/types.ts`, `common/packages/manifest.ts`, `common/adapter/ipcBridge.ts`, `preload/*`, tệp locale i18n, nhãn trạng thái trong `docs/`.

### 15.2 Spike (làm trước, mỗi cái ≤ nửa ngày; kết quả là báo cáo trong `.tmp/manifest-v2/`, mã thử bỏ đi)

| Mã   | Câu hỏi                                                                                                                                                                                                                                                 | Kết quả cần có                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| MS-1 | Mọi chuỗi quyền trong mã, catalog, test, tài liệu, và nơi thực thi từng chuỗi. Kết nối `cli`, `tool`, `service`, `hook` hiện cần chuỗi nào                                                                                                              | Bảng mục 5.2 hoàn chỉnh, mỗi dòng có `tệp:dòng` của nơi thực thi hoặc "không có"         |
| MS-2 | Kích thước chuẩn hóa của mọi manifest v1 trong `catalog.ts`; ước lượng v2 lớn nhất (Tomny Editor, gói repo 128 kết nối); `canonicalize` có ổn định với trường lạ và mảng lồng; 10 nơi gọi `parsePackageManifest` có kiểm chữ ký trên bản gốc được không | Xác nhận hoặc sửa trần 256 KiB; danh sách nơi gọi và cách chuyển sang "kiểm gốc rồi đọc" |
| MS-3 | Document Studio thật sự cần gì: Docker/OnlyOffice bắt buộc hay tùy chọn, cổng, dung lượng, mạng; định dạng nào sửa được khi không có Docker (`DocxAdapter`, `SpreadsheetAdapter`, `SlideAdapter`)                                                       | Giá trị thật cho ví dụ A                                                                 |
| MS-4 | Ai đang dùng `EditorSurfaceAdapterProps`; nội dung nhị phân đi qua thế nào; đổi `filePath` sang tham chiếu mờ và lưu có xác nhận ra sao                                                                                                                 | Bản nháp hợp đồng `file-session@1`                                                       |
| MS-5 | Khóa ổn định của 15 loại kết nối; `skillIdFromPath` có trùng không trên fixture thật (context7: 10 skill); `connectionRuntime.ts` đọc mục lục manifest được không                                                                                       | Hàm khóa và quy tắc khớp cho W13                                                         |

### 15.3 Đợt 0: nền (chỉ Integrator, tuần tự)

**M0.1 Registry** ⚠

- Phụ thuộc: MS-1.
- Cho phép: `common/integrations/manifest/registry/{permissions,kinds,hostApis,runtimes,externals,categories,index}.ts`, `tests/unit/integrations/manifest/registry.test.ts`.
- Chấp nhận: bất biến registry (ID duy nhất, alias trỏ tới ID tồn tại, không chu trình, mỗi kind có `types`, `detail`, `max`); `network.egress` chuẩn hóa thành `network.access`.
- Rollback: xóa thư mục mới; chưa có ai dùng.

**M0.2 Schema ghi v2** ⚠

- Phụ thuộc: M0.1.
- Cho phép: `common/integrations/manifest/{schema,types}.ts`, `tests/contract/manifest/writer.test.ts`.
- Chấp nhận: một test dương và ít nhất một test âm cho mỗi quy tắc W1–W14; ba ví dụ A, C, D ở mục 14 qua (sau khi thay giá trị MS-3); ví dụ B qua khi kèm `adapter.json` fixture.
- Rollback: chưa có đường gọi.

**M0.3 Bộ đọc rộng và chuẩn hóa v1** ⚠

- Phụ thuộc: M0.2, MS-5.
- Cho phép: `common/integrations/manifest/{read,fromV1,diagnostics}.ts`, `tests/contract/manifest/reader.test.ts`, `tests/contract/manifest/fromV1.test.ts`.
- Chấp nhận: mọi manifest v1 trong `catalog.ts` và fixture test hiện có chuẩn hóa không mất ngữ nghĩa (so từng trường với bảng mục 13); fixture "gói từ tương lai" (kind lạ, quyền lạ, host API lạ, `apiVersion` 99, `schemaVersion` 3) cho đúng mã chẩn đoán mục 8 và không ném lỗi; `aiAccess` → `capability` giữ đủ khóa consent C4.
- Rollback: chưa có đường gọi.

**M0.4 Kiểm chữ ký trên bản gốc** ⚠

- Phụ thuộc: M0.3, MS-2.
- Cho phép: `common/packages/manifest.ts` (chỉ `packageSignaturePayload` và hàm mới nhận JSON gốc), `process/extensions/package-manager/artifactSecurity.ts`, `packageDownloader.ts`, `tests/contract/manifest/signature.test.ts`.
- Chấp nhận: chèn trường lạ vào manifest đã ký → sai chữ ký; xóa trường đã ký → sai chữ ký; đổi thứ tự khóa → vẫn đúng; manifest v2 hợp lệ có kind lạ → chữ ký đúng, mục `inert`.
- Rollback: giữ đường cũ sau cờ cho tới khi M0.5 xong.

**M0.5 Catalog v2 cô lập từng mục** ⚠

- Phụ thuộc: M0.4.
- Cho phép: `process/extensions/package-manager/remoteCatalog.ts`, `common/packages/catalog.ts` (chỉ kiểu dữ liệu catalog), `tests/integration/package-manager/catalogV2.test.ts`.
- Chấp nhận: catalog có một mục `schemaVersion: 3` → các mục khác vẫn cài được, mục đó `unsupported`; trùng `id` → lỗi cả catalog; chữ ký catalog sai → lỗi cả catalog; `categories` hiệu lực đọc từ mục catalog.
- Rollback: catalog từ xa chưa phát hành (P10), nên không có người dùng bị ảnh hưởng.

**M0.6 Bản ghi đã cài và hạ cấp**

- Phụ thuộc: M0.3.
- Cho phép: `process/extensions/package-manager/contributionRegistry.ts`, `PackageManagerService.ts` (chỉ nhánh parse manifest đã lưu), `tests/integration/package-manager/manifestDowngrade.test.ts`.
- Chấp nhận: bản ghi có manifest v2 trên host chỉ hiểu v1 (giả lập) → `host-too-old`, không quarantine, không đổi tệp; quay lại host mới → chạy lại bình thường.

### 15.4 Đợt 1: song song (3 lane)

**M1.1 Bộ đánh giá tương thích (Main)**

- Phụ thuộc: M0.3. Lane P1.
- Cho phép: `process/integrations/connections/requirements/{evaluate,index}.ts` (thư mục mới), `tests/unit/integrations/manifest/compatibility.test.ts`.
- Cấm: IPC/preload (Integrator đăng ký kênh sau khi task xong).
- Chấp nhận: `CompatibilityReport` đúng cho fixture thiếu runtime bắt buộc, thiếu công cụ tùy chọn, thiếu gói chủ của `contribution`, nền tảng sai; dùng `runtimeProbe` có cache, không gọi lại mỗi lần.

**M1.2 Kind inline vào registry đóng góp**

- Phụ thuộc: M0.6. Lane P2.
- Cho phép: `process/extensions/package-manager/contributionRegistry.ts`, `tests/integration/package-manager/contributionParityV2.test.ts`.
- Chấp nhận: với mọi gói v1 trong catalog, snapshot đóng góp trước và sau chuẩn hóa giống hệt; mục `inert` không vào snapshot nhưng có trong chẩn đoán.

**M1.3 Khớp manifest ↔ `adapter.json`**

- Phụ thuộc: M0.3, MS-5. Lane P3.
- Cho phép: `process/integrations/connections/wiring/connectionRuntime.ts`, `process/extensions/package-manager/repoPackaging/packager.ts` (chỉ phần ghi manifest), `tests/integration/package-manager/adapterIndexBinding.test.ts`.
- Chấp nhận: lệch khóa → từ chối cài với `adapter-mismatch`; `env` ngoài `secrets` → từ chối; packager sinh mục lục `provides` và `requires` đúng cho fixture context7 và diagram-design.

**M1.4 Grant theo chức năng** ⚠

- Phụ thuộc: M1.2. Lane P1 sau M1.1.
- Cho phép: `process/resources/packageCapability/{broker,packageCallBroker,surfaceAiAccessBroker}.ts`, `tests/contract/manifest/purposeBoundGrant.test.ts`.
- Chấp nhận: quyền khai nhưng mục dùng nó đang tắt → broker từ chối; mục khác trong cùng gói gọi quyền không có trong `usedBy` của nó → từ chối; gói v1 (`legacy-permission-unbound`) giữ hành vi hiện tại.

### 15.5 Đợt 2: công cụ và giao diện

**M2.1 Trang Store "Cần gì / Cung cấp gì / Tương thích"**

- Phụ thuộc: M1.1 (IPC do Integrator đăng ký). Lane P2.
- Cho phép: `renderer/pages/hub/StoreProductDetail/` (thêm ≤ 3 component), khóa i18n mới qua một owner, `tests/unit/renderer/storeNeeds.dom.test.tsx`.
- Chấp nhận: không hiện ID quyền thô ở chế độ thường; dòng `declared` có nhãn "chỉ khai báo"; công cụ ngoài hiện trạng thái trên máy; cập nhật hiện chênh lệch. Theo AGENTS.md §5 (quy tắc design system): cập nhật [tomni-design-system.md](../product/tomni-design-system.md) và `mockup/home-wireframe-v3.html` cùng thay đổi.

**M2.2 Công cụ ghi v2**

- Phụ thuộc: M0.2, M1.3. Lane P3.
- Cho phép: `scripts/package-apps/build.ts`, `process/extensions/package-manager/catalog-federation/validation.ts`, `tests/integration/package-manager/publisherV2.test.ts`.
- Chấp nhận: build first-party ra manifest v2 qua schema ghi; bài nộp Store có quyền lạ, kind `reserved`, quyền không `usedBy` bị từ chối với lý do đọc được.

**M2.3 Cài đặt → Ứng dụng → grant**

- Phụ thuộc: M1.4. Lane P1.
- Cho phép: một trang con mới trong `renderer/pages/settings/` (thư mục con mới), i18n qua owner.
- Chấp nhận: tắt quyền tùy chọn thì chức năng tương ứng chạy ở chế độ thiếu; thu hồi có hiệu lực ngay (lease bị hủy).

### 15.6 Đợt 3: kind tính năng

- **M3.1 `file-handler` + registry handler + liên kết tệp** (phụ thuộc M1.2, MS-4; theo UX ở [packages.md](packages.md) và D21).
- **M3.2 `capability` trên `packageCallBroker`** và menu chuột phải theo `appliesTo` (phụ thuộc M1.4).
- **M3.3 Manifest v2 cho Tomny Editor** (phụ thuộc M3.1, MS-3). `BLOCKED` tới khi có khóa ký production (`TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH` chưa cấu hình, xem [packages.md](packages.md)).

### 15.7 Kiểm chứng cuối

**M4.1** Ma trận contract/integration cho mục 8 và 12, cộng bằng chứng máy sạch cài/gỡ một gói v2 (AGENTS.md §7). Chỉ Integrator ghi trạng thái `CURRENT` vào tài liệu này.

### 15.8 Đồ thị phụ thuộc

```text
MS-1 → M0.1 → M0.2 → M0.3 → M0.4 → M0.5
                       │  └→ M0.6 → M1.2 → M1.4 → M2.3
MS-5 ──────────────────┤                    └→ M3.2
                       ├→ M1.1 → M2.1
                       └→ M1.3 → M2.2
MS-2 → M0.4      MS-3 → M3.3      MS-4 → M3.1 → M3.3
```

### 15.9 Tiến độ

0% (0/22: 5 spike + 17 task). Báo cáo theo dạng `NN% (xong/tổng)`.

### 15.10 Prompt giao spike (duyệt 2026-10-30)

Người dùng duyệt bản chuẩn ngày 2026-10-30 và tự giao spike cho agent khác. Năm spike độc lập, chỉ đọc; chạy tối đa ba cái cùng lúc (AGENTS.md §8: bốn chỗ tính cả Integrator). Thứ tự gợi ý: đợt 1 là MS-2, MS-4 (Sonnet, effort high: chữ ký, tham chiếu tệp) và MS-1 (Codex, medium); đợt 2 là MS-3, MS-5 (Codex, medium). Báo cáo nộp về Integrator; chỉ Integrator gộp kết quả vào tài liệu này và đổi số tiến độ ở 15.9.

**Phần chung (dán ở đầu mỗi prompt):**

```text
Bạn làm một spike nghiên cứu cho TomniHubOS. Repo: C:\NDT\PJ\TomniHubOS, nhánh main. Worktree đang có nhiều thay đổi chưa commit của người khác: KHÔNG sửa, revert, format hay xóa bất kỳ tệp nào ngoài tệp báo cáo của bạn.

Đọc trước: AGENTS.md; docs/platform/package-manifest-standard.md (§2, §3, §5, §15.1, §15.2 và mục liên quan tới spike của bạn).

Quy tắc:
- Chỉ đọc mã. Không sửa mã, test hay tài liệu trong docs/. Không commit, không cài package.
- Tệp duy nhất được tạo: .tmp/manifest-v2/<MÃ SPIKE>-report.md, tạo qua MTUI (AGENTS.md §3):
  mtui --json new .tmp/manifest-v2/<MÃ SPIKE>-report.md --content-file <tệp nháp để ngoài repo>
- Script thử (nếu cần) để ngoài repo, chạy xong thì bỏ.
- Mọi khẳng định kèm `đường/dẫn:dòng`. Không chắc thì ghi "chưa xác minh" và lý do; không đoán.
- Ngân sách: tối đa nửa ngày công. Gần hết context thì dừng, nộp báo cáo dở và liệt kê phần còn lại.

Báo cáo gồm: (1) kết luận ngắn trả lời câu hỏi; (2) bằng chứng; (3) đề xuất sửa cụ thể cho package-manifest-standard.md (mục nào, thay bằng gì); (4) rủi ro và câu hỏi còn mở.

Bàn giao (AGENTS.md §8): tệp đã tạo; lệnh đã chạy kèm exit code; phần đã và chưa xác minh; `git status --short` trước và sau (phải giống nhau, ngoài .tmp/).
```

**MS-1: kiểm kê quyền** (Codex, medium)

```text
Mã spike: MS-1. Câu hỏi: mọi chuỗi quyền gói (permission) đang có ở đâu, và nơi nào thực sự kiểm hoặc thi hành từng chuỗi.

Phạm vi: packages/desktop/src, packages/package-apps, scripts, examples, tests, docs.

Điểm bắt đầu (Integrator đã quét sơ bộ ngày 2026-10-30; kiểm lại, đừng tin mù):
- Khai báo: common/packages/catalog.ts, scripts/package-apps/build.ts, packages/package-apps/*/tomny-package.json, examples/*/tomny-package.json, common/packages/repoClassifier.ts (gán bằng biến: dòng 375, 482, 565, 681, 783).
- Thi hành đã thấy: process/resources/packageCapability/broker.ts:16-21 (CAPABILITY_PERMISSION), common/packages/manifest.ts:46 và :487 (mcp.server.stdio), process/extensions/windowsSandboxPermissionPolicy.ts:16 và :57 (host.ipc), process/extensions/package-manager/packageBridge.ts:1191 và :1206 (model.invoke), process/extensions/package-manager/catalog-federation/validation.ts:176.
- Hệ khác dễ nhầm, phải tách riêng: scope của surfaceRegistry (process/agentRuntime/surfaceRegistry/defaults.ts, có office.read, office.write), chế độ sandbox 'workspace-write' (common/config/storage.ts), 'process.spawn' của process/experimentalCore/adapters/sidecar/types.ts:19.
- Chuỗi đã thấy trong khai báo gói: workspace.read, workspace.write, host.ipc, model.invoke, mcp.server.stdio, network.access, network.listen, process.keepalive, notifications.show, sidebar.sessions, browser.control, scheduler.manage, automation.execute, agent.invoke, credentials.manage, ui.theme, chat.stage, knowledge.read, desktop.pet.control. Chỉ trong test: app.launch, fs.all, future.experimental, network.connect. Chỉ trong tài liệu: network.egress, clipboard.read, clipboard.write, mcp.tool.
- Quét sơ bộ KHÔNG thấy nơi thi hành cho: network.access, scheduler.manage, automation.execute, agent.invoke, credentials.manage, knowledge.read, desktop.pet.control. Xác nhận hoặc bác bỏ từng cái (tìm cả theo biến, hằng, includes, has, so sánh).

Cũng trả lời: kết nối adapter cli, tool, service, hook, web-embed (common/packages/adapter/, process/integrations/connections/) có đòi chuỗi quyền nào không, hay chỉ đi qua hộp duyệt và approvalHash.

Kết quả: bảng một dòng mỗi chuỗi: ID | nơi khai báo (tệp:dòng) | nơi thi hành (tệp:dòng hoặc "không có") | runtime được thi hành (sandboxed-web / trusted-react / tiến trình ngoài) | enforced hay declared | đề xuất level, scope, consent theo §5.2 | giữ / alias về ID nào / bỏ. Cuối báo cáo: danh sách dòng của bảng §5.2 cần sửa.
```

**MS-2: kích thước manifest và kiểm chữ ký trên bản gốc** (Sonnet, high)

```text
Mã spike: MS-2. Câu hỏi:

1. Kích thước JSON chuẩn hóa (dùng đúng canonicalize ở packages/desktop/src/common/packages/manifest.ts:555) của mọi manifest v1 trong common/packages/catalog.ts và scripts/package-apps/build.ts. Ước lượng manifest v2 lớn nhất: ví dụ A ở §14 và một gói repo có 128 kết nối. §4.7 đặt trần 256 KiB: giữ hay sửa, kèm số liệu.
2. canonicalize có tất định với khóa lạ, mảng lồng, unicode, số (1 và 1.0, -0, số mũ), chuỗi chứa ký tự điều khiển không. JSON.parse với khóa trùng thì sao. Có cách nào hai JSON khác nghĩa cho cùng payload ký không. Viết ví dụ thử ngoài repo.
3. Mọi nơi gọi parsePackageManifest và packageSignaturePayload. Đã biết: process/extensions/package-manager/PackageManagerService.ts:360, artifactSecurity.ts:131 và :152, contributionRegistry.ts:100, :315, :358, packageBridge.ts:470, packageDownloader.ts:238, :387, :521, :536, remoteCatalog.ts:940. Với từng nơi: dữ liệu vào là JSON gốc hay object đã parse; có kiểm chữ ký không; để đổi sang "kiểm chữ ký trên JSON gốc rồi mới đọc rộng" (D7, R1-R2) thì cần đổi gì; bản ghi đã cài có lưu JSON gốc không (cần cho M0.6).
4. remoteCatalog.ts:1063-1069: xác nhận một mục lỗi làm hỏng cả catalog; chỉ chỗ cần đổi để cô lập từng mục mà vẫn kiểm chữ ký toàn catalog (D8).

Được chạy script đo ngoài repo (bunx tsx nếu repo đã có); không sửa tệp repo.

Kết quả: bảng kích thước; kết luận về canonicalize kèm ví dụ thử; bảng nơi gọi (tệp:dòng | đầu vào | có kiểm chữ ký | thay đổi cho M0.4, M0.5, M0.6); đề xuất trần kích thước.
```

**MS-3: Document Studio thật sự cần gì** (Codex, medium)

```text
Mã spike: MS-3. Câu hỏi: gói com.tomni.document-studio (sắp đổi tên hiển thị thành Tomny Editor) cần gì để chạy, theo từng định dạng.

Đọc: packages/package-apps/document-studio/src: process/onlyOfficeBridge.ts, process/documentServerManager*, process/studioOfficeBridge.ts, process/studioDocxBridge.ts, process/studioFsBridge.ts, renderer/adapters/formats/ (DocxAdapter, SpreadsheetAdapter, SlideAdapter, docxCodec), renderer/adapters/office/. Manifest: packages/desktop/src/common/packages/catalog.ts:103-135 và scripts/package-apps/build.ts.

Trả lời:
- Docker và image OnlyOffice: bắt buộc hay tùy chọn. Không có Docker thì định dạng nào xem, sửa, tạo được, và độ trung thực (full / partial).
- Mạng: mở cổng nào, chỉ loopback không, cổng cố định hay động; có gọi mạng ra ngoài không, tới đâu.
- Dung lượng: payload gói, image tải về (ghi nguồn số liệu; không tự kéo image), dữ liệu lưu ở đâu khi chạy, gỡ gói có dọn không.
- Quyền thực dùng so với quyền đã khai (workspace.read, workspace.write): đọc ghi tệp qua đường nào; có ghi ra ngoài tệp người dùng mở không.
- Hệ điều hành: chỉ Windows hay đa nền tảng.

Kết quả: bảng định dạng × hành động × điều kiện; khối `requires` (permissions, resources.external, network, diskMB, storage) và `provides` (types của file-handler, capability) điền giá trị thật để thay mọi chỗ "(MS-3)" trong ví dụ A §14.
```

**MS-4: hợp đồng `file-session@1`** (Sonnet, high)

```text
Mã spike: MS-4. Câu hỏi: từ EditorSurfaceAdapterProps (packages/desktop/src/common/packages/types.ts:34-58) và các đường mở tệp hiện có, dựng bản nháp host API file-session@1 cho kind file-handler (§6.2), thỏa mục "Runtime and trust contract" trong docs/platform/packages.md.

Tìm:
- Ai đang dùng EditorSurfaceAdapterProps và EditorSurfaceAdapterResolver (gói IDE, Document Studio, Core); nội dung nhị phân (mode 'binary') đi qua thế nào.
- Cơ chế tham chiếu mờ đã có: opaque view id của "Open in Hub" (packages/desktop/src/renderer/pages/guid/HubHome/explorer/HubExplorer.tsx:253 và process/integrations/fileViewer/), nativeFileGateway, process/resources/nativeFile/governedWorkspaceMutation.ts. Dùng lại được gì.
- Lưu hiện nay có xác nhận ghi (commit/ack), phát hiện xung đột khi tệp bị đổi bên ngoài, giới hạn kích thước không.

Bản nháp phải nêu: thao tác (open, read, write/commit, close, sự kiện); kiểu dữ liệu; tham chiếu mờ (gắn với gói, phiên, thao tác view/edit, hạn dùng, thu hồi); giới hạn kích thước; mã lỗi ổn định; timeout và hủy; bằng chứng audit; chạy cho cả sandboxed-web lẫn trusted-react được không; đi qua preload/IPC nào (chỉ mô tả, không thêm).

Kết quả: bản nháp hợp đồng dạng TypeScript type kèm bảng thông điệp; các điểm khác EditorSurfaceAdapterProps và lý do; rủi ro (path traversal, symlink, TOCTOU, lộ đường dẫn tuyệt đối sang renderer).
```

**MS-5: khóa ổn định của kết nối adapter** (Codex, medium)

```text
Mã spike: MS-5. Câu hỏi: khóa `kind:id` của 15 loại kết nối (packages/desktop/src/common/packages/adapter/connections/index.ts, hàm connectionKey) có duy nhất và ổn định để khớp tuyệt đối với mục lục `provides` của manifest (§6.7, quy tắc W13) không.

Trả lời:
- Từng kind: trường định danh, regex, có thể trùng không, có đổi giữa hai lần chạy /repotopackage trên cùng repo không.
- Skill không có id (khóa là path): đề xuất hàm skillIdFromPath(path) tất định, thử trên fixture thật (context7 có 10 skill, diagram-design có 1; tìm trong tests/fixtures hoặc fixture mà test packager dùng), báo nếu có trùng.
- process/integrations/connections/wiring/connectionRuntime.ts và process/extensions/package-manager/repoPackaging/packager.ts cần đổi gì để đọc và ghi mục lục `provides` cùng `requires` (secrets lấy từ env, quyền ngầm của kind). Chỉ mô tả.
- `env` trong adapter: mọi kind có env thì `name` đều hợp ENV_KEY không (để chuyển thành requires.secrets).

Kết quả: bảng kind | trường khóa | duy nhất? | ổn định? | ghi chú; định nghĩa skillIdFromPath kèm kết quả thử; danh sách thay đổi cho M1.3.
```

---

## 16. Câu hỏi mở (cần người dùng chốt)

- **Q1.** Giữ nhánh đọc v1 bao lâu? Đề xuất: không bỏ trước khi đủ hai điều kiện ở mục 13 bước 4; không đặt ngày cố định.
- **Q2.** Giữ chỗ `type: library` ngay bây giờ? Đề xuất: có (chỉ giữ chỗ, chưa nhận cài), để khi cần thì khung không phải đổi.
- **Q3.** Tối đa mấy category đề xuất mỗi gói? Đề xuất: 3.
- **Q4.** Gói bên thứ ba có được mang tệp locale riêng cho `*Key`? Đề xuất: có, có giới hạn, `TARGET`.
- **Q5.** `network.access` với `scope: any` cho gói `signed-store`: cấm hẳn, hay cho phép khi review thủ công? Đề xuất: chỉ khi review thủ công.

## 17. Thuật ngữ

- **Kind:** loại một mục trong `provides`, ví dụ `app`, `file-handler`, `mcp`.
- **Mục (entry):** một phần tử của `provides`, khóa `kind:id`.
- **Registry:** bảng ID đóng có phiên bản do Core sở hữu.
- **Inert:** nằm trong gói nhưng tắt, không chạy, không được cấp quyền, có lý do hiển thị.
- **`hint` / `semantic`:** trường mà host cũ bỏ qua vẫn an toàn / không an toàn (D6).
- **Interface chung:** ID capability có schema do Tomni sở hữu, nhiều gói cùng cung cấp được.
- **Enforcement:** quyền được Tomny chặn thật (`enforced`) hay chỉ là lời khai (`declared`).
