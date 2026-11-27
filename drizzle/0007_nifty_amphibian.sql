CREATE TABLE `google_auth_challenges` (
	`nonce_hash` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_google_challenge_expiry` ON `google_auth_challenges` (`expires_at`);--> statement-breakpoint
CREATE TABLE `google_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_google_session_member` ON `google_sessions` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_google_session_expiry` ON `google_sessions` (`expires_at`);--> statement-breakpoint
ALTER TABLE `members` ADD `google_subject` text;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_members_google` ON `members` (`google_subject`);