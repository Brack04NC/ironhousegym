ALTER TABLE `entries` ADD `speed` real;--> statement-breakpoint
ALTER TABLE `exercises` ADD `archived` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `exercises` ADD `identity_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_exercises_identity` ON `exercises` (`identity_key`);