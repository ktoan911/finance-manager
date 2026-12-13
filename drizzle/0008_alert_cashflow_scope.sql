PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_alert_thresholds` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`category_id` text,
	`threshold_type` text NOT NULL,
	`value` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "alert_thresholds_scope" CHECK(("__new_alert_thresholds"."scope" IN ('category', 'total', 'cashflow'))),
	CONSTRAINT "alert_thresholds_scope_shape" CHECK(("__new_alert_thresholds"."scope" = 'category') = ("__new_alert_thresholds"."category_id" IS NOT NULL)),
	CONSTRAINT "alert_thresholds_type" CHECK(("__new_alert_thresholds"."threshold_type" IN ('percent', 'amount'))),
	CONSTRAINT "alert_thresholds_cashflow_amount" CHECK("__new_alert_thresholds"."scope" <> 'cashflow' OR "__new_alert_thresholds"."threshold_type" = 'amount'),
	CONSTRAINT "alert_thresholds_value" CHECK(("__new_alert_thresholds"."threshold_type" = 'percent' AND typeof("__new_alert_thresholds"."value") = 'integer' AND "__new_alert_thresholds"."value" BETWEEN 1 AND 1000)
        OR ("__new_alert_thresholds"."threshold_type" = 'amount' AND ("__new_alert_thresholds"."value" IS NULL OR (typeof("__new_alert_thresholds"."value") = 'integer' AND "__new_alert_thresholds"."value" > 0 AND "__new_alert_thresholds"."value" <= 1000000000000)) AND "__new_alert_thresholds"."value" IS NOT NULL)),
	CONSTRAINT "alert_thresholds_enabled" CHECK(("__new_alert_thresholds"."enabled" IN (0, 1)))
);
--> statement-breakpoint
INSERT INTO `__new_alert_thresholds`("id", "scope", "category_id", "threshold_type", "value", "enabled", "created_at", "updated_at") SELECT "id", "scope", "category_id", "threshold_type", "value", "enabled", "created_at", "updated_at" FROM `alert_thresholds`;--> statement-breakpoint
DROP TABLE `alert_thresholds`;--> statement-breakpoint
ALTER TABLE `__new_alert_thresholds` RENAME TO `alert_thresholds`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `alert_thresholds_unique_category` ON `alert_thresholds` (`category_id`,`threshold_type`,`value`) WHERE "alert_thresholds"."category_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `alert_thresholds_unique_total` ON `alert_thresholds` (`scope`,`threshold_type`,`value`) WHERE "alert_thresholds"."category_id" IS NULL;