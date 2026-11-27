ALTER TABLE `workout_items` ADD `machine_id` text REFERENCES machines(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `workout_items` ADD `machine_name` text DEFAULT '' NOT NULL;