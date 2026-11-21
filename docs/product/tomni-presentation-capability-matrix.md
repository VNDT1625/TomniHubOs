# Tomni Presentation — Capability Matrix

**Cập nhật: 2026-10-30.** Đây là kiểm kê **mã nguồn TomniHubOS** qua MCP Tomny IDE; không phải cam kết tính năng đã được QA đầy đủ trên desktop đóng gói. Các sản phẩm ChatGPT, Claude, Gemini và OpenCode là **nguồn tham khảo UX**, không phải hợp đồng tương thích 1:1.

## Định nghĩa trạng thái

- **Đã có:** tìm thấy component/renderer và logic schema (nhiều loại có unit test). Chưa mặc nhiên được kiểm thử ngoài đời.
- **Một phần:** chỉ ở một surface hoặc thiếu tương tác/bảo mật/QA chung.
- **Chưa có:** chưa tìm thấy renderer/safe schema tương ứng trong phạm vi kiểm kê.
- **Cần khảo sát:** chưa đủ bằng chứng trong source để kết luận.

**Tổng kiểm kê:** 51 nhóm; Đã có: 22; Một phần: 17; Chưa có: 10; Cần khảo sát: 2.

## Các nhóm trình bày (đối chiếu với app)

| Miền | Khả năng | Trạng thái | Bằng chứng trong source / ghi chú |
|---|---|---|---|
| Nội dung | Markdown H1–H6, bold, italic, links, quotes | Đã có | MarkdownView + ShadowView |
| Nội dung | Danh sách lồng nhau, ordered list, GFM checklist | Đã có | remarkGfm + tomni-ui.css |
| Nội dung | Bảng Markdown cơ bản | Đã có | MarkdownView table renderer |
| Nội dung | Feature list icon + heading + badge + divider | Đã có | richUiSpec feature-list + RichUiBlock |
| Nội dung | Callout/tip/warning/info | Đã có | richUiSpec callouts + RichUiBlock |
| Nội dung | Flow/stepper | Đã có | richUiSpec flow + RichUiBlock |
| Nội dung | Timeline | Đã có | richUiSpec timeline + RichUiBlock |
| Nội dung | Cards và responsive grid | Một phần | RichUiBlock cards; chưa có arbitrary layout composer |
| Nội dung | Tabs | Đã có | richUiSpec tabs, keyboard arrows |
| Nội dung | Accordion / disclosure | Đã có | richUiSpec accordion, native details |
| Nội dung | Carousel nội dung tổng quát | Chưa có | Gallery là carousel ảnh chuyên dụng |
| Nội dung | TOC, jump-to-heading, collapse | Một phần | QuickView Reader; chưa thống nhất trong chat |
| Nội dung | Breadcrumb và hierarchy navigation | Chưa có | Không thấy block nội dung tương ứng |
| Kỹ thuật | Code syntax highlighting, copy, collapse | Đã có | CodeBlock |
| Kỹ thuật | Diff code | Đã có | CodeBlock diff; CodeDiffViewer |
| Kỹ thuật | Terminal/log/tool-call visualization | Một phần | Tool steps, result; chưa có generalized log explorer |
| Kỹ thuật | JSON/XML explorer dạng cây | Chưa có | Có syntax code, chưa thấy tree widget |
| Kỹ thuật | Mermaid flow/sequence/state/ER | Đã có | MermaidBlock, QuickViewRichMarkdown |
| Kỹ thuật | LaTeX/KaTeX inline + display | Đã có | MarkdownView, QuickViewRichMarkdown |
| Kỹ thuật | Chart bar/line/area/pie | Đã có | ChartBlock + chartSvg |
| Kỹ thuật | Chart scatter/heatmap/radar/treemap | Chưa có | chartSvg chỉ chấp nhận 4 types |
| Kỹ thuật | Chart tooltips, legend toggles, filters | Một phần | PanZoomFrame; thiếu data controls |
| Kỹ thuật | Rich table comparison | Đã có | richUiSpec table |
| Kỹ thuật | Data table sort/search/pagination | Chưa có | Rich table chỉ hiển thị |
| Kỹ thuật | Metrics/KPI | Đã có | richUiSpec metrics |
| Kỹ thuật | Dashboard linked filters + widgets | Chưa có | Không thấy shared dashboard schema |
| Media | Image rendering / safe remote links | Đã có | LocalImageView, RemoteImageView |
| Media | Attributed real-image gallery | Một phần | Main-owned Commons lookup; phụ thuộc mạng và relevance |
| Media | Gallery image decode validation | Đã có | ImageGallery accepts only load-success |
| Media | Image lightbox/zoom/crop | Một phần | Gallery scroll; not full editorial lightbox |
| Media | Video player/preview | Một phần | QuickView media surfaces |
| Media | Audio player/waveform/transcript | Cần khảo sát | Chưa kiểm kê hết surface âm thanh |
| Media | Maps, place cards, route planner | Chưa có | Không có rich map block |
| Media | Product/business/event cards | Chưa có | Không có entity-backed block |
| Media | PDF, DOCX, PPTX, XLSX preview | Một phần | QuickView native formats; kiểm thử riêng từng loại |
| Media | Citations + source cards | Một phần | Links supported; chưa có unified citation display contract |
| Tương tác | Lesson/quiz multiple-choice | Đã có | RichUiLesson |
| Tương tác | Lesson free text + reveal | Đã có | RichUiLesson (không tự chấm câu mở) |
| Tương tác | Checkbox/radio/input phổ dụng | Một phần | Chỉ có trong lesson; chưa có generic form |
| Tương tác | Select/slider/date-picker phổ dụng | Chưa có | Không có safe generic input schema |
| Tương tác | Flashcards | Chưa có | Có lesson nhưng chưa có review deck |
| Tương tác | Interactive calculator/simulator | Một phần | HtmlLiveBlock sandbox, chưa có widget chuẩn |
| Tương tác | Token motion / phát từng bước với điều khiển native | Đã có (MVP) | `RichUiBlock` motion + `MotionExplainer.tsx`; token slots, play/pause/scrub, reduced motion; chưa có mô phỏng dạng cây/graph |
| Tương tác | Sandboxed HTML app prototype | Đã có | HtmlLiveBlock |
| Tương tác | Artifact editor/versioning | Một phần | Preview system; thiếu unified artifact contract |
| Tương tác | Tool approvals & scoped actions | Một phần | Native Core có permission flows, không thuộc rich display schema |
| Tương tác | App/connector embedded panels | Cần khảo sát | Tool ecosystem có, nhưng chưa có một schema UI thống nhất |
| Tương tác | Multi-agent live / steps / overview | Một phần | Hub UI riêng; chưa cùng presentation engine |
| Hệ thống | Light/dark palette + user typography override | Đã có | tomni-ui.css + markdownTextColors |
| Hệ thống | Responsive per agent-tile (320/460px) | Một phần | CSS @container; thiếu screenshot regression đa kích thước |
| Hệ thống | Accessible keyboard + fallback | Một phần | Rich blocks validated; audits screen readers chưa đầy đủ |
| Hệ thống | Multi-provider presentation harmonization | Một phần | Tomni schema cho chat; QuickView và provider formats còn phân mảnh |

## Hợp đồng triển khai thống nhất (Presentation Engine v1)

1. **Nội dung đơn giản → Markdown:** văn bản, headings, GFM, code, bảng và math vẫn là cơ chế mặc định. Không ép UI hình thức khi không có lợi ích rõ.
2. **Visuals và layout → `tomni-ui` schema v1:** JSON chỉ có dữ liệu, mọi block đều được giới hạn kích thước và từ chối trường thực thi. Bản cập nhật này có `motion` (frame/token native) và bảng Markdown đơn giản có thể chuyển giữa Bảng/Thẻ/Đọc. Hiện có `metrics`, `flow`, `cards`, `feature-list`, `callouts`, `timeline`, `accordion`, `tabs`, `table`, `lesson`, `gallery` (host owns images).
3. **Renderer theo ngữ cảnh:** Chat dùng Markdown/ShadowView; QuickView dùng DocumentReader; Preview dùng các sandbox chuyên dụng. Cần tái sử dụng token/cấu trúc đã có, không gắn CSS mới vào app shell.
4. **Tương tác chỉ qua allowlist:** không chạy HTML/JS hoặc gọi công cụ từ model-authored JSON. Applet HTML phải ở sandbox riêng; action có side effect vẫn do permission flow thực hiện.
5. **Gallery riêng:** Main tự tìm khi người dùng yêu cầu ảnh rõ ràng **hoặc** nhận `image_search` do agent chủ động gọi dựa trên ngữ cảnh (không cần từ 'ảnh'). Main tra Wikimedia Commons qua URL cố định để tự kiểm chứng lại, kiểm tra host/MIME/định dạng, lọc title theo truy vấn và chèn gallery từ ảnh có nguồn sau khi answer thành công. Renderer chỉ trình bày ảnh giải mã thành công. Không để model tự bịa image URL hoặc tự viết gallery JSON.
6. **Fallback:** mỗi rich spec có `fallbackText` hoàn chỉnh; khi thiếu nguồn media, giải thích ngắn và tiếp tục các phần không cần mạng.
7. **Streaming, thiết bị nhỏ và truy cập:** giữ component identity ổn định; kiểm tra at 320/460px, tab/keyboard/aria, truncation, overflow, code/diagram zoom; thêm ảnh chụp regression desktop thực tế ở giai đoạn QA.

## Một prompt để xem tất cả khả năng đã hỗ trợ

Gõ nguyên dòng dưới vào ô chat agent (không phải command terminal):

```text
/showcase Hãy trình diễn toàn bộ các kiểu trình bày TomniHubOS hiện có bằng dữ liệu mẫu, gồm Markdown, danh sách/checklist/bảng, code/diff, công thức, Mermaid, chart, metrics/cards/feature-list, callouts/timeline/tabs/accordion, flow/table, lesson và HTML sandbox mini-demo. Với loại cần file hay sản phẩm kết nối, hãy đánh dấu 'không thể chạy bằng prompt văn bản' thay vì giả lập kết quả. Nếu hình ảnh thật giúp minh họa, hãy tự chọn chủ đề phù hợp với phần demo và gọi image_search; không cần hỏi tôi chủ đề ảnh.
```

**Lưu ý:** `/showcase` là slash mode chỉ kích hoạt khi còn nội dung sau từ lệnh; đừng chỉ gửi riêng `/showcase`. Lệnh trình diễn hiển thị các block model thực sự tạo ra, không chứng minh mọi block đã render đúng bằng pixel. Gallery là host-owned; ảnh chỉ được hiển thị khi agent dùng `image_search` hoặc yêu cầu hình ảnh rõ ràng kích hoạt tìm kiếm, và Wikimedia Commons thực sự trả về kết quả phù hợp. Không có mạng, không có tool hoặc agent không chọn gọi tool thì gallery có thể vắng mặt. Không có từ khóa bắt buộc.

## Đối chiếu và phát triển tiếp

- **P0:** thư viện fixtures/snapshot + screenshot trên desktop thật; kiểm tra tiếng Việt, Markdown fence lỗi, CSP và gallery network.
- **P1:** thống nhất section/TOC/typography giữa chat và QuickView, biến `Presentation Schema` thành registry mô tả và phiên bản hóa thay vì switch mở rộng mãi.
- **P2:** table sort/filter, advanced chart interactions, carousel/lightbox, flashcards, safe generic forms.
- **P3:** maps/entities/connected apps; chỉ xây sau khi có service lookup, nguồn thực và policy cho actions.

**Nguồn tham khảo API bên ngoài:** MediaWiki `generator=search` / `gsrnamespace=6` và `prop=imageinfo` được mô tả tại https://www.mediawiki.org/wiki/API:Search và https://www.mediawiki.org/wiki/API:Imageinfo/en.
