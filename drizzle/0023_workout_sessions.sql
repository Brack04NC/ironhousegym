CREATE TABLE workout_sessions (
  id text PRIMARY KEY NOT NULL,
  member_id text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  workout_id text NOT NULL REFERENCES workouts(id),
  workout_version integer NOT NULL,
  title text NOT NULL,
  started_at text NOT NULL,
  finished_at text,
  status text NOT NULL DEFAULT 'in_progress',
  occurrence_date text,
  plan_json text NOT NULL,
  planned_steps integer NOT NULL,
  mutation_id text NOT NULL,
  CONSTRAINT workout_session_status CHECK (status IN ('in_progress','completed','partial','interrupted')),
  CONSTRAINT workout_session_finished CHECK ((finished_at IS NULL) = (status = 'in_progress')),
  CONSTRAINT workout_session_planned_steps CHECK (planned_steps >= 0)
);
--> statement-breakpoint
CREATE INDEX idx_workout_sessions_history ON workout_sessions(member_id, started_at, id);
--> statement-breakpoint
CREATE INDEX idx_workout_sessions_workout ON workout_sessions(member_id, workout_id, started_at, id);
--> statement-breakpoint
CREATE INDEX idx_workout_sessions_occurrence ON workout_sessions(member_id, workout_id, occurrence_date);
--> statement-breakpoint
ALTER TABLE entries ADD COLUMN session_id text REFERENCES workout_sessions(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE entries ADD COLUMN series_step integer;
--> statement-breakpoint
ALTER TABLE entries ADD COLUMN rpe real;
--> statement-breakpoint
ALTER TABLE entries ADD COLUMN rir integer;
--> statement-breakpoint
CREATE INDEX idx_entries_training_session ON entries(session_id, member_id);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_workout_session_series ON entries(session_id, workout_item_id, series_number, series_step)
  WHERE session_id IS NOT NULL AND kind IN ('weight','cardio');
