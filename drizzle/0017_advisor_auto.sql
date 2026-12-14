CREATE TABLE `advisor_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`period_id` text,
	`title` text NOT NULL,
	`reason` text NOT NULL,
	`amount` integer NOT NULL,
	`data` text NOT NULL,
	`source_ref` text,
	`money_epoch` integer DEFAULT 0 NOT NULL,
	`undone_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "advisor_actions_kind_chk" CHECK(("advisor_actions"."kind" IN ('auto_allocate', 'goal_settle', 'auto_rebalance', 'rebalance_skipped'))),
	CONSTRAINT "advisor_actions_title_chk" CHECK(("advisor_actions"."title" IS NULL OR (typeof("advisor_actions"."title") = 'text' AND length(trim("advisor_actions"."title")) > 0 AND length("advisor_actions"."title") <= 300))),
	CONSTRAINT "advisor_actions_reason_chk" CHECK(length("advisor_actions"."reason") <= 500),
	CONSTRAINT "advisor_actions_amount_chk" CHECK(("advisor_actions"."amount" IS NULL OR (typeof("advisor_actions"."amount") = 'integer' AND "advisor_actions"."amount" >= 0 AND "advisor_actions"."amount" <= 1000000000000))),
	CONSTRAINT "advisor_actions_data_chk" CHECK(("advisor_actions"."data" IS NULL OR json_valid("advisor_actions"."data"))),
	CONSTRAINT "advisor_actions_epoch_chk" CHECK(("advisor_actions"."money_epoch" IS NULL OR (typeof("advisor_actions"."money_epoch") = 'integer' AND "advisor_actions"."money_epoch" BETWEEN 0 AND 1000000000))),
	CONSTRAINT "advisor_actions_undone_chk" CHECK(("advisor_actions"."undone_at" IS NULL OR typeof("advisor_actions"."undone_at") = 'integer'))
);
--> statement-breakpoint
CREATE INDEX `advisor_actions_created_idx` ON `advisor_actions` (`created_at`);--> statement-breakpoint
CREATE TABLE `advisor_goal_targets` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`goal_id` text NOT NULL,
	`target_amount` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "advisor_goal_targets_amount_chk" CHECK(("advisor_goal_targets"."target_amount" IS NULL OR (typeof("advisor_goal_targets"."target_amount") = 'integer' AND "advisor_goal_targets"."target_amount" >= 0 AND "advisor_goal_targets"."target_amount" <= 1000000000000)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_goal_targets_uq` ON `advisor_goal_targets` (`period_id`,`goal_id`);--> statement-breakpoint
CREATE TABLE `advisor_period_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`status` text DEFAULT 'unanswered' NOT NULL,
	`answered_at` integer,
	`auto_applied_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "advisor_period_plans_start_chk" CHECK(("advisor_period_plans"."period_start" IS NULL OR ("advisor_period_plans"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "advisor_period_plans"."period_start" IS date("advisor_period_plans"."period_start")))),
	CONSTRAINT "advisor_period_plans_status_chk" CHECK(("advisor_period_plans"."status" IN ('unanswered', 'answered', 'none', 'auto_skipped'))),
	CONSTRAINT "advisor_period_plans_answered_chk" CHECK(("advisor_period_plans"."answered_at" IS NULL OR typeof("advisor_period_plans"."answered_at") = 'integer')),
	CONSTRAINT "advisor_period_plans_auto_chk" CHECK(("advisor_period_plans"."auto_applied_at" IS NULL OR typeof("advisor_period_plans"."auto_applied_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_period_plans_period_start_unique` ON `advisor_period_plans` (`period_start`);--> statement-breakpoint
CREATE TABLE `advisor_settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`auto_enabled` integer DEFAULT true NOT NULL,
	`keep_carry_category_ids` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "advisor_settings_singleton_chk" CHECK("advisor_settings"."id" = 1),
	CONSTRAINT "advisor_settings_auto_chk" CHECK(("advisor_settings"."auto_enabled" IN (0, 1))),
	CONSTRAINT "advisor_settings_keep_carry_chk" CHECK(json_valid("advisor_settings"."keep_carry_category_ids") AND json_type("advisor_settings"."keep_carry_category_ids") = 'array')
);
--> statement-breakpoint
CREATE TABLE `advisor_special_items` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`name` text NOT NULL,
	`max_amount` integer NOT NULL,
	`category_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "advisor_special_items_start_chk" CHECK(("advisor_special_items"."period_start" IS NULL OR ("advisor_special_items"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "advisor_special_items"."period_start" IS date("advisor_special_items"."period_start")))),
	CONSTRAINT "advisor_special_items_name_chk" CHECK(("advisor_special_items"."name" IS NULL OR (typeof("advisor_special_items"."name") = 'text' AND length(trim("advisor_special_items"."name")) > 0 AND length("advisor_special_items"."name") <= 60))),
	CONSTRAINT "advisor_special_items_amount_chk" CHECK(("advisor_special_items"."max_amount" IS NULL OR (typeof("advisor_special_items"."max_amount") = 'integer' AND "advisor_special_items"."max_amount" > 0 AND "advisor_special_items"."max_amount" <= 1000000000000))),
	CONSTRAINT "advisor_special_items_sort_chk" CHECK(("advisor_special_items"."sort_order" IS NULL OR typeof("advisor_special_items"."sort_order") = 'integer'))
);
--> statement-breakpoint
CREATE INDEX `advisor_special_items_period_idx` ON `advisor_special_items` (`period_start`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_advisor_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`period_id` text NOT NULL,
	`review_id` text,
	`variant` text NOT NULL,
	`plan_hash` text NOT NULL,
	`result` text NOT NULL,
	`applied_at` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `budget_periods`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`review_id`) REFERENCES `advisor_reviews`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "advisor_applications_variant_chk" CHECK(("__new_advisor_applications"."variant" IN ('rule_50_30_20', 'balanced', 'aggressive', 'target'))),
	CONSTRAINT "advisor_applications_hash_chk" CHECK(("__new_advisor_applications"."plan_hash" IS NULL OR (typeof("__new_advisor_applications"."plan_hash") = 'text' AND length(trim("__new_advisor_applications"."plan_hash")) > 0 AND length("__new_advisor_applications"."plan_hash") <= 128))),
	CONSTRAINT "advisor_applications_result_chk" CHECK(("__new_advisor_applications"."result" IS NULL OR json_valid("__new_advisor_applications"."result"))),
	CONSTRAINT "advisor_applications_applied_at_chk" CHECK(("__new_advisor_applications"."applied_at" IS NULL OR typeof("__new_advisor_applications"."applied_at") = 'integer'))
);
--> statement-breakpoint
INSERT INTO `__new_advisor_applications`("id", "idempotency_key", "period_id", "review_id", "variant", "plan_hash", "result", "applied_at") SELECT "id", "idempotency_key", "period_id", "review_id", "variant", "plan_hash", "result", "applied_at" FROM `advisor_applications`;--> statement-breakpoint
DROP TABLE `advisor_applications`;--> statement-breakpoint
ALTER TABLE `__new_advisor_applications` RENAME TO `advisor_applications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_applications_idempotency_key_unique` ON `advisor_applications` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `advisor_applications_period_idx` ON `advisor_applications` (`period_id`);--> statement-breakpoint
CREATE INDEX `advisor_applications_review_idx` ON `advisor_applications` (`review_id`);--> statement-breakpoint
CREATE TABLE `__new_advisor_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`period_end_exclusive` text NOT NULL,
	`generated_on` text NOT NULL,
	`currency` text NOT NULL,
	`money_epoch` integer DEFAULT 0 NOT NULL,
	`result` text NOT NULL,
	`narrative` text NOT NULL,
	`model` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`applied_variant` text,
	`applied_at` integer,
	`regenerated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "advisor_reviews_start_chk" CHECK(("__new_advisor_reviews"."period_start" IS NULL OR ("__new_advisor_reviews"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_advisor_reviews"."period_start" IS date("__new_advisor_reviews"."period_start")))),
	CONSTRAINT "advisor_reviews_end_chk" CHECK(("__new_advisor_reviews"."period_end_exclusive" IS NULL OR ("__new_advisor_reviews"."period_end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_advisor_reviews"."period_end_exclusive" IS date("__new_advisor_reviews"."period_end_exclusive")))),
	CONSTRAINT "advisor_reviews_range_chk" CHECK("__new_advisor_reviews"."period_end_exclusive" > "__new_advisor_reviews"."period_start"),
	CONSTRAINT "advisor_reviews_generated_chk" CHECK(("__new_advisor_reviews"."generated_on" IS NULL OR ("__new_advisor_reviews"."generated_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "__new_advisor_reviews"."generated_on" IS date("__new_advisor_reviews"."generated_on")))),
	CONSTRAINT "advisor_reviews_currency_chk" CHECK(("__new_advisor_reviews"."currency" IN ('JPY', 'VND'))),
	CONSTRAINT "advisor_reviews_epoch_chk" CHECK(("__new_advisor_reviews"."money_epoch" IS NULL OR (typeof("__new_advisor_reviews"."money_epoch") = 'integer' AND "__new_advisor_reviews"."money_epoch" BETWEEN 0 AND 1000000000))),
	CONSTRAINT "advisor_reviews_result_chk" CHECK(("__new_advisor_reviews"."result" IS NULL OR json_valid("__new_advisor_reviews"."result"))),
	CONSTRAINT "advisor_reviews_narrative_chk" CHECK(("__new_advisor_reviews"."narrative" IS NULL OR json_valid("__new_advisor_reviews"."narrative"))),
	CONSTRAINT "advisor_reviews_model_chk" CHECK(("__new_advisor_reviews"."model" IS NULL OR (typeof("__new_advisor_reviews"."model") = 'text' AND length(trim("__new_advisor_reviews"."model")) > 0 AND length("__new_advisor_reviews"."model") <= 100))),
	CONSTRAINT "advisor_reviews_status_chk" CHECK(("__new_advisor_reviews"."status" IN ('pending', 'applied', 'dismissed'))),
	CONSTRAINT "advisor_reviews_variant_chk" CHECK(("__new_advisor_reviews"."applied_variant" IN ('rule_50_30_20', 'balanced', 'aggressive', 'target'))),
	CONSTRAINT "advisor_reviews_applied_at_chk" CHECK(("__new_advisor_reviews"."applied_at" IS NULL OR typeof("__new_advisor_reviews"."applied_at") = 'integer')),
	CONSTRAINT "advisor_reviews_regenerated_at_chk" CHECK(("__new_advisor_reviews"."regenerated_at" IS NULL OR typeof("__new_advisor_reviews"."regenerated_at") = 'integer'))
);
--> statement-breakpoint
INSERT INTO `__new_advisor_reviews`("id", "period_start", "period_end_exclusive", "generated_on", "currency", "money_epoch", "result", "narrative", "model", "status", "applied_variant", "applied_at", "regenerated_at", "created_at", "updated_at") SELECT "id", "period_start", "period_end_exclusive", "generated_on", "currency", "money_epoch", "result", "narrative", "model", "status", "applied_variant", "applied_at", "regenerated_at", "created_at", "updated_at" FROM `advisor_reviews`;--> statement-breakpoint
-- Giữ liên kết advisor_applications.review_id: DROP TABLE với khóa ngoại bật sẽ ON DELETE SET NULL.
CREATE TABLE `__advisor_app_review` AS SELECT `id`, `review_id` FROM `advisor_applications` WHERE `review_id` IS NOT NULL;--> statement-breakpoint
DROP TABLE `advisor_reviews`;--> statement-breakpoint
ALTER TABLE `__new_advisor_reviews` RENAME TO `advisor_reviews`;--> statement-breakpoint
UPDATE `advisor_applications` SET `review_id` = (SELECT r.`review_id` FROM `__advisor_app_review` r WHERE r.`id` = `advisor_applications`.`id`) WHERE `id` IN (SELECT `id` FROM `__advisor_app_review`);--> statement-breakpoint
DROP TABLE `__advisor_app_review`;--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_reviews_period_start_unique` ON `advisor_reviews` (`period_start`);