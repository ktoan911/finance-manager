Codex: tài liệu bàn giao (README tổng, tổng kết từng đợt, mục lục tài liệu)

Chạy `git merge develop` (ccd3001) trước. Chỉ sửa README.md, docs/HANDOFF.md (mới) và docs/README.md (mới, mục lục). Không sửa code.

Đọc: docs/spec/so-tien-spec.md (mục 7 là yêu cầu bàn giao), docs/decisions.md (D0–D22), docs/agents/COORDINATOR-STATE.md, docs/reviews/*.md, docs/design/review-*.md, docs/deploy.md, docs/calculation-rules.md, docs/contracts.md, docs/user-guide.md, package.json (các script), .env.example, git log --oneline (để lấy mốc merge).

## 1. README.md (tiếng Việt, ngắn gọn, dùng được ngay)
- Sổ Tiền là gì.
- Tính năng theo đợt: Đợt 1/2/3, máy tính lãi tiết kiệm, đơn vị JPY/VND.
- Stack.
- Yêu cầu: Node 24, pnpm.
- Chạy local: env, migrate, seed, dev, đăng nhập dev.
- Các lệnh kiểm tra.
- Cấu trúc thư mục.
- Liên kết tới các tài liệu trong docs/.
Giữ các mục README hiện có về OAuth và đăng nhập dev, sắp xếp lại cho gọn.

## 2. docs/HANDOFF.md, tổng kết theo yêu cầu mục 7 của đặc tả
Với từng đợt (1, 2, 3, máy tính tiết kiệm, đơn vị tiền), ghi 3 phần:
- **Đã chạy được**: tính năng, kèm route.
- **Đã kiểm thử**: bộ test, nghiệm thu 57 kịch bản, e2e, các vòng kiểm định (mã lỗi, số lượng, đã sửa) lấy từ docs/reviews và docs/design/review-*.
- **Còn lại / giới hạn**: lấy từ các báo cáo, ví dụ giai đoạn 2 của D15a, G11, đa tiền tệ theo tài khoản, chưa smoke trên Turso thật vì thiếu secret.

Thêm các phần:
- Vai trò thực tế của từng agent (D0, D21).
- Các quyết định chính (bảng tóm tắt D1–D22).
- Bước deploy cần chủ dự án làm (Google OAuth, Turso, Vercel, region hnd1, env theo môi trường, migration, backup, smoke).
- Blocker: không có tài khoản Turso/Vercel/Google nên chưa chạy smoke thật.
Số liệu test cuối để dạng TODO (điều phối điền khi chạy cổng cuối).

## 3. docs/README.md
Mục lục mọi tài liệu trong docs/, mỗi tài liệu một dòng mô tả.

Commit rồi gửi worker_done.
