CREATE TABLE membership_periods (
  id TEXT PRIMARY KEY NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  subscription_type TEXT,
  starts_on TEXT,
  ends_on TEXT,
  price_cents INTEGER CONSTRAINT membership_periods_price CHECK (price_cents IS NULL OR price_cents BETWEEN 0 AND 100000000),
  note TEXT NOT NULL DEFAULT '',
  actor_id TEXT,
  recorded_at TEXT NOT NULL,
  corrects_id TEXT REFERENCES membership_periods(id),
  CONSTRAINT membership_periods_dates CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
);
--> statement-breakpoint
CREATE UNIQUE INDEX membership_periods_corrects_id_unique ON membership_periods(corrects_id);
--> statement-breakpoint
CREATE INDEX idx_membership_periods_member ON membership_periods(member_id, recorded_at DESC, id DESC);
--> statement-breakpoint
INSERT INTO membership_periods (id,member_id,subscription_type,ends_on,recorded_at)
 SELECT 'initial:'||id,id,subscription_type,subscription_expires_on,strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM members WHERE subscription_type IS NOT NULL OR subscription_expires_on IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER membership_period_initial_insert AFTER INSERT ON members
 WHEN NEW.subscription_type IS NOT NULL OR NEW.subscription_expires_on IS NOT NULL
 BEGIN
  INSERT INTO membership_periods (id,member_id,subscription_type,ends_on,recorded_at)
  VALUES ('initial:'||NEW.id,NEW.id,NEW.subscription_type,NEW.subscription_expires_on,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 END;
--> statement-breakpoint
CREATE TRIGGER membership_period_initial_update AFTER UPDATE OF subscription_type,subscription_expires_on ON members
 WHEN NOT EXISTS (SELECT 1 FROM membership_periods p WHERE p.member_id=NEW.id AND p.actor_id IS NOT NULL)
 AND (NEW.subscription_type IS NOT OLD.subscription_type OR NEW.subscription_expires_on IS NOT OLD.subscription_expires_on)
 BEGIN
  DELETE FROM membership_periods WHERE id='initial:'||NEW.id AND NEW.subscription_type IS NULL AND NEW.subscription_expires_on IS NULL;
  INSERT INTO membership_periods (id,member_id,subscription_type,ends_on,recorded_at)
  SELECT 'initial:'||NEW.id,NEW.id,NEW.subscription_type,NEW.subscription_expires_on,strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE NEW.subscription_type IS NOT NULL OR NEW.subscription_expires_on IS NOT NULL
  ON CONFLICT(id) DO UPDATE SET subscription_type=excluded.subscription_type,ends_on=excluded.ends_on,recorded_at=excluded.recorded_at;
 END;
