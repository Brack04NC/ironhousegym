ALTER TABLE machines ADD COLUMN availability_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE machines ADD COLUMN availability_mutation_id TEXT;
--> statement-breakpoint
ALTER TABLE machines ADD COLUMN alternative_exercise_id TEXT REFERENCES exercises(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE machines ADD COLUMN alternative_machine_id TEXT;
--> statement-breakpoint
ALTER TABLE machines ADD COLUMN maintenance_started_on TEXT;
--> statement-breakpoint
ALTER TABLE machines ADD COLUMN maintenance_expected_on TEXT;
--> statement-breakpoint
CREATE TABLE machine_interventions (
  id TEXT PRIMARY KEY NOT NULL,
  machine_id TEXT NOT NULL REFERENCES machines(id),
  actor_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  previous_status TEXT NOT NULL,
  status TEXT NOT NULL,
  started_on TEXT,
  expected_on TEXT,
  alternative_exercise_id TEXT REFERENCES exercises(id) ON DELETE SET NULL,
  alternative_name TEXT,
  reason TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_machine_interventions_history ON machine_interventions(machine_id, recorded_at DESC, id DESC);
