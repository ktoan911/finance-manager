Đợt 2/3 (sớm): mô hình dữ liệu và hợp đồng cho lập kế hoạch, nhập liệu, sao lưu

## Vai trò
Kỹ sư Claude (nền móng). Bạn thiết kế schema và hợp đồng cho Đợt 2 và Đợt 3 **trong file riêng**, để chạy song song với backend Đợt 1 (backend đang sở hữu `src/db/schema.ts`).

## Đọc trước
`docs/spec/so-tien-spec.md` mục 4 và 6; `docs/decisions.md` (toàn bộ, nhất là D5, D6, D6a, D7, D13); `docs/design/wave2-spec.md`, `docs/design/wave3-spec.md`; `src/db/schema.ts`, `src/contracts/**` hiện có.

## Phạm vi sở hữu
- `src/db/planning-schema.ts` và `src/db/import-schema.ts` (mới; drizzle.config đã gom `src/db/*schema.ts`). Được import bảng từ `schema.ts` để làm FK, nhưng KHÔNG sửa `schema.ts`. Nếu một bảng Đợt 1 cần thêm cột (ví dụ `goals`, `transactions.refund_of_transaction_id`), liệt kê trong `docs/wave23-schema-changes.md` để điều phối gộp sau.
- `src/contracts/wave2/**`, `src/contracts/wave3/**` (mới): Zod input + view-model.
- KHÔNG sinh migration (điều phối sinh lại `drizzle/` khi tích hợp). Kiểm schema bằng test tạo DB in-memory qua `drizzle-kit push` hoặc tạo bảng từ SQL sinh tạm thời trong test.
- Không đụng `src/domain/planning/**` hay `src/domain/import/**`: hai worker khác đang viết hàm thuần ở đó. Hãy đọc chúng (worktree khác) nếu cần thống nhất tên type.

## Cần bao phủ
- Đợt 2: luật lặp và ngoại lệ (hóa đơn định kỳ, lương thực nhận); occurrence sinh ra liên kết với `planned_items` (khóa occurrence UNIQUE, idempotent); lịch thẻ có hiệu lực theo thời gian; kỳ sao kê và phân bổ khoản trả (D13.1, D13.3); quỹ mục tiêu (mục tiêu, hạn, số đang giữ qua `budget_movements`, không tính hai lần); cấu hình phương pháp ngân sách (phong bì, zero-based, pay-yourself-first có thứ tự, sinking fund, 50/30/20 tỷ lệ, kakeibo) và lịch sử áp dụng mẫu (idempotency); ghi chú kakeibo cuối kỳ; khớp kế hoạch với giao dịch.
- Đợt 3: hồ sơ nhập theo tài khoản, lô nhập (idempotency theo D13.5), dòng nhập kèm trạng thái/lỗi, UNIQUE(account_id, external_id); quy tắc gợi ý danh mục; ngưỡng cảnh báo; chi hộ/chia tiền (người tham gia, phần của tôi, khoản nhận lại liên kết giao dịch gốc); liên kết hoàn tiền với giao dịch gốc; envelope backup (D13.6) dưới dạng Zod.
- Ràng buộc DB đầy đủ: CHECK số nguyên ≥ 0 (dùng `typeof(x) = 'integer'`, xem lỗi SEC-3 trong `docs/reviews/w1-security.md`), ngày hợp lệ, enum, FK, UNIQUE cho idempotency.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test` qua. Có `docs/wave23-data-model.md` mô tả từng bảng, quan hệ và lý do. Commit trên nhánh worktree, không merge, không push. `worker_done` kèm danh sách bảng và type, cùng thay đổi cần gộp vào schema Đợt 1.
