ALTER TABLE `entries` ADD `kind` text DEFAULT 'weight' NOT NULL;--> statement-breakpoint
ALTER TABLE `entries` ADD `duration` real;--> statement-breakpoint
ALTER TABLE `entries` ADD `distance` real;