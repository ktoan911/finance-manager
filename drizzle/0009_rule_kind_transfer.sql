PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_category_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`category_id` text,
	`kind` text DEFAULT 'category' NOT NULL,
	`transfer_account_id` text,
	`account_id` text,
	`priority` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`transfer_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "category_rules_name" CHECK(("__new_category_rules"."name" IS NULL OR (typeof("__new_category_rules"."name") = 'text' AND length(trim("__new_category_rules"."name")) > 0 AND length("__new_category_rules"."name") <= 60))),
	CONSTRAINT "category_rules_match_type" CHECK(("__new_category_rules"."match_type" IN ('contains', 'startsWith', 'exact', 'regex'))),
	CONSTRAINT "category_rules_pattern" CHECK(("__new_category_rules"."pattern" IS NULL OR (typeof("__new_category_rules"."pattern") = 'text' AND length(trim("__new_category_rules"."pattern")) > 0 AND length("__new_category_rules"."pattern") <= 200))),
	CONSTRAINT "category_rules_regex_length" CHECK("__new_category_rules"."match_type" <> 'regex' OR length("__new_category_rules"."pattern") <= 80),
	CONSTRAINT "category_rules_kind" CHECK(("__new_category_rules"."kind" IN ('category', 'transfer'))),
	CONSTRAINT "category_rules_kind_shape" CHECK(("__new_category_rules"."kind" = 'category' AND "__new_category_rules"."category_id" IS NOT NULL AND "__new_category_rules"."transfer_account_id" IS NULL)
        OR ("__new_category_rules"."kind" = 'transfer' AND "__new_category_rules"."category_id" IS NULL AND "__new_category_rules"."transfer_account_id" IS NOT NULL)),
	CONSTRAINT "category_rules_priority" CHECK(("__new_category_rules"."priority" IS NULL OR (typeof("__new_category_rules"."priority") = 'integer' AND "__new_category_rules"."priority" BETWEEN 0 AND 100000))),
	CONSTRAINT "category_rules_enabled" CHECK(("__new_category_rules"."enabled" IN (0, 1)))
);
--> statement-breakpoint
INSERT INTO `__new_category_rules`("id", "name", "match_type", "pattern", "category_id", "kind", "transfer_account_id", "account_id", "priority", "enabled", "created_at", "updated_at") SELECT "id", "name", "match_type", "pattern", "category_id", 'category', NULL, "account_id", "priority", "enabled", "created_at", "updated_at" FROM `category_rules`;--> statement-breakpoint
DROP TABLE `category_rules`;--> statement-breakpoint
ALTER TABLE `__new_category_rules` RENAME TO `category_rules`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `category_rules_priority_idx` ON `category_rules` (`priority`);