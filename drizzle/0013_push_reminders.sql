CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`session_hash` text NOT NULL,
	`auth` text NOT NULL,
	`p256dh` text NOT NULL,
	`morning` integer NOT NULL,
	`evening` integer NOT NULL,
	`morning_date` text,
	`evening_date` text,
	`last_attempt` integer DEFAULT 0 NOT NULL,
	`last_test` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_push_member` ON `push_subscriptions` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_push_session` ON `push_subscriptions` (`session_hash`);