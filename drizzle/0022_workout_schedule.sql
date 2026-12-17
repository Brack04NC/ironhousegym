CREATE TABLE `workout_schedule` (
	`workout_id` text PRIMARY KEY NOT NULL,
	`weekday_mask` integer NOT NULL,
	`revision` integer NOT NULL,
	`mutation_id` text NOT NULL,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "workout_schedule_valid_weekdays" CHECK("workout_schedule"."weekday_mask" BETWEEN 0 AND 127),
	CONSTRAINT "workout_schedule_positive_revision" CHECK("workout_schedule"."revision" > 0)
);
