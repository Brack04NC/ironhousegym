DROP INDEX `idx_entries_member_exercise_date`;--> statement-breakpoint
CREATE INDEX `idx_entries_member_date` ON `entries` (`member_id`,`performed_at`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_entries_member_exercise_history` ON `entries` (`member_id`,`exercise_id`,`performed_at`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_entries_member_workout_history` ON `entries` (`member_id`,`workout_id`,`kind`,`performed_at`,`created_at`,`id`);--> statement-breakpoint
DROP INDEX `idx_workout_invite_requests_status_date`;--> statement-breakpoint
CREATE INDEX `idx_workout_invite_requests_pending_order` ON `workout_invite_requests` (`status`,`created_at`,`id`);