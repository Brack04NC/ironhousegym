ALTER TABLE workouts ADD COLUMN expires_on text;
--> statement-breakpoint
CREATE INDEX idx_workouts_expiry ON workouts (expires_on) WHERE official=1 AND archived=0 AND expires_on IS NOT NULL;
--> statement-breakpoint
CREATE TABLE workout_templates (
  id text PRIMARY KEY NOT NULL,
  creator_id text NOT NULL REFERENCES members(id),
  title text NOT NULL,
  description text NOT NULL,
  program_json text NOT NULL,
  revision integer NOT NULL,
  updated_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_workout_templates_updated ON workout_templates (updated_at, id);
