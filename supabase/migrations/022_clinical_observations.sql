-- Clinical vitals and lab results (a patient portal such as MyChart, or any later source).
-- POST /api/system/clinical-observations inserts a batch.
-- GET /api/system/clinical-observations and GET /api/clinical-observations read them back.
--
-- Store the portal's numbers, units, and flags as reported. These columns are
-- not XP inputs, and nothing here encodes a healthy range. ref_low, ref_high,
-- ref_text, and abnormal_flag are the portal's own words, stored verbatim.
-- unit is never converted.
--
-- main is at 020_hume_system_api.sql (019 is not on main). Open PR #54 uses
-- 019_training_logs.sql and open PR #57 uses 021_consume_templates.sql, so
-- this file is 022.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Apply before posting observations:
--
--   node backend/scripts/apply-migration.js supabase/migrations/022_clinical_observations.sql

CREATE TABLE IF NOT EXISTS clinical_observations (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL,
  idempotency_key    TEXT NOT NULL,
  source             TEXT NOT NULL,
  source_record_id   TEXT,
  category           TEXT NOT NULL,
  panel              TEXT,
  metric_code        TEXT NOT NULL,
  display_name       TEXT NOT NULL,
  loinc_code         TEXT,
  value_numeric      NUMERIC,
  value_text         TEXT,
  unit               TEXT,
  ref_low            NUMERIC,
  ref_high           NUMERIC,
  ref_text           TEXT,
  abnormal_flag      TEXT,
  observed_at        TIMESTAMPTZ NOT NULL,
  observed_date      DATE NOT NULL,
  reading_group_id   TEXT,
  encounter_context  TEXT,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CONSTRAINT clinical_observations_idempotency_key_check
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key !~ E'[\n\r]'),
  CONSTRAINT clinical_observations_source_check
    CHECK (char_length(source) BETWEEN 1 AND 40 AND source !~ E'[\n\r]'),
  CONSTRAINT clinical_observations_source_record_id_check
    CHECK (source_record_id IS NULL OR (char_length(source_record_id) BETWEEN 1 AND 200 AND source_record_id !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_category_check
    CHECK (category IN ('vital', 'lab')),
  CONSTRAINT clinical_observations_panel_check
    CHECK (panel IS NULL OR (char_length(panel) BETWEEN 1 AND 120 AND panel !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_metric_code_check
    CHECK (metric_code ~ '^[a-z0-9_]{1,60}$'),
  CONSTRAINT clinical_observations_display_name_check
    CHECK (char_length(display_name) BETWEEN 1 AND 200 AND display_name !~ E'[\n\r]'),
  CONSTRAINT clinical_observations_loinc_code_check
    CHECK (loinc_code IS NULL OR (char_length(loinc_code) BETWEEN 1 AND 32 AND loinc_code !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_value_present_check
    CHECK (value_numeric IS NOT NULL OR value_text IS NOT NULL),
  CONSTRAINT clinical_observations_value_text_check
    CHECK (value_text IS NULL OR char_length(value_text) BETWEEN 1 AND 1000),
  CONSTRAINT clinical_observations_unit_check
    CHECK (unit IS NULL OR (char_length(unit) BETWEEN 1 AND 40 AND unit !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_ref_text_check
    CHECK (ref_text IS NULL OR (char_length(ref_text) BETWEEN 1 AND 400 AND ref_text !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_abnormal_flag_check
    CHECK (abnormal_flag IS NULL OR (char_length(abnormal_flag) BETWEEN 1 AND 40 AND abnormal_flag !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_reading_group_id_check
    CHECK (reading_group_id IS NULL OR (char_length(reading_group_id) BETWEEN 1 AND 200 AND reading_group_id !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_encounter_context_check
    CHECK (encounter_context IS NULL OR (char_length(encounter_context) BETWEEN 1 AND 200 AND encounter_context !~ E'[\n\r]')),
  CONSTRAINT clinical_observations_notes_check
    CHECK (notes IS NULL OR char_length(notes) BETWEEN 1 AND 2000)
);

CREATE INDEX IF NOT EXISTS clinical_observations_user_metric_observed
  ON clinical_observations (user_id, metric_code, observed_at DESC);

CREATE INDEX IF NOT EXISTS clinical_observations_user_observed_date
  ON clinical_observations (user_id, observed_date);

ALTER TABLE clinical_observations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinical_observations_owner_all ON clinical_observations;
CREATE POLICY clinical_observations_owner_all ON clinical_observations
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE clinical_observations IS
  'Portal vitals and lab rows. Raw reported values only. Not an XP input. No healthy-range logic. Idempotent on (user_id, idempotency_key): a repeat is skipped, not updated.';
COMMENT ON COLUMN clinical_observations.source IS
  'Portal or entry source, stored as sent, e.g. texas_health_mychart.';
COMMENT ON COLUMN clinical_observations.metric_code IS
  'Stable snake_case code for one metric, e.g. systolic_bp. Not a diagnosis.';
COMMENT ON COLUMN clinical_observations.unit IS
  'Unit string stored verbatim. Never converted.';
COMMENT ON COLUMN clinical_observations.ref_low IS
  'Portal reference low, stored as reported. Not a healthy-range check.';
COMMENT ON COLUMN clinical_observations.ref_high IS
  'Portal reference high, stored as reported. Not a healthy-range check.';
COMMENT ON COLUMN clinical_observations.abnormal_flag IS
  'Portal flag stored verbatim, e.g. the portal''s own short code. Not interpreted.';
COMMENT ON COLUMN clinical_observations.observed_at IS
  'Instant the portal reported for the reading (timestamptz).';
COMMENT ON COLUMN clinical_observations.observed_date IS
  'Civil date the portal reported. Stored as sent, not derived from observed_at.';
COMMENT ON COLUMN clinical_observations.reading_group_id IS
  'Shared id for rows that belong together, such as systolic and diastolic or one panel draw. Not interpreted.';
