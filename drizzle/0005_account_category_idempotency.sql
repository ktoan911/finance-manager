ALTER TABLE `accounts` ADD `idempotency_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_idempotency_key_unique` ON `accounts` (`idempotency_key`);--> statement-breakpoint
ALTER TABLE `categories` ADD `idempotency_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_idempotency_key_unique` ON `categories` (`idempotency_key`);