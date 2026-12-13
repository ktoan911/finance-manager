# Thay đổi cần gộp vào bảng Đợt 1 (`src/db/schema.ts`)

> **Đã gộp (2026-12-13):** §1–§5 nằm trong `schema.ts`, migration `0006_wave23.sql` (sinh tự động,
> sửa tay 3 câu INSERT…SELECT của bảng tái tạo + xóa tạm trigger `transactions_type_vs_splits`) và
> `0007_wave23_triggers.sql` (custom: tạo lại trigger 0004 của `budget_movements`/`transaction_splits`
>
> - trigger chéo bảng §5). Engine D6: `goal_hold`/`goal_release` vào `transferOut`/`transferIn` (D14.1).
>   Phần còn lại cho backend Đợt 2: số đang giữ của quỹ và "tiền giữ cho quỹ" trong D7.

Bảng Đợt 2/3 nằm ở `src/db/planning-schema.ts` và `src/db/import-schema.ts` và không sửa bảng Đợt 1.
Các thay đổi dưới đây là phần còn thiếu ở bảng Đợt 1. Điều phối gộp khi tích hợp, rồi sinh lại `drizzle/`.
Mức: **bắt buộc** (thiếu thì tính năng Đợt 2/3 sai), **nên** (ràng buộc/tiện dụng).

## 1. `budget_movements`: quỹ mục tiêu nạp/rút (bắt buộc, Đợt 2)

Số quỹ đang giữ được tính bằng Σ movement vào quỹ − Σ movement ra quỹ − Σ `goal_spendings`. Hiện bảng chỉ có `to_goal_id`, nên **rút quỹ** về Chưa phân bổ không ghi được.

- Thêm cột `from_goal_id TEXT NULL REFERENCES goals(id) ON DELETE RESTRICT`.
- Thêm `kind` vào `MOVEMENT_KINDS` (`src/contracts/enums.ts`):
  - `goal_hold`: từ (kỳ, danh mục hoặc NULL = Chưa phân bổ) sang `to_goal_id`. Dùng cho "Nạp quỹ" và cho dòng `goal_hold` khi áp dụng mẫu.
  - `goal_release`: từ `from_goal_id` về (kỳ, Chưa phân bổ). Dùng cho "Rút quỹ".
  - Chuyển dư `to_goal` vẫn là `rollover` (đã có).
- Sửa CHECK:
  - `budget_movements_has_side`: thêm `OR from_goal_id IS NOT NULL`.
  - Thêm `budget_movements_goal_hold_shape`: `kind <> 'goal_hold' OR (from_period_id IS NOT NULL AND to_goal_id IS NOT NULL AND to_period_id IS NULL AND from_goal_id IS NULL)`.
  - Thêm `budget_movements_goal_release_shape`: `kind <> 'goal_release' OR (from_goal_id IS NOT NULL AND to_period_id IS NOT NULL AND to_category_id IS NULL AND from_period_id IS NULL AND to_goal_id IS NULL)`.
  - Thêm `budget_movements_from_goal_only_for_goal_kinds`: `from_goal_id IS NULL OR kind IN ('goal_release', 'reversal')`.
- `reversal` chép cả `from_goal_id` của bản gốc.
- Engine D6 (`computeBudgetPeriod`): `goal_hold` giảm `remaining` của danh mục/Chưa phân bổ nguồn, còn `goal_release` tăng Chưa phân bổ của kỳ đích. Đề xuất hiện cả hai ở cột "Chuyển ra/vào" với nhãn quỹ. Cần điều phối chốt cột hiển thị.
- D7: "tiền đang giữ cho quỹ" trong `availableUntilPayday` = Σ số đang giữ của các quỹ (công thức ở trên). Không trừ thêm `goal_spendings`, vì tiền đó đã rời phạm vi thanh khoản.

## 2. `goals` (bắt buộc cho UI Đợt 2)

- Thêm `note TEXT NULL` (≤ 500): form tạo quỹ có "ghi chú tùy chọn".
- CHECK theo SEC-3/SEC-5: `target_amount IS NULL OR (typeof(target_amount) = 'integer' AND target_amount > 0 AND target_amount <= 1e12)`; `target_date IS NULL OR target_date IS date(target_date)`.

## 3. `transaction_splits.spending_group` (bắt buộc, Đợt 3 §1.4)

Mỗi dòng tách mặc định lấy nhóm của danh mục và **chỉnh lại được ở dòng tách**.

- Thêm `spending_group TEXT NULL` với CHECK `spending_group IS NULL OR spending_group IN ('fixed','essential','flexible','one_off')`.
- NULL nghĩa là dùng nhóm của danh mục. Báo cáo gom dòng không suy ra được nhóm vào "Chưa phân nhóm".

## 4. Ràng buộc tiền/ngày của bảng Đợt 1 (nên; SEC-3, SEC-5)

`src/db/sql-checks.ts` đã có helper chặt hơn: `yenCheck`/`positiveYenCheck`/`nonNegativeYenCheck` dùng `typeof(x) = 'integer'`, và `realDateCheck` dùng `x IS date(x)`. Nên đổi `yenRangeCheck`/`isoDateCheck` trong `schema.ts` sang các helper này, kèm `intRangeCheck` cho `pay_day`, `forecast_extra_days`, `sort_order`.

Lưu ý khi sinh migration: drizzle-kit **cắt chuỗi CHECK tại dấu `;`**. Vì vậy không viết `';'` trong CHECK; dùng `char(59)` như ở `import_batches_delimiter`.

## 5. Trigger bất biến chéo bảng (nên; viết tay sau phần drizzle sinh, giống đề xuất SEC-6/SEC-7)

CHECK không đọc được bảng khác. Các bất biến sau đang được kiểm ở tầng ghi; nếu muốn DB chặn luôn thì thêm trigger `BEFORE INSERT` (và `BEFORE UPDATE OF <cột>`):

| Bảng                       | Bất biến                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `card_schedules`           | `card_account_id` là tài khoản `credit_card`; `payment_account_id` có `include_in_cashflow = 1`                               |
| `card_statements`          | `card_account_id` là `credit_card`                                                                                            |
| `card_payment_allocations` | giao dịch là `transfer` có `to_account_id` = thẻ của kỳ                                                                       |
| `goal_spendings`           | giao dịch là `expense`, chưa xóa mềm                                                                                          |
| `cost_shares`              | `split_id` thuộc `transaction_id`, và giao dịch là `expense`                                                                  |
| `reimbursement_links`      | giao dịch là `income`                                                                                                         |
| `refund_links`             | `refund_transaction_id` là `refund`; `original_transaction_id` là `expense`; `original_split_id` (nếu có) thuộc giao dịch gốc |
| `recurring_occurrences`    | `planned_items` cùng tài khoản/hướng với luật lúc sinh (không bắt buộc, vì lần "modify" được đổi tài khoản)                   |

Ví dụ:

```sql
CREATE TRIGGER refund_links_types BEFORE INSERT ON refund_links
WHEN (SELECT type FROM transactions WHERE id = NEW.refund_transaction_id) IS NOT 'refund'
  OR (SELECT type FROM transactions WHERE id = NEW.original_transaction_id) IS NOT 'expense'
BEGIN SELECT RAISE(ABORT, 'refund_links: wrong transaction types'); END;
```

## 6. Không cần đổi

- `transactions.refund_of_transaction_id`: **không thêm**. Liên kết hoàn tiền dùng bảng `refund_links`, vì cần hoàn từng phần nhiều lần và trỏ tới đúng dòng tách gốc.
- `planned_items`: không thêm cột. Nguồn của kế hoạch (nhập tay / lịch / kỳ sao kê) suy ra từ `recurring_occurrences.planned_item_id` và `card_statements.planned_item_id`, cả hai đều UNIQUE. Khoản mua thẻ dự kiến là `planned_items` trên tài khoản thẻ: engine kỳ sao kê cộng nó vào nghĩa vụ của kỳ chứa ngày mua, còn dự báo thanh khoản bỏ qua nó vì thẻ không thuộc phạm vi D7. Nếu muốn lọc nhanh, có thể thêm cột tùy chọn `planned_items.source` (`manual`/`recurring`/`card_statement`/`purchase`).
- `transactions` UNIQUE(account_id, external_id): đã có, đủ cho D13.5.
