CREATE TABLE `savings_books` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`principal` integer NOT NULL,
	`rate_ppm` integer NOT NULL,
	`compounding` text NOT NULL,
	`tax_profile` text NOT NULL,
	`open_date` text NOT NULL,
	`closed_date` text,
	`payout` integer,
	`note` text,
	`idempotency_key` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "savings_books_name" CHECK(("savings_books"."name" IS NULL OR (typeof("savings_books"."name") = 'text' AND length(trim("savings_books"."name")) > 0 AND length("savings_books"."name") <= 40))),
	CONSTRAINT "savings_books_principal" CHECK(("savings_books"."principal" IS NULL OR (typeof("savings_books"."principal") = 'integer' AND "savings_books"."principal" > 0 AND "savings_books"."principal" <= 1000000000000))),
	CONSTRAINT "savings_books_rate" CHECK(("savings_books"."rate_ppm" IS NULL OR (typeof("savings_books"."rate_ppm") = 'integer' AND "savings_books"."rate_ppm" BETWEEN 0 AND 100000))),
	CONSTRAINT "savings_books_compounding" CHECK(("savings_books"."compounding" IN ('none', 'monthly', 'semiannual', 'annual'))),
	CONSTRAINT "savings_books_tax" CHECK(("savings_books"."tax_profile" IN ('japan', 'exempt'))),
	CONSTRAINT "savings_books_open_date" CHECK(("savings_books"."open_date" IS NULL OR ("savings_books"."open_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_books"."open_date" IS date("savings_books"."open_date")))),
	CONSTRAINT "savings_books_closed_date" CHECK(("savings_books"."closed_date" IS NULL OR ("savings_books"."closed_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_books"."closed_date" IS date("savings_books"."closed_date")))),
	CONSTRAINT "savings_books_closed_after_open" CHECK("savings_books"."closed_date" IS NULL OR "savings_books"."closed_date" >= "savings_books"."open_date"),
	CONSTRAINT "savings_books_payout" CHECK(("savings_books"."payout" IS NULL OR (typeof("savings_books"."payout") = 'integer' AND "savings_books"."payout" >= 0 AND "savings_books"."payout" <= 1000000000000))),
	CONSTRAINT "savings_books_closed_shape" CHECK(("savings_books"."closed_date" IS NULL) = ("savings_books"."payout" IS NULL)),
	CONSTRAINT "savings_books_note" CHECK(("savings_books"."note" IS NULL OR (typeof("savings_books"."note") = 'text' AND length(trim("savings_books"."note")) > 0 AND length("savings_books"."note") <= 200)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_books_idempotency_key_unique` ON `savings_books` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `savings_adjustments` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`note` text,
	`idempotency_key` text,
	`created_at` integer NOT NULL,
	CONSTRAINT "savings_adjustments_date" CHECK(("savings_adjustments"."date" IS NULL OR ("savings_adjustments"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND "savings_adjustments"."date" IS date("savings_adjustments"."date")))),
	CONSTRAINT "savings_adjustments_amount" CHECK(("savings_adjustments"."amount" IS NULL OR (typeof("savings_adjustments"."amount") = 'integer' AND abs("savings_adjustments"."amount") <= 1000000000000))),
	CONSTRAINT "savings_adjustments_note" CHECK(("savings_adjustments"."note" IS NULL OR (typeof("savings_adjustments"."note") = 'text' AND length(trim("savings_adjustments"."note")) > 0 AND length("savings_adjustments"."note") <= 200)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `savings_adjustments_idempotency_key_unique` ON `savings_adjustments` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `savings_adjustments_date_idx` ON `savings_adjustments` (`date`);