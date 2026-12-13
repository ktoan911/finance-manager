-- Đợt 2/3 (D14.3): bảng mới của planning-schema.ts + import-schema.ts và thay đổi bảng Đợt 1
-- (budget_movements.from_goal_id + kind goal_hold/goal_release, goals.note,
-- transaction_splits.spending_group). Sinh bằng drizzle-kit; SỬA TAY 3 câu INSERT … SELECT của
-- bảng tái tạo: drizzle-kit chọn cột mới (from_goal_id, note, spending_group) từ bảng cũ (chưa
-- có cột đó) → thay bằng NULL. Tái tạo budget_movements/transaction_splits làm mất trigger của
-- 0004 trên hai bảng này (và trigger `transactions_type_vs_splits` bị xóa trước khi tái tạo
-- transaction_splits); 0007 tạo lại.
CREATE TABLE `alert_events` (
	`id` text PRIMARY KEY NOT NULL,
	`threshold_id` text NOT NULL,
	`period_id` text NOT NULL,
	`level` text NOT NULL,
	`spent_at_trigger` integer NOT NULL,
	`limit_at_trigger` integer,
	`first_reached_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`dismissed_at` integer,
	FOREIGN KEY (`threshold_id`) REFERENCES `alert_thresholds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "alert_events_level" CHECK(("alert_events"."level" IN ('reached', 'exceeded'))),
	CONSTRAINT "alert_events_spent" CHECK(("alert_events"."spent_at_trigger" IS NULL OR (typeof("alert_events"."spent_at_trigger") = 'integer' AND abs("alert_events"."spent_at_trigger") <= 1000000000000))),
	CONSTRAINT "alert_events_limit" CHECK(("alert_events"."limit_at_trigger" IS NULL OR (typeof("alert_events"."limit_at_trigger") = 'integer' AND abs("alert_events"."limit_at_trigger") <= 1000000000000))),
	CONSTRAINT "alert_events_first" CHECK(("alert_events"."first_reached_at" IS NULL OR typeof("alert_events"."first_reached_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_events_threshold_period` ON `alert_events` (`threshold_id`,`period_id`);--> statement-breakpoint
CREATE TABLE `alert_thresholds` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`category_id` text,
	`threshold_type` text NOT NULL,
	`value` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "alert_thresholds_scope" CHECK(("alert_thresholds"."scope" IN ('category', 'total'))),
	CONSTRAINT "alert_thresholds_scope_shape" CHECK(("alert_thresholds"."scope" = 'category') = ("alert_thresholds"."category_id" IS NOT NULL)),
	CONSTRAINT "alert_thresholds_type" CHECK(("alert_thresholds"."threshold_type" IN ('percent', 'amount'))),
	CONSTRAINT "alert_thresholds_value" CHECK(("alert_thresholds"."threshold_type" = 'percent' AND typeof("alert_thresholds"."value") = 'integer' AND "alert_thresholds"."value" BETWEEN 1 AND 1000)
        OR ("alert_thresholds"."threshold_type" = 'amount' AND ("alert_thresholds"."value" IS NULL OR (typeof("alert_thresholds"."value") = 'integer' AND "alert_thresholds"."value" > 0 AND "alert_thresholds"."value" <= 1000000000000)) AND "alert_thresholds"."value" IS NOT NULL)),
	CONSTRAINT "alert_thresholds_enabled" CHECK(("alert_thresholds"."enabled" IN (0, 1)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_thresholds_unique_category` ON `alert_thresholds` (`category_id`,`threshold_type`,`value`) WHERE "alert_thresholds"."category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `alert_thresholds_unique_total` ON `alert_thresholds` (`threshold_type`,`value`) WHERE "alert_thresholds"."category_id" IS NULL;--> statement-breakpoint
CREATE TABLE `category_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`category_id` text NOT NULL,
	`account_id` text,
	`priority` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "category_rules_name" CHECK(("category_rules"."name" IS NULL OR (typeof("category_rules"."name") = 'text' AND length(trim("category_rules"."name")) > 0 AND length("category_rules"."name") <= 60))),
	CONSTRAINT "category_rules_match_type" CHECK(("category_rules"."match_type" IN ('contains', 'startsWith', 'exact', 'regex'))),
	CONSTRAINT "category_rules_pattern" CHECK(("category_rules"."pattern" IS NULL OR (typeof("category_rules"."pattern") = 'text' AND length(trim("category_rules"."pattern")) > 0 AND length("category_rules"."pattern") <= 200))),
	CONSTRAINT "category_rules_regex_length" CHECK("category_rules"."match_type" <> 'regex' OR length("category_rules"."pattern") <= 80),
	CONSTRAINT "category_rules_priority" CHECK(("category_rules"."priority" IS NULL OR (typeof("category_rules"."priority") = 'integer' AND "category_rules"."priority" BETWEEN 0 AND 100000))),
	CONSTRAINT "category_rules_enabled" CHECK(("category_rules"."enabled" IN (0, 1)))
);
--> statement-breakpoint
CREATE INDEX `category_rules_priority_idx` ON `category_rules` (`priority`);--> statement-breakpoint
CREATE TABLE `cost_share_participants` (
	`id` text PRIMARY KEY NOT NULL,
	`cost_share_id` text NOT NULL,
	`person_id` text NOT NULL,
	`amount` integer NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`cost_share_id`) REFERENCES `cost_shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cost_share_participants_amount" CHECK(("cost_share_participants"."amount" IS NULL OR (typeof("cost_share_participants"."amount") = 'integer' AND "cost_share_participants"."amount" > 0 AND "cost_share_participants"."amount" <= 1000000000000))),
	CONSTRAINT "cost_share_participants_sort" CHECK(("cost_share_participants"."sort_order" IS NULL OR (typeof("cost_share_participants"."sort_order") = 'integer' AND "cost_share_participants"."sort_order" BETWEEN 0 AND 1000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cost_share_participants_share_person` ON `cost_share_participants` (`cost_share_id`,`person_id`);--> statement-breakpoint
CREATE TABLE `cost_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`transaction_id` text NOT NULL,
	`split_id` text NOT NULL,
	`total_amount` integer NOT NULL,
	`my_share` integer NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`split_id`) REFERENCES `transaction_splits`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "cost_shares_kind" CHECK(("cost_shares"."kind" IN ('split', 'paid_for_others'))),
	CONSTRAINT "cost_shares_total" CHECK(("cost_shares"."total_amount" IS NULL OR (typeof("cost_shares"."total_amount") = 'integer' AND "cost_shares"."total_amount" > 0 AND "cost_shares"."total_amount" <= 1000000000000))),
	CONSTRAINT "cost_shares_my_share" CHECK(("cost_shares"."my_share" IS NULL OR (typeof("cost_shares"."my_share") = 'integer' AND "cost_shares"."my_share" >= 0 AND "cost_shares"."my_share" <= 1000000000000))),
	CONSTRAINT "cost_shares_my_share_le_total" CHECK("cost_shares"."my_share" <= "cost_shares"."total_amount"),
	CONSTRAINT "cost_shares_split_has_my_share" CHECK("cost_shares"."kind" = 'paid_for_others' OR "cost_shares"."my_share" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cost_shares_split_id_unique` ON `cost_shares` (`split_id`);--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`profile_id` text,
	`idempotency_key` text NOT NULL,
	`file_name` text NOT NULL,
	`file_sha256` text NOT NULL,
	`file_size` integer NOT NULL,
	`encoding` text NOT NULL,
	`delimiter` text NOT NULL,
	`mapping` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`imported_count` integer DEFAULT 0 NOT NULL,
	`skipped_count` integer DEFAULT 0 NOT NULL,
	`error_count` integer DEFAULT 0 NOT NULL,
	`duplicate_count` integer DEFAULT 0 NOT NULL,
	`min_date` text,
	`max_date` text,
	`created_at` integer NOT NULL,
	`committed_at` integer,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`profile_id`) REFERENCES `import_profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "import_batches_file_name" CHECK(("import_batches"."file_name" IS NULL OR (typeof("import_batches"."file_name") = 'text' AND length(trim("import_batches"."file_name")) > 0 AND length("import_batches"."file_name") <= 255))),
	CONSTRAINT "import_batches_sha" CHECK(("import_batches"."file_sha256" IS NULL OR (length("import_batches"."file_sha256") = 64 AND "import_batches"."file_sha256" NOT GLOB '*[^0-9a-f]*'))),
	CONSTRAINT "import_batches_file_size" CHECK(("import_batches"."file_size" IS NULL OR (typeof("import_batches"."file_size") = 'integer' AND "import_batches"."file_size" BETWEEN 0 AND 50000000))),
	CONSTRAINT "import_batches_encoding" CHECK(("import_batches"."encoding" IN ('utf-8', 'utf-8-bom', 'shift_jis'))),
	CONSTRAINT "import_batches_delimiter" CHECK("import_batches"."delimiter" IN (',', char(59), char(9))),
	CONSTRAINT "import_batches_mapping" CHECK(json_valid("import_batches"."mapping") AND json_type("import_batches"."mapping") = 'object'),
	CONSTRAINT "import_batches_status" CHECK(("import_batches"."status" IN ('draft', 'committed', 'abandoned'))),
	CONSTRAINT "import_batches_row_count" CHECK(("import_batches"."row_count" IS NULL OR (typeof("import_batches"."row_count") = 'integer' AND "import_batches"."row_count" BETWEEN 0 AND 1000000))),
	CONSTRAINT "import_batches_imported" CHECK(("import_batches"."imported_count" IS NULL OR (typeof("import_batches"."imported_count") = 'integer' AND "import_batches"."imported_count" BETWEEN 0 AND 1000000))),
	CONSTRAINT "import_batches_skipped" CHECK(("import_batches"."skipped_count" IS NULL OR (typeof("import_batches"."skipped_count") = 'integer' AND "import_batches"."skipped_count" BETWEEN 0 AND 1000000))),
	CONSTRAINT "import_batches_errors" CHECK(("import_batches"."error_count" IS NULL OR (typeof("import_batches"."error_count") = 'integer' AND "import_batches"."error_count" BETWEEN 0 AND 1000000))),
	CONSTRAINT "import_batches_duplicates" CHECK(("import_batches"."duplicate_count" IS NULL OR (typeof("import_batches"."duplicate_count") = 'integer' AND "import_batches"."duplicate_count" BETWEEN 0 AND 1000000))),
	CONSTRAINT "import_batches_counts" CHECK("import_batches"."imported_count" + "import_batches"."skipped_count" <= "import_batches"."row_count"),
	CONSTRAINT "import_batches_min_date" CHECK(("import_batches"."min_date" IS NULL OR ("import_batches"."min_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "import_batches"."min_date" IS date("import_batches"."min_date")))),
	CONSTRAINT "import_batches_max_date" CHECK(("import_batches"."max_date" IS NULL OR ("import_batches"."max_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "import_batches"."max_date" IS date("import_batches"."max_date")))),
	CONSTRAINT "import_batches_committed" CHECK(("import_batches"."status" = 'committed') = ("import_batches"."committed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_batches_idempotency_key_unique` ON `import_batches` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `import_batches_account_idx` ON `import_batches` (`account_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `import_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`name` text NOT NULL,
	`mapping` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "import_profiles_name" CHECK(("import_profiles"."name" IS NULL OR (typeof("import_profiles"."name") = 'text' AND length(trim("import_profiles"."name")) > 0 AND length("import_profiles"."name") <= 60))),
	CONSTRAINT "import_profiles_mapping" CHECK(json_valid("import_profiles"."mapping") AND json_type("import_profiles"."mapping") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_profiles_account_name` ON `import_profiles` (`account_id`,`name`);--> statement-breakpoint
CREATE TABLE `import_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`line` integer NOT NULL,
	`raw` text NOT NULL,
	`date` text,
	`signed_amount` integer,
	`description` text,
	`external_id` text,
	`note` text,
	`category_name` text,
	`balance` integer,
	`fingerprint` text,
	`suggested_category_id` text,
	`suggested_by_rule_id` text,
	`category_id` text,
	`status` text NOT NULL,
	`errors` text DEFAULT '[]' NOT NULL,
	`duplicate_of_transaction_id` text,
	`duplicate_of_line` integer,
	`decision` text,
	`transaction_id` text,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`suggested_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`suggested_by_rule_id`) REFERENCES `category_rules`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`duplicate_of_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "import_rows_line" CHECK(("import_rows"."line" IS NULL OR (typeof("import_rows"."line") = 'integer' AND "import_rows"."line" BETWEEN 1 AND 10000000))),
	CONSTRAINT "import_rows_raw" CHECK(json_valid("import_rows"."raw") AND json_type("import_rows"."raw") = 'array'),
	CONSTRAINT "import_rows_date" CHECK(("import_rows"."date" IS NULL OR ("import_rows"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "import_rows"."date" IS date("import_rows"."date")))),
	CONSTRAINT "import_rows_amount" CHECK(("import_rows"."signed_amount" IS NULL OR (typeof("import_rows"."signed_amount") = 'integer' AND abs("import_rows"."signed_amount") <= 1000000000000))),
	CONSTRAINT "import_rows_amount_nonzero" CHECK("import_rows"."signed_amount" IS NULL OR "import_rows"."signed_amount" <> 0),
	CONSTRAINT "import_rows_balance" CHECK(("import_rows"."balance" IS NULL OR (typeof("import_rows"."balance") = 'integer' AND abs("import_rows"."balance") <= 1000000000000))),
	CONSTRAINT "import_rows_note" CHECK("import_rows"."note" IS NULL OR length("import_rows"."note") <= 500),
	CONSTRAINT "import_rows_category_name" CHECK("import_rows"."category_name" IS NULL OR length("import_rows"."category_name") <= 100),
	CONSTRAINT "import_rows_description" CHECK("import_rows"."description" IS NULL OR length("import_rows"."description") <= 500),
	CONSTRAINT "import_rows_external_id" CHECK("import_rows"."external_id" IS NULL OR length("import_rows"."external_id") BETWEEN 1 AND 200),
	CONSTRAINT "import_rows_status" CHECK(("import_rows"."status" IN ('new', 'error', 'already_exists', 'external_id_conflict', 'possible_duplicate'))),
	CONSTRAINT "import_rows_decision" CHECK(("import_rows"."decision" IN ('import', 'skip', 'keep_both'))),
	CONSTRAINT "import_rows_errors" CHECK(json_valid("import_rows"."errors") AND json_type("import_rows"."errors") = 'array'),
	CONSTRAINT "import_rows_error_shape" CHECK(("import_rows"."status" = 'error') = (json_array_length("import_rows"."errors") > 0)),
	CONSTRAINT "import_rows_valid_has_values" CHECK("import_rows"."status" = 'error' OR ("import_rows"."date" IS NOT NULL AND "import_rows"."signed_amount" IS NOT NULL)),
	CONSTRAINT "import_rows_error_not_imported" CHECK("import_rows"."status" <> 'error' OR (("import_rows"."decision" IS NULL OR "import_rows"."decision" = 'skip') AND "import_rows"."transaction_id" IS NULL)),
	CONSTRAINT "import_rows_keep_both_only_for_suspects" CHECK("import_rows"."decision" IS NOT 'keep_both' OR "import_rows"."status" = 'possible_duplicate'),
	CONSTRAINT "import_rows_dup_line" CHECK(("import_rows"."duplicate_of_line" IS NULL OR typeof("import_rows"."duplicate_of_line") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_rows_transaction_id_unique` ON `import_rows` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `import_rows_fingerprint_idx` ON `import_rows` (`fingerprint`);--> statement-breakpoint
CREATE UNIQUE INDEX `import_rows_batch_line` ON `import_rows` (`batch_id`,`line`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "people_name" CHECK(("people"."name" IS NULL OR (typeof("people"."name") = 'text' AND length(trim("people"."name")) > 0 AND length("people"."name") <= 40)))
);
--> statement-breakpoint
CREATE TABLE `reconciliations` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`start` text NOT NULL,
	`end_exclusive` text NOT NULL,
	`statement_balance` integer NOT NULL,
	`book_balance` integer NOT NULL,
	`difference` integer NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`batch_id` text,
	`book_fingerprint` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "reconciliations_start" CHECK(("reconciliations"."start" IS NULL OR ("reconciliations"."start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "reconciliations"."start" IS date("reconciliations"."start")))),
	CONSTRAINT "reconciliations_end" CHECK(("reconciliations"."end_exclusive" IS NULL OR ("reconciliations"."end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "reconciliations"."end_exclusive" IS date("reconciliations"."end_exclusive")))),
	CONSTRAINT "reconciliations_order" CHECK("reconciliations"."end_exclusive" > "reconciliations"."start"),
	CONSTRAINT "reconciliations_statement" CHECK(("reconciliations"."statement_balance" IS NULL OR (typeof("reconciliations"."statement_balance") = 'integer' AND abs("reconciliations"."statement_balance") <= 1000000000000))),
	CONSTRAINT "reconciliations_book" CHECK(("reconciliations"."book_balance" IS NULL OR (typeof("reconciliations"."book_balance") = 'integer' AND abs("reconciliations"."book_balance") <= 1000000000000))),
	CONSTRAINT "reconciliations_difference" CHECK(("reconciliations"."difference" IS NULL OR (typeof("reconciliations"."difference") = 'integer' AND abs("reconciliations"."difference") <= 1000000000000))),
	CONSTRAINT "reconciliations_difference_value" CHECK("reconciliations"."difference" = "reconciliations"."book_balance" - "reconciliations"."statement_balance"),
	CONSTRAINT "reconciliations_status" CHECK(("reconciliations"."status" IN ('reconciled', 'needs_review'))),
	CONSTRAINT "reconciliations_reconciled_zero" CHECK("reconciliations"."status" = 'needs_review' OR "reconciliations"."difference" = 0),
	CONSTRAINT "reconciliations_source" CHECK(("reconciliations"."source" IN ('manual', 'import'))),
	CONSTRAINT "reconciliations_source_batch" CHECK(("reconciliations"."source" = 'import') = ("reconciliations"."batch_id" IS NOT NULL)),
	CONSTRAINT "reconciliations_fingerprint" CHECK(("reconciliations"."book_fingerprint" IS NULL OR (length("reconciliations"."book_fingerprint") = 64 AND "reconciliations"."book_fingerprint" NOT GLOB '*[^0-9a-f]*'))),
	CONSTRAINT "reconciliations_note" CHECK("reconciliations"."note" IS NULL OR length("reconciliations"."note") <= 1000)
);
--> statement-breakpoint
CREATE INDEX `reconciliations_account_idx` ON `reconciliations` (`account_id`,`end_exclusive`);--> statement-breakpoint
CREATE TABLE `refund_links` (
	`id` text PRIMARY KEY NOT NULL,
	`refund_transaction_id` text NOT NULL,
	`original_transaction_id` text NOT NULL,
	`original_split_id` text,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`refund_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`original_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`original_split_id`) REFERENCES `transaction_splits`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "refund_links_amount" CHECK(("refund_links"."amount" IS NULL OR (typeof("refund_links"."amount") = 'integer' AND "refund_links"."amount" > 0 AND "refund_links"."amount" <= 1000000000000))),
	CONSTRAINT "refund_links_not_self" CHECK("refund_links"."refund_transaction_id" <> "refund_links"."original_transaction_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `refund_links_refund_split` ON `refund_links` (`refund_transaction_id`,`original_split_id`) WHERE "refund_links"."original_split_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `refund_links_refund_original_whole` ON `refund_links` (`refund_transaction_id`,`original_transaction_id`) WHERE "refund_links"."original_split_id" IS NULL;--> statement-breakpoint
CREATE INDEX `refund_links_original_idx` ON `refund_links` (`original_transaction_id`);--> statement-breakpoint
CREATE TABLE `reimbursement_links` (
	`id` text PRIMARY KEY NOT NULL,
	`income_transaction_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`income_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participant_id`) REFERENCES `cost_share_participants`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "reimbursement_links_amount" CHECK(("reimbursement_links"."amount" IS NULL OR (typeof("reimbursement_links"."amount") = 'integer' AND "reimbursement_links"."amount" > 0 AND "reimbursement_links"."amount" <= 1000000000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reimbursement_links_income_participant` ON `reimbursement_links` (`income_transaction_id`,`participant_id`);--> statement-breakpoint
CREATE TABLE `restore_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`file_sha256` text NOT NULL,
	`file_schema_version` integer NOT NULL,
	`app_schema_version` integer NOT NULL,
	`counts` text NOT NULL,
	`restored_at` integer NOT NULL,
	CONSTRAINT "restore_runs_sha" CHECK(("restore_runs"."file_sha256" IS NULL OR (length("restore_runs"."file_sha256") = 64 AND "restore_runs"."file_sha256" NOT GLOB '*[^0-9a-f]*'))),
	CONSTRAINT "restore_runs_file_version" CHECK(("restore_runs"."file_schema_version" IS NULL OR (typeof("restore_runs"."file_schema_version") = 'integer' AND "restore_runs"."file_schema_version" BETWEEN 1 AND 1000))),
	CONSTRAINT "restore_runs_app_version" CHECK(("restore_runs"."app_schema_version" IS NULL OR (typeof("restore_runs"."app_schema_version") = 'integer' AND "restore_runs"."app_schema_version" BETWEEN 1 AND 1000))),
	CONSTRAINT "restore_runs_version_supported" CHECK("restore_runs"."file_schema_version" <= "restore_runs"."app_schema_version"),
	CONSTRAINT "restore_runs_counts" CHECK(("restore_runs"."counts" IS NULL OR json_valid("restore_runs"."counts")) AND json_type("restore_runs"."counts") = 'object'),
	CONSTRAINT "restore_runs_restored_at" CHECK(("restore_runs"."restored_at" IS NULL OR typeof("restore_runs"."restored_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `restore_runs_idempotency_key_unique` ON `restore_runs` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `budget_method_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`method` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "budget_method_configs_method" CHECK(("budget_method_configs"."method" IN ('envelope', 'zero_based', 'pay_yourself_first', 'sinking_fund', 'fifty_thirty_twenty', 'kakeibo'))),
	CONSTRAINT "budget_method_configs_enabled" CHECK(("budget_method_configs"."enabled" IN (0, 1))),
	CONSTRAINT "budget_method_configs_params" CHECK(json_valid("budget_method_configs"."params") AND json_type("budget_method_configs"."params") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_method_configs_method_unique` ON `budget_method_configs` (`method`);--> statement-breakpoint
CREATE TABLE `budget_template_application_items` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`target` text NOT NULL,
	`category_id` text,
	`goal_id` text,
	`source_method` text NOT NULL,
	`before_amount` integer NOT NULL,
	`after_amount` integer NOT NULL,
	`movement_id` text,
	FOREIGN KEY (`application_id`) REFERENCES `budget_template_applications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`movement_id`) REFERENCES `budget_movements`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_template_items_target" CHECK(("budget_template_application_items"."target" IN ('base_limit', 'goal_hold'))),
	CONSTRAINT "budget_template_items_source" CHECK(("budget_template_application_items"."source_method" IN ('envelope', 'zero_based', 'pay_yourself_first', 'sinking_fund', 'fifty_thirty_twenty', 'kakeibo'))),
	CONSTRAINT "budget_template_items_shape" CHECK(("budget_template_application_items"."target" = 'base_limit' AND "budget_template_application_items"."category_id" IS NOT NULL AND "budget_template_application_items"."goal_id" IS NULL AND "budget_template_application_items"."movement_id" IS NULL)
        OR ("budget_template_application_items"."target" = 'goal_hold' AND "budget_template_application_items"."goal_id" IS NOT NULL AND "budget_template_application_items"."category_id" IS NULL)),
	CONSTRAINT "budget_template_items_before" CHECK(("budget_template_application_items"."before_amount" IS NULL OR (typeof("budget_template_application_items"."before_amount") = 'integer' AND "budget_template_application_items"."before_amount" >= 0 AND "budget_template_application_items"."before_amount" <= 1000000000000))),
	CONSTRAINT "budget_template_items_after" CHECK(("budget_template_application_items"."after_amount" IS NULL OR (typeof("budget_template_application_items"."after_amount") = 'integer' AND "budget_template_application_items"."after_amount" >= 0 AND "budget_template_application_items"."after_amount" <= 1000000000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_template_items_category_once` ON `budget_template_application_items` (`application_id`,`category_id`) WHERE "budget_template_application_items"."category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_template_items_goal_once` ON `budget_template_application_items` (`application_id`,`goal_id`) WHERE "budget_template_application_items"."goal_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `budget_template_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`methods` text NOT NULL,
	`income_basis_source` text NOT NULL,
	`income_basis_amount` integer NOT NULL,
	`unassigned_before` integer NOT NULL,
	`unassigned_after` integer NOT NULL,
	`preview_hash` text NOT NULL,
	`applied_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_template_applications_methods" CHECK(json_valid("budget_template_applications"."methods") AND json_type("budget_template_applications"."methods") = 'array' AND json_array_length("budget_template_applications"."methods") > 0),
	CONSTRAINT "budget_template_applications_income_source" CHECK(("budget_template_applications"."income_basis_source" IN ('actual', 'planned', 'mixed', 'none'))),
	CONSTRAINT "budget_template_applications_income" CHECK(("budget_template_applications"."income_basis_amount" IS NULL OR (typeof("budget_template_applications"."income_basis_amount") = 'integer' AND "budget_template_applications"."income_basis_amount" >= 0 AND "budget_template_applications"."income_basis_amount" <= 1000000000000))),
	CONSTRAINT "budget_template_applications_unassigned_before" CHECK(("budget_template_applications"."unassigned_before" IS NULL OR (typeof("budget_template_applications"."unassigned_before") = 'integer' AND abs("budget_template_applications"."unassigned_before") <= 1000000000000))),
	CONSTRAINT "budget_template_applications_unassigned_after" CHECK(("budget_template_applications"."unassigned_after" IS NULL OR (typeof("budget_template_applications"."unassigned_after") = 'integer' AND abs("budget_template_applications"."unassigned_after") <= 1000000000000))),
	CONSTRAINT "budget_template_applications_hash" CHECK(("budget_template_applications"."preview_hash" IS NULL OR (typeof("budget_template_applications"."preview_hash") = 'text' AND length(trim("budget_template_applications"."preview_hash")) > 0 AND length("budget_template_applications"."preview_hash") <= 128))),
	CONSTRAINT "budget_template_applications_applied_at" CHECK(("budget_template_applications"."applied_at" IS NULL OR typeof("budget_template_applications"."applied_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_template_applications_idempotency_key_unique` ON `budget_template_applications` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `budget_template_applications_period_idx` ON `budget_template_applications` (`period_id`);--> statement-breakpoint
CREATE TABLE `card_payment_allocations` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_transaction_id` text NOT NULL,
	`statement_id` text,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`payment_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`statement_id`) REFERENCES `card_statements`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "card_payment_allocations_amount" CHECK(("card_payment_allocations"."amount" IS NULL OR (typeof("card_payment_allocations"."amount") = 'integer' AND "card_payment_allocations"."amount" > 0 AND "card_payment_allocations"."amount" <= 1000000000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_payment_allocations_payment_statement` ON `card_payment_allocations` (`payment_transaction_id`,`statement_id`) WHERE "card_payment_allocations"."statement_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `card_payment_allocations_payment_opening` ON `card_payment_allocations` (`payment_transaction_id`) WHERE "card_payment_allocations"."statement_id" IS NULL;--> statement-breakpoint
CREATE INDEX `card_payment_allocations_statement_idx` ON `card_payment_allocations` (`statement_id`);--> statement-breakpoint
CREATE TABLE `card_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`card_account_id` text NOT NULL,
	`closing_day` integer NOT NULL,
	`payment_day` integer NOT NULL,
	`payment_month` text NOT NULL,
	`payment_account_id` text NOT NULL,
	`effective_from` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`payment_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "card_schedules_closing_day" CHECK(("card_schedules"."closing_day" IS NULL OR (typeof("card_schedules"."closing_day") = 'integer' AND "card_schedules"."closing_day" BETWEEN 1 AND 31))),
	CONSTRAINT "card_schedules_payment_day" CHECK(("card_schedules"."payment_day" IS NULL OR (typeof("card_schedules"."payment_day") = 'integer' AND "card_schedules"."payment_day" BETWEEN 1 AND 31))),
	CONSTRAINT "card_schedules_payment_month" CHECK(("card_schedules"."payment_month" IN ('same_month', 'next_month'))),
	CONSTRAINT "card_schedules_same_month_after_close" CHECK("card_schedules"."payment_month" = 'next_month' OR ("card_schedules"."closing_day" <= 27 AND "card_schedules"."payment_day" > "card_schedules"."closing_day")),
	CONSTRAINT "card_schedules_distinct_accounts" CHECK("card_schedules"."card_account_id" <> "card_schedules"."payment_account_id"),
	CONSTRAINT "card_schedules_effective_from" CHECK(("card_schedules"."effective_from" IS NULL OR ("card_schedules"."effective_from" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "card_schedules"."effective_from" IS date("card_schedules"."effective_from"))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_schedules_card_effective` ON `card_schedules` (`card_account_id`,`effective_from`);--> statement-breakpoint
CREATE TABLE `card_statements` (
	`id` text PRIMARY KEY NOT NULL,
	`card_account_id` text NOT NULL,
	`schedule_id` text,
	`start` text NOT NULL,
	`end_exclusive` text NOT NULL,
	`statement_close_date` text NOT NULL,
	`payment_due_date` text NOT NULL,
	`is_transitional` integer DEFAULT false NOT NULL,
	`due_date_overridden` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`closed_obligation` integer,
	`closed_at` integer,
	`planned_item_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`schedule_id`) REFERENCES `card_schedules`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`planned_item_id`) REFERENCES `planned_items`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "card_statements_start" CHECK(("card_statements"."start" IS NULL OR ("card_statements"."start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "card_statements"."start" IS date("card_statements"."start")))),
	CONSTRAINT "card_statements_end" CHECK(("card_statements"."end_exclusive" IS NULL OR ("card_statements"."end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "card_statements"."end_exclusive" IS date("card_statements"."end_exclusive")))),
	CONSTRAINT "card_statements_order" CHECK("card_statements"."end_exclusive" > "card_statements"."start"),
	CONSTRAINT "card_statements_close_date" CHECK(("card_statements"."statement_close_date" IS NULL OR ("card_statements"."statement_close_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "card_statements"."statement_close_date" IS date("card_statements"."statement_close_date")))),
	CONSTRAINT "card_statements_close_is_last_day" CHECK("card_statements"."statement_close_date" = date("card_statements"."end_exclusive", '-1 day')),
	CONSTRAINT "card_statements_due_date" CHECK(("card_statements"."payment_due_date" IS NULL OR ("card_statements"."payment_due_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "card_statements"."payment_due_date" IS date("card_statements"."payment_due_date")))),
	CONSTRAINT "card_statements_due_after_close" CHECK("card_statements"."payment_due_date" > "card_statements"."statement_close_date"),
	CONSTRAINT "card_statements_status" CHECK(("card_statements"."status" IN ('open', 'closed'))),
	CONSTRAINT "card_statements_override_flag" CHECK(("card_statements"."due_date_overridden" IN (0, 1))),
	CONSTRAINT "card_statements_transitional" CHECK(("card_statements"."is_transitional" IN (0, 1))),
	CONSTRAINT "card_statements_closed_obligation" CHECK(("card_statements"."closed_obligation" IS NULL OR (typeof("card_statements"."closed_obligation") = 'integer' AND abs("card_statements"."closed_obligation") <= 1000000000000))),
	CONSTRAINT "card_statements_closed_shape" CHECK(("card_statements"."status" = 'closed') = ("card_statements"."closed_at" IS NOT NULL AND "card_statements"."closed_obligation" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_statements_planned_item_id_unique` ON `card_statements` (`planned_item_id`);--> statement-breakpoint
CREATE INDEX `card_statements_card_start_idx` ON `card_statements` (`card_account_id`,`start`);--> statement-breakpoint
CREATE UNIQUE INDEX `card_statements_card_close_date` ON `card_statements` (`card_account_id`,`statement_close_date`);--> statement-breakpoint
CREATE TABLE `goal_spendings` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`transaction_id` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "goal_spendings_amount" CHECK(("goal_spendings"."amount" IS NULL OR (typeof("goal_spendings"."amount") = 'integer' AND "goal_spendings"."amount" > 0 AND "goal_spendings"."amount" <= 1000000000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goal_spendings_goal_transaction` ON `goal_spendings` (`goal_id`,`transaction_id`);--> statement-breakpoint
CREATE TABLE `period_reflections` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`answers` text DEFAULT '{}' NOT NULL,
	`note` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`savings_target` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "period_reflections_answers" CHECK(json_valid("period_reflections"."answers") AND json_type("period_reflections"."answers") = 'object'),
	CONSTRAINT "period_reflections_note" CHECK("period_reflections"."note" IS NULL OR length("period_reflections"."note") <= 5000),
	CONSTRAINT "period_reflections_savings_target" CHECK(("period_reflections"."savings_target" IS NULL OR (typeof("period_reflections"."savings_target") = 'integer' AND "period_reflections"."savings_target" >= 0 AND "period_reflections"."savings_target" <= 1000000000000))),
	CONSTRAINT "period_reflections_status" CHECK(("period_reflections"."status" IN ('draft', 'final')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `period_reflections_period_id_unique` ON `period_reflections` (`period_id`);--> statement-breakpoint
CREATE TABLE `planned_match_events` (
	`id` text PRIMARY KEY NOT NULL,
	`planned_item_id` text NOT NULL,
	`transaction_id` text,
	`action` text NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`planned_item_id`) REFERENCES `planned_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "planned_match_events_action" CHECK(("planned_match_events"."action" IN ('match', 'unmatch', 'invalidated'))),
	CONSTRAINT "planned_match_events_reason" CHECK("planned_match_events"."reason" IS NULL OR length("planned_match_events"."reason") <= 200)
);
--> statement-breakpoint
CREATE INDEX `planned_match_events_planned_idx` ON `planned_match_events` (`planned_item_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `recurrence_exceptions` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	`action` text NOT NULL,
	`override_date` text,
	`override_amount` integer,
	`override_account_id` text,
	`override_note` text,
	`override_confirmed` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`override_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "recurrence_exceptions_action" CHECK(("recurrence_exceptions"."action" IN ('skip', 'modify'))),
	CONSTRAINT "recurrence_exceptions_occurrence_date" CHECK(("recurrence_exceptions"."occurrence_date" IS NULL OR ("recurrence_exceptions"."occurrence_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurrence_exceptions"."occurrence_date" IS date("recurrence_exceptions"."occurrence_date")))),
	CONSTRAINT "recurrence_exceptions_override_date" CHECK(("recurrence_exceptions"."override_date" IS NULL OR ("recurrence_exceptions"."override_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurrence_exceptions"."override_date" IS date("recurrence_exceptions"."override_date")))),
	CONSTRAINT "recurrence_exceptions_override_amount" CHECK(("recurrence_exceptions"."override_amount" IS NULL OR (typeof("recurrence_exceptions"."override_amount") = 'integer' AND "recurrence_exceptions"."override_amount" > 0 AND "recurrence_exceptions"."override_amount" <= 1000000000000))),
	CONSTRAINT "recurrence_exceptions_override_confirmed" CHECK("recurrence_exceptions"."override_confirmed" IS NULL OR "recurrence_exceptions"."override_confirmed" IN (0, 1)),
	CONSTRAINT "recurrence_exceptions_skip_has_no_override" CHECK("recurrence_exceptions"."action" = 'modify' OR ("recurrence_exceptions"."override_date" IS NULL AND "recurrence_exceptions"."override_amount" IS NULL
        AND "recurrence_exceptions"."override_account_id" IS NULL AND "recurrence_exceptions"."override_note" IS NULL AND "recurrence_exceptions"."override_confirmed" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurrence_exceptions_rule_occurrence` ON `recurrence_exceptions` (`rule_id`,`occurrence_date`);--> statement-breakpoint
CREATE TABLE `recurring_occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	`occurrence_key` text NOT NULL,
	`planned_item_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`planned_item_id`) REFERENCES `planned_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "recurring_occurrences_date" CHECK(("recurring_occurrences"."occurrence_date" IS NULL OR ("recurring_occurrences"."occurrence_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurring_occurrences"."occurrence_date" IS date("recurring_occurrences"."occurrence_date")))),
	CONSTRAINT "recurring_occurrences_key_shape" CHECK("recurring_occurrences"."occurrence_key" = "recurring_occurrences"."rule_id" || ':' || "recurring_occurrences"."occurrence_date")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_occurrences_occurrence_key_unique` ON `recurring_occurrences` (`occurrence_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_occurrences_planned_item_id_unique` ON `recurring_occurrences` (`planned_item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_occurrences_rule_date` ON `recurring_occurrences` (`rule_id`,`occurrence_date`);--> statement-breakpoint
CREATE TABLE `recurring_rule_pauses` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_id` text NOT NULL,
	`start` text NOT NULL,
	`end_exclusive` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "recurring_rule_pauses_start" CHECK(("recurring_rule_pauses"."start" IS NULL OR ("recurring_rule_pauses"."start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurring_rule_pauses"."start" IS date("recurring_rule_pauses"."start")))),
	CONSTRAINT "recurring_rule_pauses_end" CHECK(("recurring_rule_pauses"."end_exclusive" IS NULL OR ("recurring_rule_pauses"."end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurring_rule_pauses"."end_exclusive" IS date("recurring_rule_pauses"."end_exclusive")))),
	CONSTRAINT "recurring_rule_pauses_order" CHECK("recurring_rule_pauses"."end_exclusive" IS NULL OR "recurring_rule_pauses"."end_exclusive" > "recurring_rule_pauses"."start")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_rule_pauses_rule_start` ON `recurring_rule_pauses` (`rule_id`,`start`);--> statement-breakpoint
CREATE TABLE `recurring_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`direction` text NOT NULL,
	`name` text NOT NULL,
	`amount` integer NOT NULL,
	`account_id` text NOT NULL,
	`category_id` text,
	`frequency` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`day_of_month` integer,
	`month_of_year` integer,
	`weekday` integer,
	`start_date` text NOT NULL,
	`end_date` text,
	`auto_confirm` integer DEFAULT false NOT NULL,
	`note` text,
	`supersedes_rule_id` text,
	`idempotency_key` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`supersedes_rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "recurring_rules_kind" CHECK(("recurring_rules"."kind" IN ('bill', 'salary', 'other_expense', 'other_income'))),
	CONSTRAINT "recurring_rules_direction" CHECK(("recurring_rules"."direction" IN ('in', 'out'))),
	CONSTRAINT "recurring_rules_kind_direction" CHECK(("recurring_rules"."kind" IN ('bill', 'other_expense') AND "recurring_rules"."direction" = 'out')
        OR ("recurring_rules"."kind" IN ('salary', 'other_income') AND "recurring_rules"."direction" = 'in')),
	CONSTRAINT "recurring_rules_name" CHECK(("recurring_rules"."name" IS NULL OR (typeof("recurring_rules"."name") = 'text' AND length(trim("recurring_rules"."name")) > 0 AND length("recurring_rules"."name") <= 80))),
	CONSTRAINT "recurring_rules_amount" CHECK(("recurring_rules"."amount" IS NULL OR (typeof("recurring_rules"."amount") = 'integer' AND "recurring_rules"."amount" > 0 AND "recurring_rules"."amount" <= 1000000000000))),
	CONSTRAINT "recurring_rules_frequency" CHECK(("recurring_rules"."frequency" IN ('weekly', 'monthly', 'payday', 'yearly'))),
	CONSTRAINT "recurring_rules_interval" CHECK(("recurring_rules"."interval" IS NULL OR (typeof("recurring_rules"."interval") = 'integer' AND "recurring_rules"."interval" BETWEEN 1 AND 120))),
	CONSTRAINT "recurring_rules_interval_by_frequency" CHECK(("recurring_rules"."frequency" = 'weekly' AND "recurring_rules"."interval" <= 52) OR "recurring_rules"."frequency" = 'monthly' OR "recurring_rules"."interval" = 1),
	CONSTRAINT "recurring_rules_day_of_month" CHECK(("recurring_rules"."day_of_month" IS NULL OR (typeof("recurring_rules"."day_of_month") = 'integer' AND "recurring_rules"."day_of_month" BETWEEN 1 AND 31))),
	CONSTRAINT "recurring_rules_month_of_year" CHECK(("recurring_rules"."month_of_year" IS NULL OR (typeof("recurring_rules"."month_of_year") = 'integer' AND "recurring_rules"."month_of_year" BETWEEN 1 AND 12))),
	CONSTRAINT "recurring_rules_weekday" CHECK(("recurring_rules"."weekday" IS NULL OR (typeof("recurring_rules"."weekday") = 'integer' AND "recurring_rules"."weekday" BETWEEN 1 AND 7))),
	CONSTRAINT "recurring_rules_shape" CHECK(("recurring_rules"."frequency" = 'weekly' AND "recurring_rules"."weekday" IS NOT NULL AND "recurring_rules"."day_of_month" IS NULL AND "recurring_rules"."month_of_year" IS NULL)
        OR ("recurring_rules"."frequency" = 'monthly' AND "recurring_rules"."day_of_month" IS NOT NULL AND "recurring_rules"."weekday" IS NULL AND "recurring_rules"."month_of_year" IS NULL)
        OR ("recurring_rules"."frequency" = 'yearly' AND "recurring_rules"."day_of_month" IS NOT NULL AND "recurring_rules"."month_of_year" IS NOT NULL AND "recurring_rules"."weekday" IS NULL)
        OR ("recurring_rules"."frequency" = 'payday' AND "recurring_rules"."day_of_month" IS NULL AND "recurring_rules"."month_of_year" IS NULL AND "recurring_rules"."weekday" IS NULL AND "recurring_rules"."interval" = 1)),
	CONSTRAINT "recurring_rules_start_date" CHECK(("recurring_rules"."start_date" IS NULL OR ("recurring_rules"."start_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurring_rules"."start_date" IS date("recurring_rules"."start_date")))),
	CONSTRAINT "recurring_rules_end_date" CHECK(("recurring_rules"."end_date" IS NULL OR ("recurring_rules"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "recurring_rules"."end_date" IS date("recurring_rules"."end_date")))),
	CONSTRAINT "recurring_rules_end_after_start" CHECK("recurring_rules"."end_date" IS NULL OR "recurring_rules"."end_date" >= "recurring_rules"."start_date"),
	CONSTRAINT "recurring_rules_auto_confirm" CHECK(("recurring_rules"."auto_confirm" IN (0, 1)) AND ("recurring_rules"."direction" = 'in' OR "recurring_rules"."auto_confirm" = 0)),
	CONSTRAINT "recurring_rules_not_self" CHECK("recurring_rules"."supersedes_rule_id" IS NULL OR "recurring_rules"."supersedes_rule_id" <> "recurring_rules"."id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_rules_idempotency_key_unique` ON `recurring_rules` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `recurring_rules_account_idx` ON `recurring_rules` (`account_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_budget_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`from_period_id` text,
	`from_category_id` text,
	`to_period_id` text,
	`to_category_id` text,
	`to_goal_id` text,
	`from_goal_id` text,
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
	FOREIGN KEY (`from_goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`reverses_movement_id`) REFERENCES `budget_movements`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "budget_movements_kind" CHECK("__new_budget_movements"."kind" IN ('adjustment', 'transfer', 'advance', 'rollover', 'reversal', 'goal_hold', 'goal_release')),
	CONSTRAINT "budget_movements_amount" CHECK("__new_budget_movements"."amount" > 0 AND (typeof("__new_budget_movements"."amount") = 'integer' AND abs("__new_budget_movements"."amount") <= 1000000000000)),
	CONSTRAINT "budget_movements_reversal_ref" CHECK(("__new_budget_movements"."kind" = 'reversal') = ("__new_budget_movements"."reverses_movement_id" IS NOT NULL)),
	CONSTRAINT "budget_movements_from_category_needs_period" CHECK("__new_budget_movements"."from_category_id" IS NULL OR "__new_budget_movements"."from_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_to_category_needs_period" CHECK("__new_budget_movements"."to_category_id" IS NULL OR "__new_budget_movements"."to_period_id" IS NOT NULL),
	CONSTRAINT "budget_movements_has_side" CHECK("__new_budget_movements"."from_period_id" IS NOT NULL OR "__new_budget_movements"."to_period_id" IS NOT NULL OR "__new_budget_movements"."to_goal_id" IS NOT NULL
        OR "__new_budget_movements"."from_goal_id" IS NOT NULL),
	CONSTRAINT "budget_movements_adjustment_shape" CHECK("__new_budget_movements"."kind" <> 'adjustment' OR (("__new_budget_movements"."from_period_id" IS NULL) <> ("__new_budget_movements"."to_period_id" IS NULL) AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_transfer_shape" CHECK("__new_budget_movements"."kind" <> 'transfer' OR ("__new_budget_movements"."from_period_id" IS NOT NULL AND "__new_budget_movements"."to_period_id" IS NOT NULL
        AND "__new_budget_movements"."from_period_id" = "__new_budget_movements"."to_period_id"
        AND "__new_budget_movements"."from_category_id" IS NOT "__new_budget_movements"."to_category_id" AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_advance_shape" CHECK("__new_budget_movements"."kind" <> 'advance' OR ("__new_budget_movements"."from_period_id" IS NOT NULL AND "__new_budget_movements"."to_period_id" IS NOT NULL
        AND "__new_budget_movements"."from_period_id" <> "__new_budget_movements"."to_period_id" AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_rollover_shape" CHECK("__new_budget_movements"."kind" <> 'rollover' OR ("__new_budget_movements"."from_period_id" IS NOT NULL
        AND (("__new_budget_movements"."to_period_id" IS NOT NULL) <> ("__new_budget_movements"."to_goal_id" IS NOT NULL)))),
	CONSTRAINT "budget_movements_goal_hold_shape" CHECK("__new_budget_movements"."kind" <> 'goal_hold' OR ("__new_budget_movements"."from_period_id" IS NOT NULL AND "__new_budget_movements"."to_goal_id" IS NOT NULL
        AND "__new_budget_movements"."to_period_id" IS NULL AND "__new_budget_movements"."from_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_goal_release_shape" CHECK("__new_budget_movements"."kind" <> 'goal_release' OR ("__new_budget_movements"."from_goal_id" IS NOT NULL AND "__new_budget_movements"."to_period_id" IS NOT NULL
        AND "__new_budget_movements"."to_category_id" IS NULL AND "__new_budget_movements"."from_period_id" IS NULL AND "__new_budget_movements"."to_goal_id" IS NULL)),
	CONSTRAINT "budget_movements_from_goal_kinds" CHECK("__new_budget_movements"."from_goal_id" IS NULL OR "__new_budget_movements"."kind" IN ('goal_release', 'reversal'))
);
--> statement-breakpoint
INSERT INTO `__new_budget_movements`("id", "kind", "from_period_id", "from_category_id", "to_period_id", "to_category_id", "to_goal_id", "from_goal_id", "amount", "reason", "idempotency_key", "reverses_movement_id", "created_at") SELECT "id", "kind", "from_period_id", "from_category_id", "to_period_id", "to_category_id", "to_goal_id", NULL, "amount", "reason", "idempotency_key", "reverses_movement_id", "created_at" FROM `budget_movements`;--> statement-breakpoint
DROP TABLE `budget_movements`;--> statement-breakpoint
ALTER TABLE `__new_budget_movements` RENAME TO `budget_movements`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_idempotency_key_unique` ON `budget_movements` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_reverses_movement_id_unique` ON `budget_movements` (`reverses_movement_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_category` ON `budget_movements` (`from_period_id`,`from_category_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_movements_rollover_once_unassigned` ON `budget_movements` (`from_period_id`) WHERE "budget_movements"."kind" = 'rollover' AND "budget_movements"."from_category_id" IS NULL;--> statement-breakpoint
CREATE INDEX `budget_movements_from_period_idx` ON `budget_movements` (`from_period_id`);--> statement-breakpoint
CREATE INDEX `budget_movements_to_period_idx` ON `budget_movements` (`to_period_id`);--> statement-breakpoint
CREATE INDEX `budget_movements_to_goal_idx` ON `budget_movements` (`to_goal_id`);--> statement-breakpoint
CREATE INDEX `budget_movements_from_goal_idx` ON `budget_movements` (`from_goal_id`);--> statement-breakpoint
CREATE TABLE `__new_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target_amount` integer,
	`target_date` text,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "goals_name" CHECK(length(trim("__new_goals"."name")) > 0),
	CONSTRAINT "goals_target_amount" CHECK("__new_goals"."target_amount" IS NULL OR ("__new_goals"."target_amount" > 0 AND (typeof("__new_goals"."target_amount") = 'integer' AND abs("__new_goals"."target_amount") <= 1000000000000))),
	CONSTRAINT "goals_target_date" CHECK("__new_goals"."target_date" IS NULL OR ("__new_goals"."target_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_goals"."target_date" IS date("__new_goals"."target_date"))),
	CONSTRAINT "goals_note" CHECK("__new_goals"."note" IS NULL OR length("__new_goals"."note") <= 500)
);
--> statement-breakpoint
INSERT INTO `__new_goals`("id", "name", "target_amount", "target_date", "note", "sort_order", "archived_at", "created_at", "updated_at") SELECT "id", "name", "target_amount", "target_date", NULL, "sort_order", "archived_at", "created_at", "updated_at" FROM `goals`;--> statement-breakpoint
DROP TABLE `goals`;--> statement-breakpoint
ALTER TABLE `__new_goals` RENAME TO `goals`;--> statement-breakpoint
-- SỬA TAY: trigger trên `transactions` tham chiếu transaction_splits; ALTER … RENAME bên dưới
-- sẽ lỗi "no such table" nếu trigger còn. Xóa ở đây, 0007 tạo lại nguyên văn.
DROP TRIGGER IF EXISTS `transactions_type_vs_splits`;--> statement-breakpoint
CREATE TABLE `__new_transaction_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`category_id` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`spending_group` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "transaction_splits_spending_group" CHECK("__new_transaction_splits"."spending_group" IS NULL OR "__new_transaction_splits"."spending_group" IN ('fixed', 'essential', 'flexible', 'one_off')),
	CONSTRAINT "transaction_splits_amount" CHECK("__new_transaction_splits"."amount" > 0 AND (typeof("__new_transaction_splits"."amount") = 'integer' AND abs("__new_transaction_splits"."amount") <= 1000000000000))
);
--> statement-breakpoint
INSERT INTO `__new_transaction_splits`("id", "transaction_id", "category_id", "amount", "note", "sort_order", "spending_group") SELECT "id", "transaction_id", "category_id", "amount", "note", "sort_order", NULL FROM `transaction_splits`;--> statement-breakpoint
DROP TABLE `transaction_splits`;--> statement-breakpoint
ALTER TABLE `__new_transaction_splits` RENAME TO `transaction_splits`;--> statement-breakpoint
CREATE INDEX `transaction_splits_transaction_idx` ON `transaction_splits` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `transaction_splits_category_idx` ON `transaction_splits` (`category_id`);