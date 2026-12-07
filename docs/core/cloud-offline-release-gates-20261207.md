# Cloud — checklist trước deploy (07/12/2026)

Không phải lệnh triển khai. Không Billing, đăng ký thẻ, tạo tài nguyên, chạy
migration production, gọi model thật hay deploy trong vòng này. Tài liệu này
bổ sung và ưu tiên hơn các hướng dẫn release 019 cũ trong DEPLOY-DAY-HANDOFF.md.
Không lưu project ID, UUID pilot, tên secret thật hay giá trị secret trong Git.

Quy tắc kiểm thử và báo cáo bắt buộc cho mọi vòng Cloud: [cloud-test-evidence-rules.md](cloud-test-evidence-rules.md). Số liệu ở đây là lịch sử vòng 3f678da1a; xem bằng chứng xác minh lại trong tài liệu đó.

## Trạng thái kiểm tra offline

- Manifest verifier: 31/31 PASS; IAM/WIF/cost: 49/49 PASS.
- IAM draft: 27 lệnh WIF và 22 lệnh operator chỉ render; 4/4 ca đầu vào
  không an toàn bị từ chối. Không chạy lệnh được render.
- Bộ migration hiện có 20 file; 019 là mốc cũ, 020/021/022 có code và test
  nhưng chưa được xác minh áp dụng production. Không suy diễn CI cũ chứng minh
  migration mới hay token streaming/push.
- Snapshot local Cloud 9c00b2e có 022 và token-stream.mjs. Remote backup
  cloud-deploy-readiness-20261207 vẫn ở 07c9571 tại lần kiểm tra này.
  Cần đồng bộ nhánh đã review, kiểm tra CI build-only mới và quét secret.
  Không dùng artifact 019 để phát hành code 022.
- Cloud suite tại lần kiểm tra: 270 PASS, 1 FAIL, 2 SKIP (273 tổng).
  Test đỏ thuộc Slack grant diagnostics (mã reason access_token/token_type
  lệch với thay đổi đang làm bởi agent phụ trách Slack). Không sửa chéo lease;
  phải xanh trước khi chốt release. D-067 đã có 22/22 test từ vòng trước.
- Docker Desktop Linux Engine không kết nối được: named pipe dockerDesktopLinuxEngine
  không tồn tại, com.docker.service Stopped, không có tiến trình Docker Desktop.
  Hai test PostgreSQL vẫn pending. Không khởi động cưỡng bức, không dùng DB
  production thay thế. Khi Engine sẵn sàng, dùng PostgreSQL local tạm, URL
  TOMNY_CLOUD_TEST_DATABASE_URL chỉ nằm trong process test, chạy database.test.mjs
  và fishing.test.mjs rồi dọn đúng tài nguyên test.
- D-067 local-only: thông tin đăng ký app qua DPAPI, không đưa vào image,
  manifest, môi trường Cloud hay Secret Manager. Push notification optional
  chưa được bật; không bổ sung credential hoặc IAM của FCM/APNs vào pilot mặc định.

## Checklist không cần Billing

- [x] Review manifest Singapore, min=0/max=1, một container, request CPU,
  không polling worker, không VPC/NAT, private Runtime/Worker, image theo digest.
- [x] Review schema 020 cancellation + reminder idempotency, 021 SSE sequence,
  022 partial stream/push và các hàm grant tương ứng.
- [x] Review biến môi trường và ranh giới quyền trong cloud/tools/DEPLOY-CHECK.md.
- [x] Chuẩn bị hướng dẫn đăng ký D-067 và script DPAPI tương tác riêng.
- [ ] Suite xanh toàn bộ; PostgreSQL disposable 2/2 khi Docker sẵn sàng.
- [ ] Đồng bộ snapshot Cloud riêng, review diff tránh code Desktop/Web/connector
  chưa duyệt, quét secret. Build-only CI Linux amd64, test DB, CA, image smoke.
  Không publish registry. Lưu commit, checksum archive, nguồn image; cập nhật
  release candidate; artifact 019 chỉ là bằng chứng lịch sử.
- [ ] Nghiệm thu Desktop-off local độc lập còn thiếu và kiểm tra đăng nhập lại;
  SMTP do luồng được giao riêng xử lý. Không xem mock là nghiệm thu thật.

## Các gate phải có người dùng / operator duyệt

- [ ] Duyệt thẻ trial/Billing riêng, xác định project Runtime được phép,
  project number, region Singapore trong Dashboard, budget/currency và pilot
  account/plan. Không ghi định danh thực vào Git.
- [ ] Đọc inventory và effective IAM; xác nhận API Run, Artifact Registry,
  Secret Manager, Cloud Tasks, IAM, IAM Credentials, STS. Chỉ bật API thiếu
  sau khi được phép. Chọn operator publisher hoặc workflow WIF đã review
  (không giả định WIF đã tồn tại). Không SA key dài hạn, Owner/Editor,
  không public invoker cho worker/runtime. API chỉ enqueue đúng queue + actAs
  dispatch; dispatch invoke worker; worker invoke Runtime.
- [ ] Kiểm tra DB Singapore, backup/recovery và schema owner tách khỏi hai role
  API/Worker. Kiểm tra lại 019 đã tồn tại, không chạy provision toàn bộ.
  Áp dụng đúng migration 020, 021, 022 theo thứ tự bằng schema owner trong
  transaction đã review; gọi installCancellationPolicy, installJobStreamPolicy,
  installPartialStreamPolicy tương ứng với schema/roles từ môi trường riêng.
  Kiểm tra RLS, owner isolation, trigger/sequence, quyền âm và TLS verify-full.
  installMobilePushPolicy chỉ khi phê duyệt riêng. Không thực hiện vòng này.
- [ ] Nạp biến môi trường từ cấu hình riêng: PROJECT_ID/PROJECT_NUMBER,
  TOMNY_TASKS_PROJECT/REGION/QUEUE/INVOKER; TOMNY_RUNTIME_IMAGE,
  TOMNY_RUNTIME_IDENTITY, TOMNY_EVENT_WORKER_IDENTITY, TOMNY_API_IDENTITY;
  TOMNY_SUPABASE_URL/ANON_KEY và TOMNY_DEPLOY_APPROVED_SUPABASE_URL;
  TOMNY_HEADLESS_PILOT_ACCOUNT, TOMNY_TEXT_PILOT_ACCOUNTS,
  TOMNY_TEXT_DAILY_CALLS, TOMNY_COMPUTE_ENTITLEMENTS_ENABLED,
  TOMNY_COMPUTE_TRIAL_PLAN, TOMNY_TEXT_API_ORIGIN, TOMNY_TEXT_MODEL,
  TOMNY_HEADLESS_SERVICE_ORIGIN, TOMNY_EVENT_WORKER_ORIGIN.
  Bốn secret-reference biến TOMNY_RUNTIME_AUTH_SECRET, TOMNY_RUNTIME_MODEL_SECRET,
  TOMNY_API_DB_SECRET, TOMNY_WORKER_DB_SECRET với _VERSION số cố định;
  không dùng giá trị mẫu để deploy. Các tên biến này không phải tên secret thật.
  Bản giá/cost plan và biến WIF/registry/budget theo DEPLOY-CHECK.md.
- [ ] Sau duyệt: artifact green đúng commit, archive checksum, registry digest
  bất biến (không dùng local image ID), tối đa hai phiên bản giữ lại.
  Render/verify manifest theo URL thực từng bước; Runtime -> Worker -> API.
  Min 0, max 1, queue giới hạn; kiểm tra public API boundary và JWT.
- [ ] Nghiệm thu thật theo RUNTIME-ACCEPTANCE.md: gửi Cloud task, duplicate
  request cùng ID, tắt Desktop/Gateway >=600s, Runtime xử lý thật, mở lại nhận
  cùng kết quả, một receipt/settlement, kiểm tra SSE và huỷ, quyền chéo tài khoản,
  latency/cost/usage thực; quan sát scale-to-zero không keepalive.
  Budget alert 500k VND/tháng là cảnh báo, không phải hard cap.
- [ ] Chỉ tuyên bố production-ready sau khi các gate trên có bằng chứng;
  dừng nếu một gate thất bại. Không chờ duyệt trong vòng code offline.

Hướng dẫn D-067: docs/core/d067-registration-guide.md. User tự tạo app và nhập
credential vào prompt local. Các app, tài khoản, grant thật, reload broker và
provider revoke vẫn pending; không liên quan đến kích hoạt Billing Cloud.
