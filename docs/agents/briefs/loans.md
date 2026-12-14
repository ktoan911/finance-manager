# Brief: Cho vay & đang nợ (D27)

Bạn là kỹ sư Claude dự án Sổ Tiền, làm trong worktree riêng từ `develop`. Đọc `docs/superpowers/specs/2026-12-15-month-plan-loans-design.md` (§5 là phạm vi của bạn), `AGENTS.md`, `docs/decisions.md` (D3, D8, D13–D18, D23, D24–D26), `docs/contracts.md`, code tài khoản (`src/server/actions/accounts*`, repo, queries), chuyển nội bộ, người/chia tiền (`/nguoi`, cost shares), kế hoạch dòng tiền (planned items, `availableUntilPayday`), backup/restore, `wipeBusinessData`, nav (`src/lib/ui/nav.ts`).

## Việc
1. Kiểm mô hình đề xuất trong §5 (tài khoản đặc biệt `loan_receivable` / `loan_payable` gắn người hoặc tổ chức, đưa/nhận tiền là chuyển nội bộ nên không tính chi/thu và không đụng ngân sách; lãi vay là khoản chi riêng). Nếu code hiện có khiến mô hình khác tốt hơn thì chọn và ghi lý do.
2. Migration **0017** (journal + snapshot khớp quy ước): thông tin khoản vay/nợ (bên kia, ngày bắt đầu, hạn trả hoặc lịch trả góp tùy chọn, ghi chú, trạng thái mở/tất toán). Đưa vào backup/restore, `wipeBusinessData`, test độ phủ backup.
3. Domain + server (`requireOwner*`, idempotency, `moneyEpoch`, transaction): tạo khoản cho vay/nợ (kèm giao dịch giải ngân), ghi nhận trả một phần/tất toán (kèm chuyển nội bộ), sửa, lưu trữ; query tổng "Người khác nợ tôi" / "Tôi đang nợ", danh sách theo người, lịch sử trả, khoản sắp đến hạn.
4. Tích hợp: khoản trả đến hạn hiện trong dự báo dòng tiền như khoản kế hoạch (không tính trùng), cảnh báo/nhắc trên trang chủ (dữ liệu cho UI), trang Người hiện cả chia tiền lẫn vay/nợ, khoản trả nợ trong kỳ có query cho bộ tính 50/30/20 (worker `advisor` sẽ dùng — viết contract rõ và báo điều phối SHA sớm).
5. UI: trang **"Vay & nợ"** (thêm vào nav; worker `ui-ai` đang sửa nav — chỉ thêm đúng một mục, ghi rõ trong báo cáo), desktop + mobile 390 px, trạng thái rỗng, form tạo/ghi trả, `useMoney()` cho JPY/VND, tiếng Việt, axe sạch. Ảnh `docs/screenshots/loans-*-{desktop,mobile}.png`.
6. Ghi **D27** vào `docs/decisions.md`, cập nhật `docs/user-guide.md` mục Vay & nợ.

## Ràng buộc
Không gọi AI thật. Không làm công cụ AI (worker `ai-lean` làm sau theo contract của bạn) nhưng viết action sao cho AI gọi lại được (input Zod rõ ràng). Kiểm thử nhẹ D22: typecheck, lint, test file đụng tới; e2e mới cho trang Vay & nợ; cuối cùng `flock /tmp/sotien-heavy.lock pnpm test`. Commit trên nhánh của bạn, không merge vào `develop`; báo SHA (contract sớm, phần chính khi xong).
