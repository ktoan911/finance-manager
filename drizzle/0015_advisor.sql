CREATE TABLE `advisor_applications` (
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
	CONSTRAINT "advisor_applications_variant_chk" CHECK(("advisor_applications"."variant" IN ('balanced', 'aggressive', 'target'))),
	CONSTRAINT "advisor_applications_hash_chk" CHECK(("advisor_applications"."plan_hash" IS NULL OR (typeof("advisor_applications"."plan_hash") = 'text' AND length(trim("advisor_applications"."plan_hash")) > 0 AND length("advisor_applications"."plan_hash") <= 128))),
	CONSTRAINT "advisor_applications_result_chk" CHECK(("advisor_applications"."result" IS NULL OR json_valid("advisor_applications"."result"))),
	CONSTRAINT "advisor_applications_applied_at_chk" CHECK(("advisor_applications"."applied_at" IS NULL OR typeof("advisor_applications"."applied_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_applications_idempotency_key_unique` ON `advisor_applications` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `advisor_applications_period_idx` ON `advisor_applications` (`period_id`);--> statement-breakpoint
CREATE INDEX `advisor_applications_review_idx` ON `advisor_applications` (`review_id`);--> statement-breakpoint
CREATE TABLE `advisor_reviews` (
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
	CONSTRAINT "advisor_reviews_start_chk" CHECK(("advisor_reviews"."period_start" IS NULL OR ("advisor_reviews"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "advisor_reviews"."period_start" IS date("advisor_reviews"."period_start")))),
	CONSTRAINT "advisor_reviews_end_chk" CHECK(("advisor_reviews"."period_end_exclusive" IS NULL OR ("advisor_reviews"."period_end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "advisor_reviews"."period_end_exclusive" IS date("advisor_reviews"."period_end_exclusive")))),
	CONSTRAINT "advisor_reviews_range_chk" CHECK("advisor_reviews"."period_end_exclusive" > "advisor_reviews"."period_start"),
	CONSTRAINT "advisor_reviews_generated_chk" CHECK(("advisor_reviews"."generated_on" IS NULL OR ("advisor_reviews"."generated_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "advisor_reviews"."generated_on" IS date("advisor_reviews"."generated_on")))),
	CONSTRAINT "advisor_reviews_currency_chk" CHECK(("advisor_reviews"."currency" IN ('JPY', 'VND'))),
	CONSTRAINT "advisor_reviews_epoch_chk" CHECK(("advisor_reviews"."money_epoch" IS NULL OR (typeof("advisor_reviews"."money_epoch") = 'integer' AND "advisor_reviews"."money_epoch" BETWEEN 0 AND 1000000000))),
	CONSTRAINT "advisor_reviews_result_chk" CHECK(("advisor_reviews"."result" IS NULL OR json_valid("advisor_reviews"."result"))),
	CONSTRAINT "advisor_reviews_narrative_chk" CHECK(("advisor_reviews"."narrative" IS NULL OR json_valid("advisor_reviews"."narrative"))),
	CONSTRAINT "advisor_reviews_model_chk" CHECK(("advisor_reviews"."model" IS NULL OR (typeof("advisor_reviews"."model") = 'text' AND length(trim("advisor_reviews"."model")) > 0 AND length("advisor_reviews"."model") <= 100))),
	CONSTRAINT "advisor_reviews_status_chk" CHECK(("advisor_reviews"."status" IN ('pending', 'applied', 'dismissed'))),
	CONSTRAINT "advisor_reviews_variant_chk" CHECK(("advisor_reviews"."applied_variant" IN ('balanced', 'aggressive', 'target'))),
	CONSTRAINT "advisor_reviews_applied_at_chk" CHECK(("advisor_reviews"."applied_at" IS NULL OR typeof("advisor_reviews"."applied_at") = 'integer')),
	CONSTRAINT "advisor_reviews_regenerated_at_chk" CHECK(("advisor_reviews"."regenerated_at" IS NULL OR typeof("advisor_reviews"."regenerated_at") = 'integer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advisor_reviews_period_start_unique` ON `advisor_reviews` (`period_start`);