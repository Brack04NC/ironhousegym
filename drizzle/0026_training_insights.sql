CREATE TABLE `training_goals` (
  `id` text PRIMARY KEY NOT NULL,
  `member_id` text NOT NULL REFERENCES `members`(`id`) ON DELETE CASCADE,
  `kind` text NOT NULL CHECK (`kind` IN ('weekly_sessions','monthly_sessions','weight','reps','monthly_volume','monthly_distance','monthly_hours')),
  `exercise_id` text REFERENCES `exercises`(`id`),
  `target` real NOT NULL CHECK (`target` > 0),
  `baseline` real NOT NULL CHECK (`baseline` >= 0),
  `started_on` text NOT NULL,
  `deadline` text,
  `archived_on` text,
  `revision` integer NOT NULL CHECK (`revision` > 0),
  `last_operation` text NOT NULL,
  `updated_at` text NOT NULL,
  CHECK ((`kind` IN ('weight','reps')) = (`exercise_id` IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_training_goals_member` ON `training_goals` (`member_id`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `training_progression_preferences` (
  `member_id` text NOT NULL REFERENCES `members`(`id`) ON DELETE CASCADE,
  `exercise_id` text NOT NULL REFERENCES `exercises`(`id`) ON DELETE CASCADE,
  `increment_kg` real NOT NULL CHECK (`increment_kg` BETWEEN 0.25 AND 20),
  `reference_kg` real CHECK (`reference_kg` BETWEEN 0 AND 2000),
  `revision` integer NOT NULL CHECK (`revision` > 0),
  `last_operation` text NOT NULL,
  PRIMARY KEY (`member_id`, `exercise_id`)
);
