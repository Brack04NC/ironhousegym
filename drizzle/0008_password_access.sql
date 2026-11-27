CREATE TABLE `auth_rate_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`attempts` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_auth_rate_expiry` ON `auth_rate_limits` (`expires_at`);--> statement-breakpoint
CREATE TABLE `member_credentials` (
	`member_id` text PRIMARY KEY NOT NULL,
	`username` text,
	`password_hash` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_credentials_username` ON `member_credentials` (`username`);--> statement-breakpoint
CREATE TABLE `password_setup_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_password_setup_member` ON `password_setup_tokens` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_password_setup_expiry` ON `password_setup_tokens` (`expires_at`);--> statement-breakpoint
ALTER TABLE `google_sessions` ADD `provider` text DEFAULT 'google' NOT NULL;