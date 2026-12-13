# Kiểm định độc lập vòng 5: backend Đợt 2 (định kỳ, thẻ, quỹ, phương pháp ngân sách, kakeibo)

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_f5f2a170b569`, `develop` tại `12f4a8e`.
- Phạm vi:
  - `src/server/{queries,actions,repo}/{recurring,matching,cards,simulation,goals,budget-methods,kakeibo}*`;
  - `src/domain/{planning,budget}/**`;
  - `src/fixtures/seed-wave2.ts`;
  - phần Đợt 2 của migration `0006`/`0007`.
- Ngoài phạm vi: `getCashflow` (worker W1 đang mở rộng).
- Test: `tests/review/wave2-review.test.ts` có 2 đạt (đo hiệu năng) và 4 `it.fails`. Mỗi `it.fails` đã được chạy thử ở dạng `it` để chắc nó fail đúng lý do. Bộ `tests/integration/wave2-planning.test.ts` và `wave2-goals-methods.test.ts` có sẵn và bao phủ tốt idempotency, gửi song song, rollback, cổng auth và Zod.

| Mức      | Số lỗi | Mã                     |
| -------- | ------ | ---------------------- |
| critical | 0      |                        |
| high     | 0      |                        |
| medium   | 4      | W2-1, W2-2, W2-3, W2-4 |
| low      | 1      | W2-5                   |

## Lỗi

### W2-1 · medium · Lịch định kỳ không tự sinh tiếp khi thời gian trôi

- File: `src/server/repo/recurring.ts:345` (`syncAllRules`), `:53` (`generationHorizon`). `syncRuleOccurrences` chỉ được gọi khi tạo luật, tiếp tục luật hoặc tách chuỗi (`recurring-ops.ts`). `syncAllRules` không được gọi ở đường chạy nào (chỉ có trong test). `getRecurringList` chỉ đọc.
- Quan sát: tạo luật tiền nhà ngày 27 vào 13/12/2026, rồi chuyển "hôm nay" sang 13/06/2027 và mở trang định kỳ. Các khoản kế hoạch chỉ có `2026-12-27 … 2027-03-27` (hết tầm sinh ban đầu), **không có 27/06/2027**. Dòng tiền và "Còn tiêu được" vì vậy bỏ sót mọi hóa đơn, lương định kỳ sau tầm sinh đầu tiên.
- Tái hiện: `pnpm vitest run tests/review/wave2-review.test.ts -t W2-1`.
- Đề xuất: gọi `syncAllRules(tx, today)`, vốn idempotent theo occurrenceKey, ở một điểm chạy đều. Ví dụ: query Tổng quan/Dòng tiền gọi một action đồng bộ nhẹ (có khóa theo ngày để mỗi ngày chỉ chạy một lần), hoặc Vercel Cron hằng ngày. Ghi lựa chọn vào decisions.

### W2-2 · medium · Kế hoạch trả thẻ không cập nhật khi quẹt hoặc trả thẻ bằng giao dịch thường

- File: `src/server/repo/cards.ts:226` (`syncCardStatements`). Hàm chỉ được gọi từ thao tác của chính thẻ (đặt lịch, phân bổ tay, sửa ngày trích) và từ lưu mô phỏng mua. `createTransaction`, `createTransfer`, `updateTransaction`, `deleteTransaction` không đồng bộ. `syncAllCards` (`:328`) không được gọi ở đâu.
- Quan sát: sau khi đặt lịch thẻ, quẹt thêm ¥5.000 trong kỳ hiện tại thì kế hoạch trả ngày 10/01 **vẫn 45.710**, lẽ ra 50.710. Ngược lại, trả thẻ bằng transfer không làm kế hoạch giảm hoặc chuyển sang khớp, nên dự báo trừ khoản trả hai lần cho tới khi người dùng thao tác lại trên thẻ. Trái D13.1 và D5 ("dự báo tính khoản trả thẻ theo ngày thanh toán").
- Tái hiện: `-t W2-2`.
- Đề xuất: trong action giao dịch, nếu tài khoản nguồn hoặc đích là thẻ có lịch thì gọi `syncCardStatements` trong cùng transaction ghi. Nếu không, đồng bộ cùng chỗ với W2-1.

### W2-3 · medium · Dư nợ đầu của thẻ không bao giờ có kế hoạch trả

- File: `src/domain/planning/card-statement.ts:553` (`cardPaymentPlans`: "Dòng dư nợ đầu không sinh kế hoạch").
- Quan sát: thẻ mới khai báo dư nợ đầu ¥50.000 (người dùng bắt đầu dùng app giữa chu kỳ). Sau khi đặt lịch thẻ, tổng kế hoạch trả của thẻ là **0**. Khoản 50.000 chắc chắn bị trích vào ngày thanh toán kế tiếp, nhưng không có trong dự báo, nên "Còn tiêu được" bị thổi phồng đúng số này.
- Tái hiện: `-t W2-3`.
- Đề xuất: gán dư nợ đầu vào kỳ sao kê đầu tiên đã chốt (hoặc kỳ có ngày chốt ≥ ngày số dư đầu), với ngày trích của kỳ đó. Cho người dùng sửa ngày trích (đã có `dueDateOverridden`).

### W2-4 · medium · Xóa khoản chi đã chi bằng tiền quỹ không trả lại số giữ

- File: `src/server/repo/goals.ts:66` (`loadGoalSpendings` không lọc giao dịch đã xóa mềm); `src/server/repo/transactions.ts` (`deleteTransaction`/`updateTransaction` không đụng `goal_spendings`); `src/domain/budget/goals.ts` (`goalBalances`).
- Quan sát: nạp ¥20.000 vào quỹ, liên kết khoản chi ¥3.000, số giữ còn 17.000 (đúng). Xóa khoản chi đó thì số giữ **vẫn 17.000**, lẽ ra 20.000: ¥3.000 biến mất khỏi quỹ. Sửa khoản chi xuống dưới số đã liên kết cũng làm quỹ bị trừ nhiều hơn số đã chi. Dự phòng "tiền giữ cho quỹ" (D7/D14.1) cũng lệch theo.
- Tái hiện: `-t W2-4`.
- Đề xuất: lọc `goal_spendings` có giao dịch còn hiệu lực (join `transactions.deleted_at IS NULL`), và kẹp số tính theo `min(spending.amount, transaction.amount)`. Hoặc xóa/điều chỉnh liên kết trong cùng transaction khi xóa/sửa giao dịch (có cờ xem lại nếu kỳ đã chốt).

### W2-5 · low · Số kỳ của sinking fund tính theo `payDay` hiện tại thay vì kỳ đã lưu (D4c)

- File: `src/domain/planning/budget-methods.ts:403` (`budgetPeriodsUntil` dùng `periodContaining(kind, …, ctx)`).
- Quan sát: sau khi đổi ngày lương, số kỳ còn lại tới hạn quỹ (và mốc mỗi kỳ) được tính theo lịch mới ngay cả với các kỳ đã tạo, trái D4c. Lệch tối đa một kỳ, tức số tiền mỗi kỳ sai một chút.
- Đề xuất: lấy danh sách kỳ từ `resolvePeriod`/kỳ đã lưu như D4c.

## Đã kiểm và đạt

- **Định kỳ (D13):**
  - occurrence idempotent theo `occurrenceKey` = `ruleId:ngày gốc` (UNIQUE), gửi lại hoặc song song chỉ một khoản;
  - ngày 29–31 dời về cuối tháng;
  - sửa cả chuỗi có `previewToken`, tách tại mốc;
  - khoản đã khớp và đã qua không bị đụng; khoản chưa khớp sau mốc bị hủy rồi sinh lại;
  - tạm dừng/tiếp tục/kết thúc đúng;
  - lương tự xác nhận vào ngày lương.
- **Thẻ (D13.1/D13.3):**
  - kỳ sao kê nửa mở `[chốt trước + 1, chốt + 1)`, có kỳ chuyển tiếp khi đổi lịch;
  - phân tay trước rồi FIFO kỳ cũ nhất, trả một phần ra `partial`, hoàn vượt chi thành tín dụng;
  - đổi lịch chỉ sinh lại kế hoạch chưa khớp có ngày ≥ ngày hiệu lực;
  - UNIQUE(thẻ, ngày chốt);
  - kế hoạch trả chỉ khớp với transfer vào đúng thẻ;
  - khoản trả đã xóa mềm bị loại khỏi phân bổ.
- **Quỹ:**
  - nạp từ Chưa phân bổ không vượt số khả dụng; rút và chi không vượt số đang giữ (`assertWithinHeld`);
  - UNIQUE(quỹ, giao dịch) cho chi bằng quỹ: gửi lại cùng số tiền ra `replayed`, khác số tiền ra `CONFLICT`;
  - rollover `to_goal` khi chốt kỳ đúng một lần (khóa rollover);
  - kỳ đã chốt không nhận nạp/rút.
- **Phương pháp ngân sách:**
  - xem trước không ghi, áp dụng idempotent theo khóa và có token chống dữ liệu đổi (`CONFLICT`);
  - nhiều phương pháp cùng giữ tiền cho một quỹ phải chọn, nên một đồng chỉ tính một lần;
  - lỗi giữa chừng thì rollback toàn bộ;
  - kỳ chưa tạo thì xem trước theo hạn mức mặc định và tạo kỳ khi áp dụng (D6a);
  - sinking fund chia nguyên bằng `splitEvenly`, phần dư dồn kỳ cuối (D3);
  - 50/30/20 tính trên thu nhập thực nhận, dùng số thực tế khi lương đã khớp, chưa có thì kế hoạch, kèm nguồn `actual/planned/mixed` (D13.2); tỷ lệ sai bị Zod chặn.
- **Kakeibo:** lưu nháp/ghi chú, chặn bản rỗng và sửa chồng, ghi được cả kỳ đã chốt.
- **Bảo mật:** mọi export Đợt 2 gọi cổng trước `getDb` (test có sẵn đếm export); lỗi lạ trả `INTERNAL`, không lộ SQL; trigger `0007` chặn dữ liệu sai loại (lịch thẻ phải là thẻ, chi bằng quỹ phải là khoản chi, phân bổ phải là transfer vào thẻ).
- **Hiệu năng (DB file local):** tạo 200 luật hằng tháng 1,3–1,9 giây (khoảng 7–10 ms mỗi luật), `getRecurringList` với 200 luật 26–35 ms. Thẻ 5 năm với 3.000 lần quẹt: `setCardSchedule` (đồng bộ khoảng 60 kỳ sao kê) 195 ms lần đầu, 160 ms khi gọi lại.
