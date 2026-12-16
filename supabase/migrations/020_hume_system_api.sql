-- Hume Health system handoff.
--
-- Adds the body-composition columns a Hume scan reports separately from
-- skeletal muscle, an append-only correction log on those readings, and
-- hume_daily_readings for Band vitals and daily scores.
--
-- POST /api/system/body-composition still inserts one scan. After this file
-- is applied it can also store lean mass, fat mass, BMI, and the other
-- fields below. PATCH /api/system/body-composition/:id writes `edits`.
-- POST /api/system/hume-daily inserts one Band day. The API copies hrv_ms,
-- resting_hr, spo2_pct, and vitals_source onto daily_journal_entries when
-- those columns already exist (013). Steps and sleep stay on this table.
-- They are display-only and are not written to sleep_hours.
--
-- Nothing here awards XP. The weekly scan award is the existing
-- wearable:hume-scan key, written by the API, not by a trigger.
--
-- Additive only. Open PR #53 uses 018_training_checkins.sql and open PR #54
-- uses 019_training_logs.sql, so this file is 020.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Do not apply it to production until the owner confirms. After that:
--
--   node backend/scripts/apply-migration.js supabase/migrations/020_hume_system_api.sql

ALTER TABLE body_composition_readings
  ADD COLUMN IF NOT EXISTS lean_mass_lb NUMERIC,
  ADD COLUMN IF NOT EXISTS lean_mass_pct NUMERIC,
  ADD COLUMN IF NOT EXISTS fat_mass_lb NUMERIC,
  ADD COLUMN IF NOT EXISTS bmi NUMERIC,
  ADD COLUMN IF NOT EXISTS visceral_fat_index NUMERIC,
  ADD COLUMN IF NOT EXISTS subcutaneous_fat_lb NUMERIC,
  ADD COLUMN IF NOT EXISTS subcutaneous_fat_pct NUMERIC,
  ADD COLUMN IF NOT EXISTS ag_ratio_pct NUMERIC,
  ADD COLUMN IF NOT EXISTS android_fat_lb NUMERIC,
  ADD COLUMN IF NOT EXISTS gynoid_fat_lb NUMERIC,
  ADD COLUMN IF NOT EXISTS bmr_kcal NUMERIC,
  ADD COLUMN IF NOT EXISTS lean_mass_label TEXT,
  ADD COLUMN IF NOT EXISTS fat_mass_label TEXT,
  ADD COLUMN IF NOT EXISTS bmi_label TEXT,
  ADD COLUMN IF NOT EXISTS visceral_fat_label TEXT,
  ADD COLUMN IF NOT EXISTS subcutaneous_fat_label TEXT,
  ADD COLUMN IF NOT EXISTS ag_ratio_label TEXT,
  ADD COLUMN IF NOT EXISTS android_fat_label TEXT,
  ADD COLUMN IF NOT EXISTS gynoid_fat_label TEXT,
  ADD COLUMN IF NOT EXISTS bmr_label TEXT,
  ADD COLUMN IF NOT EXISTS edits JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_lean_mass_lb_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_lean_mass_lb_check
  CHECK (lean_mass_lb IS NULL OR (lean_mass_lb > 0 AND lean_mass_lb <= 2000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_lean_mass_pct_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_lean_mass_pct_check
  CHECK (lean_mass_pct IS NULL OR (lean_mass_pct >= 0 AND lean_mass_pct <= 100));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_fat_mass_lb_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_fat_mass_lb_check
  CHECK (fat_mass_lb IS NULL OR (fat_mass_lb > 0 AND fat_mass_lb <= 2000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_bmi_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_bmi_check
  CHECK (bmi IS NULL OR (bmi > 0 AND bmi <= 200));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_visceral_fat_index_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_visceral_fat_index_check
  CHECK (visceral_fat_index IS NULL OR (visceral_fat_index >= 0 AND visceral_fat_index <= 1000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_subcutaneous_fat_lb_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_subcutaneous_fat_lb_check
  CHECK (subcutaneous_fat_lb IS NULL OR (subcutaneous_fat_lb > 0 AND subcutaneous_fat_lb <= 2000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_subcutaneous_fat_pct_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_subcutaneous_fat_pct_check
  CHECK (subcutaneous_fat_pct IS NULL OR (subcutaneous_fat_pct >= 0 AND subcutaneous_fat_pct <= 100));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_ag_ratio_pct_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_ag_ratio_pct_check
  CHECK (ag_ratio_pct IS NULL OR (ag_ratio_pct >= 0 AND ag_ratio_pct <= 1000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_android_fat_lb_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_android_fat_lb_check
  CHECK (android_fat_lb IS NULL OR (android_fat_lb > 0 AND android_fat_lb <= 2000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_gynoid_fat_lb_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_gynoid_fat_lb_check
  CHECK (gynoid_fat_lb IS NULL OR (gynoid_fat_lb > 0 AND gynoid_fat_lb <= 2000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_bmr_kcal_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_bmr_kcal_check
  CHECK (bmr_kcal IS NULL OR (bmr_kcal > 0 AND bmr_kcal <= 20000));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_lean_mass_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_lean_mass_label_check
  CHECK (lean_mass_label IS NULL OR (char_length(lean_mass_label) BETWEEN 1 AND 80 AND lean_mass_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_fat_mass_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_fat_mass_label_check
  CHECK (fat_mass_label IS NULL OR (char_length(fat_mass_label) BETWEEN 1 AND 80 AND fat_mass_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_bmi_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_bmi_label_check
  CHECK (bmi_label IS NULL OR (char_length(bmi_label) BETWEEN 1 AND 80 AND bmi_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_visceral_fat_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_visceral_fat_label_check
  CHECK (visceral_fat_label IS NULL OR (char_length(visceral_fat_label) BETWEEN 1 AND 80 AND visceral_fat_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_subcutaneous_fat_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_subcutaneous_fat_label_check
  CHECK (subcutaneous_fat_label IS NULL OR (char_length(subcutaneous_fat_label) BETWEEN 1 AND 80 AND subcutaneous_fat_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_ag_ratio_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_ag_ratio_label_check
  CHECK (ag_ratio_label IS NULL OR (char_length(ag_ratio_label) BETWEEN 1 AND 80 AND ag_ratio_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_android_fat_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_android_fat_label_check
  CHECK (android_fat_label IS NULL OR (char_length(android_fat_label) BETWEEN 1 AND 80 AND android_fat_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_gynoid_fat_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_gynoid_fat_label_check
  CHECK (gynoid_fat_label IS NULL OR (char_length(gynoid_fat_label) BETWEEN 1 AND 80 AND gynoid_fat_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_bmr_label_check;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_bmr_label_check
  CHECK (bmr_label IS NULL OR (char_length(bmr_label) BETWEEN 1 AND 80 AND bmr_label !~ E'[\n\r]'));

ALTER TABLE body_composition_readings DROP CONSTRAINT IF EXISTS body_composition_readings_edits_array;
ALTER TABLE body_composition_readings
  ADD CONSTRAINT body_composition_readings_edits_array
  CHECK (jsonb_typeof(edits) = 'array');

COMMENT ON COLUMN body_composition_readings.lean_mass_lb IS
  'Lean mass in pounds, as reported. Distinct from skeletal_muscle_mass_lb. Trend XP reads this column and falls back to skeletal muscle only when lean mass was never stored.';
COMMENT ON COLUMN body_composition_readings.edits IS
  'Corrections from PATCH. Each entry has idempotencyKey, reason, changes, previous, at, and source. A repeated key is a no-op.';

CREATE TABLE IF NOT EXISTS hume_daily_readings (
  id                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                      UUID NOT NULL,
  idempotency_key              TEXT NOT NULL,
  source                       TEXT NOT NULL,
  entry_date                   DATE NOT NULL,
  read_at                      TIMESTAMPTZ NOT NULL,
  band_last_date               DATE,
  steps                        INT,
  sleep_min                    NUMERIC,
  hr_bpm                       INT,
  hrv_ms                       NUMERIC,
  stress                       NUMERIC,
  bp_category                  TEXT,
  bp_systolic_mmhg             INT,
  bp_diastolic_mmhg            INT,
  spo2_pct                     NUMERIC,
  health_score                 INT,
  health_score_max             INT,
  health_score_label           TEXT,
  health_score_confidence_pct  NUMERIC,
  body_composition_grade       TEXT,
  recovery                     NUMERIC,
  strain                       NUMERIC,
  metabolic_capacity           NUMERIC,
  momentum                     NUMERIC,
  life_added_week_days         NUMERIC,
  life_added_overall_days      NUMERIC,
  pace_of_aging                NUMERIC,
  biological_age_years         NUMERIC,
  chronological_age_years      NUMERIC,
  source_note                  TEXT,
  health_report_period         TEXT,
  nutrition_logged             BOOLEAN,
  notes                        TEXT,
  edits                        JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CONSTRAINT hume_daily_readings_idempotency_key_check
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key !~ E'[\n\r]'),
  CONSTRAINT hume_daily_readings_source_check
    CHECK (char_length(source) BETWEEN 1 AND 40 AND source !~ E'[\n\r]'),
  CONSTRAINT hume_daily_readings_steps_check
    CHECK (steps IS NULL OR (steps >= 0 AND steps <= 200000)),
  CONSTRAINT hume_daily_readings_sleep_min_check
    CHECK (sleep_min IS NULL OR (sleep_min >= 0 AND sleep_min <= 1440)),
  CONSTRAINT hume_daily_readings_hr_bpm_check
    CHECK (hr_bpm IS NULL OR (hr_bpm BETWEEN 20 AND 220)),
  CONSTRAINT hume_daily_readings_hrv_ms_check
    CHECK (hrv_ms IS NULL OR (hrv_ms >= 1 AND hrv_ms <= 500)),
  CONSTRAINT hume_daily_readings_stress_check
    CHECK (stress IS NULL OR (stress >= 0 AND stress <= 1000)),
  CONSTRAINT hume_daily_readings_bp_category_check
    CHECK (bp_category IS NULL OR (char_length(bp_category) BETWEEN 1 AND 40 AND bp_category !~ E'[\n\r]')),
  CONSTRAINT hume_daily_readings_bp_systolic_mmhg_check
    CHECK (bp_systolic_mmhg IS NULL OR (bp_systolic_mmhg BETWEEN 40 AND 300)),
  CONSTRAINT hume_daily_readings_bp_diastolic_mmhg_check
    CHECK (bp_diastolic_mmhg IS NULL OR (bp_diastolic_mmhg BETWEEN 20 AND 200)),
  CONSTRAINT hume_daily_readings_spo2_pct_check
    CHECK (spo2_pct IS NULL OR (spo2_pct >= 0 AND spo2_pct <= 100)),
  CONSTRAINT hume_daily_readings_health_score_check
    CHECK (health_score IS NULL OR (health_score >= 0 AND health_score <= 100000)),
  CONSTRAINT hume_daily_readings_health_score_max_check
    CHECK (health_score_max IS NULL OR (health_score_max >= 0 AND health_score_max <= 100000)),
  CONSTRAINT hume_daily_readings_health_score_label_check
    CHECK (health_score_label IS NULL OR (char_length(health_score_label) BETWEEN 1 AND 80 AND health_score_label !~ E'[\n\r]')),
  CONSTRAINT hume_daily_readings_health_score_confidence_pct_check
    CHECK (health_score_confidence_pct IS NULL OR (health_score_confidence_pct >= 0 AND health_score_confidence_pct <= 100)),
  CONSTRAINT hume_daily_readings_body_composition_grade_check
    CHECK (body_composition_grade IS NULL OR (char_length(body_composition_grade) BETWEEN 1 AND 16 AND body_composition_grade !~ E'[\n\r]')),
  CONSTRAINT hume_daily_readings_recovery_check
    CHECK (recovery IS NULL OR (recovery >= 0 AND recovery <= 10000)),
  CONSTRAINT hume_daily_readings_strain_check
    CHECK (strain IS NULL OR (strain >= 0 AND strain <= 10000)),
  CONSTRAINT hume_daily_readings_metabolic_capacity_check
    CHECK (metabolic_capacity IS NULL OR (metabolic_capacity >= 0 AND metabolic_capacity <= 10000)),
  CONSTRAINT hume_daily_readings_momentum_check
    CHECK (momentum IS NULL OR (momentum >= 0 AND momentum <= 10000)),
  CONSTRAINT hume_daily_readings_life_added_week_days_check
    CHECK (life_added_week_days IS NULL OR (life_added_week_days >= -100000 AND life_added_week_days <= 100000)),
  CONSTRAINT hume_daily_readings_life_added_overall_days_check
    CHECK (life_added_overall_days IS NULL OR (life_added_overall_days >= -100000 AND life_added_overall_days <= 100000)),
  CONSTRAINT hume_daily_readings_pace_of_aging_check
    CHECK (pace_of_aging IS NULL OR (pace_of_aging >= 0 AND pace_of_aging <= 100)),
  CONSTRAINT hume_daily_readings_biological_age_years_check
    CHECK (biological_age_years IS NULL OR (biological_age_years >= 0 AND biological_age_years <= 200)),
  CONSTRAINT hume_daily_readings_chronological_age_years_check
    CHECK (chronological_age_years IS NULL OR (chronological_age_years >= 0 AND chronological_age_years <= 200)),
  CONSTRAINT hume_daily_readings_source_note_check
    CHECK (source_note IS NULL OR (char_length(source_note) BETWEEN 1 AND 500 AND source_note !~ E'[\n\r]')),
  CONSTRAINT hume_daily_readings_health_report_period_check
    CHECK (health_report_period IS NULL OR (char_length(health_report_period) BETWEEN 1 AND 80 AND health_report_period !~ E'[\n\r]')),
  CONSTRAINT hume_daily_readings_notes_check
    CHECK (notes IS NULL OR char_length(notes) BETWEEN 1 AND 2000),
  CONSTRAINT hume_daily_readings_edits_array
    CHECK (jsonb_typeof(edits) = 'array')
);

CREATE INDEX IF NOT EXISTS hume_daily_readings_user_date
  ON hume_daily_readings (user_id, entry_date DESC);

ALTER TABLE hume_daily_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hume_daily_readings_owner_all ON hume_daily_readings;
CREATE POLICY hume_daily_readings_owner_all ON hume_daily_readings
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hume_daily_readings TO service_role;

COMMENT ON TABLE hume_daily_readings IS
  'One Hume Band day per user and idempotency key. Steps and sleep are display-only and never pay XP. Heart rate and HRV never pay XP. Not a substitute for Oura sleep or Google Health steps.';
COMMENT ON COLUMN hume_daily_readings.steps IS
  'Hume Band step count for display. Google Health remains the only steps source that pays XP.';
COMMENT ON COLUMN hume_daily_readings.sleep_min IS
  'Hume Band sleep minutes for display. Not copied to daily_journal_entries.sleep_hours. Oura remains the sleep source that pays XP.';
COMMENT ON COLUMN hume_daily_readings.hr_bpm IS
  'Band heart rate in whole bpm. Mirrored to daily_journal_entries.resting_hr when that column exists. Never pays XP.';
COMMENT ON COLUMN hume_daily_readings.hrv_ms IS
  'Band HRV in milliseconds. Mirrored to daily_journal_entries.hrv_ms. Never pays XP.';
COMMENT ON COLUMN hume_daily_readings.edits IS
  'Corrections from PATCH. Each entry has idempotencyKey, reason, changes, previous, at, and source.';
