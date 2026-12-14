# Brief: Chuyển tiền giữa các "hũ" (D29)

Bạn là kỹ sư Claude dự án Sổ Tiền, làm trong worktree riêng từ `develop`. Chủ dự án yêu cầu: **"thêm cơ chế chuyển tiền từ hũ này sang hũ khác"**.

## Cách hiểu (điều phối chốt)
"Hũ" là mọi chỗ giữ tiền theo mục đích trong ngân sách: **hạn mức từng danh mục chi** của kỳ, **Chưa phân bổ / Tiết kiệm** (gồm phần tiền thừa kỳ trước chuyển sang, D25b), và **từng quỹ mục tiêu**. Chuyển tiền giữa các tài khoản thật (ngân hàng → PASMO…) đã có sẵn ở "Chuyển tiền" và **không** thuộc việc này. Cần **một thao tác thống nhất "Chuyển giữa các hũ"**: chọn hũ nguồn, hũ đích, số tiền và lý do tùy chọn → ghi nguyên tử.

## Đọc trước
`AGENTS.md`; `docs/decisions.md` (D6/D6a, D14 goal_hold/goal_release, D16, D23 moneyEpoch, D25/D25b); `docs/superpowers/specs/2026-12-15-month-plan-loans-design.md`; code `src/server/actions/budget.ts` (transferBudget, writeMovement), `src/server/actions/goals.ts` (holdToGoal, release…), `src/domain/budget/*`, `computeBudgetPeriod`, trang Ngân sách và Quỹ mục tiêu.

## Việc
1. Domain + action mới `transferBetweenJars` (file mới, ví dụ `src/server/actions/jars.ts`) **ghép từ các movement có sẵn**, trong một transaction: danh mục↔danh mục (transfer), Chưa phân bổ↔danh mục, Chưa phân bổ→quỹ (goal_hold), quỹ→Chưa phân bổ (goal_release), quỹ→quỹ (release rồi hold, cùng lý do, liên kết với nhau), quỹ→danh mục và danh mục→quỹ (qua Chưa phân bổ trong cùng transaction). `requireOwner*`, Zod, idempotency key, `moneyEpoch`, kỳ đích hiện tại hoặc chọn được.
2. Kiểm tra số dư nguồn: không cho chuyển quá phần còn lại của hũ nguồn (danh mục: còn lại của kỳ; quỹ: đang giữ; Chưa phân bổ: không được âm — đúng tinh thần UX #1). Lỗi trả rõ ràng tiếng Việt với số còn lại.
3. Hoàn tác được: nếu worker `advisor` đã có `undoAdvisorAction`/đảo movement thì tận dụng cơ chế đảo movement sẵn có; ít nhất có action đảo một lần chuyển hũ.
4. UI: hộp thoại "Chuyển giữa các hũ" dùng chung, mở từ trang Ngân sách (thay/gộp với nút chuyển hạn mức hiện có nếu hợp lý — giữ hành vi cũ chạy được), trang Quỹ mục tiêu và trang chủ. Danh sách hũ có số còn lại bên cạnh, đổi chỗ nguồn/đích một chạm, mobile 390 px, `useMoney()` cho JPY/VND, tiếng Việt, axe sạch. Ảnh `docs/screenshots/jars-*-{desktop,mobile}.png`.
5. Lịch sử: mỗi lần chuyển hiện trong lịch sử danh mục/quỹ liên quan với nhãn "Chuyển hũ: A → B".
6. Ghi **D29** vào `docs/decisions.md`, cập nhật `docs/user-guide.md`.

## Ràng buộc
Worker song song: `advisor` (bộ tính, kế hoạch tháng, tự bù, chốt kỳ — đụng `budget.ts`, migration 0016), `loans` (0017), `be-fix` (0018), `ai-lean` (trợ lý, sẽ thêm công cụ `propose_jar_transfer` theo action của bạn), `ui-ai` (trang chủ, nav). Hạn chế sửa `budget.ts`/`goals.ts`: chỉ gọi lại hàm có sẵn; nếu buộc phải sửa thì tối thiểu và ghi rõ. Không cần migration nếu movement có sẵn đủ; nếu cần thì dùng **0019**. Không gọi AI thật. Kiểm thử nhẹ D22 + test tích hợp cho mọi cặp nguồn/đích, không đủ số dư, hoàn tác, idempotent; e2e cho hộp thoại; cuối cùng `flock /tmp/sotien-heavy.lock pnpm test`. Commit nhánh của bạn, không merge; báo SHA (contract action sớm để ai-lean dùng).
