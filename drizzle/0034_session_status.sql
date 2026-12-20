-- Keep the status in sync with the same slots counted by session-finish.
-- A lap is a stopwatch measurement, never a completed set.
CREATE TRIGGER workout_session_entry_removed AFTER DELETE ON entries
WHEN OLD.session_id IS NOT NULL AND OLD.kind IN ('weight','cardio')
BEGIN
  UPDATE workout_sessions SET status=(
    SELECT CASE WHEN count(*)=0 THEN 'interrupted'
                WHEN count(*)=planned_steps THEN 'completed' ELSE 'partial' END
    FROM entries
    WHERE session_id=OLD.session_id AND member_id=OLD.member_id AND kind IN ('weight','cardio')
  )
  WHERE id=OLD.session_id AND member_id=OLD.member_id AND status IN ('completed','partial');
END;
--> statement-breakpoint
-- Repair earlier deletions, preserving sessions in progress and intentional stops.
UPDATE workout_sessions AS s SET status=(
  SELECT CASE WHEN count(*)=0 THEN 'interrupted'
              WHEN count(*)=s.planned_steps THEN 'completed' ELSE 'partial' END
  FROM entries e
  WHERE e.session_id=s.id AND e.member_id=s.member_id AND e.kind IN ('weight','cardio')
)
WHERE s.status IN ('completed','partial');
