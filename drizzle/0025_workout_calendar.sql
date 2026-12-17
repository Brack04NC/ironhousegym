CREATE TABLE workout_schedule_periods (
  workout_id text NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  weekday_mask integer NOT NULL,
  since text NOT NULL,
  PRIMARY KEY(workout_id, revision)
);
--> statement-breakpoint
INSERT INTO workout_schedule_periods (workout_id,revision,weekday_mask,since)
SELECT workout_id,revision,weekday_mask,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM workout_schedule;
--> statement-breakpoint
CREATE TRIGGER record_workout_schedule_initial AFTER INSERT ON workout_schedule
BEGIN
  INSERT INTO workout_schedule_periods (workout_id,revision,weekday_mask,since)
  VALUES (new.workout_id,new.revision,new.weekday_mask,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER record_workout_schedule_update AFTER UPDATE OF weekday_mask ON workout_schedule
WHEN old.weekday_mask<>new.weekday_mask
BEGIN
  INSERT INTO workout_schedule_periods (workout_id,revision,weekday_mask,since)
  VALUES (new.workout_id,new.revision,new.weekday_mask,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TABLE workout_calendar_exceptions (
  workout_id text NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  source_date text NOT NULL,
  target_date text,
  reminder text,
  revision integer NOT NULL CHECK(revision>0),
  mutation_id text NOT NULL,
  PRIMARY KEY(workout_id,source_date)
);
--> statement-breakpoint
CREATE INDEX idx_workout_calendar_target ON workout_calendar_exceptions(target_date,workout_id);
--> statement-breakpoint
CREATE TABLE workout_reminder_preferences (
  member_id text PRIMARY KEY NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  time text NOT NULL
);
--> statement-breakpoint
CREATE TABLE workout_reminder_overrides (
  workout_id text PRIMARY KEY NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  time text NOT NULL
);
--> statement-breakpoint
ALTER TABLE push_subscriptions ADD COLUMN workout_reminders integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE workout_reminder_dispatches (
  endpoint text NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,
  workout_id text NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  source_date text NOT NULL,
  due_date text NOT NULL,
  claim text NOT NULL,
  PRIMARY KEY(endpoint,workout_id,source_date,due_date)
);
--> statement-breakpoint
CREATE INDEX idx_workout_reminder_dispatches_date ON workout_reminder_dispatches(due_date);
