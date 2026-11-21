# Tomni Motion Explainer — Native v1

**Ngày:** 2026-10-30  
**Vị trí:** `tomni-ui` Rich UI schema v1, hoạt động trong Chat và QuickView.

## Ý tưởng

Thay vì buộc agent tạo HTML/Canvas/SVG/JavaScript, agent chỉ khai báo **phần tử**, **ID ổn định**, **trạng thái bước**. Host điều khiển toàn bộ chuyển động, tốc độ, khoảng cách, màu semantic và khả năng truy cập. Người đọc có thể **Trước, Phát, Tạm dừng, Tiếp, tua đến bước**. Animation không tự chạy khi mở câu trả lời.

Bản đầu thể hiện các **token trên một dải ô**. Token giữ cùng DOM identity qua các bước và CSS tự di chuyển `left`/opacity khi slot của token đổi, phù hợp để minh họa tách chuỗi, sắp xếp mảng, chuyển đổi trạng thái, hàng đợi, luồng dữ liệu đơn giản.

## Dữ liệu mẫu chạy được

Dán nguyên khối Markdown sau vào câu trả lời agent để xem minh họa native (không cần HTML):

```tomni-ui
{
  "version": 1,
  "title": "Tokenization: abc",
  "fallbackText": "Chuỗi abc được tách thành token a, b, c; token a sau đó dịch sang ô thứ hai.",
  "blocks": [{
    "type": "motion",
    "tokens": [
      {"id": "whole", "text": "abc"},
      {"id": "a", "text": "a", "tone": "success"},
      {"id": "b", "text": "b"},
      {"id": "c", "text": "c"}
    ],
    "frames": [
      {"title": "Chuỗi đầu vào", "description": "abc được đưa vào bộ tokenizer", "slots": ["whole", null, null]},
      {"title": "Tách token", "description": "Ba phần tử xuất hiện", "slots": ["a", "b", "c"]},
      {"title": "Dịch vị trí", "description": "Token a di chuyển sang ô kế tiếp", "slots": [null, "a", "b"]}
    ]
  }]
}
```

## Hợp đồng v1 và giới hạn an toàn

- `tokens`: 1–12 phần tử, `id` duy nhất, ký tự `[a-z][a-z0-9_-]*` tối đa 24 ký tự; `text` tối đa 36; tone thuộc enum neutral/info/success/warning.
- `frames`: 2–10 trạng thái có tiêu đề, mô tả tùy chọn; mỗi frame có 2–8 ô `slots` và phải có cùng số ô; giá trị chỉ là ID token đã khai báo hoặc `null`.
- Trong một frame không được gán cùng token vào hai ô. Mọi token phải xuất hiện ít nhất một lần trong toàn bộ chuỗi bước.
- Không chấp nhận HTML, CSS, đường dẫn, URL, JavaScript, hành động, event handlers hoặc toạ độ do model tự khai báo. Validator bỏ mọi trường lạ, từ chối dữ liệu vượt giới hạn.
- Không autoplay; người dùng chủ động phát. Tôn trọng `prefers-reduced-motion` bằng cách tắt chuyển động. Có bản tóm tắt có thể đọc qua screen reader và `fallbackText`.
- Co giãn trong agent tile. Các token có thể bị lược bớt phần hiển thị khi ô quá hẹp, nhưng bản văn bản luôn còn nguyên.

## Giọng đọc và hình ảnh trực quan (v1)

- Mỗi frame có thể có `narration` (tối đa 700 ký tự) do model khai báo như dữ liệu thuần. Host đọc bằng giọng cục bộ sau khi người dùng bật nút loa; không autoplay, không dùng HTML/JavaScript từ model.
- Đường đọc ưu tiên: model on-device đã cài và bật trong Settings → Giọng đọc, rồi mới tới `speechSynthesis`. Định tuyến hybrid: tiếng Việt dùng KorvaTTS, các ngôn ngữ còn lại (en, ja, ko, ru, uk, tr…) dùng Supertonic 3; ngôn ngữ không được hỗ trợ (ví dụ `zh`) rơi về system voice. Trạng thái `PARTIAL` vì KorvaTTS chưa có manifest ghim.
- Model tải theo yêu cầu từ Hugging Face tại commit ghim, kiểm tra kích thước và SHA-256 theo manifest trước khi dùng; chạy trong Electron utility process với `onnxruntime-node` để không chặn renderer. Main sở hữu đường dẫn model, renderer chỉ nhận base64 WAV qua `local-tts:synthesize`; không có model nào tự chạy và không có URL/tệp do model cung cấp.
- `useNarration` là một store dùng chung ở cấp module (`useSyncExternalStore`): toàn trang chỉ có **một** phiên đọc, lời đọc của block này tự dừng khi block khác bắt đầu. Hook trả `{ enabled, setEnabled, speak, status, stop, supported, prefetch }`; `speak` nhận `{ force }` và `onEnd(reason)` với lý do `ended`/`failed`/`stopped`. `stop()` chỉ dừng phiên do chính instance sở hữu; unmount không dừng lời đọc của block khác.
- Bật giọng đọc bằng nút loa hoặc bằng nút **Phát** của motion: trạng thái `enabled` được lưu cục bộ (`tomni.narration.enabled`), nên lần sau mở câu trả lời vẫn tắt cho tới khi người dùng chủ động bật lại. Tắt giọng đọc, tua bước hoặc bấm tạm dừng đều cắt ngay audio đang phát.
- Khi phát, giọng đọc điều nhịp khung hình: khung kế tiếp hiện sau khi câu đọc xong, có timer an toàn theo độ dài câu để engine treo không khoá playback. Không bật giọng đọc thì nhịp vẫn theo `durationMs` như trước.
- Audio đã tổng hợp được giữ trong LRU 24 mục theo khoá engine/voice/speed/steps/ngôn ngữ/văn bản; yêu cầu trùng đang chạy được gộp làm một, và khung kế tiếp được `prefetch` trước. Không có audio hay văn bản nào rời máy.
- Chọn giọng natural/neural/online/premium/enhanced khi dùng system voice. Khi model lỗi hoặc bị gỡ, narration tự rơi về `speechSynthesis` thay vì im lặng. Cloud TTS và `makevideo` voice egress vẫn là TARGET/fail-closed.
- Các block chỉ để đọc (`metrics`, `flow`, `cards`, `feature-list`, `callouts`, `timeline`, `accordion`, `tabs`, `lesson`, `knowledge`) có nút "Đọc nội dung" riêng, chỉ gửi văn bản thuần do host ghép từ dữ liệu block; `table`, `practice`, `gallery`, `motion`, `motion-scene` không có nút này vì đã có điều khiển riêng.
- Vật thể trong `motion-scene` nhận `icon` thuộc danh sách 16 glyph do host vẽ (server, database, cloud, robot, lock…). Giá trị lạ bị loại bỏ, không render thành SVG/markup tùy ý. Cạnh đang hoạt động có packet animation và sân khấu lớn hơn, vẫn tôn trọng `prefers-reduced-motion`.
- Nội dung mô tả/tóm tắt cho screen reader vẫn giữ nguyên khi bật hoặc tắt giọng đọc.

## Xuất nội dung (v1)

- Khối `motion`, `motion-scene` và `scene3d` có nút **Xuất video**: renderer tua từng frame, chờ một nhịp vẽ và transition ổn định, main chụp đúng vùng sân khấu (`capturePage`) rồi ghép MP4 bằng `exportFinalVideo` (ffmpeg đã đóng gói). Thời lượng mỗi frame lấy từ `durationMs` của khung, giới hạn 0,8–30 giây; tối đa 240 frame.
- Mọi khối rich UI có nút **Xuất HTML** ở header: host clone DOM đã render, bỏ nút/ô nhập và phần tử mang `data-export-ignore`, gom CSS của app (trần 500 KB) rồi lưu một tệp HTML tự chứa qua hộp thoại Save của OS. Không đọc lại dữ liệu model và không chạy lại nội dung trong webview.
- Cả hai đường đều qua `ipcBridge.richUiExport` (`saveHtml`/`begin`/`frame`/`finish`/`cancel`) và hộp thoại Save của main; renderer không tự ghi tệp, không nhận đường dẫn hệ thống nào khác. HTML xuất ra được làm sạch ở main (bỏ `script`/`iframe`/`object`/`embed`/`frame`, thuộc tính `on*`, URL `javascript:`, meta refresh, link preload) và giới hạn 8 MB.
- Trạng thái `PARTIAL`: `capturePage` cần cửa sổ đang hiển thị nên cửa sổ ẩn/thu nhỏ trả lỗi và nút tự bật lại; chưa kiểm thử xuất video trên bản đóng gói (ffmpeg runtime) và chưa có kiểm thử tự động cho phần capture của Electron.
## Không gian 3D (v1, PARTIAL)
> Ghi chú định hướng: mục này mô tả **sơ đồ canvas 2D** hiện có, không phải engine 3D asset-based. Thiết kế thay thế (asset catalog, scene DSL v2, Rapier, pattern metaphor) ở [tomni-scene-explainer.md](tomni-scene-explainer.md). v1 được giữ làm chế độ diagram/fallback.

Khối `scene3d` cho host dựng một cảnh 3D nhỏ để giải thích chuyển động không gian: rơi tự do, ném xiên, con lắc, quỹ đạo tròn, lò xo và sóng. Model chỉ đặt tên hình khối, keyframe và tham số vật lý có biên; host sở hữu toàn bộ phép chiếu, đổ bóng và vòng lặp thời gian.

- Hình khối: `box`, `sphere`, `plane`, `arrow`, `line`, `label`, `point` — 1–12 khối, id chữ thường duy nhất. Không nhận cylinder, mesh, texture hay shader từ model.
- Keyframe (`poses`): `position`, `rotation?`, `visible?`, `highlight?`; 1–8 khung, mỗi khung 1–8 giây (mặc định 5 giây), nội suy ease-in-out giữa khung trước và khung hiện tại.
- Vật lý do host tính (`preset`: `linear`, `projectile`, `fall`, `pendulum`, `orbit`, `spring`, `wave`), mỗi khung tối đa 4 driver, mỗi đích một driver: `speed` 0,1–100, `angleDeg` −89…89, `gravity` 0,1–50, `length`/`radius` 0,1–20, `periodSec` 0,2–60, `amplitude` ±180, `phaseDeg` ±360, `axis` x/y/z, `trail` để vẽ vệt quỹ đạo. Toạ độ bị kẹp trong hộp ±50.
- Camera: `yawDeg` ±360, `pitchDeg` −80…85, `distance` 2–40; kéo chuột để xoay, lăn chuột để zoom, nút ⤾ trả về góc của khung.
- Điều khiển: phát/tạm dừng, khung trước/sau, thanh tua, đọc nội dung theo khung (narration chỉ đọc phần `narration` hoặc ghép title/description), xuất MP4 bằng cùng đường `capturePage` + ffmpeg như `motion`.
- Kỹ thuật: canvas 2D tự viết trong `richUi/scene3d/` (`scene3dMath.ts` thuần, có test đơn vị), sắp xếp bề mặt theo painter's algorithm, không WebGL, không thêm dependency. `prefers-reduced-motion` tắt tự phát và hiển thị khung tĩnh.
- Trạng thái `PARTIAL`: chưa kiểm thử trực quan trên Electron đóng gói và chưa có ảnh chụp so sánh; slider tham số vật lý cho người học vẫn là TARGET.
## Luyện tập tương tác (v1)

Khối `practice` gồm bốn chế độ, tất cả chấm điểm cục bộ và không gửi đáp án đi đâu:

- `choice`: 2–6 lựa chọn, `answer` bắt buộc thuộc danh sách.
- `type`: so khớp văn bản đã chuẩn hóa dấu tiếng Việt, hiện đáp án khi sai.
- `order`: 3–6 mục cùng `answerOrder` là hoán vị đầy đủ; người học chạm theo thứ tự.
- `speak`: dùng lại `useSpeechInput` (ghi âm hoặc tệp âm thanh), hiện transcript và điểm ước lượng theo từ. Đây **không phải** chấm âm vị; nhãn UI nói rõ là ước lượng.

`hint` và `explanation` là văn bản thuần, có giới hạn độ dài. Nút làm lại xóa toàn bộ trạng thái cục bộ.

## Hướng mở rộng đã định hình, chưa triển khai

1. **Token flow:** gộp/tách token, chuyển qua bộ mã hóa, embedding, attention.
2. **Algorithm motion:** swap khi sắp xếp, tìm kiếm nhị phân, traversal cây.
3. **State machine:** trạng thái và cạnh chuyển, tô nổi luồng đang chạy.
4. **Data pipeline:** node, packet và thời điểm xử lý.
5. **Temporal charts:** điểm dữ liệu phát triển theo thời gian.
6. **Interactive learning:** người học kéo token và hệ thống kiểm tra kết quả. _v1 đã có `practice` choice/type/order/speak; kéo-thả và chấm âm vị vẫn là TARGET._

Nên phát triển bằng các **bộ cấu trúc dữ liệu có giới hạn** và renderer có thể kiểm thử, không biến phần này thành “AI tự sinh JavaScript độc quyền”.

## QA

`tests/unit/chat/motionExplainer.dom.test.tsx` kiểm tra schema chống dữ liệu sai/không an toàn, token giữ node qua bước, thực sự đổi vị trí, tua, play/pause, không tự chạy, QuickView. CSS kiểm tra giảm chuyển động. `tests/unit/chat/practiceBlock.dom.test.tsx` kiểm tra chuẩn hóa/ước lượng điểm, choice/type/order và fallback tệp âm thanh; `tests/unit/chat/richUiSpec.test.ts` và `unifiedMotionKnowledge.dom.test.tsx` kiểm tra giới hạn `practice`, `icon` allowlist và `narration`. Chưa kiểm thử screenshot trên Electron đóng gói, màn hình tốc độ thấp hoặc trường hợp screen reader thực tế.
