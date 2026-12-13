CREATE TABLE `accounts` (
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
	CONSTRAINT "accounts_name" CHECK(length(trim("accounts"."name")) > 0),
	CONSTRAINT "accounts_type" CHECK("accounts"."type" IN ('cash', 'bank', 'ewallet', 'credit_card')),
	CONSTRAINT "accounts_opening_balance" CHECK(abs("accounts"."opening_balance") <= 1000000000000),
	CONSTRAINT "accounts_opening_date" CHECK("accounts"."opening_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
);
--> statement-breakpoint
CREATE TABLE `budget_allocations` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`category_id` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_allocations_amount" CHECK("budget_allocations"."amount" >= 0 AND abs("budget_allocations"."amount") <= 1000000000000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_allocations_period_category` ON `budget_allocations` (`period_id`,`category_id`);--> statement-breakpoint
CREATE TABLE `budget_movements` (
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
	CONSTRAINT "budget_movements_kind" CHECK("budget_movements"."kind" IN ('adjustment', 'transfer', 'advance', 'rollover', 'reversal')),
	CONSTRAINT "budget_movements_amount" CHECK("budget_movements"."amount" > 0 AND abs("budget_movements"."amount") <= 1000000000000),
	CONSTRAINT "budget_movements_reversal_ref" CHECK(("budget_movements"."kind" = 'reversal') = ("budget_movements"."reverses_movement_id" IS NOT NULL)),
	CONSTRAINT "budget_movements_from_category_needs_period" CHECK("budget_movements"."from_category_id" IS NULL OR "budget_movements"."from_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_to_category_needs_period" CHECK("budget_movements"."to_category_id" IS NULL OR "budget_movements"."to_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_has_side" CHECK("budget_movements"."from_period_id" IS NOT NULL OR "budget_movements"."to_period_id" IS NOT NULL OR "budget_movements"."to_goal_id" IS NOT NULL),
	CONSTRAINT "budget_movements_adjustment_shape" CHECK("budget_movements"."kind" <> 'adjustment' OR (("budget_movements"."from_period_id" IS NULL) <> ("budget_movements"."to_period_id" IS NULL) AND "budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_transfer_shape" CHECK("budget_movements"."kind" <> 'transfer' OR ("budget_movements"."from_period_id" IS NOT NULL AND "budget_movements"."to_period_id" IS NOT NULL
        AND "budget_movements"."from_period_id" = "budget_movements"."to_period_id"
        AND "budget_movements"."from_category_id" IS NOT "budget_movements"."to_category_id" AND "budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_advance_shape" CHECK("budget_movements"."kind" <> 'advance' OR ("budget_movements"."from_period_id" IS NOT NULL AND "budget_movements"."to_period_id" IS NOT NULL
        AND "budget_movements"."from_period_id" <> "budget_movements"."to_period_id" AND "budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_rollover_shape" CHECK("budget_movements"."kind" <> 'rollover' OR ("budget_movements"."from_period_id" IS NOT NULL
        AND (("budget_movements"."to_period_id" IS NOT NULL) <> ("budget_movements"."to_goal_id" IS NOT NULL))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_idempotency_key_unique` ON `budget_movements` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_reverses_movement_id_unique` ON `budget_movements` (`reverses_movement_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_category` ON `budget_movements` (`from_period_id`,`from_category_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_unassigned` ON `budget_movements` (`from_period_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NULL;--> statement-breakpoint
CREATE INDEX `budget_movements_from_period_idx` ON `budget_movements` (`from_period_id`);--> statement-breakpoint
CREATE INDEX `budget_movements_to_period_idx` ON `budget_movements` (`to_period_id`);--> statement-breakpoint
CREATE TABLE `budget_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`start` text NOT NULL,
	`end_exclusive` text NOT NULL,
	`mode` text NOT NULL,
	`is_transition` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT "budget_periods_start" CHECK("budget_periods"."start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "budget_periods_end" CHECK("budget_periods"."end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "budget_periods_order" CHECK("budget_periods"."end_exclusive" > "budget_periods"."start"),
	CONSTRAINT "budget_periods_mode" CHECK("budget_periods"."mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "budget_periods_status" CHECK("budget_periods"."status" IN ('open', 'closed')),
	CONSTRAINT "budget_periods_closed_at" CHECK(("budget_periods"."status" = 'closed') = ("budget_periods"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_periods_start_unique` ON `budget_periods` (`start`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`spending_group` text,
	`rollover_policy` text DEFAULT 'carry' NOT NULL,
	`rollover_goal_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`rollover_goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_name" CHECK(length(trim("categories"."name")) > 0),
	CONSTRAINT "categories_kind" CHECK("categories"."kind" IN ('expense', 'income')),
	CONSTRAINT "categories_spending_group" CHECK(("categories"."kind" = 'expense' AND "categories"."spending_group" IS NOT NULL AND "categories"."spending_group" IN ('fixed', 'essential', 'flexible', 'one_off'))
        OR ("categories"."kind" = 'income' AND "categories"."spending_group" IS NULL)),
	CONSTRAINT "categories_rollover_policy" CHECK("categories"."rollover_policy" IN ('carry', 'return_unassigned', 'to_goal')),
	CONSTRAINT "categories_rollover_goal" CHECK(("categories"."rollover_policy" = 'to_goal') = ("categories"."rollover_goal_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target_amount` integer,
	`target_date` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "goals_name" CHECK(length(trim("goals"."name")) > 0),
	CONSTRAINT "goals_target_amount" CHECK("goals"."target_amount" IS NULL OR ("goals"."target_amount" > 0 AND abs("goals"."target_amount") <= 1000000000000)),
	CONSTRAINT "goals_target_date" CHECK("goals"."target_date" IS NULL OR "goals"."target_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
);
--> statement-breakpoint
CREATE TABLE `pay_schedule_history` (
	`id` text PRIMARY KEY NOT NULL,
	`pay_day` integer NOT NULL,
	`budget_mode` text NOT NULL,
	`effective_from` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "pay_schedule_pay_day" CHECK("pay_schedule_history"."pay_day" BETWEEN 1 AND 31),
	CONSTRAINT "pay_schedule_budget_mode" CHECK("pay_schedule_history"."budget_mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "pay_schedule_effective_from" CHECK("pay_schedule_history"."effective_from" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pay_schedule_history_effective_from_unique` ON `pay_schedule_history` (`effective_from`);--> statement-breakpoint
CREATE TABLE `period_review_flags` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`reason` text NOT NULL,
	`message` text NOT NULL,
	`transaction_id` text,
	`movement_id` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	`resolution_note` text,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`movement_id`) REFERENCES `budget_movements`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "period_review_flags_reason" CHECK("period_review_flags"."reason" IN ('transaction_created', 'transaction_updated', 'transaction_deleted', 'movement_created', 'movement_reversed', 'allocation_changed'))
);
--> statement-breakpoint
CREATE INDEX `period_review_flags_period_idx` ON `period_review_flags` (`period_id`,`resolved_at`);--> statement-breakpoint
CREATE TABLE `period_snapshots` (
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
	CONSTRAINT "period_snapshots_adjusted_limit" CHECK("period_snapshots"."adjusted_limit" = "period_snapshots"."base" + "period_snapshots"."adjustments" + "period_snapshots"."transfer_in" - "period_snapshots"."transfer_out"
        + "period_snapshots"."advance_in" - "period_snapshots"."advance_out" + "period_snapshots"."rollover_in" - "period_snapshots"."rollover_out"),
	CONSTRAINT "period_snapshots_remaining" CHECK("period_snapshots"."remaining" = "period_snapshots"."adjusted_limit" - "period_snapshots"."spent")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `period_snapshots_period_category` ON `period_snapshots` (`period_id`,`category_id`) WHERE "period_snapshots"."category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `period_snapshots_period_unassigned` ON `period_snapshots` (`period_id`) WHERE "period_snapshots"."category_id" IS NULL;--> statement-breakpoint
CREATE TABLE `planned_items` (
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
	CONSTRAINT "planned_items_date" CHECK("planned_items"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "planned_items_direction" CHECK("planned_items"."direction" IN ('in', 'out')),
	CONSTRAINT "planned_items_amount" CHECK("planned_items"."amount" > 0 AND abs("planned_items"."amount") <= 1000000000000),
	CONSTRAINT "planned_items_label" CHECK(length(trim("planned_items"."label")) > 0),
	CONSTRAINT "planned_items_status" CHECK("planned_items"."status" IN ('planned', 'matched', 'cancelled')),
	CONSTRAINT "planned_items_matched" CHECK(("planned_items"."status" = 'matched') = ("planned_items"."matched_transaction_id" IS NOT NULL)),
	CONSTRAINT "planned_items_confirmed_income" CHECK("planned_items"."direction" = 'in' OR "planned_items"."confirmed" = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `planned_items_matched_transaction_id_unique` ON `planned_items` (`matched_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `planned_items_idempotency_key_unique` ON `planned_items` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `planned_items_status_date_idx` ON `planned_items` (`status`,`date`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`pay_day` integer DEFAULT 25 NOT NULL,
	`budget_mode` text DEFAULT 'pay_period' NOT NULL,
	`reserve_amount` integer DEFAULT 0 NOT NULL,
	`forecast_extra_days` integer DEFAULT 14 NOT NULL,
	`onboarding_completed` integer DEFAULT false NOT NULL,
	`onboarding_completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "settings_singleton" CHECK("settings"."id" = 1),
	CONSTRAINT "settings_pay_day" CHECK("settings"."pay_day" BETWEEN 1 AND 31),
	CONSTRAINT "settings_budget_mode" CHECK("settings"."budget_mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "settings_reserve_amount" CHECK("settings"."reserve_amount" >= 0 AND "settings"."reserve_amount" <= 1000000000000),
	CONSTRAINT "settings_forecast_extra_days" CHECK("settings"."forecast_extra_days" BETWEEN 0 AND 366)
);
--> statement-breakpoint
CREATE TABLE `transaction_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`category_id` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transaction_splits_amount" CHECK("transaction_splits"."amount" > 0 AND abs("transaction_splits"."amount") <= 1000000000000)
);
--> statement-breakpoint
CREATE INDEX `transaction_splits_transaction_idx` ON `transaction_splits` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `transaction_splits_category_idx` ON `transaction_splits` (`category_id`);--> statement-breakpoint
CREATE TABLE `transactions` (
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
	CONSTRAINT "transactions_type" CHECK("transactions"."type" IN ('income', 'expense', 'transfer', 'refund', 'adjustment')),
	CONSTRAINT "transactions_date" CHECK("transactions"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "transactions_amount_range" CHECK(abs("transactions"."amount") <= 1000000000000),
	CONSTRAINT "transactions_amount_sign" CHECK(("transactions"."type" = 'adjustment' AND "transactions"."amount" <> 0) OR ("transactions"."type" <> 'adjustment' AND "transactions"."amount" > 0)),
	CONSTRAINT "transactions_transfer_target" CHECK(("transactions"."type" = 'transfer') = ("transactions"."to_account_id" IS NOT NULL)),
	CONSTRAINT "transactions_transfer_distinct" CHECK("transactions"."to_account_id" IS NULL OR "transactions"."to_account_id" <> "transactions"."account_id"),
	CONSTRAINT "transactions_fee_is_expense" CHECK("transactions"."fee_of_transaction_id" IS NULL OR "transactions"."type" = 'expense')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_idempotency_key_unique` ON `transactions` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_one_live_fee_per_transfer` ON `transactions` (`fee_of_transaction_id`) WHERE "transactions"."fee_of_transaction_id" IS NOT NULL AND "transactions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_account_date_idx` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_to_account_date_idx` ON `transactions` (`to_account_id`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_account_external_id` ON `transactions` (`account_id`,`external_id`);