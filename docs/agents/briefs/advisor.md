# Brief: Bộ tính tư vấn + đánh giá tháng (D25, phía server)

Bạn là kỹ sư Claude dự án Sổ Tiền, làm trong worktree riêng từ `develop`. Đọc kỹ **`docs/superpowers/specs/2026-12-14-ai-center-design.md`** (§4, §5 là phạm vi của bạn), `AGENTS.md`, `docs/decisions.md` (D4c, D6a/D6b, D13, D14, D16, D18, D23, D24), `docs/calculation-rules.md`, `docs/contracts.md`, rồi code liên quan: `src/domain/*` (budget, cashflow, money), `src/server/queries/*`, `src/server/actions/budget.ts`, `goals.ts`, `src/server/repo/*`, `src/contracts/*`, backup/restore và `wipeBusinessData`.

## Việc

1. **Contract trước** — `src/contracts/advisor.ts` (Zod cho input, type cho view model): đánh giá chi tiêu theo danh mục, phương án phân bổ (biến thể *balanced* / *aggressive* / *target*), đánh giá tháng (kết quả bộ tính + diễn giải AI có cấu trúc + trạng thái), input lập phương án (số tiết kiệm/kỳ mong muốn, quỹ ưu tiên, biến thể) và input áp dụng. Viết rõ JSDoc tiếng Việt. **Commit ngay khi contract ổn định và báo điều phối kèm SHA** (worker giao diện `ui-ai` dựng UI theo contract này). Sau đó chỉ đổi contract nếu thật cần và báo lại.
2. **Domain thuần** `src/domain/advisor/`: đúng §4 (trung vị/xu hướng/cờ, phân bổ xô, biến thể, làm tròn bước + largest-remainder, "nếu…", không khả thi → mức tối đa + danh sách cắt, dữ liệu ít → trạng thái "chưa đủ dữ liệu"). Tất định.
3. **Dữ liệu** — migration `0015` (custom/generate theo quy ước repo, journal + snapshot khớp như các lần trước): bảng đánh giá tháng (UNIQUE theo kỳ). Đưa vào backup/restore, `wipeBusinessData`, test độ phủ backup.
4. **Server**: query gom dữ liệu (lọc SQL theo kỳ, không nạp cả DB), query đọc đánh giá kỳ gần nhất/kỳ cụ thể, action tạo lười idempotent cho kỳ vừa đóng, action "đánh giá lại" (giới hạn tần suất), action lập phương án theo input (chỉ đọc), action áp dụng phương án (gọi lại action/repo có sẵn cho hạn mức cơ bản kỳ tới — tạo kỳ theo D6a nếu chưa có — và nạp quỹ; idempotency key; `moneyEpoch`; mọi thứ trong transaction). Tất cả qua `requireOwner*`.
5. **Diễn giải AI** `src/server/ai/advisor-narrative.ts`: một request Groq không công cụ, đầu vào tóm tắt ≤ ~2.000 token, `max_completion_tokens` ~700, yêu cầu JSON (tiêu đề, 3 điểm chính, 3 khuyến nghị tham chiếu id trong phương án), parse khoan dung; lỗi/thiếu key → văn bản theo luật. Không để AI tạo số mới: chỉ dùng số từ bộ tính. Worker `ai-lean` đang sửa `src/server/ai/groq.ts`/`assistant.ts` — chỉ dùng `createGroqChat` ở mức tối thiểu, không sửa các file đó.
6. Ghi **D25** vào `docs/decisions.md`; cập nhật `docs/calculation-rules.md` phần tư vấn.

## Ràng buộc

- KHÔNG gọi Groq thật (dùng chat giả trong test). Không làm UI (worker `ui-ai` làm).
- Test: domain (ổn định, tổng ≤ thu nhập, làm tròn khớp tổng, không khả thi, ít dữ liệu, quỹ có hạn), integration (tạo lười idempotent, áp dụng tạo đúng allocation + goal hold, chạy lại không ghi trùng, backup coverage).
- Kiểm thử nhẹ D22: typecheck + lint + test file đụng tới; cuối cùng `flock /tmp/sotien-heavy.lock pnpm test` một lần.
- Commit trên nhánh của bạn, không merge vào `develop`. Báo cáo cuối: API (query/action), schema, thuật toán tóm tắt, env mới (nếu có), kết quả kiểm thử, rủi ro.
