# Tomni Adaptive Presentation Engine — MVP 1 (2026-10-30)

## Mục tiêu và phạm vi triển khai

Một **response data model duy nhất** có thể chuyển qua các cách đọc khác nhau, không yêu cầu agent phát ra nhiều bản nội dung và không chạy code do agent cung cấp. Phạm vi thực thi hiện tại là ba loại JSON đã được xác thực của **Rich UI schema v1**:

- `cards`: Thẻ ↔ Bảng ↔ Đọc
- `table`: Bảng ↔ Thẻ ↔ Đọc
- `feature-list`: Danh sách có icon và badge ↔ Thẻ ↔ Bảng ↔ Đọc

Mọi loại đều có `Tự động`: chiều rộng được đo bằng `ResizeObserver` tại chính vùng hiển thị, không đo toàn bộ màn hình. Một block tạo **một** biểu diễn DOM đang hoạt động, tránh các bản sao vô hình trong accessibility tree.

Chính sách đã triển khai (khởi điểm, cần screenshot desktop xác minh và tinh chỉnh):

| Chiều rộng thực tế | Nguồn table | Nguồn cards | Nguồn feature-list |
|---|---|---|---|
| Không đo được / ban đầu | Bảng | Thẻ | Danh sách |
| 540px trở lên | Bảng | Thẻ | Danh sách |
| 330–539px | Thẻ | Thẻ | Danh sách |
| Dưới 330px | Đọc | Đọc | Đọc |

Người dùng có thể chọn thủ công, ghi đè chế độ Auto trên **từng block** trong phiên render. Chế độ Auto dùng quyền điều khiển tiêu chuẩn `<select>` có tên truy cập "Kiểu hiển thị".

## Các lớp kiến trúc

1. **Presentation intelligence** (quy tắc xác định, không phải LLM giả): `selectAutomaticPresentation(sourceType, width)` cùng `supportedAdaptiveViews`. Không tự suy đoán hoặc bịa nội dung.
2. **Presentation model / registry**: `projectAdaptiveContent` từ dữ liệu sau `parseRichUiSpec` sang `AdaptiveDataset` bất biến với cột, dòng, nhãn, mô tả, badge, tone, icon. `presentationRegistry` mô tả các block hiện có và loại nào đổi kiểu được. Đây là registry đầu tiên, chưa phải runtime plugin registry hỗ trợ mọi component.
3. **Renderer**: `AdaptivePresentation` trong `RichUiBlock.tsx` dùng dataset chung để trình bày Table/Cards/Read, riêng feature-list giữ icon/badge trong chế độ Editorial. Sử dụng các CSS variables `--md-*` có tính đến tùy chỉnh người dùng.
4. **Cross-surface**: `QuickViewRichMarkdown` nhận fenced `tomni-ui`/`rich-ui`, gọi chính `RichUiBlock`; Mermaid, KaTeX, code copy và các loại tệp khác giữ nguyên. Trong giai đoạn 2, `AdaptiveMarkdownTable` chuyển trực tiếp GFM table có các ô text đơn giản trong **cả Chat/QuickView** sang cùng AdaptivePresentation; bảng có link, inline code, math, HTML, cell căn phải, merge cell hoặc vượt ngưỡng sẽ giữ nguyên bảng Markdown, không làm rơi dữ liệu. `ShadowView` copy thêm các quy tắc `.tomni-adaptive` vào Shadow DOM.

Tất cả nội dung được sinh từ *dữ liệu hiển thị đã qua validator*. Không thêm DOM HTML từ model, JavaScript, thao tác đặc quyền, yêu cầu mạng hay UI action ngoài danh sách cho phép.

## Bảo toàn dữ liệu

- Bảng nguồn với N cột có đúng N trường trong mọi chế độ; cột đầu tiên trở thành tiêu đề trong Thẻ/Đọc. Không loại bỏ dòng hay đổi thứ tự.
- Card giữ `title`, `description`, `tag` (nếu có) và `tone`; thẻ khác thiếu tag sẽ có ô bảng rỗng.
- Feature-list giữ `title`, `description`, `badge`, `icon` và `tone`. Icon chỉ có ý nghĩa ở chế độ danh sách; các trường văn bản không bị mất khi chuyển.
- Bản `fallbackText` ban đầu của Rich UI vẫn luôn mở được.

**MVP 2, native motion:** `MotionExplainer.tsx` cho phép agent mô tả token/frames bằng dữ liệu giới hạn, còn app tự chuyển động qua React/CSS theo ID ổn định. Có điều khiển bước/tua/phát, dừng và giảm chuyển động; hoạt động trong Chat/QuickView. Xem `docs/product/tomni-motion-explainer.md`. Đây chưa phải bộ mô phỏng thuật toán/LLM tự sinh chuyển động cho mọi nội dung.

## Tự kiểm thử nhanh

Gửi vào **chat agent**:

```text
/showcase Hãy tạo một block tomni-ui dạng table so sánh 3 tên lửa Saturn V, Falcon 9 và Starship với 4 cột dữ liệu chính xác và fallbackText. Đừng phát ba bản lặp lại; sau đó hãy nhắc tôi thử menu "Kiểu xem" trên block: Tự động / Thẻ / Bảng / Đọc. Đồng thời tạo một block feature-list gồm 3 ý, có icon và một badge ý nghĩa, để kiểm tra danh sách ↔ bảng ↔ đọc. Không bịa nguồn hoặc số liệu.
```

Thử thu hẹp tile agent lần lượt qua 700px, 440px, 290px. Thử chuyển thủ công, tìm tất cả nhãn và thông tin không đổi. Với **QuickView**, mở tài liệu Markdown chứa fenced `tomni-ui` hợp lệ.

## Kiểm thử tự động và những gì chưa làm

- `tests/unit/chat/adaptivePresentation.test.ts`: projection bảo toàn cell/nhãn, policy theo độ rộng, registry.
- `tests/unit/chat/adaptiveMarkdownTable.dom.test.tsx`, `tests/unit/chat/adaptiveMarkdownChat.dom.test.tsx`: chuyển bảng GFM plain-text và fallback bảng phức tạp.
- `tests/unit/chat/motionExplainer.dom.test.tsx`: validator chuyển động, ID ổn định, bước, play/pause, QuickView, reduced-motion CSS.
- `tests/unit/chat/adaptivePresentation.dom.test.tsx`: chuyển mode, ResizeObserver, tags/badge, khả năng đọc, không render script.
- `tests/unit/chat/richUiBlock.dom.test.tsx`, `tests/unit/renderer/QuickViewRichMarkdown.dom.test.tsx`: regression cho Chat/QuickView.
- Kiểm tra lint và `git diff --check`; type-check toàn dự án còn phụ thuộc các module được chỉnh sửa song song.

**Còn thiếu (không tuyên bố đã làm):** LLM-powered Presentation Planner cho mọi câu hỏi Markdown tự do, tái cấu trúc toàn bộ câu trả lời/biểu đồ/gallery qua nhiều mode, chuyển đổi bảo toàn dữ liệu chart↔table, lưu lựa chọn mode qua phiên, kéo thả sắp xếp, artifact editor/versioning, screenshot visual regression từ Electron đóng gói, đánh giá chất lượng thẩm mỹ bằng dữ liệu. Các thành phần chuyên dụng như Mermaid, quiz, gallery vẫn cần renderer riêng để không làm mất khả năng tương tác hoặc dữ liệu nguồn.

Mục tiêu giai đoạn sau: trích xuất cấu trúc chung từ Markdown/tabular/Chart và triển khai type-specific adapters; không cần tăng số component theo kiểu chắp vá.
