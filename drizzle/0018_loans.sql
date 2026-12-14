CREATE TABLE `loans` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`person_id` text,
	`counterparty_name` text,
	`start_date` text NOT NULL,
	`due_date` text,
	`installment_amount` integer,
	`installment_first_date` text,
	`installment_interval_months` integer,
	`settlement_account_id` text NOT NULL,
	`note` text,
	`idempotency_key` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`settlement_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "loans_counterparty" CHECK(("loans"."person_id" IS NULL) <> ("loans"."counterparty_name" IS NULL)),
	CONSTRAINT "loans_counterparty_name" CHECK(("loans"."counterparty_name" IS NULL OR (typeof("loans"."counterparty_name") = 'text' AND length(trim("loans"."counterparty_name")) > 0 AND length("loans"."counterparty_name") <= 40))),
	CONSTRAINT "loans_start_date" CHECK(("loans"."start_date" IS NULL OR ("loans"."start_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "loans"."start_date" IS date("loans"."start_date")))),
	CONSTRAINT "loans_due_date" CHECK(("loans"."due_date" IS NULL OR ("loans"."due_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "loans"."due_date" IS date("loans"."due_date")))),
	CONSTRAINT "loans_due_after_start" CHECK("loans"."due_date" IS NULL OR "loans"."due_date" >= "loans"."start_date"),
	CONSTRAINT "loans_installment_amount" CHECK(("loans"."installment_amount" IS NULL OR (typeof("loans"."installment_amount") = 'integer' AND "loans"."installment_amount" > 0 AND "loans"."installment_amount" <= 1000000000000))),
	CONSTRAINT "loans_installment_first_date" CHECK(("loans"."installment_first_date" IS NULL OR ("loans"."installment_first_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "loans"."installment_first_date" IS date("loans"."installment_first_date")))),
	CONSTRAINT "loans_installment_interval" CHECK(("loans"."installment_interval_months" IS NULL OR (typeof("loans"."installment_interval_months") = 'integer' AND "loans"."installment_interval_months" BETWEEN 1 AND 12))),
	CONSTRAINT "loans_installment_shape" CHECK(("loans"."installment_amount" IS NULL AND "loans"."installment_first_date" IS NULL AND "loans"."installment_interval_months" IS NULL)
        OR ("loans"."installment_amount" IS NOT NULL AND "loans"."installment_first_date" IS NOT NULL AND "loans"."installment_interval_months" IS NOT NULL
          AND "loans"."installment_first_date" >= "loans"."start_date")),
	CONSTRAINT "loans_one_schedule" CHECK("loans"."due_date" IS NULL OR "loans"."installment_amount" IS NULL),
	CONSTRAINT "loans_note" CHECK(("loans"."note" IS NULL OR (typeof("loans"."note") = 'text' AND length(trim("loans"."note")) > 0 AND length("loans"."note") <= 500))),
	CONSTRAINT "loans_distinct_accounts" CHECK("loans"."settlement_account_id" <> "loans"."account_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loans_account_id_unique` ON `loans` (`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `loans_idempotency_key_unique` ON `loans` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `loans_person_idx` ON `loans` (`person_id`);--> statement-breakpoint
-- D27 (sửa tay): dựng lại `accounts` để thêm loại loan_*; trigger Đợt 2 có tham chiếu `accounts`
-- chặn RENAME (SQLite kiểm lại schema), nên gỡ trước và tạo lại y nguyên sau khi dựng lại.
DROP TRIGGER IF EXISTS `card_schedules_accounts_insert`;--> statement-breakpoint
DROP TRIGGER IF EXISTS `card_schedules_accounts_update`;--> statement-breakpoint
DROP TRIGGER IF EXISTS `card_statements_card_type`;--> statement-breakpoint
DROP TRIGGER IF EXISTS `card_payment_allocations_payment_insert`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`opening_balance` integer DEFAULT 0 NOT NULL,
	`opening_date` text NOT NULL,
	`include_in_cashflow` integer NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`idempotency_key` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "accounts_name" CHECK(length(trim("__new_accounts"."name")) > 0),
	CONSTRAINT "accounts_type" CHECK("__new_accounts"."type" IN ('cash', 'bank', 'ewallet', 'credit_card', 'loan_receivable', 'loan_payable')),
	CONSTRAINT "accounts_opening_balance" CHECK((typeof("__new_accounts"."opening_balance") = 'integer' AND abs("__new_accounts"."opening_balance") <= 1000000000000)),
	CONSTRAINT "accounts_opening_date" CHECK(("__new_accounts"."opening_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_accounts"."opening_date" IS date("__new_accounts"."opening_date")))
);
--> statement-breakpoint
INSERT INTO `__new_accounts`("id", "name", "type", "opening_balance", "opening_date", "include_in_cashflow", "sort_order", "idempotency_key", "archived_at", "created_at", "updated_at") SELECT "id", "name", "type", "opening_balance", "opening_date", "include_in_cashflow", "sort_order", "idempotency_key", "archived_at", "created_at", "updated_at" FROM `accounts`;--> statement-breakpoint
DROP TABLE `accounts`;--> statement-breakpoint
ALTER TABLE `__new_accounts` RENAME TO `accounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_idempotency_key_unique` ON `accounts` (`idempotency_key`);--> statement-breakpoint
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
