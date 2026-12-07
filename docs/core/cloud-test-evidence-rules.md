# Quy tắc nghiệm thu và báo cáo bằng chứng Cloud

Áp dụng bắt buộc từ vòng 3f678da1a và mọi vòng Cloud sau. ChatGPT tự chạy
kiểm thử toàn bộ; Muse quản lý dựa trên báo cáo, chỉ kiểm chứng độc lập khi
thiếu bằng chứng, có mâu thuẫn hoặc phạm vi/commit đã thay đổi. Không chạy
lại phần đã đạt chỉ để lặp bằng chứng. Unit test bắt buộc cho mọi thay đổi.

## 4 mục bắt buộc trong báo cáo cuối vòng

1. **Suite:** nêu thời điểm, phiên bản Node, HEAD và trạng thái workspace trước/sau
   test; phân biệt snapshot commit sạch với workspace đang sửa. Chạy toàn bộ
   Cloud suite và ghi từng file suite: đạt/tổng, fail, skip, cancelled, exit code;
   liệt kê nguyên nhân mọi fail/skip, tổng đối chiếu. Test mới ghi riêng nhưng
   không cộng hai lần vào tổng. Giữ log rút gọn, không in secret. Có thể dùng
   reporter TAP hoặc chạy từng file cùng cấu hình để lấy số liệu. Không biến
   skip thành PASS; không báo suite xanh khi còn fail.
2. **Deploy readiness:** ghi lệnh, exit code và kết quả từng gate manifest,
   IAM/WIF, cost, draft render, migration/grants, env, release artifact và
   điều kiện live. Phân biệt synthetic/offline với cấu hình thật và nghiệm
   thu production. Không giả định API/IAM/region/Billing đã được xác minh.
3. **Git:** sau commit tự xác minh bằng git log -1 --format="%H %s" <commit>;
   ghi hash đầy đủ, subject, nhánh, phạm vi thay đổi, push đã thực hiện hay
   chưa. Nếu còn dirty hoặc agent khác sửa, nêu rõ; không gắn kết quả test
   workspace vào commit sạch. Không sửa/commit file agent khác.
4. **Docker/PostgreSQL:** docker info, trạng thái dịch vụ/daemon, exit code
   và lỗi rút gọn. Nếu Engine sẵn sàng, test hai ca PostgreSQL trên DB local
   disposable đã được phép; ghi kết quả và cleanup. Nếu chưa sẵn sàng, ghi
   blocker cụ thể và hai ca skip, không dùng DB production thay thế.

Mọi sửa code qua Tomny MCP/MTUI, không log secret, không ghi định danh pilot
hoặc tham chiếu secret thật vào repo. Không Billing/thẻ/deploy thật khi chưa
được duyệt. Không push nếu vòng hiện tại cấm. Lưu bằng chứng theo vòng; nếu
không thể xác minh, ghi rõ NOT RUN/BLOCKED và lý do.

## Bằng chứng bổ sung vòng 3f678da1a — 07/12/2026

Kết quả gốc: 270/273 PASS, 1 FAIL Slack grant diagnostics, 2 SKIP PostgreSQL.
Chưa có số từng file từ lần chạy gốc. Không suy diễn số liệu từng file
của lần cũ; dưới đây là lần xác minh lại trên workspace hiện tại, Node v24.11.0.
HEAD trước và sau test: bcacdf66b17f0d2514745f2851f52d965fd67eb4.
Workspace có M cloud/src/oauth-provider-strategies.mjs,
M cloud/test/slack-grant-diagnostics.test.mjs và hai script test untracked
check-hubspot-registered-redirect.ps1, pilot-device-access.mjs (không thuộc
glob unit test). Không sửa Slack trong vòng này.

### 1. Suite

Từ cloud/: node --test --test-reporter=tap test/*.test.mjs
Exit 0, 50 file suite, 275 test, 273 PASS, 0 FAIL, 2 SKIP, 0 cancelled,
0 todo. Node báo suites=0 vì các test top-level; 50 là số file test.
Chạy riêng từng file bằng node --test --test-reporter=tap <file>, tất cả
exit 0. Kết quả riêng khớp tổng chạy chung. Slack hiện 3/3 PASS.

| File suite | PASS/tổng | FAIL | SKIP | Exit |
|---|---:|---:|---:|---:|
| asana-callback-diagnostics.test.mjs | 4/4 | 0 | 0 | 0 |
| broker-callback-worker.test.mjs | 3/3 | 0 | 0 | 0 |
| broker-mcp-facade.test.mjs | 1/1 | 0 | 0 | 0 |
| cloud-reminder-cancel.test.mjs | 11/11 | 0 | 0 | 0 |
| cloud-stream-range.test.mjs | 11/11 | 0 | 0 | 0 |
| cloud-token-push.test.mjs | 11/11 | 0 | 0 | 0 |
| compute-cost-admission.test.mjs | 2/2 | 0 | 0 | 0 |
| compute-cost-policy.test.mjs | 4/4 | 0 | 0 | 0 |
| compute-entitlements.test.mjs | 4/4 | 0 | 0 | 0 |
| compute-provider.test.mjs | 3/3 | 0 | 0 | 0 |
| config.test.mjs | 4/4 | 0 | 0 | 0 |
| credit-domain.test.mjs | 5/5 | 0 | 0 | 0 |
| d067-registration.test.mjs | 4/4 | 0 | 0 | 0 |
| database.test.mjs | 0/1 | 0 | 1 | 0 |
| event-headless.test.mjs | 6/6 | 0 | 0 | 0 |
| event-manifest.test.mjs | 1/1 | 0 | 0 | 0 |
| fishing.test.mjs | 4/5 | 0 | 1 | 0 |
| headless-allowance.test.mjs | 3/3 | 0 | 0 | 0 |
| headless-runtime.test.mjs | 4/4 | 0 | 0 | 0 |
| http.test.mjs | 1/1 | 0 | 0 | 0 |
| job-context.test.mjs | 3/3 | 0 | 0 | 0 |
| local-agent-channel-guards.test.mjs | 3/3 | 0 | 0 | 0 |
| managed-oauth.test.mjs | 11/11 | 0 | 0 | 0 |
| oauth-provider-strategies.test.mjs | 23/23 | 0 | 0 | 0 |
| oauth-read-providers.test.mjs | 19/19 | 0 | 0 | 0 |
| oauth-round3.test.mjs | 6/6 | 0 | 0 | 0 |
| object-connectors.test.mjs | 7/7 | 0 | 0 | 0 |
| operations.test.mjs | 7/7 | 0 | 0 | 0 |
| platform.test.mjs | 10/10 | 0 | 0 | 0 |
| publication.test.mjs | 2/2 | 0 | 0 | 0 |
| public-site.test.mjs | 2/2 | 0 | 0 | 0 |
| runtime.test.mjs | 8/8 | 0 | 0 | 0 |
| runtime-receipt-recovery.test.mjs | 2/2 | 0 | 0 | 0 |
| slack-grant-diagnostics.test.mjs | 3/3 | 0 | 0 | 0 |
| sync-inbox.test.mjs | 5/5 | 0 | 0 | 0 |
| web-chat-completion.test.mjs | 6/6 | 0 | 0 | 0 |
| web-chat-lazy-locale.test.mjs | 5/5 | 0 | 0 | 0 |
| web-chat-live.test.mjs | 5/5 | 0 | 0 | 0 |
| web-chat-network.test.mjs | 5/5 | 0 | 0 | 0 |
| web-chat-progress.test.mjs | 7/7 | 0 | 0 | 0 |
| web-chat-real-contract.test.mjs | 5/5 | 0 | 0 | 0 |
| web-chat-stream-security.test.mjs | 8/8 | 0 | 0 | 0 |
| web-chat-workspace.test.mjs | 4/4 | 0 | 0 | 0 |
| web-entrypoints.test.mjs | 3/3 | 0 | 0 | 0 |
| web-public-origin.test.mjs | 5/5 | 0 | 0 | 0 |
| web-release-readiness.test.mjs | 5/5 | 0 | 0 | 0 |
| web-screen-production.test.mjs | 5/5 | 0 | 0 | 0 |
| web-sse-head.test.mjs | 2/2 | 0 | 0 | 0 |
| workflow-push.test.mjs | 8/8 | 0 | 0 | 0 |
| zero-idle-runtime.test.mjs | 3/3 | 0 | 0 | 0 |
| Tổng (50 file) | 273/275 | 0 | 2 | 0 |

Hai skip do TOMNY_CLOUD_TEST_DATABASE_URL không được thiết lập; không dùng
URL thật. Tên ca: real PostgreSQL schema, tenant queries, conflict, worker
and recurring reminder; PostgreSQL: two accounts competing for last fish,
replay, multi-device, hidden rank, daily limit. Cảnh báo SQLite experimental
không phải test fail.

### 2. Deploy readiness

Các lệnh chạy từ cloud/, exit 0 cho cả chuỗi:
- node tools/verify-deploy-manifests.mjs --self-test: 31/31 fixtures PASS.
- node tools/verify-deploy-policy.mjs --self-test: 49/49 IAM/WIF/cost PASS.
- node tools/test-iam-draft.mjs: WIF render-only 27 lệnh, operator render-only
  22 lệnh, 4/4 đầu vào không an toàn bị từ chối; không thực thi lệnh render.
- powershell.exe -NoProfile -NonInteractive -File tools/register-d067-client.ps1 -SelfTest:
  PASS isolated DPAPI registration self-test (preserve, replace, reject,
  corrupt vault, encrypted bytes). Không mở vault thật.
- Migration 020–022, quyền DB và env: review offline vòng trước, chưa áp dụng
  production. PostgreSQL thật chưa chạy. Manifest kiểm tra cấu hình mẫu:
  Singapore, min0/max1, CPU khi request, image digest, quyền/secret refs
  tối thiểu và không dịch vụ thường trực. Không xác nhận cấu hình live.
- Artifact mới / đồng bộ remote: pending theo báo cáo 3f678da1a; không
  push hoặc query remote trong lần bổ sung này. CI mới, IAM hiệu lực,
  project/region thực, Billing, Desktop-off, chi phí thật: chưa nghiệm thu.

### 3. Commit

Lệnh git log -1 --format="%H %s" 3f678da1a trả:
3f678da1a6581b94f20d20c376a6deb28a713530 docs(connector): add D-067 registration kit and offline release gates [skip ci]
Exit 0. Ba file, 342 dòng theo log commit gốc. HEAD tại lần xác minh lại
là bcacdf66b17f0d2514745f2851f52d965fd67eb4; không phải kiểm thử checkout
sạch commit 3f678da1a. Không push.

### 4. Docker/PostgreSQL

docker info --format '{{.ServerVersion}}' => exit 1.
Log rút gọn: failed to connect to the docker API at
npipe:////./pipe/dockerDesktopLinuxEngine; The system cannot find the file specified.
Get-Service com.docker.service => Stopped.
DockerDesktopProcessPresent=False; TEST_DB_URL_PRESENT=False.
Hai ca PostgreSQL SKIP (0/2 thực thi). Không khởi động Docker, không tải
image, không dùng DB thật.

Kết luận: suite hiện tại không còn lỗi, nhưng còn 2 skip; không xác nhận
production-ready. Không đăng ký app thật, không thay đổi Slack, không
Billing, không deploy, không push remote.
