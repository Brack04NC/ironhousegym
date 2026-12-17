CREATE TABLE gym_announcements (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL CONSTRAINT gym_announcements_category CHECK (category IN ('info','news','maintenance','urgent','closure')),
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notify_at TEXT,
  archived_at TEXT,
  CONSTRAINT gym_announcements_dates CHECK (ends_on IS NULL OR starts_on <= ends_on)
);
--> statement-breakpoint
CREATE INDEX idx_announcements_publication ON gym_announcements(archived_at,starts_on DESC,created_at DESC);
--> statement-breakpoint
CREATE TABLE gym_announcement_reads (
  announcement_id TEXT NOT NULL REFERENCES gym_announcements(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, member_id)
);
--> statement-breakpoint
ALTER TABLE push_subscriptions ADD COLUMN gym_announcements INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE gym_announcement_push (
  announcement_id TEXT NOT NULL REFERENCES gym_announcements(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  last_attempt INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  delivered INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (announcement_id, endpoint)
);
