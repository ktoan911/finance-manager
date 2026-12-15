CREATE TABLE `insight_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end_exclusive` text NOT NULL,
	`stats` text NOT NULL,
	`analysis` text NOT NULL,
	`source` text NOT NULL,
	`read_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT "insight_reports_kind" CHECK(("insight_reports"."kind" IN ('day', 'week', 'month', 'year'))),
	CONSTRAINT "insight_reports_source" CHECK(("insight_reports"."source" IN ('ai', 'rules'))),
	CONSTRAINT "insight_reports_start" CHECK(("insight_reports"."period_start" IS NULL OR ("insight_reports"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "insight_reports"."period_start" IS date("insight_reports"."period_start")))),
	CONSTRAINT "insight_reports_end" CHECK(("insight_reports"."period_end_exclusive" IS NULL OR ("insight_reports"."period_end_exclusive" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "insight_reports"."period_end_exclusive" IS date("insight_reports"."period_end_exclusive")))),
	CONSTRAINT "insight_reports_range" CHECK("insight_reports"."period_end_exclusive" > "insight_reports"."period_start"),
	CONSTRAINT "insight_reports_stats" CHECK(("insight_reports"."stats" IS NULL OR json_valid("insight_reports"."stats"))),
	CONSTRAINT "insight_reports_analysis" CHECK(("insight_reports"."analysis" IS NULL OR json_valid("insight_reports"."analysis")))
);
--> statement-breakpoint
CREATE INDEX `insight_reports_created_idx` ON `insight_reports` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `insight_reports_kind_start_uq` ON `insight_reports` (`kind`,`period_start`);