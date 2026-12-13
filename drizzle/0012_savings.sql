CREATE TABLE `savings_rate_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`table_id` text NOT NULL,
	`term_months` integer NOT NULL,
	`rate_ppm` integer NOT NULL,
	`compounding` text DEFAULT 'none' NOT NULL,
	`interim_payout_months` integer,
	`on_maturity` text DEFAULT 'to_ordinary' NOT NULL,
	FOREIGN KEY (`table_id`) REFERENCES `savings_rate_tables`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "savings_rate_rows_term_chk" CHECK(("savings_rate_rows"."term_months" IS NULL OR (typeof("savings_rate_rows"."term_months") = 'integer' AND "savings_rate_rows"."term_months" BETWEEN 1 AND 120))),
	CONSTRAINT "savings_rate_rows_rate_chk" CHECK(("savings_rate_rows"."rate_ppm" IS NULL OR (typeof("savings_rate_rows"."rate_ppm") = 'integer' AND "savings_rate_rows"."rate_ppm" BETWEEN 0 AND 100000))),
	CONSTRAINT "savings_rate_rows_interim_chk" CHECK(("savings_rate_rows"."interim_payout_months" IS NULL OR (typeof("savings_rate_rows"."interim_payout_months") = 'integer' AND "savings_rate_rows"."interim_payout_months" BETWEEN 1 AND 120))),
	CONSTRAINT "savings_rate_rows_compounding_chk" CHECK(("savings_rate_rows"."compounding" IN ('none', 'monthly', 'semiannual', 'annual'))),
	CONSTRAINT "savings_rate_rows_maturity_chk" CHECK(("savings_rate_rows"."on_maturity" IN ('rollover_principal_and_interest', 'rollover_principal', 'to_ordinary')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_rate_rows_term_uq` ON `savings_rate_rows` (`table_id`,`term_months`);--> statement-breakpoint
CREATE TABLE `savings_rate_tables` (
	`id` text PRIMARY KEY NOT NULL,
	`institution` text NOT NULL,
	`product_name` text NOT NULL,
	`recorded_on` text NOT NULL,
	`source` text,
	`ordinary_rate_ppm` integer,
	`early_withdrawal_rate_ppm` integer,
	`interest_base_unit` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "savings_rate_tables_institution_chk" CHECK(("savings_rate_tables"."institution" IS NULL OR (typeof("savings_rate_tables"."institution") = 'text' AND length(trim("savings_rate_tables"."institution")) > 0 AND length("savings_rate_tables"."institution") <= 100))),
	CONSTRAINT "savings_rate_tables_product_chk" CHECK(("savings_rate_tables"."product_name" IS NULL OR (typeof("savings_rate_tables"."product_name") = 'text' AND length(trim("savings_rate_tables"."product_name")) > 0 AND length("savings_rate_tables"."product_name") <= 100))),
	CONSTRAINT "savings_rate_tables_source_chk" CHECK(("savings_rate_tables"."source" IS NULL OR (typeof("savings_rate_tables"."source") = 'text' AND length(trim("savings_rate_tables"."source")) > 0 AND length("savings_rate_tables"."source") <= 200))),
	CONSTRAINT "savings_rate_tables_recorded_on_chk" CHECK(("savings_rate_tables"."recorded_on" IS NULL OR ("savings_rate_tables"."recorded_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_rate_tables"."recorded_on" IS date("savings_rate_tables"."recorded_on")))),
	CONSTRAINT "savings_rate_tables_ordinary_chk" CHECK(("savings_rate_tables"."ordinary_rate_ppm" IS NULL OR (typeof("savings_rate_tables"."ordinary_rate_ppm") = 'integer' AND "savings_rate_tables"."ordinary_rate_ppm" BETWEEN 0 AND 100000))),
	CONSTRAINT "savings_rate_tables_early_chk" CHECK(("savings_rate_tables"."early_withdrawal_rate_ppm" IS NULL OR (typeof("savings_rate_tables"."early_withdrawal_rate_ppm") = 'integer' AND "savings_rate_tables"."early_withdrawal_rate_ppm" BETWEEN 0 AND 100000))),
	CONSTRAINT "savings_rate_tables_unit_chk" CHECK(("savings_rate_tables"."interest_base_unit" IS NULL OR (typeof("savings_rate_tables"."interest_base_unit") = 'integer' AND "savings_rate_tables"."interest_base_unit" BETWEEN 1 AND 1000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_rate_tables_name_uq` ON `savings_rate_tables` (`institution`,`product_name`);--> statement-breakpoint
CREATE TABLE `savings_reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`scenario_id` text NOT NULL,
	`strategy` text NOT NULL,
	`book_id` text NOT NULL,
	`book_label` text NOT NULL,
	`maturity_date` text NOT NULL,
	`remind_on` text NOT NULL,
	`days_before` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`scenario_id`) REFERENCES `savings_scenarios`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "savings_reminders_maturity_chk" CHECK(("savings_reminders"."maturity_date" IS NULL OR ("savings_reminders"."maturity_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_reminders"."maturity_date" IS date("savings_reminders"."maturity_date")))),
	CONSTRAINT "savings_reminders_remind_chk" CHECK(("savings_reminders"."remind_on" IS NULL OR ("savings_reminders"."remind_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_reminders"."remind_on" IS date("savings_reminders"."remind_on")))),
	CONSTRAINT "savings_reminders_days_chk" CHECK(("savings_reminders"."days_before" IS NULL OR (typeof("savings_reminders"."days_before") = 'integer' AND "savings_reminders"."days_before" BETWEEN 0 AND 60))),
	CONSTRAINT "savings_reminders_order_chk" CHECK("savings_reminders"."remind_on" <= "savings_reminders"."maturity_date")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_reminders_idempotency_key_unique` ON `savings_reminders` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `savings_reminders_remind_idx` ON `savings_reminders` (`remind_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `savings_reminders_book_uq` ON `savings_reminders` (`scenario_id`,`strategy`,`book_id`,`maturity_date`);--> statement-breakpoint
CREATE TABLE `savings_scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`name` text NOT NULL,
	`note` text,
	`goal_id` text,
	`target_amount` integer,
	`rate_table_id` text,
	`rate_table_label` text,
	`rate_table_recorded_on` text,
	`rate_snapshot_json` text,
	`input_json` text NOT NULL,
	`result_json` text NOT NULL,
	`valuation` text NOT NULL,
	`currency` text DEFAULT 'JPY' NOT NULL,
	`model_version` text NOT NULL,
	`tax_label` text NOT NULL,
	`calculated_on` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`best_strategy` text,
	`best_final_total` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "savings_scenarios_name_chk" CHECK(("savings_scenarios"."name" IS NULL OR (typeof("savings_scenarios"."name") = 'text' AND length(trim("savings_scenarios"."name")) > 0 AND length("savings_scenarios"."name") <= 100))),
	CONSTRAINT "savings_scenarios_note_chk" CHECK(("savings_scenarios"."note" IS NULL OR (typeof("savings_scenarios"."note") = 'text' AND length(trim("savings_scenarios"."note")) > 0 AND length("savings_scenarios"."note") <= 500))),
	CONSTRAINT "savings_scenarios_input_chk" CHECK(("savings_scenarios"."input_json" IS NULL OR json_valid("savings_scenarios"."input_json"))),
	CONSTRAINT "savings_scenarios_result_chk" CHECK(("savings_scenarios"."result_json" IS NULL OR json_valid("savings_scenarios"."result_json"))),
	CONSTRAINT "savings_scenarios_snapshot_chk" CHECK(("savings_scenarios"."rate_snapshot_json" IS NULL OR json_valid("savings_scenarios"."rate_snapshot_json"))),
	CONSTRAINT "savings_scenarios_valuation_chk" CHECK(("savings_scenarios"."valuation" IN ('at_end', 'hold_to_maturity'))),
	CONSTRAINT "savings_scenarios_currency_chk" CHECK(("savings_scenarios"."currency" IN ('JPY', 'VND'))),
	CONSTRAINT "savings_scenarios_calculated_chk" CHECK(("savings_scenarios"."calculated_on" IS NULL OR ("savings_scenarios"."calculated_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_scenarios"."calculated_on" IS date("savings_scenarios"."calculated_on")))),
	CONSTRAINT "savings_scenarios_start_chk" CHECK(("savings_scenarios"."start_date" IS NULL OR ("savings_scenarios"."start_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_scenarios"."start_date" IS date("savings_scenarios"."start_date")))),
	CONSTRAINT "savings_scenarios_end_chk" CHECK(("savings_scenarios"."end_date" IS NULL OR ("savings_scenarios"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_scenarios"."end_date" IS date("savings_scenarios"."end_date")))),
	CONSTRAINT "savings_scenarios_recorded_chk" CHECK(("savings_scenarios"."rate_table_recorded_on" IS NULL OR ("savings_scenarios"."rate_table_recorded_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_scenarios"."rate_table_recorded_on" IS date("savings_scenarios"."rate_table_recorded_on")))),
	CONSTRAINT "savings_scenarios_target_chk" CHECK(("savings_scenarios"."target_amount" IS NULL OR (typeof("savings_scenarios"."target_amount") = 'integer' AND "savings_scenarios"."target_amount" BETWEEN 1 AND 1000000000000))),
	CONSTRAINT "savings_scenarios_best_chk" CHECK(("savings_scenarios"."best_final_total" IS NULL OR typeof("savings_scenarios"."best_final_total") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_scenarios_idempotency_key_unique` ON `savings_scenarios` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `savings_scenarios_goal_idx` ON `savings_scenarios` (`goal_id`);