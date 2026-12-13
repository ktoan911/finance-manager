CREATE TABLE `ledger_reset_guard` (
	`id` integer PRIMARY KEY NOT NULL,
	CONSTRAINT "ledger_reset_guard_singleton" CHECK("ledger_reset_guard"."id" = 1)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`opening_balance` integer DEFAULT 0 NOT NULL,
	`opening_date` text NOT NULL,
	`include_in_cashflow` integer NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "accounts_name" CHECK(length(trim("__new_accounts"."name")) > 0),
	CONSTRAINT "accounts_type" CHECK("__new_accounts"."type" IN ('cash', 'bank', 'ewallet', 'credit_card')),
	CONSTRAINT "accounts_opening_balance" CHECK((typeof("__new_accounts"."opening_balance") = 'integer' AND abs("__new_accounts"."opening_balance") <= 1000000000000)),
	CONSTRAINT "accounts_opening_date" CHECK(("__new_accounts"."opening_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_accounts"."opening_date" IS date("__new_accounts"."opening_date")))
);
--> statement-breakpoint
INSERT INTO `__new_accounts`("id", "name", "type", "opening_balance", "opening_date", "include_in_cashflow", "sort_order", "archived_at", "created_at", "updated_at") SELECT "id", "name", "type", "opening_balance", "opening_date", "include_in_cashflow", "sort_order", "archived_at", "created_at", "updated_at" FROM `accounts`;--> statement-breakpoint
DROP TABLE `accounts`;--> statement-breakpoint
ALTER TABLE `__new_accounts` RENAME TO `accounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_budget_allocations` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`category_id` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_allocations_amount" CHECK("__new_budget_allocations"."amount" >= 0 AND (typeof("__new_budget_allocations"."amount") = 'integer' AND abs("__new_budget_allocations"."amount") <= 1000000000000))
);
--> statement-breakpoint
INSERT INTO `__new_budget_allocations`("id", "period_id", "category_id", "amount", "created_at", "updated_at") SELECT "id", "period_id", "category_id", "amount", "created_at", "updated_at" FROM `budget_allocations`;--> statement-breakpoint
DROP TABLE `budget_allocations`;--> statement-breakpoint
ALTER TABLE `__new_budget_allocations` RENAME TO `budget_allocations`;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_allocations_period_category` ON `budget_allocations` (`period_id`,`category_id`);--> statement-breakpoint
CREATE TABLE `__new_budget_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`from_period_id` text,
	`from_category_id` text,
	`to_period_id` text,
	`to_category_id` text,
	`to_goal_id` text,
	`amount` integer NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`idempotency_key` text NOT NULL,
	`reverses_movement_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`from_period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`from_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`reverses_movement_id`) REFERENCES `budget_movements`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_movements_kind" CHECK("__new_budget_movements"."kind" IN ('adjustment', 'transfer', 'advance', 'rollover', 'reversal')),
	CONSTRAINT "budget_movements_amount" CHECK("__new_budget_movements"."amount" > 0 AND (typeof("__new_budget_movements"."amount") = 'integer' AND abs("__new_budget_movements"."amount") <= 1000000000000)),
	CONSTRAINT "budget_movements_reversal_ref" CHECK(("__new_budget_movements"."kind" = 'reversal') = ("__new_budget_movements"."reverses_movement_id" IS NOT NULL)),
	CONSTRAINT "budget_movements_from_category_needs_period" CHECK("__new_budget_movements"."from_category_id" IS NULL OR "__new_budget_movements"."from_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_to_category_needs_period" CHECK("__new_budget_movements"."to_category_id" IS NULL OR "__new_budget_movements"."to_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_has_side" CHECK("__new_budget_movements"."from_period_id" IS NOT NULL OR "__new_budget_movements"."to_period_id" IS NOT NULL OR "__new_budget_movements"."to_goal_id" IS NOT NULL),
	CONSTRAINT "budget_movements_adjustment_shape" CHECK("__new_budget_movements"."kind" <> 'adjustment' OR (("__new_budget_movements"."from_period_id" IS NULL) <> ("__new_budget_movements"."to_period_id" IS NULL) AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_transfer_shape" CHECK("__new_budget_movements"."kind" <> 'transfer' OR ("__new_budget_movements"."from_period_id" IS NOT NULL AND "__new_budget_movements"."to_period_id" IS NOT NULL
        AND "__new_budget_movements"."from_period_id" = "__new_budget_movements"."to_period_id"
        AND "__new_budget_movements"."from_category_id" IS NOT "__new_budget_movements"."to_category_id" AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_advance_shape" CHECK("__new_budget_movements"."kind" <> 'advance' OR ("__new_budget_movements"."from_period_id" IS NOT NULL AND "__new_budget_movements"."to_period_id" IS NOT NULL
        AND "__new_budget_movements"."from_period_id" <> "__new_budget_movements"."to_period_id" AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_rollover_shape" CHECK("__new_budget_movements"."kind" <> 'rollover' OR ("__new_budget_movements"."from_period_id" IS NOT NULL
        AND (("__new_budget_movements"."to_period_id" IS NOT NULL) <> ("__new_budget_movements"."to_goal_id" IS NOT NULL))))
);
--> statement-breakpoint
INSERT INTO `__new_budget_movements`("id", "kind", "from_period_id", "from_category_id", "to_period_id", "to_category_id", "to_goal_id", "amount", "reason", "idempotency_key", "reverses_movement_id", "created_at") SELECT "id", "kind", "from_period_id", "from_category_id", "to_period_id", "to_category_id", "to_goal_id", "amount", "reason", "idempotency_key", "reverses_movement_id", "created_at" FROM `budget_movements`;--> statement-breakpoint
DROP TABLE `budget_movements`;--> statement-breakpoint
ALTER TABLE `__new_budget_movements` RENAME TO `budget_movements`;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_idempotency_key_unique` ON `budget_movements` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_reverses_movement_id_unique` ON `budget_movements` (`reverses_movement_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_category` ON `budget_movements` (`from_period_id`,`from_category_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_unassigned` ON `budget_movements` (`from_period_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NULL;--> statement-breakpoint
CREATE INDEX `budget_movements_from_period_idx` ON `budget_movements` (`from_period_id`);--> statement-breakpoint
CREATE INDEX `budget_movements_to_period_idx` ON `budget_movements` (`to_period_id`);--> statement-breakpoint
CREATE TABLE `__new_budget_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`start` text NOT NULL,
	`end_exclusive` text NOT NULL,
	`mode` text NOT NULL,
	`is_transition` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT "budget_periods_start" CHECK(("__new_budget_periods"."start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_budget_periods"."start" IS date("__new_budget_periods"."start"))),
	CONSTRAINT "budget_periods_end" CHECK(("__new_budget_periods"."end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_budget_periods"."end_exclusive" IS date("__new_budget_periods"."end_exclusive"))),
	CONSTRAINT "budget_periods_order" CHECK("__new_budget_periods"."end_exclusive" > "__new_budget_periods"."start"),
	CONSTRAINT "budget_periods_mode" CHECK("__new_budget_periods"."mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "budget_periods_status" CHECK("__new_budget_periods"."status" IN ('open', 'closed')),
	CONSTRAINT "budget_periods_closed_at" CHECK(("__new_budget_periods"."status" = 'closed') = ("__new_budget_periods"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_budget_periods`("id", "start", "end_exclusive", "mode", "is_transition", "status", "closed_at", "created_at") SELECT "id", "start", "end_exclusive", "mode", "is_transition", "status", "closed_at", "created_at" FROM `budget_periods`;--> statement-breakpoint
DROP TABLE `budget_periods`;--> statement-breakpoint
ALTER TABLE `__new_budget_periods` RENAME TO `budget_periods`;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_periods_start_unique` ON `budget_periods` (`start`);--> statement-breakpoint
CREATE TABLE `__new_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`spending_group` text,
	`rollover_policy` text DEFAULT 'carry' NOT NULL,
	`rollover_goal_id` text,
	`default_limit` integer,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`rollover_goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_name" CHECK(length(trim("__new_categories"."name")) > 0),
	CONSTRAINT "categories_kind" CHECK("__new_categories"."kind" IN ('expense', 'income')),
	CONSTRAINT "categories_spending_group" CHECK(("__new_categories"."kind" = 'expense' AND "__new_categories"."spending_group" IS NOT NULL AND "__new_categories"."spending_group" IN ('fixed', 'essential', 'flexible', 'one_off'))
        OR ("__new_categories"."kind" = 'income' AND "__new_categories"."spending_group" IS NULL)),
	CONSTRAINT "categories_rollover_policy" CHECK("__new_categories"."rollover_policy" IN ('carry', 'return_unassigned', 'to_goal')),
	CONSTRAINT "categories_default_limit" CHECK("__new_categories"."default_limit" IS NULL OR ("__new_categories"."default_limit" >= 0 AND (typeof("__new_categories"."default_limit") = 'integer' AND abs("__new_categories"."default_limit") <= 1000000000000) AND "__new_categories"."kind" = 'expense')),
	CONSTRAINT "categories_rollover_goal" CHECK(("__new_categories"."rollover_policy" = 'to_goal') = ("__new_categories"."rollover_goal_id" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_categories`("id", "name", "kind", "spending_group", "rollover_policy", "rollover_goal_id", "default_limit", "sort_order", "archived_at", "created_at", "updated_at") SELECT "id", "name", "kind", "spending_group", "rollover_policy", "rollover_goal_id", "default_limit", "sort_order", "archived_at", "created_at", "updated_at" FROM `categories`;--> statement-breakpoint
DROP TABLE `categories`;--> statement-breakpoint
ALTER TABLE `__new_categories` RENAME TO `categories`;--> statement-breakpoint
CREATE TABLE `__new_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target_amount` integer,
	`target_date` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "goals_name" CHECK(length(trim("__new_goals"."name")) > 0),
	CONSTRAINT "goals_target_amount" CHECK("__new_goals"."target_amount" IS NULL OR ("__new_goals"."target_amount" > 0 AND (typeof("__new_goals"."target_amount") = 'integer' AND abs("__new_goals"."target_amount") <= 1000000000000))),
	CONSTRAINT "goals_target_date" CHECK("__new_goals"."target_date" IS NULL OR ("__new_goals"."target_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_goals"."target_date" IS date("__new_goals"."target_date")))
);
--> statement-breakpoint
INSERT INTO `__new_goals`("id", "name", "target_amount", "target_date", "sort_order", "archived_at", "created_at", "updated_at") SELECT "id", "name", "target_amount", "target_date", "sort_order", "archived_at", "created_at", "updated_at" FROM `goals`;--> statement-breakpoint
DROP TABLE `goals`;--> statement-breakpoint
ALTER TABLE `__new_goals` RENAME TO `goals`;--> statement-breakpoint
CREATE TABLE `__new_pay_schedule_history` (
	`id` text PRIMARY KEY NOT NULL,
	`pay_day` integer NOT NULL,
	`budget_mode` text NOT NULL,
	`effective_from` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "pay_schedule_pay_day" CHECK(typeof("__new_pay_schedule_history"."pay_day") = 'integer' AND "__new_pay_schedule_history"."pay_day" BETWEEN 1 AND 31),
	CONSTRAINT "pay_schedule_budget_mode" CHECK("__new_pay_schedule_history"."budget_mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "pay_schedule_effective_from" CHECK(("__new_pay_schedule_history"."effective_from" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_pay_schedule_history"."effective_from" IS date("__new_pay_schedule_history"."effective_from")))
);
--> statement-breakpoint
INSERT INTO `__new_pay_schedule_history`("id", "pay_day", "budget_mode", "effective_from", "created_at") SELECT "id", "pay_day", "budget_mode", "effective_from", "created_at" FROM `pay_schedule_history`;--> statement-breakpoint
DROP TABLE `pay_schedule_history`;--> statement-breakpoint
ALTER TABLE `__new_pay_schedule_history` RENAME TO `pay_schedule_history`;--> statement-breakpoint
CREATE UNIQUE INDEX `pay_schedule_history_effective_from_unique` ON `pay_schedule_history` (`effective_from`);--> statement-breakpoint
CREATE TABLE `__new_planned_items` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`direction` text NOT NULL,
	`amount` integer NOT NULL,
	`account_id` text NOT NULL,
	`category_id` text,
	`label` text NOT NULL,
	`note` text,
	`confirmed` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`matched_transaction_id` text,
	`idempotency_key` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`matched_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "planned_items_date" CHECK(("__new_planned_items"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_planned_items"."date" IS date("__new_planned_items"."date"))),
	CONSTRAINT "planned_items_direction" CHECK("__new_planned_items"."direction" IN ('in', 'out')),
	CONSTRAINT "planned_items_amount" CHECK("__new_planned_items"."amount" > 0 AND (typeof("__new_planned_items"."amount") = 'integer' AND abs("__new_planned_items"."amount") <= 1000000000000)),
	CONSTRAINT "planned_items_label" CHECK(length(trim("__new_planned_items"."label")) > 0),
	CONSTRAINT "planned_items_status" CHECK("__new_planned_items"."status" IN ('planned', 'matched', 'cancelled')),
	CONSTRAINT "planned_items_matched" CHECK(("__new_planned_items"."status" = 'matched') = ("__new_planned_items"."matched_transaction_id" IS NOT NULL)),
	CONSTRAINT "planned_items_confirmed_income" CHECK("__new_planned_items"."direction" = 'in' OR "__new_planned_items"."confirmed" = 0)
);
--> statement-breakpoint
INSERT INTO `__new_planned_items`("id", "date", "direction", "amount", "account_id", "category_id", "label", "note", "confirmed", "status", "matched_transaction_id", "idempotency_key", "created_at", "updated_at") SELECT "id", "date", "direction", "amount", "account_id", "category_id", "label", "note", "confirmed", "status", "matched_transaction_id", "idempotency_key", "created_at", "updated_at" FROM `planned_items`;--> statement-breakpoint
DROP TABLE `planned_items`;--> statement-breakpoint
ALTER TABLE `__new_planned_items` RENAME TO `planned_items`;--> statement-breakpoint
CREATE UNIQUE INDEX `planned_items_matched_transaction_id_unique` ON `planned_items` (`matched_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `planned_items_idempotency_key_unique` ON `planned_items` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `planned_items_status_date_idx` ON `planned_items` (`status`,`date`);--> statement-breakpoint
CREATE TABLE `__new_settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`pay_day` integer DEFAULT 25 NOT NULL,
	`budget_mode` text DEFAULT 'pay_period' NOT NULL,
	`reserve_amount` integer DEFAULT 0 NOT NULL,
	`forecast_extra_days` integer DEFAULT 14 NOT NULL,
	`onboarding_completed` integer DEFAULT false NOT NULL,
	`onboarding_completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "settings_singleton" CHECK("__new_settings"."id" = 1),
	CONSTRAINT "settings_pay_day" CHECK(typeof("__new_settings"."pay_day") = 'integer' AND "__new_settings"."pay_day" BETWEEN 1 AND 31),
	CONSTRAINT "settings_budget_mode" CHECK("__new_settings"."budget_mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "settings_reserve_amount" CHECK("__new_settings"."reserve_amount" >= 0 AND (typeof("__new_settings"."reserve_amount") = 'integer' AND abs("__new_settings"."reserve_amount") <= 1000000000000)),
	CONSTRAINT "settings_forecast_extra_days" CHECK(typeof("__new_settings"."forecast_extra_days") = 'integer' AND "__new_settings"."forecast_extra_days" BETWEEN 0 AND 366)
);
--> statement-breakpoint
INSERT INTO `__new_settings`("id", "pay_day", "budget_mode", "reserve_amount", "forecast_extra_days", "onboarding_completed", "onboarding_completed_at", "created_at", "updated_at") SELECT "id", "pay_day", "budget_mode", "reserve_amount", "forecast_extra_days", "onboarding_completed", "onboarding_completed_at", "created_at", "updated_at" FROM `settings`;--> statement-breakpoint
DROP TABLE `settings`;--> statement-breakpoint
ALTER TABLE `__new_settings` RENAME TO `settings`;--> statement-breakpoint
CREATE TABLE `__new_transaction_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`category_id` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transaction_splits_amount" CHECK("__new_transaction_splits"."amount" > 0 AND (typeof("__new_transaction_splits"."amount") = 'integer' AND abs("__new_transaction_splits"."amount") <= 1000000000000))
);
--> statement-breakpoint
INSERT INTO `__new_transaction_splits`("id", "transaction_id", "category_id", "amount", "note", "sort_order") SELECT "id", "transaction_id", "category_id", "amount", "note", "sort_order" FROM `transaction_splits`;--> statement-breakpoint
DROP TABLE `transaction_splits`;--> statement-breakpoint
ALTER TABLE `__new_transaction_splits` RENAME TO `transaction_splits`;--> statement-breakpoint
CREATE INDEX `transaction_splits_transaction_idx` ON `transaction_splits` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `transaction_splits_category_idx` ON `transaction_splits` (`category_id`);--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`account_id` text NOT NULL,
	`to_account_id` text,
	`merchant` text,
	`note` text,
	`external_id` text,
	`idempotency_key` text,
	`fee_of_transaction_id` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`fee_of_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transactions_type" CHECK("__new_transactions"."type" IN ('income', 'expense', 'transfer', 'refund', 'adjustment')),
	CONSTRAINT "transactions_date" CHECK(("__new_transactions"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_transactions"."date" IS date("__new_transactions"."date"))),
	CONSTRAINT "transactions_amount_range" CHECK((typeof("__new_transactions"."amount") = 'integer' AND abs("__new_transactions"."amount") <= 1000000000000)),
	CONSTRAINT "transactions_amount_sign" CHECK(("__new_transactions"."type" = 'adjustment' AND "__new_transactions"."amount" <> 0) OR ("__new_transactions"."type" <> 'adjustment' AND "__new_transactions"."amount" > 0)),
	CONSTRAINT "transactions_transfer_target" CHECK(("__new_transactions"."type" = 'transfer') = ("__new_transactions"."to_account_id" IS NOT NULL)),
	CONSTRAINT "transactions_transfer_distinct" CHECK("__new_transactions"."to_account_id" IS NULL OR "__new_transactions"."to_account_id" <> "__new_transactions"."account_id"),
	CONSTRAINT "transactions_fee_is_expense" CHECK("__new_transactions"."fee_of_transaction_id" IS NULL OR "__new_transactions"."type" = 'expense')
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "type", "date", "amount", "account_id", "to_account_id", "merchant", "note", "external_id", "idempotency_key", "fee_of_transaction_id", "deleted_at", "created_at", "updated_at") SELECT "id", "type", "date", "amount", "account_id", "to_account_id", "merchant", "note", "external_id", "idempotency_key", "fee_of_transaction_id", "deleted_at", "created_at", "updated_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_idempotency_key_unique` ON `transactions` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_one_live_fee_per_transfer` ON `transactions` (`fee_of_transaction_id`) WHERE "transactions"."fee_of_transaction_id" IS NOT NULL AND "transactions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_account_date_idx` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_to_account_date_idx` ON `transactions` (`to_account_id`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_account_external_id` ON `transactions` (`account_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `__new_period_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`category_id` text,
	`base` integer NOT NULL,
	`adjustments` integer NOT NULL,
	`transfer_in` integer NOT NULL,
	`transfer_out` integer NOT NULL,
	`advance_in` integer NOT NULL,
	`advance_out` integer NOT NULL,
	`rollover_in` integer NOT NULL,
	`rollover_out` integer NOT NULL,
	`adjusted_limit` integer NOT NULL,
	`spent` integer NOT NULL,
	`remaining` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "period_snapshots_adjusted_limit" CHECK("__new_period_snapshots"."adjusted_limit" = "__new_period_snapshots"."base" + "__new_period_snapshots"."adjustments" + "__new_period_snapshots"."transfer_in" - "__new_period_snapshots"."transfer_out"
        + "__new_period_snapshots"."advance_in" - "__new_period_snapshots"."advance_out" + "__new_period_snapshots"."rollover_in" - "__new_period_snapshots"."rollover_out"),
	CONSTRAINT "period_snapshots_remaining" CHECK("__new_period_snapshots"."remaining" = "__new_period_snapshots"."adjusted_limit" - "__new_period_snapshots"."spent"),
	CONSTRAINT "period_snapshots_integers" CHECK((typeof("__new_period_snapshots"."base") = 'integer' AND abs("__new_period_snapshots"."base") <= 1000000000000) AND (typeof("__new_period_snapshots"."adjustments") = 'integer' AND abs("__new_period_snapshots"."adjustments") <= 1000000000000) AND (typeof("__new_period_snapshots"."transfer_in") = 'integer' AND abs("__new_period_snapshots"."transfer_in") <= 1000000000000)
        AND (typeof("__new_period_snapshots"."transfer_out") = 'integer' AND abs("__new_period_snapshots"."transfer_out") <= 1000000000000) AND (typeof("__new_period_snapshots"."advance_in") = 'integer' AND abs("__new_period_snapshots"."advance_in") <= 1000000000000) AND (typeof("__new_period_snapshots"."advance_out") = 'integer' AND abs("__new_period_snapshots"."advance_out") <= 1000000000000)
        AND (typeof("__new_period_snapshots"."rollover_in") = 'integer' AND abs("__new_period_snapshots"."rollover_in") <= 1000000000000) AND (typeof("__new_period_snapshots"."rollover_out") = 'integer' AND abs("__new_period_snapshots"."rollover_out") <= 1000000000000)
        AND (typeof("__new_period_snapshots"."adjusted_limit") = 'integer' AND abs("__new_period_snapshots"."adjusted_limit") <= 1000000000000) AND (typeof("__new_period_snapshots"."spent") = 'integer' AND abs("__new_period_snapshots"."spent") <= 1000000000000) AND (typeof("__new_period_snapshots"."remaining") = 'integer' AND abs("__new_period_snapshots"."remaining") <= 1000000000000))
);
--> statement-breakpoint
INSERT INTO `__new_period_snapshots`("id", "period_id", "category_id", "base", "adjustments", "transfer_in", "transfer_out", "advance_in", "advance_out", "rollover_in", "rollover_out", "adjusted_limit", "spent", "remaining", "created_at") SELECT "id", "period_id", "category_id", "base", "adjustments", "transfer_in", "transfer_out", "advance_in", "advance_out", "rollover_in", "rollover_out", "adjusted_limit", "spent", "remaining", "created_at" FROM `period_snapshots`;--> statement-breakpoint
DROP TABLE `period_snapshots`;--> statement-breakpoint
ALTER TABLE `__new_period_snapshots` RENAME TO `period_snapshots`;--> statement-breakpoint
CREATE UNIQUE INDEX `period_snapshots_period_category` ON `period_snapshots` (`period_id`,`category_id`) WHERE "period_snapshots"."category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `period_snapshots_period_unassigned` ON `period_snapshots` (`period_id`) WHERE "period_snapshots"."category_id" IS NULL;