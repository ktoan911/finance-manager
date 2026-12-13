-- Custom SQL migration (drizzle-kit generate --custom). KHÔNG sinh lại được từ schema.ts.
-- Phần A: 0006 tái tạo `budget_movements` và `transaction_splits` (DROP TABLE xóa luôn trigger
-- của bảng) → tạo lại NGUYÊN VĂN các trigger của 0004 trên hai bảng này (SEC-6 chỉ-thêm, SEC-7).
-- Phần B: bất biến chéo bảng của Đợt 2/3 (docs/wave23-schema-changes.md §5).
-- Nếu sau này một migration tái tạo lại các bảng trên, phải chép lại trigger tương ứng; test
-- tests/integration/migration-triggers.test.ts liệt kê trigger bắt buộc.
-- Phần A (chép từ 0004)
CREATE TRIGGER `budget_movements_no_update` BEFORE UPDATE ON `budget_movements`
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `budget_movements_no_delete` BEFORE DELETE ON `budget_movements`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
--> statement-breakpoint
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
CREATE TRIGGER `budget_movements_expense_categories` BEFORE INSERT ON `budget_movements`
WHEN (SELECT `kind` FROM `categories` WHERE `id` = NEW.`from_category_id`) = 'income'
  OR (SELECT `kind` FROM `categories` WHERE `id` = NEW.`to_category_id`) = 'income'
BEGIN SELECT RAISE(ABORT, 'budget movements are only for expense categories'); END;
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TRIGGER `transactions_type_vs_splits` BEFORE UPDATE OF `type` ON `transactions`
WHEN NEW.`type` NOT IN ('income', 'expense', 'refund')
  AND EXISTS (SELECT 1 FROM `transaction_splits` WHERE `transaction_id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'transfer/adjustment transactions cannot have splits'); END;
--> statement-breakpoint
-- Phần B
CREATE TRIGGER `card_schedules_accounts_insert` BEFORE INSERT ON `card_schedules`
WHEN (SELECT `type` FROM `accounts` WHERE `id` = NEW.`card_account_id`) IS NOT 'credit_card'
  OR (SELECT `include_in_cashflow` FROM `accounts` WHERE `id` = NEW.`payment_account_id`) IS NOT 1
BEGIN SELECT RAISE(ABORT, 'card schedule needs a credit card and a liquid payment account'); END;
--> statement-breakpoint
CREATE TRIGGER `card_schedules_accounts_update` BEFORE UPDATE OF `card_account_id`, `payment_account_id` ON `card_schedules`
WHEN (SELECT `type` FROM `accounts` WHERE `id` = NEW.`card_account_id`) IS NOT 'credit_card'
  OR (SELECT `include_in_cashflow` FROM `accounts` WHERE `id` = NEW.`payment_account_id`) IS NOT 1
BEGIN SELECT RAISE(ABORT, 'card schedule needs a credit card and a liquid payment account'); END;
--> statement-breakpoint
CREATE TRIGGER `card_statements_card_type` BEFORE INSERT ON `card_statements`
WHEN (SELECT `type` FROM `accounts` WHERE `id` = NEW.`card_account_id`) IS NOT 'credit_card'
BEGIN SELECT RAISE(ABORT, 'card statements are only for credit card accounts'); END;
--> statement-breakpoint
CREATE TRIGGER `card_payment_allocations_payment_insert` BEFORE INSERT ON `card_payment_allocations`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`payment_transaction_id`) IS NOT 'transfer'
  OR (NEW.`statement_id` IS NOT NULL AND (SELECT `to_account_id` FROM `transactions` WHERE `id` = NEW.`payment_transaction_id`)
      IS NOT (SELECT `card_account_id` FROM `card_statements` WHERE `id` = NEW.`statement_id`))
  OR (NEW.`statement_id` IS NULL AND (SELECT a.`type` FROM `transactions` t JOIN `accounts` a ON a.`id` = t.`to_account_id`
      WHERE t.`id` = NEW.`payment_transaction_id`) IS NOT 'credit_card')
BEGIN SELECT RAISE(ABORT, 'a card payment allocation needs a transfer into that card'); END;
--> statement-breakpoint
CREATE TRIGGER `goal_spendings_expense_insert` BEFORE INSERT ON `goal_spendings`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) IS NOT 'expense'
BEGIN SELECT RAISE(ABORT, 'goal spendings must reference an expense'); END;
--> statement-breakpoint
CREATE TRIGGER `cost_shares_split_insert` BEFORE INSERT ON `cost_shares`
WHEN (SELECT `transaction_id` FROM `transaction_splits` WHERE `id` = NEW.`split_id`) IS NOT NEW.`transaction_id`
  OR (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) IS NOT 'expense'
BEGIN SELECT RAISE(ABORT, 'a cost share must split a line of its expense transaction'); END;
--> statement-breakpoint
CREATE TRIGGER `cost_shares_split_update` BEFORE UPDATE OF `split_id`, `transaction_id` ON `cost_shares`
WHEN (SELECT `transaction_id` FROM `transaction_splits` WHERE `id` = NEW.`split_id`) IS NOT NEW.`transaction_id`
  OR (SELECT `type` FROM `transactions` WHERE `id` = NEW.`transaction_id`) IS NOT 'expense'
BEGIN SELECT RAISE(ABORT, 'a cost share must split a line of its expense transaction'); END;
--> statement-breakpoint
CREATE TRIGGER `reimbursement_links_income_insert` BEFORE INSERT ON `reimbursement_links`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`income_transaction_id`) IS NOT 'income'
BEGIN SELECT RAISE(ABORT, 'reimbursements must reference an income transaction'); END;
--> statement-breakpoint
CREATE TRIGGER `refund_links_types_insert` BEFORE INSERT ON `refund_links`
WHEN (SELECT `type` FROM `transactions` WHERE `id` = NEW.`refund_transaction_id`) IS NOT 'refund'
  OR (SELECT `type` FROM `transactions` WHERE `id` = NEW.`original_transaction_id`) IS NOT 'expense'
  OR (NEW.`original_split_id` IS NOT NULL
      AND (SELECT `transaction_id` FROM `transaction_splits` WHERE `id` = NEW.`original_split_id`) IS NOT NEW.`original_transaction_id`)
BEGIN SELECT RAISE(ABORT, 'refund links need a refund, its original expense and a line of that expense'); END;
