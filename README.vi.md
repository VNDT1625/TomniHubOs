# TomniHubOS (Tomny)

![Tomny](resources/tomny_readme_header_0807.png)

[English](README.md) · **Tiếng Việt**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-0b7285.svg)](LICENSE)
[![Status: pre-MVP](https://img.shields.io/badge/status-pre--MVP-f59f00.svg)](#trạng-thái-dự-án)

Tomny là Agent OS ưu tiên máy tính: môi trường kết nối mô hình AI, coding agent, công cụ và ứng dụng có thể cài thêm, giúp thực hiện mục tiêu của người dùng với quyền hạn, bằng chứng và khả năng khôi phục rõ ràng. Tomny chạy trên hệ điều hành hiện có, không phải nhân hệ điều hành hay ứng dụng chat phụ thuộc một nhà cung cấp.

## Sản phẩm

Hai trách nhiệm lõi và một hướng phát triển nền tảng song song:

| Thành phần | Trách nhiệm |
| --- | --- |
| Hub Agent OS | Tìm năng lực, chọn nơi thực thi, lập kế hoạch, thực hiện, kiểm chứng và khôi phục. |
| Trust & User Intelligence | Kiểm soát danh tính, quyền, thông tin bí mật, dữ liệu gửi ra ngoài, ngữ cảnh riêng tư và sở thích. Dữ liệu học được không cấp quyền. |
| Store & Packages | Khám phá, cài đặt, cập nhật và gỡ ứng dụng hoặc năng lực mở rộng thông qua hợp đồng khai báo. |

[Tầm nhìn sản phẩm](docs/product/vision.md) · [Kiến trúc hiện tại](docs/architecture/current.md) · [Kiến trúc mục tiêu](docs/architecture/target.md)

![Không gian Agent](docs/assets/readme/tomnihubos-agent-workspace.gif)

## Cách hoạt động

```mermaid
flowchart TD
    U[Người dùng hoặc AI bên ngoài] --> H[Hub / Omni Gateway]
    H --> T[Chính sách quyền và năng lực]
    T --> R[Agent runtime]
    R --> W[Workflow / thực thi công cụ]
    R --> P[Cloud API / AI local / coding CLI / remote agent]
    W --> M[MTUI và IDE Understanding]
    W --> C[MCP và package được cấp quyền]
    L[Laya - AI quyết định cục bộ] -. bằng chứng ngữ nghĩa .-> T
    L -. quyết định giới hạn .-> W
    W --> E[Kết quả và bằng chứng]
    P --> E
```

Đây là sơ đồ logic, không khẳng định mọi đường thực thi đã thống nhất thành một runtime hoàn chỉnh. Electron Main sở hữu thao tác hệ thống và thông tin bí mật; renderer truy cập qua hợp đồng preload/IPC rõ ràng.

## Năng lực chính

| Thành phần | Vai trò |
| --- | --- |
| Agent runtime | Kết nối API cloud, mô hình local tương thích OpenAI, coding CLI và remote agent mà không phụ thuộc một nhà cung cấp. |
| Laya | Bộ quyết định AI cục bộ để phân loại rủi ro, ý định và ngữ nghĩa trong phạm vi giới hạn; host quyết định quyền cuối cùng. Kiến trúc mục tiêu dùng LLM API để điều phối sinh nội dung. |
| MTUI + IDE Understanding | Đọc có giới hạn, tìm kiếm, nén dữ liệu xác định, chỉnh sửa an toàn và tìm theo ngữ nghĩa khi bản đồ mã nguồn còn mới. |
| Workflow | Thực thi nhiều bước công cụ đã được cấp quyền trong một yêu cầu, hỗ trợ song song, phụ thuộc, điều kiện và giới hạn dữ liệu trả về. |
| Omni Gateway | Cho AI bên ngoài dùng MCP theo phiên và quyền được cấp, bao gồm luồng IDE Workflow. |
| Store + RepoToPackage | Khám phá, xác minh, cài đặt package và chuyển repository thành package; việc tách ứng dụng tùy chọn vẫn đang tiếp tục. |

### Workflow và hiểu mã nguồn

Không dùng tool nếu có thể trả lời trực tiếp; dùng một tool trực tiếp cho một thao tác; dùng `workflow_run` khi có từ hai thao tác đã xác định và được cấp quyền. Bước độc lập có thể chạy song song; bước có phụ thuộc hoặc điều kiện chạy theo quan hệ đã khai báo. Với dữ liệu lớn, giới hạn kết quả và chỉ lấy phần cần qua `workflow_result_get`. Mỗi bước vẫn phải qua kiểm tra quyền của host. Luồng Workflow chỉ đọc của gateway bên ngoài tách biệt với chỉnh sửa MTUI được cấp quyền. Laya có thể từ chối quyết định và chuyển lại cho agent, không thể cấp quyền.

MTUI trực tiếp không cần AI tóm tắt. IDE Understanding dùng dấu vết nội dung và bản tóm tắt đã lưu để tìm theo ngữ nghĩa; khi dữ liệu cũ hoặc thiếu, cần làm mới hoặc đọc trực tiếp.

[Hợp đồng công cụ và Workflow](docs/core/tool-vocabulary.md) · [AI runtime](docs/core/ai-runtime.md) · [Benchmark MTUI](packages/mtui/benchmarks/token-efficiency/README.md)

![Demo ngữ cảnh mã nguồn](docs/assets/readme/tomnihubos-mtui-context.gif)

## Trạng thái dự án

**Pre-MVP (chưa hoàn thiện bản sản phẩm tối thiểu).** CURRENT: có đường chạy hoặc test được xác minh; PARTIAL: còn thiếu tích hợp, độ bao phủ hoặc bằng chứng phát hành; TARGET: thiết kế mục tiêu; BLOCKED: có điều kiện cản trở cụ thể.

| Thành phần | Trạng thái |
| --- | --- |
| Electron desktop và công cụ mã nguồn | CURRENT trên các đường đã chứng minh |
| Provider adapter, vòng đời thực thi, Trust và User Intelligence | PARTIAL |
| Workflow và MCP bên ngoài | Có đường chạy và test riêng; kiểm chứng bản đóng gói và đa provider là bước khác |
| Store, package tùy chọn và RepoToPackage | PARTIAL |
| AI/cloud do Tomny quản lý | TARGET / kiểm soát độc lập |

Xem [bằng chứng hiện tại](docs/architecture/current.md), [trạng thái tính năng](docs/FEATURE_STATUS.md) và [kế hoạch phát hành](docs/execution/mvp-plan.md). Benchmark chỉ có ý nghĩa trong phạm vi bộ dữ liệu, phiên bản mã nguồn và phương pháp đo; giảm lượt gọi tool không đồng nghĩa giảm token hoặc thời gian tương ứng. [Bộ đánh giá sửa lỗi](benchmarks/fix-bug) hỗ trợ so sánh theo cặp; không tuyên bố ưu thế hiệu năng phổ quát.

## Chạy nhanh

Yêu cầu: Node.js >=22 <25, [Bun](https://bun.sh/), Git và công cụ build native Electron theo hệ điều hành.

```sh
git clone https://github.com/VNDT1625/tomni-hub-agent-os.git
cd tomni-hub-agent-os
bun install
bun run start
```

Phát triển: `bun run start:fast` sau khi chuẩn bị thành công; `bun run start:multi` để chạy phiên riêng; `bun run dev:services` và `bun run dev:web` để phát triển dịch vụ hỗ trợ và web.

Cấu hình provider trong Settings. Dùng endpoint loopback rõ ràng cho AI local của người dùng. Không đưa thông tin bí mật vào renderer hoặc Git. Việc tìm thấy MCP hay đề xuất của AI không đồng nghĩa được cấp quyền. Kiểm tra nguồn gốc, quyền và loại runtime của package trước khi kích hoạt.

## Phát triển và kiểm chứng

```sh
bun run lint
bun run format:check
bunx tsc --noEmit
bun run test
```

Chạy thêm contract, integration và E2E test phù hợp. Kiểm tra AI local thật bằng `bun run test:release:local` với `TOMNI_LOCAL_OPENAI_URL` và `TOMNI_LOCAL_OPENAI_MODEL` trỏ tới engine/model đã cài. Mock test không chứng minh package đã ký, AI thật hay bản phát hành trên máy sạch. Xem [kiểm thử và phát hành](docs/engineering/testing-and-release.md).

| Đường dẫn | Trách nhiệm |
| --- | --- |
| `packages/desktop` | Electron Main, preload và React renderer |
| `packages/mtui` | Công cụ mã nguồn viết bằng Rust |
| `packages/package-apps` | Mã nguồn năng lực có thể cài thêm |
| `packages/store-api`, `packages/cloud-relay`, `packages/web-host`, `packages/web-cli` | Dịch vụ nền tảng và kết nối từ xa |
| `tests`, `benchmarks`, `scripts` | Kiểm chứng, đánh giá và công cụ phát triển |
| `docs` | Tài liệu chuẩn về sản phẩm, kiến trúc và kỹ thuật |

Công nghệ: Electron, React 19, TypeScript, Rust, tree-sitter, SQLite, Express, WebSocket, MCP/ACP, Vitest và Playwright.

## Tài liệu và đóng góp

Bắt đầu từ [mục lục tài liệu](docs/README.md), sau đó đọc [AGENTS.md](AGENTS.md) và [CONTRIBUTING.md](CONTRIBUTING.md). Chi tiết kiến trúc và trạng thái nằm trong tài liệu chuẩn, không sao chép vào nhiều README. Báo cáo lỗ hổng bảo mật riêng cho chủ repository.

## Ghi nhận và giấy phép

TomniHubOS kế thừa một phần công việc từ AionUi. Lịch sử Git công khai bắt đầu từ nền Tomni/Omni ngày 15/06/2026; lịch sử thượng nguồn trước đó được chủ động loại bỏ, trong khi ghi nhận nguồn và thông báo giấy phép liên quan được giữ lại. IDE Understanding tham khảo ý tưởng của [Understand Anything](https://github.com/Lum1104/Understand-Anything) theo MIT. Thành phần bên thứ ba giữ giấy phép tương ứng.

[Apache License 2.0](LICENSE).
