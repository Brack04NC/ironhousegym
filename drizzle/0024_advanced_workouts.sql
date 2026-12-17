ALTER TABLE workout_items ADD COLUMN advanced_json TEXT CONSTRAINT workout_items_valid_advanced_json
  CHECK (advanced_json IS NULL OR json_valid(advanced_json));
