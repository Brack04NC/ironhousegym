ALTER TABLE `annotations` ADD `weight_updated_at` text;--> statement-breakpoint
CREATE INDEX `idx_members_listing` ON `members` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_workouts_official_listing` ON `workouts` (`archived`,`updated_at`,`id`) WHERE "workouts"."official"=1;