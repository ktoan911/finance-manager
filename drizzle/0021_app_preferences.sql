CREATE TABLE `app_preferences` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "app_preferences_key" CHECK(("app_preferences"."key" IS NULL OR (typeof("app_preferences"."key") = 'text' AND length(trim("app_preferences"."key")) > 0 AND length("app_preferences"."key") <= 40))),
	CONSTRAINT "app_preferences_value" CHECK(("app_preferences"."value" IS NULL OR json_valid("app_preferences"."value")))
);
