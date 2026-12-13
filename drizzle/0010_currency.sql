CREATE TABLE `currency_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`mode` text NOT NULL,
	`from_currency` text NOT NULL,
	`to_currency` text NOT NULL,
	`rate_num` integer,
	`rate_den` integer,
	`affected` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "currency_changes_mode" CHECK("currency_changes"."mode" IN ('relabel', 'convert')),
	CONSTRAINT "currency_changes_from" CHECK("currency_changes"."from_currency" IN ('JPY', 'VND')),
	CONSTRAINT "currency_changes_to" CHECK("currency_changes"."to_currency" IN ('JPY', 'VND')),
	CONSTRAINT "currency_changes_rate" CHECK(("currency_changes"."mode" = 'relabel' AND "currency_changes"."rate_num" IS NULL AND "currency_changes"."rate_den" IS NULL)
        OR ("currency_changes"."mode" = 'convert' AND typeof("currency_changes"."rate_num") = 'integer' AND typeof("currency_changes"."rate_den") = 'integer'
          AND "currency_changes"."rate_num" > 0 AND "currency_changes"."rate_den" > 0)),
	CONSTRAINT "currency_changes_affected" CHECK(json_valid("currency_changes"."affected") AND json_type("currency_changes"."affected") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `currency_changes_idempotency_key_unique` ON `currency_changes` (`idempotency_key`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`pay_day` integer DEFAULT 25 NOT NULL,
	`budget_mode` text DEFAULT 'pay_period' NOT NULL,
	`reserve_amount` integer DEFAULT 0 NOT NULL,
	`forecast_extra_days` integer DEFAULT 14 NOT NULL,
	`currency` text DEFAULT 'JPY' NOT NULL,
	`onboarding_completed` integer DEFAULT false NOT NULL,
	`onboarding_completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "settings_singleton" CHECK("__new_settings"."id" = 1),
	CONSTRAINT "settings_pay_day" CHECK(typeof("__new_settings"."pay_day") = 'integer' AND "__new_settings"."pay_day" BETWEEN 1 AND 31),
	CONSTRAINT "settings_budget_mode" CHECK("__new_settings"."budget_mode" IN ('pay_period', 'calendar_month')),
	CONSTRAINT "settings_reserve_amount" CHECK("__new_settings"."reserve_amount" >= 0 AND (typeof("__new_settings"."reserve_amount") = 'integer' AND abs("__new_settings"."reserve_amount") <= 1000000000000)),
	CONSTRAINT "settings_forecast_extra_days" CHECK(typeof("__new_settings"."forecast_extra_days") = 'integer' AND "__new_settings"."forecast_extra_days" BETWEEN 0 AND 366),
	CONSTRAINT "settings_currency" CHECK("__new_settings"."currency" IN ('JPY', 'VND'))
);
--> statement-breakpoint
INSERT INTO `__new_settings`("id", "pay_day", "budget_mode", "reserve_amount", "forecast_extra_days", "currency", "onboarding_completed", "onboarding_completed_at", "created_at", "updated_at") SELECT "id", "pay_day", "budget_mode", "reserve_amount", "forecast_extra_days", 'JPY', "onboarding_completed", "onboarding_completed_at", "created_at", "updated_at" FROM `settings`;--> statement-breakpoint
DROP TABLE `settings`;--> statement-breakpoint
ALTER TABLE `__new_settings` RENAME TO `settings`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
-- D18 (sửa tay): đổi đơn vị tiền kiểu `convert` cần cập nhật số tiền trong sổ cái chỉ-thêm.
-- Cho phép UPDATE chỉ khi `ledger_reset_guard` có dòng (mở và đóng trong cùng transaction, giống xóa).
DROP TRIGGER IF EXISTS `budget_movements_no_update`;--> statement-breakpoint
CREATE TRIGGER `budget_movements_no_update` BEFORE UPDATE ON `budget_movements`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;--> statement-breakpoint
DROP TRIGGER IF EXISTS `period_snapshots_no_update`;--> statement-breakpoint
CREATE TRIGGER `period_snapshots_no_update` BEFORE UPDATE ON `period_snapshots`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
BEGIN SELECT RAISE(ABORT, 'period_snapshots is append-only'); END;
