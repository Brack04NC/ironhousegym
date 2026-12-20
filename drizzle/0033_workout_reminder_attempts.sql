ALTER TABLE `workout_reminder_dispatches` ADD `session_hash` text;--> statement-breakpoint
ALTER TABLE `workout_reminder_dispatches` ADD `last_attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_reminder_dispatches` ADD `attempts` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_reminder_dispatches` ADD `delivered` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_workout_reminder_dispatches_attempt` ON `workout_reminder_dispatches` (`last_attempt`);