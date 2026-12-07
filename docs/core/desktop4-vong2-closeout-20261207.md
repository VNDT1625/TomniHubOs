# Desktop-4 — Vòng 2 closeout (07/12/2026)

**Phạm vi:** code + unit test only. Không restart app, không live acceptance, không deploy, không Billing, không thay đổi secret.

## 1. Kết quả và checkpoint

| Mục | Kết quả code/unit test | Main commit | Backup commit |
|---|---|---|---|
| 4.6 — `transcribeSpeech` export | Đã đóng theo xác nhận quản lý; 60/60 test | `9292ea13` (checkpoint được quản lý xác nhận) | Có trong lịch sử backup |
| S1 — Laya startup diagnostics | 30/30 PASS; 5 test startup mới | `6bae5cae6204f25df8d0d0e38c8dbbfd6d1514f1` | Có trong lịch sử backup |
| D-029 — IDE memory bridge alias | Module resolution unit test 1/1; không sửa logic IDE | `64d45460cbccbaa42dbe377532ca4c032782c1c0` | `d3c865c7978c8e9057d343cf7c9ca42383b40cb3` |
| S2 — Library + package Super Search | 16 files: 125 PASS, 1 SKIP; 0 FAIL | `7e39ade9674b870180279f31d986e8db1b001c03` | `0977afd1738c5205fa968cb8a6074e136809fc99` |
| D-028 — Dev clean profile | 3/3 PASS | `62d18c4e39f7d72ea0be34f614a910a83a83e8a7` | `240cf4ad98abd1cc1842622e83fbe6ebc854edfb` |
| D-030 — credential fail-closed message | 15/15 PASS gồm retry-message + credential-store + D-028 suites | `62d18c4e39f7d72ea0be34f614a910a83a83e8a7` | `240cf4ad98abd1cc1842622e83fbe6ebc854edfb` |
| D-031 — PNG transport validation | 2 suites: 39 PASS; bounded canonical base64 + PNG signature/IHDR validation; media-save còn TEST THẬT | Follow-up checkpoint | Follow-up backup checkpoint |

Remote backup verification:
- D-028/D-030 checkpoint: `refs/heads/backup/desktop-20261207 = 240cf4ad98abd1cc1842622e83fbe6ebc854edfb`; closeout-doc checkpoint sau đó: `f6918a7159c0e36ce5d84e4c1e0f93ad46418a7e`. D-031 là follow-up riêng.
- Đã kiểm tra các checkpoint S1, 4.6, D-029 và S2 đều là ancestor của backup tip.
- D-028/D-030 cherry-pick từ main sang backup theo fast-forward; remote khớp local backup worktree.

## 2. File đã thay đổi trong vòng này

### D-029
- `packages/desktop/src/process/bridge/index.ts`
- `tests/unit/omni-gateway/ideMemoryBridgeResolution.test.ts`

### S2
- `packages/desktop/src/common/packages/types.ts` — chỉ stage các hunk search-source; giữ nguyên hunk `dev-signed` của Desktop-2.
- `packages/desktop/src/common/packages/manifest.ts`
- `packages/desktop/src/process/extensions/package-manager/contributionRegistry.ts` — chỉ stage các hunk search-source; giữ nguyên hunk `dev-signed` của Desktop-2.
- `packages/desktop/src/renderer/components/layout/SuperSearch/useSuperSearchSources.ts`
- `packages/desktop/src/renderer/components/layout/SuperSearch/providers/localCorpus.ts`
- `packages/desktop/src/renderer/components/layout/SuperSearch/providers/packageSources.ts`
- `tests/unit/package-manager/contributionRegistry.test.ts`
- `tests/unit/renderer/superSearch/libraryFilesProvider.test.ts`
- `tests/unit/renderer/superSearch/packageSources.test.ts`
- `docs/core/desktop4-super-search-package-source-contract-20261207.md`

S2 chỉ hoàn thiện host contract và provider boundary. Social Feed adapter thực tế chưa được đăng ký/triển khai; Social owner cần khai báo `social-feed`, cấp `social.feed.read`, rồi đăng ký adapter tin cậy. Host chỉ nhận dữ liệu đã chuẩn hóa, giới hạn 8 kết quả/5 giây, kiểm tra URL HTTPS công khai, ID, attribution, freshness, dedup và cancellation. File provider chỉ tìm trong Library content index đã có.

### D-028
- `packages/desktop/src/process/utils/configureChromium.ts`
- `packages/desktop/src/process/utils/configureChromiumProfile.ts` (mới)
- `tests/unit/security/configureChromiumProfile.test.ts` (mới)

### D-030
- `packages/desktop/src/process/omni-gateway/omniGatewayStartupRetry.ts`
- `packages/desktop/src/process/omni-gateway/registerOmniGateway.ts`
- `tests/unit/omni-gateway/omniGatewayStartupRetry.test.ts`

### D-031 — PNG transport validation
- `packages/desktop/src/process/system/desktopAgent/desktopNative.ts`
- `tests/unit/desktop/desktopNativeTransport.test.ts`
- `capture`/`fullCapture` output now rejects oversized, malformed base64 and non-PNG payloads before the controller returns them. Existing native capture still returns PNG base64; approved MCP media-save and a real file under `docs/assets/` remain outstanding.

### Báo cáo pre-Fix
- `docs/core/desktop4-pre-fix-20261207.md`
- Chỉ ghi phạm vi và kế hoạch agent sửa điện thoại qua Hub Cloud; Android ưu tiên, iOS giới hạn theo API/OS. Không triển khai.

## 3. Phần còn lại

| Mục | Trạng thái | Việc còn lại |
|---|---|---|
| S2 — Social Feed | Chặn adapter thật | Social thêm manifest declaration và trusted adapter; kiểm tra quyền `social.feed.read` |
| D-031 — native process + PNG | Đã thêm kiểm tra PNG ở transport; chưa hoàn tất | Cần MCP media-save được phê duyệt và bằng chứng PNG thật; không dùng ghi file tùy ý |
| S3 — D-028 live | TEST THẬT | Chưa chạy Electron Dev để xác nhận profile thực tế |
| S3 — D-030 live | TEST THẬT | Chưa mô phỏng OS secure storage unavailable trên máy thật |
| S4 — onboarding | Chặn | Phụ thuộc D-027/D-028 và Dev build; chưa chạy profile sạch |
| S5 — IDE/Subagent/Notifications | Chưa đủ | IDE phải cài trong profile live; Subagent cần xử lý `CAPABILITY_PERMISSION_DENIED`; Notifications cần nghiệm thu live |
| Mục 5 core/package | Chưa làm | Tool-theo-package, Blender/package bên thứ ba và Electron acceptance |
| Repo-to-package | Chưa làm | Pipeline, nguồn gốc artifact và schema package |

Store Desktop thuộc luồng khác; Desktop-4 không sửa hoặc stage Store.

## 4. TEST THẬT — để quản lý ghi Tomny Check

1. **4.6 / Social A3 Path B**
   - Điều kiện: Dev build có checkpoint 4.6 và D-027 Broker wiring hoàn chỉnh; Social package được cài.
   - Test: chạy A3 Path B, xác nhận import/lifecycle STT, quyền provider và luồng Social thực tế.

2. **D-028 — Dev profile**
   - Điều kiện: build Dev mới; đặt `TOMNY_CLEAN_MACHINE=1` và `TOMNY_CLEAN_MACHINE_PROFILE_DIR` thành đường dẫn tuyệt đối riêng.
   - Test: khởi động Dev sau khi được phép restart; xác nhận `userData` cuối cùng đúng đường dẫn sạch sau `app.setName()`, không đọc/ghi profile production.

3. **D-030 — OS credential encryption**
   - Điều kiện: môi trường test có thể làm OS secure storage unavailable mà không ảnh hưởng dữ liệu thật.
   - Test: xác nhận gateway dừng, thông báo dễ hiểu, retry có giới hạn và không có plaintext fallback; khôi phục secure storage rồi thử lại.

4. **D-031 — native desktop + PNG**
   - Điều kiện: phiên desktop được cấp quyền, cửa sổ test an toàn, MCP có capability screenshot/media-save được phê duyệt và thư mục đích được cho phép.
   - Test: điều khiển cửa sổ test, ghi nhận lỗi native nếu có, lưu PNG qua capability đã duyệt, xác minh file tồn tại/kích thước/hash. Không bypass bằng arbitrary filesystem write.

5. **S2 — package source**
   - Điều kiện: Social package đã cài/bật, manifest khai báo source và người dùng cấp `social.feed.read`.
   - Test: tìm Feed, kiểm tra ID/attribution/freshness; xác nhận không có DM/private message/reels; revoke quyền hoặc disable package giữa truy vấn và xác nhận provider biến mất, kết quả cũ bị xóa.

6. **S4 — onboarding**
   - Điều kiện: D-027/D-028 đã tích hợp vào Dev build và có profile sạch.
   - Test: onboarding lần đầu từ trạng thái chưa có profile.

7. **S5 — IDE/Subagent/Notifications**
   - Điều kiện: IDE cài trong profile live; Subagent permission đã được xử lý; Notifications package được bật.
   - Test: mở IDE và thao tác file test; chạy Subagent tác vụ nhỏ; kiểm tra nhận/đọc/xóa notification và đồng bộ số lượng.

## 5. Giới hạn kiểm chứng và cờ chéo luồng

- Không chạy live acceptance, không restart app và không ghi PNG trong vòng xây dựng.
- `bun run package` đã được thử nhưng lệnh đóng gói vượt timeout MCP 120 giây; không tuyên bố full package build/typecheck đã xanh. `ide_analyze` trên các file Desktop-4 đã sửa không phát hiện lỗi mới; một số cảnh báo lint cũ còn tồn tại ở file lớn.
- Desktop-2 còn hunk `dev-signed` chưa commit trong `types.ts` và `contributionRegistry.ts`. Desktop-4 đã stage/commit riêng các hunk S2, để nguyên hunk Desktop-2 trong worktree.
- Desktop-1 còn thay đổi D-027 ở `bridge/index.ts`; Desktop-4 không stage hoặc sửa logic media của Desktop-1.
- Không có thay đổi từ Desktop-4 đối với Cloud, Store Desktop, Billing, secrets hoặc app đang chạy.

## 6. Tomny Check

Đã thử lấy quyền workspace capability để cập nhật Tomny Check; MCP trả `CAPABILITY_ACCESS_DENIED`. Không tiếp tục retry và không giả vờ đã cập nhật. Báo cáo này là bản ghi bàn giao trong repo để quản lý nhập vào Tomny Check khi quyền được cấp.

## 7. Điều hướng tuần tự Thuận chốt 20:59 — đối soát 22:30

### 1–3. D-029 → S2 → pre-Fix

- D-029: đã có trên backup tại `d3c865c7978c8e9057d343cf7c9ca42383b40cb3`; exact alias-resolution test chạy lại 22:22, 1/1 PASS.
- S2: đã có trên backup tại `0977afd1738c5205fa968cb8a6074e136809fc99`; regression đã xác nhận 16 files, 125 PASS, 1 SKIP.
- Pre-Fix: tài liệu `docs/core/desktop4-pre-fix-20261207.md` nằm trong checkpoint S2; chỉ là phạm vi/kế hoạch, không triển khai Fix.

### 4. S3 còn lại

- D-028/D-030 code đã có trên backup tại `240cf4ad98abd1cc1842622e83fbe6ebc854edfb`.
- D-031 PNG transport đã có trên backup tại `d949a3436b497b3700177f623ff948dbd58e6057`.
- Lượt unit test kết hợp lúc 22:30:22: **4 files / 34 PASS / 0 FAIL** — `configureChromiumProfile.test.ts`, `omniGatewayStartupRetry.test.ts`, `credentialStore.test.ts`, `desktopNativeTransport.test.ts`.
- D-031 vẫn còn TEST THẬT: cần capability media-save được phê duyệt và PNG thật được lưu/đối chiếu; không tự ghi file để lách quyền.

### Social — ưu tiên bằng chứng provenance / C4

Social S4f/S4c vẫn cần bằng chứng Main-owned provenance và host C4, dù S2 host search-source contract đã được bàn giao. Đã tạo tài liệu:
`docs/core/desktop4-social-c4-provenance-handoff-20261207.md`.

Tài liệu xác nhận:
- Repo-to-Package đã có `RepoProvenance` (kind/url/commit/ref/subdirectory/packagedAt), ghi vào adapter provenance, ký archive và xác minh archive sau khi ghi.
- Installed package record giữ provenance Main-owned; PackageManagerService xác minh manifest, chữ ký, artifact integrity và provenance gắn với version.
- Social `aiAccess.ts` là declaration/policy, chưa phải C4 host operation bridge. `packageBridge.ts` hiện mới kích hoạt/dispose Social service; chưa chứng minh host provider gắn operation vào Social service và kiểm tra provenance/account/permission/consent mới ở mỗi lần gọi.
- Social Feed adapter thật vẫn chưa được đăng ký. Không được tuyên bố S2 live Feed hay C4 live đã hoàn tất.

Repo-to-Package suite có baseline lịch sử 11 files / 233 PASS trong hồ sơ S4g. Lượt chạy mới trong checkpoint này trả MCP internal error trước khi Vitest có summary; **không** tuyên bố đây là kết quả rerun mới.

### 5–7. Mục 5 → Repo-to-Package → D-028/D-030

- Mục 5 core/package (tool theo package, Blender/third-party package, Electron acceptance): chưa triển khai trong checkpoint này.
- Repo-to-Package: code pipeline và provenance có sẵn; chưa hoàn tất nghiệm thu mới ở lượt này. Không coi việc tồn tại source là bằng chứng full acceptance.
- D-028/D-030 code/unit đã được commit và push từ trước; combined targeted rerun 34/34 PASS ở trên. Live Dev profile và OS secure-storage recovery vẫn là TEST THẬT, không chạy vì quy tắc không restart/live trong vòng này.
- Store Web thuộc quản lý ở mốc đóng gói; Desktop-4 không sửa Store.

### Backup và giới hạn Tomny Check

- Backup remote đã được fetch và xác nhận tại `ee6a1c3113746a159bb3aee6da6485208875783a` trước khi tạo checkpoint tài liệu này; các commit D-029, S2 và D-031 đều là ancestor.
- Trong UI/tool hiện có, chỉ thấy Tomny Settings và Omni Monitor; không có cửa sổ/tab Tomny Check và không có connector/tool cập nhật các nút 226/187/126/214/139/282/227. Vì vậy không ghi nhận các nút đã được cập nhật. Tài liệu này là bằng chứng bàn giao để quản lý cập nhật khi có quyền truy cập phù hợp.
