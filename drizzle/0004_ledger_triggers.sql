-- Custom SQL migration (drizzle-kit generate --custom). KHÔNG sinh lại được từ schema.ts:
-- khi gộp/sinh lại migration, phải giữ nguyên file này (chạy sau mọi CREATE TABLE).
-- "Σ dòng tách = amount" vẫn kiểm ở tầng ghi trong cùng transaction DB (D5): SQLite không có
-- trigger/CHECK hoãn tới lúc COMMIT, còn dòng tách được chèn từng dòng sau giao dịch cha.
--
-- SEC-6: sổ cái budget_movements và snapshot đã chốt là CHỈ THÊM (D6). Trạng thái "đã đảo"
-- suy ra từ bản ghi reversal, không cập nhật bản gốc. DELETE chỉ được phép khi bảng
-- ledger_reset_guard có dòng (hàm reset dữ liệu dev, cùng một transaction).
CREATE TRIGGER `budget_movements_no_update` BEFORE UPDATE ON `budget_movements`
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `budget_movements_no_delete` BEFORE DELETE ON `budget_movements`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `period_snapshots_no_update` BEFORE UPDATE ON `period_snapshots`
BEGIN SELECT RAISE(ABORT, 'period_snapshots is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `period_snapshots_no_delete` BEFORE DELETE ON `period_snapshots`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
BEGIN SELECT RAISE(ABORT, 'period_snapshots is append-only'); END;
--> statement-breakpoint
-- SEC-7: bất biến D5 rẻ nhất đưa xuống DB.
-- (1) Dòng tách chỉ thuộc income/expense/refund; danh mục cùng loại (thu ↔ income; chi/hoàn ↔ expense).
CREATE TRIGGER `transaction_splits_parent_type_insert` BEFORE INSERT ON `transaction_splits`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) NOT IN ('income', 'expense', 'refund')
BEGIN SELECT RAISE(ABORT, 'splits are only allowed on income/expense/refund transactions'); END;
--> statement-breakpoint
CREATE TRIGGER `transaction_splits_parent_type_update` BEFORE UPDATE OF `transaction_id` ON `transaction_splits`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) NOT IN ('income', 'expense', 'refund')
BEGIN SELECT RAISE(ABORT, 'splits are only allowed on income/expense/refund transactions'); END;
--> statement-breakpoint
CREATE TRIGGER `transaction_splits_category_kind_insert` BEFORE INSERT ON `transaction_splits`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`category_id`)
  IS NOT (CASE (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) WHEN 'income' THEN 'income' ELSE 'expense' END)
BEGIN SELECT RAISE(ABORT, 'split category kind does not match transaction type'); END;
--> statement-breakpoint
CREATE TRIGGER `transaction_splits_category_kind_update` BEFORE UPDATE OF `category_id`, `transaction_id` ON `transaction_splits`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`category_id`)
  IS NOT (CASE (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) WHEN 'income' THEN 'income' ELSE 'expense' END)
BEGIN SELECT RAISE(ABORT, 'split category kind does not match transaction type'); END;
--> statement-breakpoint
-- Đổi loại giao dịch sang transfer/adjustment khi còn dòng tách bị chặn (tầng ghi xóa dòng tách trước).
CREATE TRIGGER `transactions_type_vs_splits` BEFORE UPDATE OF `type` ON `transactions`
WHEN NEW.`type` NOT IN ('income', 'expense', 'refund')
  AND EXISTS (SELECT 1 FROM `transaction_splits` WHERE `transaction_id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'transfer/adjustment transactions cannot have splits'); END;
--> statement-breakpoint
-- (2) Phí chuyển chỉ trỏ tới giao dịch transfer; giao dịch chuyển còn phí thì không đổi loại được.
CREATE TRIGGER `transactions_fee_parent_insert` BEFORE INSERT ON `transactions`
WHEN NEW.`fee_of_transaction_id` IS NOT NULL
  AND (SELECT `type` FROM `transactions` WHERE `id` = NEW.`fee_of_transaction_id`) IS NOT 'transfer'
BEGIN SELECT RAISE(ABORT, 'a transfer fee must reference a transfer transaction'); END;
--> statement-breakpoint
CREATE TRIGGER `transactions_fee_parent_update` BEFORE UPDATE OF `fee_of_transaction_id` ON `transactions`
WHEN NEW.`fee_of_transaction_id` IS NOT NULL
  AND (SELECT `type` FROM `transactions` WHERE `id` = NEW.`fee_of_transaction_id`) IS NOT 'transfer'
BEGIN SELECT RAISE(ABORT, 'a transfer fee must reference a transfer transaction'); END;
--> statement-breakpoint
CREATE TRIGGER `transactions_transfer_with_fee_keeps_type` BEFORE UPDATE OF `type` ON `transactions`
WHEN OLD.`type` = 'transfer' AND NEW.`type` <> 'transfer'
  AND EXISTS (SELECT 1 FROM `transactions` WHERE `fee_of_transaction_id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'a transfer with a fee cannot change type'); END;
--> statement-breakpoint
-- (3) Ngân sách chỉ dành cho danh mục chi (D6).
CREATE TRIGGER `budget_allocations_expense_only_insert` BEFORE INSERT ON `budget_allocations`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`category_id`) = 'income'
BEGIN SELECT RAISE(ABORT, 'budget allocations are only for expense categories'); END;
--> statement-breakpoint
CREATE TRIGGER `budget_allocations_expense_only_update` BEFORE UPDATE OF `category_id` ON `budget_allocations`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`category_id`) = 'income'
BEGIN SELECT RAISE(ABORT, 'budget allocations are only for expense categories'); END;
--> statement-breakpoint
CREATE TRIGGER `budget_movements_expense_categories` BEFORE INSERT ON `budget_movements`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`from_category_id`) = 'income'
  OR (SELECT `kind` FROM `categories` WHERE `id` = NEW.`to_category_id`) = 'income'
BEGIN SELECT RAISE(ABORT, 'budget movements are only for expense categories'); END;
--> statement-breakpoint
-- (4) Ứng chỉ từ một kỳ SAU kỳ hưởng; reversal chép đúng số tiền bản gốc và không đảo một reversal.
CREATE TRIGGER `budget_movements_advance_order` BEFORE INSERT ON `budget_movements`
WHEN NEW.`kind` = 'advance'
  AND (SELECT `start` FROM `budget_periods` WHERE `id` = NEW.`from_period_id`)
      <= (SELECT `start` FROM `budget_periods` WHERE `id` = NEW.`to_period_id`)
BEGIN SELECT RAISE(ABORT, 'an advance must come from a later period'); END;
--> statement-breakpoint
CREATE TRIGGER `budget_movements_reversal_matches` BEFORE INSERT ON `budget_movements`
WHEN NEW.`kind` = 'reversal' AND (
  (SELECT `kind` FROM `budget_movements` WHERE `id` = NEW.`reverses_movement_id`) = 'reversal'
  OR (SELECT `amount` FROM `budget_movements` WHERE `id` = NEW.`reverses_movement_id`) IS NOT NEW.`amount`
)
BEGIN SELECT RAISE(ABORT, 'a reversal must copy the original amount and cannot reverse a reversal'); END;
