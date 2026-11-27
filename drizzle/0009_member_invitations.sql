CREATE TABLE `member_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`created_by` text NOT NULL,
	`token_hash` text NOT NULL,
	`email` text NOT NULL,
	`purpose` text NOT NULL,
	`delivery` text DEFAULT 'link' NOT NULL,
	`message_id` text,
	`created_at` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` text,
	`revoked_at` text,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_invitation_token` ON `member_invitations` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_invitation_member_created` ON `member_invitations` (`member_id`,`created_at`);