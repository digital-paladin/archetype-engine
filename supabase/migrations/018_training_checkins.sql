-- Daily training check-in (pain, trained yes/no, optional hard-session loads).
-- Protein for the day is not stored as a typed total: the API sums consumption.
-- The floor the hunter has chosen lives on training_preferences.
--
-- Additive only. Railway deploys the backend from main and does not run SQL.
-- Apply before the check-in routes are used:
--
--   node backend/scripts/apply-migration.js supabase/migrations/018_training_checkins.sql
--
-- Pain JSON is integers 0–10 for wrist, elbow, and foot.
-- A no-session day stores { "current": { "wrist", "elbow", "foot" } }.
-- A session day stores { "before": {...}, "after": {...} }.
-- hard_session is null, or { "sets", "reps", "load", "loadUnit" } for a hard session.
-- Sleep, steps, and session clock times are not columns.

CREATE TABLE IF NOT EXISTS training_preferences (
  user_id              UUID PRIMARY KEY,
  protein_floor_grams  NUMERIC NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT training_preferences_protein_floor_grams_check
    CHECK (protein_floor_grams > 0 AND protein_floor_grams <= 500)
);

CREATE TABLE IF NOT EXISTS training_checkins (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL,
  checkin_date         DATE NOT NULL,
  no_session           BOOLEAN NOT NULL,
  trained              BOOLEAN NOT NULL,
  pain                 JSONB NOT NULL,
  hard_session         JSONB,
  protein_grams        NUMERIC NOT NULL,
  protein_floor_grams  NUMERIC NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, checkin_date),
  CONSTRAINT training_checkins_rest_day_check
    CHECK (NOT no_session OR trained = FALSE),
  CONSTRAINT training_checkins_protein_grams_check
    CHECK (protein_grams >= 0 AND protein_grams <= 2000),
  CONSTRAINT training_checkins_protein_floor_grams_check
    CHECK (protein_floor_grams > 0 AND protein_floor_grams <= 500)
);

CREATE INDEX IF NOT EXISTS idx_training_checkins_user_date
  ON training_checkins (user_id, checkin_date DESC);

ALTER TABLE training_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_checkins ENABLE ROW LEVEL SECURITY;

CREATE POLICY training_preferences_owner_all ON training_preferences
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY training_checkins_owner_all ON training_checkins
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE training_checkins IS
  'One training check-in per user per civil day. Pays for logging via the separate System quest, not for the session itself.';
COMMENT ON TABLE training_preferences IS
  'Per-user training check-in settings. protein_floor_grams overrides the server default.';
COMMENT ON COLUMN training_checkins.protein_grams IS
  'Consumption total at the time of submit. GET recomputes the live total from the food log.';
