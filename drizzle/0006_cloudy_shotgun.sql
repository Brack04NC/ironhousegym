CREATE TABLE `machine_settings` (
	`member_id` text NOT NULL,
	`machine_id` text NOT NULL,
	`fields_json` text DEFAULT '[]' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`member_id`, `machine_id`),
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `exercises` ADD `equipment` text DEFAULT 'free' NOT NULL;--> statement-breakpoint
ALTER TABLE `gym` ADD `machine_catalog_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `machines` ADD `exercise_id` text REFERENCES exercises(id);--> statement-breakpoint
ALTER TABLE `machines` ADD `settings_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_machines_exercise` ON `machines` (`exercise_id`);