# Chốt 2 artifact Store — quyết định 2026-12-07 (Desktop-2, vòng A)

## Bối cảnh
- Hai artifact bị xóa trong worktree chưa commit: store-artifacts/com.tomni.ai-challenge-1.0.0.tomny (42.925 byte tại HEAD) và store-artifacts/com.tomni.sample.notes-1.0.0.tomny (2.172 byte tại HEAD).
- Metadata production/dev trong worktree đang có thay đổi lớn của luồng Social (S4d: catalog mới, signing key tomni-store-2026-10, artifact 1.0.1 chưa commit) — không thuộc quyết định xóa này.

## Bằng chứng
- Metadata production và dev, cả tại HEAD lẫn bản worktree, không tham chiếu hai gói này; diff metadata không chạm dòng nào của hai gói.
- Tìm kiếm toàn repo (code, test, docs) không có tham chiếu ai-challenge hay sample.notes; không có ghi chép quyết định xóa.
- Lịch sử git của các đường dẫn không có commit giải thích việc xóa.
- Việc xóa xuất hiện cùng đợt rebuild catalog (nhiều artifact 1.0.1 chưa commit), nhưng không có lý do được ghi lại.

## Quyết định
- Bằng chứng chưa đủ chứng minh việc xóa là chủ đích có ghi chép, nên khôi phục hai artifact về HEAD theo quy tắc của Thuận: không đủ bằng chứng chủ đích thì khôi phục.
- Khôi phục chỉ hai file artifact; không chạm metadata của luồng Social. Kích thước sau khôi phục: 42.925 và 2.172 byte; git status sạch cho hai đường dẫn.
- Nếu luồng Social muốn gỡ hai gói khỏi catalog trong vòng catalog của mình, ghi lý do vào docs và commit cùng metadata nhất quán.

## Kiểm thử
- vitest tests/unit/package-manager + tests/integration/catalog: 81 file, 79 đạt; 1033 test, 1031 đạt.
- Một test lỗi chập chờn do quá tải (verifies a signed artifact before returning an asset, timeout 10s ở lượt đầu) — chạy lại đạt trong 1203ms.
- Một test đỏ chéo luồng: tomniAgentCatalogCutover (Model Modal provider-health route) thuộc phạm vi Desktop-1/3, đã gắn cờ; không liên quan quyết định artifact.

## Trạng thái
- Remote backup/desktop-20261207 tại thời điểm chốt: 9292ea137, trùng HEAD local.
