CREATE TABLE `workout_invite_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`shared_title` text NOT NULL,
	`shared_by` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`handled_at` text,
	`handled_by` text,
	FOREIGN KEY (`share_id`) REFERENCES `workout_shares`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`handled_by`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_workout_invite_requests_pending_email` ON `workout_invite_requests` (`email`) WHERE "workout_invite_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `idx_workout_invite_requests_status_date` ON `workout_invite_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `workout_share_imports` (
	`share_id` text NOT NULL,
	`member_id` text NOT NULL,
	`workout_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`share_id`, `member_id`),
	FOREIGN KEY (`share_id`) REFERENCES `workout_shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_workout_share_imports_workout` ON `workout_share_imports` (`workout_id`);--> statement-breakpoint
CREATE TABLE `workout_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`workout_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`author_name` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_workout_shares_token` ON `workout_shares` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_workout_shares_active` ON `workout_shares` (`workout_id`) WHERE "workout_shares"."revoked_at" IS NULL;--> statement-breakpoint
ALTER TABLE `push_subscriptions` ADD `invite_requests` integer DEFAULT 0 NOT NULL;