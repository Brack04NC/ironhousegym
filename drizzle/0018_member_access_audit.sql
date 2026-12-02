CREATE TABLE `member_access_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_member_id` text NOT NULL,
	`subject_member_id` text NOT NULL,
	`previous_role` text,
	`new_role` text NOT NULL,
	`previous_status` text,
	`new_status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_member_access_audit_subject` ON `member_access_audit` (`subject_member_id`,`created_at`);