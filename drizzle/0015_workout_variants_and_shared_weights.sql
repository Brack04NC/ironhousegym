ALTER TABLE `workout_shares` ADD `include_weights` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workouts` ADD `variant_of_workout_id` text REFERENCES workouts(id);--> statement-breakpoint
ALTER TABLE `workouts` ADD `variant_number` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_workouts_variant` ON `workouts` (`variant_of_workout_id`,`variant_number`);