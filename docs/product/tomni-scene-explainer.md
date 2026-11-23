# Tomni Visual Explanation System V3

**Ngày:** 2026-11-21  
**Status:** PARTIAL - V3 has semantic planner, native SVG diagram and bounded projectile microsim; asset-based 3D remains TARGET
**Chủ sở hữu:** Product / Chat Presentation  
**Liên quan:** [Motion Explainer v1](tomni-motion-explainer.md), [Adaptive Presentation Engine](tomni-adaptive-presentation-engine.md), [Blender Full Control](../platform/blender-full-control-design.md), [Packages](../platform/packages.md)

## 0. V3 evidence

- **CURRENT:** Planner routes semantic explanation among diagram, motion, microsim, floor-plan and scene3d; model emits typed contracts and the host owns renderers.
- **CURRENT:** diagram is native SVG for nodes, edges and legends with text fallback and narration.
- **CURRENT:** microsim is a local projectile model, with no script or network: speed 4-20 m/s, angle 10-80 degrees, gravity 1-20 m/s2, 1-5 assumptions; it shows trajectory, range, peak height and flight time.
- **CURRENT:** HTML export is self-contained, removes executable/remote-fetching content and removes interactive controls; it is a readable artifact, not a replayable simulation.
- **CURRENT:** The development-only schema playground includes governed Hub architecture diagram, bounded floor-plan, and projectile microsim presets; each is sent unchanged through the production parser, native renderer, and HTML export control.
- **CURRENT:** A native floor-plan SVG renders bounded rooms and circulation before a walkthrough; it is explicitly conceptual and does not claim CAD precision or construction validity.
- **PARTIAL:** Parser, narration, DOM interaction and export-payload coverage are focused tests. Native Save dialog plus independently opened HTML still needs runtime E2E evidence.
- **TARGET:** Chemistry/physics patterns beyond projectile, learning profiles and asset-based 3D.

## 1. Mục tiêu

Agent giải thích một hiện tượng vật lý hoặc một khái niệm trừu tượng bằng **một cảnh 3D thật**, dựng từ **thư viện asset có sẵn** và **môi trường 3D do host sở hữu**. Người học thấy đúng chuyển động, đúng quan hệ không gian, có camera dẫn dắt, nhãn, lời đọc và có thể tua lại.

Agent **không** vẽ pixel, không viết WebGL/three.js, không tự bịa hình học. Agent chọn asset id, pattern giải thích, tham số vật lý có biên và kịch bản camera/lời đọc; host biên dịch thành cảnh và render.

Mục tiêu mở rộng: cùng một runtime đó diễn đạt được thứ rất trừu tượng (gradient descent, attention, đệ quy, vector field) bằng **pattern metaphor** do host định nghĩa, vẫn dễ hiểu và trung thực.

## 2. Không phải mục tiêu

- Không thay Blender hoặc công cụ author 3D chuyên nghiệp. Blender là pipeline tạo asset, không phải runtime của chat.
- Không cho model tải URL, phát script, shader, mesh hay texture tùy ý.
- Không đưa asset pack vào base bundle. Asset pack là gói Store tải theo nhu cầu (`AGENTS.md` mục 1).
- Không hứa mô phỏng vật lý chính xác tuyệt đối cho mọi hiện tượng. Pattern nào cần độ chính xác cao phải khai báo mô hình, đơn vị và giới hạn.
- Không thay `motion`, `motion-scene`, chart hay Mermaid. Scene 3D chỉ dùng khi không gian/va chạm/chuyển động 3D thực sự làm câu trả lời rõ hơn.

## 3. Hiện trạng và khoảng trống

| Mảnh                                                                               | Bằng chứng                                                                                                                                                          | Nhãn                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `scene3d` v1: canvas 2D thuần, model khai báo hình khối + keyframe + preset vật lý | `renderer/components/Markdown/richUi/scene3d/Scene3D.tsx`, `scene3dMath.ts`; parse tại `richUiSpec.ts:682`; dispatch `RichUiBlock.tsx:521`                          | CURRENT, nhưng chỉ là **sơ đồ 3D giả lập** |
| Hợp đồng model cho v1                                                              | `common/chat/presentationGuidance.ts:9`                                                                                                                             | CURRENT                                    |
| Tài liệu v1                                                                        | [Motion Explainer v1](tomni-motion-explainer.md) mục "Không gian 3D"                                                                                                | CURRENT                                    |
| Engine 3D thật (three.js/Babylon)                                                  | không có dependency trong `package.json`                                                                                                                            | MISSING                                    |
| Physics engine thật (Rapier/Cannon/Havok)                                          | không có dependency                                                                                                                                                 | MISSING                                    |
| Asset catalog, pack, tải/cache/verify asset                                        | chỉ có hạ tầng package Store (`process/extensions/package-manager/packageDownloader.ts`, `artifactSecurity.ts`) và catalog package (`common/packages/catalog.ts:9`) | MISSING cho asset                          |
| Scene DSL asset-based                                                              | chưa có type/parse                                                                                                                                                  | MISSING                                    |
| Pattern metaphor trừu tượng                                                        | chưa có registry                                                                                                                                                    | MISSING                                    |
| Đường phục vụ file nội bộ cho renderer                                             | có tiền lệ loopback media server `process/resources/quickViewMediaServer.ts`                                                                                        | CURRENT (tái dùng mẫu)                     |
| Xuất video cảnh                                                                    | dùng `capturePage` + `exportFinalVideo` như `motion` (`process/visualArtifact/richUiExport.ts`, `process/makevideo/finalExport.ts`)                                 | CURRENT cho v1; cần kiểm thử lại với WebGL |
| Zoom bằng lăn chuột được quảng cáo trong guidance/docs                             | `Scene3D.tsx` không có `onWheel`                                                                                                                                    | SAI LỆCH: sửa guidance hoặc bổ sung zoom   |

Kết luận: v1 là fallback sơ đồ, **không phải** nền tảng của v2. v2 xây runtime mới và giữ v1 làm chế độ "diagram" khi không có asset/runtime.

## 4. Nguyên tắc thiết kế

1. **Host sở hữu ngữ pháp hình ảnh.** Asset, pattern, ánh sáng, camera, vật lý và nhịp thời gian do host định nghĩa. Model chỉ điền dữ liệu có kiểu.
2. **Asset là ngữ nghĩa, không chỉ là mesh.** Mỗi asset khai báo collider, khối lượng, kích thước, móc gắn (anchor), animation, tag và license. Agent dùng `physics.ball`, không dùng "sphere bán kính 0.5".
3. **Một pattern = một lời giải thích đã được kiểm duyệt.** Pattern đóng gói asset set + timeline + camera + guard chống hiểu sai. Agent chọn pattern và gán nội dung.
4. **Tất định.** Cùng spec + cùng seed cho cùng cảnh và cùng video. Không phụ thuộc thời gian thực khi export.
5. **Fail-closed và có fallback.** Thiếu asset, mất mạng, GPU yếu, reduced-motion: hạ cấp về LOD thấp hơn, primitive, sơ đồ v1, hoặc `fallbackText`.
6. **Nhẹ là ràng buộc kiến trúc, không phải tối ưu sau.** Ngân sách triangle/texture/thời gian tải được kiểm tra trước khi render.

## 5. Kiến trúc

```text
Agent (model)
  └─ tomni-ui fence: { type:"scene3d", pattern|assets, physics, camera, captions }
       │
Main process
  ├─ SceneSpecValidator (allowlist, giới hạn, không URL)
  ├─ SceneAssetService
  │    ├─ catalog (bundled index + remote catalog có chữ ký)
  │    ├─ download pack/asset (allowlist host, timeout, size cap)
  │    ├─ verify SHA-256 + signature + GLB safety
  │    ├─ cache LRU (userData/scene-assets, quota)
  │    └─ loopback HTTP server (opaque id, Range, no filesystem path)
  └─ IPC: scene-asset:resolve / scene-asset:status / scene-asset:prefetch
       │
Renderer (sandboxed, no Node)
  ├─ SceneStage3D (React Three Fiber)
  │    ├─ GLTFLoader qua loopback URL
  │    ├─ environment (ground/grid/lights/background preset)
  │    ├─ Rapier world (WASM, worker nếu khả thi)
  │    ├─ timeline + camera director + captions/narration
  │    └─ quality tier + dispose/visibility guards
  └─ Legacy Scene3D (canvas 2D) làm fallback diagram
```

Ranh giới: renderer không tải internet, không nhận đường dẫn hệ thống, không nhận URL từ model. Main là nơi duy nhất chạm mạng và đĩa.

## 6. Asset catalog và asset pack

### 6.1 Catalog index

App mang theo index nhỏ (bundled) và có thể refresh từ catalog có chữ ký. Index chỉ chứa metadata, không chứa mesh.

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-11-21T00:00:00Z",
  "packs": [
    {
      "id": "physics.basics",
      "version": "1.0.0",
      "title": "Physics Basics",
      "bytes": 4200000,
      "hash": "sha256-...",
      "signature": "...",
      "url": "https://<store-host>/packs/physics.basics-1.0.0.tomny-assets",
      "license": "CC-BY-4.0",
      "attribution": "Tomny Studio"
    }
  ],
  "assets": [
    {
      "id": "physics.ball",
      "pack": "physics.basics",
      "version": "1.0.0",
      "kind": "prop",
      "tags": ["physics", "sphere", "rigid-body"],
      "bounds": [1, 1, 1],
      "collider": { "shape": "ball", "radius": 0.5 },
      "massKg": 1,
      "lods": [
        {
          "level": 0,
          "url": "https://<store-host>/assets/physics.ball.l0.glb",
          "hash": "sha256-...",
          "bytes": 120000,
          "triangles": 1200
        }
      ],
      "thumbnail": "https://<store-host>/thumbs/physics.ball.webp",
      "license": "CC-BY-4.0"
    }
  ]
}
```

Quy tắc:

- `id` asset là danh từ có namespace (`physics.ball`, `env.ground`, `abstract.node`), chỉ chữ thường, số, dấu chấm; tối đa 64 ký tự.
- Catalog chỉ được trỏ tới host trong allowlist. Không có URL do model cung cấp.
- `hash` là SHA-256 của bytes; `signature` ký manifest pack bằng khoá Store.
- Asset có thể có nhiều LOD; LOD0 là bản nhẹ nhất để hiện ngay.

### 6.2 Pack

- Định dạng: archive `.tomny-assets` chứa `manifest.json`, các `.glb`, thumbnail, `LICENSE`.
- Tái dùng kiểm tra của package Store: chữ ký, SHA-256, chống path traversal, giới hạn kích thước và số file (`packageDownloader.ts`, `artifactSecurity.ts`).
- GLB safety: từ chối GLB có URI ngoài, extension lạ, texture vượt ngưỡng, node/mesh vượt ngưỡng, animation không allowlist. Không chạy script trong GLB.
- Giới hạn pack: ≤ 64 MB; ≤ 200 asset; mỗi asset ≤ 8 MB; texture ≤ 2048×2048.

### 6.3 Tải, cache, offline

- Tải theo nhu cầu: chỉ asset được scene tham chiếu. Ưu tiên LOD0, nâng LOD1 nền nếu còn ngân sách.
- Cache tại `userData/scene-assets/<pack>/<version>/<asset>/<lod>.glb` + index hash.
- LRU quota mặc định 512 MB, cấu hình được; ghim pack đang dùng; xoá theo thứ tự ít dùng nhất.
- Verify lại hash khi đọc cache; cache hỏng thì tải lại một lần rồi fail-closed.
- Offline: dùng cache; thiếu thì fallback. Không chặn câu trả lời vì asset.
- Prefetch: pattern khai báo `prefetch` để tải trước asset của bước kế tiếp.

## 7. Scene DSL v2

### 7.1 Hai chế độ trong cùng block

`scene3d` giữ nguyên type để không phá v1. Phân biệt bằng `engine`:

- `engine: "assets"` (v2, TARGET): asset-based, physics thật.
- Không có `engine` hoặc `engine: "diagram"`: v1 canvas 2D hiện tại (legacy, giữ làm fallback).

### 7.2 Schema v2

```json
{
  "type": "scene3d",
  "engine": "assets",
  "title": "Ném xiên 45°",
  "environment": { "preset": "lab", "grid": true, "axes": false },
  "durationSec": 6,
  "assets": [
    { "id": "ball", "asset": "physics.ball", "at": [-3, 0.5, 0], "label": "Quả bóng", "tone": "info" },
    { "id": "ground", "asset": "env.ground" },
    { "id": "marker", "asset": "util.marker", "at": [3, 0.2, 0], "label": "Đích" }
  ],
  "physics": {
    "gravity": [0, -9.81, 0],
    "bodies": [{ "target": "ball", "type": "dynamic", "material": { "restitution": 0.3, "friction": 0.6 } }],
    "initial": [{ "target": "ball", "velocity": [8.5, 8.5, 0] }]
  },
  "actions": [
    { "at": 0, "kind": "release", "target": "ball" },
    { "at": 1.4, "kind": "highlight", "target": "ball" },
    { "at": 3.2, "kind": "annotate", "target": "marker", "text": "Tầm xa cực đại" }
  ],
  "camera": [
    { "at": 0, "mode": "orbit", "yawDeg": 35, "pitchDeg": 18, "distance": 12 },
    { "at": 1.4, "mode": "follow", "target": "ball", "distance": 8, "pitchDeg": 12 }
  ],
  "captions": [
    { "at": 0, "text": "Vận tốc ban đầu", "narration": "Bóng được ném với vận tốc ban đầu..." },
    { "at": 3.2, "text": "Tầm xa cực đại", "narration": "Tầm xa lớn nhất khi góc ném 45 độ." }
  ],
  "fallbackText": "Mô tả bằng lời: bóng được ném xiên 45 độ, đi theo parabol và chạm đất ở tầm xa cực đại."
}
```

### 7.3 Giới hạn và kiểm tra

- `assets`: 1–24, `id` duy nhất (chữ thường/số/gạch dưới), `asset` phải có trong catalog đã cài hoặc built-in dev pack.
- Toạ độ ±50; scale 0.05–20; rotation ±360°.
- `durationSec`: 1–60; `actions` 0–32; `camera` 1–12; `captions` 0–16; `physics.bodies` ≤ 24.
- `gravity` mỗi trục −50…50; `velocity` mỗi trục −100…100; `restitution` 0–1; `friction` 0–2.
- Mỗi target tối đa một body; mỗi body phải tham chiếu asset tồn tại; asset tĩnh không được đặt dynamic nếu catalog cấm.
- Không chấp nhận: URL, đường dẫn, shader, script, HTML, mesh inline, texture inline, hàm, event handler, seed do model đặt.
- Mọi trường lạ bị bỏ; vượt giới hạn thì từ chối cả block và dùng `fallbackText`.

### 7.4 Pattern mode (cho khái niệm trừu tượng)

Thay vì tự ghép asset, agent có thể chọn pattern do host định nghĩa:

```json
{
  "type": "scene3d",
  "engine": "assets",
  "pattern": "gradient-descent",
  "bindings": {
    "surface": "abstract.landscape",
    "agent": "abstract.ball",
    "stepCount": 6,
    "learningRateLabel": "η = 0.1"
  },
  "captions": [{ "at": 0, "text": "Đi xuống theo gradient" }],
  "fallbackText": "Bóng lăn xuống địa hình theo hướng dốc nhất, tương tự gradient descent."
}
```

Pattern registry là dữ liệu host, không phải code model. Mỗi pattern khai báo:

- `id`, `title`, `concept`, `visualMetaphor`;
- `slots`: kiểu dữ liệu, miền giá trị, nhãn bắt buộc;
- `assetSlots`: asset id mặc định + asset thay thế được phép;
- `timeline`: action/camera/caption mẫu, có thể tham số hoá;
- `misconceptionGuards`: câu cảnh báo/ghi chú bắt buộc để không dạy sai;
- `fallbackText` mẫu.

Pattern ban đầu (TARGET):

| Pattern            | Dùng cho                     | Asset mẫu                                          |
| ------------------ | ---------------------------- | -------------------------------------------------- |
| `projectile`       | ném xiên, tầm xa, parabol    | `physics.ball`, `env.ground`, `util.marker`        |
| `free-fall`        | rơi tự do, gia tốc           | `physics.ball`, `env.ground`, `util.timer`         |
| `pendulum`         | dao động, chu kỳ, năng lượng | `physics.pendulum`, `env.ground`                   |
| `orbit`            | lực hướng tâm, quỹ đạo       | `physics.planet`, `physics.satellite`, `env.space` |
| `spring`           | Hooke, dao động tắt dần      | `physics.spring`, `physics.mass`                   |
| `collision`        | bảo toàn động lượng          | `physics.ball`, `physics.ball-heavy`               |
| `gradient-descent` | tối ưu hoá                   | `abstract.landscape`, `abstract.ball`              |
| `attention-flow`   | attention, trọng số          | `abstract.block`, `abstract.beam`                  |
| `field-lines`      | điện/từ trường, vector field | `abstract.field`, `abstract.probe`                 |
| `recursion-layers` | đệ quy, call stack           | `abstract.layer`, `abstract.frame`                 |
| `sorting-swap`     | thuật toán sắp xếp           | `abstract.bar`, `abstract.cursor`                  |

Quy tắc metaphor: pattern phải nói rõ đâu là ẩn dụ, đâu là dữ kiện; không gán số liệu giả; nếu hiện tượng không khớp pattern thì dùng `fallbackText` hoặc sơ đồ v1.

## 8. Runtime

### 8.1 Engine

- `three` + `@react-three/fiber` cho render; `@dimforge/rapier3d-compat` cho physics (WASM nhúng, không cần asset runtime).
- Chỉ một canvas WebGL cho mỗi scene block; không chia sẻ context giữa các block.
- `GLTFLoader` tải qua URL loopback do Main cấp; mọi texture nằm trong GLB hoặc pack, không tải ngoài.

### 8.2 Vật lý

- Rapier world với gravity theo spec; fixed step 1/60; tối đa 4 substep mỗi frame; accumulator + interpolation để hình mượt.
- Body lấy collider/mass từ catalog; spec chỉ được override trong miền cho phép.
- `release`: body bắt đầu dynamic; trước đó là kinematic/fixed.
- `impulse`/`velocity`: áp dụng tại thời điểm action.
- Determinism: seed cố định, không random; export chạy lại từ t=0 với cùng bước thời gian.
- Pattern có thể dùng chuyển động giải tích thay Rapier khi cần tái lập chính xác (ví dụ projectile không va chạm). Runtime phải ghi rõ mode.

### 8.3 Camera director

- Mode: `orbit`, `follow`, `lookAt`, `top`.
- Nội suy giữa các camera keyframe; follow dùng damping có giới hạn.
- Người dùng vẫn kéo xoay/zoom được; thao tác người dùng tạm khoá director đến khi reset hoặc hết scene.
- Không nhận ma trận camera thô từ model.

### 8.4 Nhịp và lời đọc

- Timeline theo `durationSec`; caption/action/camera kích hoạt theo `at`.
- Narration dùng `useNarration` sẵn có; một phiên đọc toàn trang; tua/đổi scene thì cắt audio.
- Không autoplay; reduced-motion hiển thị khung tĩnh + cho tua thủ công.

### 8.5 Xuất video

- Tái dùng `capturePage` + `exportFinalVideo`; renderer chạy timeline theo từng frame, chờ frame ổn định.
- Với WebGL phải đảm bảo `preserveDrawingBuffer` hoặc chụp đúng nhịp; kiểm thử trên bản đóng gói.
- Giới hạn 240 frame, 0.8–30 giây/frame như v1.

### 8.6 Ngân sách hiệu năng

| Mức           | Triangle/cảnh | Texture | Shadow     | DPR   |
| ------------- | ------------- | ------- | ---------- | ----- |
| L0 (yếu)      | ≤ 60k         | ≤ 512   | tắt        | ≤ 1   |
| L1 (mặc định) | ≤ 150k        | ≤ 1024  | 1 map 1024 | ≤ 1.5 |
| L2 (mạnh)     | ≤ 300k        | ≤ 2048  | 1 map 2048 | ≤ 2   |

- Tải: ≤ 8 MB cho lần hiện đầu; prefetch nền cho asset kế tiếp.
- Chỉ render khi block trong viewport; ẩn tab thì pause; unmount thì dispose toàn bộ geometry/material/texture/world.
- `frameloop="demand"` khi tạm dừng; không post-processing mặc định; instancing cho asset lặp.
- Nếu vượt ngân sách: hạ LOD, bỏ shadow, giảm DPR, hoặc fallback.

## 9. An toàn và quyền

- Model output là untrusted: validate schema, allowlist asset id, giới hạn số lượng và miền số.
- Không có URL/path từ model. Main chỉ tải host trong allowlist; HTTPS (trừ loopback dev).
- Verify chữ ký + SHA-256 trước khi dùng; cache đọc lại phải verify.
- Giới hạn kích thước, thời gian tải, số redirect; huỷ được khi đổi scene/unmount.
- Loopback server chỉ 127.0.0.1, chỉ GET/HEAD, token opaque ngắn hạn, không lộ đường dẫn filesystem.
- Audit: pack/asset đã tải, hash, thời điểm, scene id; không log nội dung câu hỏi.
- Egress asset là hành vi mạng: tôn trọng chế độ offline/egress policy; có thể tắt tải ngoài và chỉ dùng pack đã cài.
- Nội dung dạy học: pattern phải có guard chống misconception; không bịa số liệu, nguồn, nhân vật hoặc đơn vị.

## 10. Lộ trình

Mỗi mục là một acceptance atom; không mở mục sau khi mục trước chưa có bằng chứng.

**P0 — Runtime spike**

- Cài `three`, `@react-three/fiber`, `@dimforge/rapier3d-compat`.
- Render một scene block trong chat với asset dev pack (3 GLB), ánh sáng, ground, orbit.
- Đo FPS/RAM/first-paint trên máy dev; chứng minh dispose khi unmount.
- Bằng chứng: unit test parse + ảnh chụp + số đo.

**P1 — Asset pipeline**

- Script Blender headless export GLB + manifest; pack dev có hash.
- Main asset service: catalog, download, verify, cache, loopback server; IPC.
- Test: hash sai bị từ chối; cache hit offline; path traversal bị chặn.
- Bằng chứng: integration test tải từ HTTP server cục bộ, verify, phục vụ lại.

**P2 — Scene DSL + physics**

- Parse v2; Rapier projectile/free-fall/pendulum; camera director; captions/narration.
- Legacy v1 vẫn chạy; block v2 lỗi thì fallback.
- Bằng chứng: spec tests + DOM/E2E test một cảnh ném xiên.

**P3 — Online pack + Store**

- Catalog từ xa có chữ ký; pack Store; LRU quota; prefetch; offline mode.
- Bằng chứng: cài/gỡ pack, tải theo nhu cầu, chạy offline lần hai.

**P4 — Metaphor patterns**

- Registry pattern + validator + 4 pattern trừu tượng đầu tiên.
- Bằng chứng: mỗi pattern có test bindings + guard + fallback.

## 11. Kiểm thử và bằng chứng

- Unit: schema v2 (allowlist, giới hạn, reject URL/mesh inline), catalog validation, cache key/LRU, pattern bindings.
- Contract: IPC `scene-asset:*` (schema, sender, lỗi ổn định), loopback server (method/host/token/range).
- Integration: tải pack từ HTTP cục bộ → verify → cache → resolve URL; cache hỏng; offline.
- E2E (Playwright Electron): gửi một prompt/tin nhắn chứa block v2, chờ canvas, kiểm tra frame tiến, pause/resume, tua, reduced-motion, không lỗi console; xuất video nếu môi trường cho phép.
- Hiệu năng: log số triangle/texture/asset và thời gian tải; gate L1 trên máy tham chiếu.
- Không dùng screenshot làm bằng chứng duy nhất; phải có exit code và test.

## 12. Fallback, rollback, kill switch

- Thiếu asset/pack: dùng primitive host hoặc `scene3d` v1 diagram; cuối cùng là `fallbackText`.
- GPU/WebGL không khả dụng: v1 diagram.
- Lỗi physics/runtime: dừng scene, hiện caption cuối + fallbackText, không crash chat.
- Kill switch cấu hình: tắt engine asset-based, giữ v1; không cần revert dữ liệu.
- Rollback: gỡ pack, xoá cache theo pack; không ảnh hưởng package khác.

## 13. Quyết định mở

1. Host CDN chính thức cho asset pack (dùng GitHub Releases như package hay CDN riêng có CDN cache)?
2. Có cần ký riêng manifest asset hay tái dùng chữ ký package Store?
3. Rapier chạy main thread hay worker? (worker tốt cho cảnh lớn, nhưng phức tạp hơn.)
4. Có cho người dùng tải asset pack bên thứ ba (publisher) không, hay chỉ first-party ở giai đoạn đầu?
5. Ngưỡng chất lượng nào là "đủ tốt" cho metaphor: ưu tiên đúng khái niệm hay đẹp mắt?

## 14. Bản đồ file dự kiến

| Vai trò                                   | Đường dẫn                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Catalog types + built-in dev catalog      | `packages/desktop/src/common/scene3d/catalog.ts`                                                                  |
| Schema v2 + validator                     | `packages/desktop/src/common/scene3d/sceneSpec.ts`                                                                |
| Asset service (download/verify/cache)     | `packages/desktop/src/process/scene3d/assetService.ts`                                                            |
| Loopback asset server                     | `packages/desktop/src/process/scene3d/assetServer.ts`                                                             |
| IPC                                       | `packages/desktop/src/common/adapter/ipcBridge.ts` (`sceneAsset`)                                                 |
| Runtime component                         | `packages/desktop/src/renderer/components/Markdown/richUi/scene3d/SceneStage3D.tsx`                               |
| Runtime helpers (physics/camera/timeline) | `packages/desktop/src/renderer/components/Markdown/richUi/scene3d/sceneRuntime.ts`                                |
| Pattern registry                          | `packages/desktop/src/common/scene3d/patterns.ts`                                                                 |
| Dev asset pack (generated, gitignored)    | `.tmp/scene-assets/physics.basics/`                                                                               |
| Tests                                     | `tests/unit/chat/sceneSpec.test.ts`, `tests/integration/scene3d/assetService.test.ts`, `tests/e2e/scene3d.e2e.ts` |

Các đường dẫn trên là TARGET cho đến khi có code + test tương ứng.
