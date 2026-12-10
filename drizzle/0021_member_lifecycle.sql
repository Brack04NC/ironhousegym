CREATE TABLE `membership_expiry_email_attempts` (
	`member_id` text NOT NULL,
	`expires_on` text NOT NULL,
	`reminder_days` integer NOT NULL,
	`attempted_at` integer NOT NULL,
	`outcome` text DEFAULT 'claimed' NOT NULL,
	PRIMARY KEY(`member_id`, `expires_on`, `reminder_days`),
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `member_access_audit` ADD `previous_app_access_blocked` integer;--> statement-breakpoint
ALTER TABLE `member_access_audit` ADD `new_app_access_blocked` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `members` ADD `badge_code` text;--> statement-breakpoint
ALTER TABLE `members` ADD `badge_active` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `members` ADD `subscription_expires_on` text;--> statement-breakpoint
ALTER TABLE `members` ADD `medical_certificate_expires_on` text;--> statement-breakpoint
ALTER TABLE `members` ADD `app_access_blocked` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_members_badge_code` ON `members` ("badge_code" COLLATE NOCASE);--> statement-breakpoint
CREATE INDEX `idx_members_subscription_expiry` ON `members` (`subscription_expires_on`);--> statement-breakpoint
CREATE INDEX `idx_members_certificate_expiry` ON `members` (`medical_certificate_expires_on`);