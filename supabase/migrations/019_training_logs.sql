-- Training session templates and filled logs.
--
-- POST /api/system/training-templates stores a coach or player template.
-- POST /api/system/training-templates/fork saves the player's edit as a new
-- row and does not update the coach row.
-- POST /api/system/training-logs stores a draft or a submitted session.
--
-- These tables are not XP inputs. Submitting a log does not write
-- character_stats and does not clear a quest.
--
-- Nothing here inserts a row for Thursday. A Thursday session_date is only
-- stored when a client sends that date on purpose.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Apply it in the Supabase SQL editor only after the owner confirms:
--
--   node backend/scripts/apply-migration.js supabase/migrations/019_training_logs.sql
--
-- Open PR #53 uses 018_training_checkins.sql. This file is 019 so the two
-- migrations do not collide. This migration does not alter existing tables.
--
-- Grants: the API writes with the service role. anon and authenticated are
-- not granted, so the browser cannot skip the API's validation. RLS policies
-- are still owner-scoped for the day those grants are added. New tables are
-- not exposed to the Data API unless a role is granted (Supabase, Oct 2026).

CREATE TABLE IF NOT EXISTS training_templates (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL,
  idempotency_key   TEXT NOT NULL,
  source            TEXT NOT NULL,
  lineage_key       TEXT NOT NULL,
  forked_from_id    UUID,
  session_date      DATE,
  definition        JSONB NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CONSTRAINT training_templates_idempotency_key_check
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key !~ E'[\n\r]'),
  CONSTRAINT training_templates_source_check
    CHECK (source IN ('agent', 'user')),
  CONSTRAINT training_templates_lineage_key_check
    CHECK (char_length(lineage_key) BETWEEN 1 AND 200 AND lineage_key !~ E'[\n\r]'),
  CONSTRAINT training_templates_definition_object
    CHECK (jsonb_typeof(definition) = 'object')
);

CREATE INDEX IF NOT EXISTS training_templates_user_day
  ON training_templates (user_id, session_date);

CREATE INDEX IF NOT EXISTS training_templates_forked_from
  ON training_templates (forked_from_id);

ALTER TABLE training_templates
  DROP CONSTRAINT IF EXISTS training_templates_forked_from_id_fkey;

ALTER TABLE training_templates
  ADD CONSTRAINT training_templates_forked_from_id_fkey
  FOREIGN KEY (forked_from_id) REFERENCES training_templates (id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS training_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL,
  template_id       UUID,
  template_key      TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL,
  session_date      DATE NOT NULL,
  status            TEXT NOT NULL,
  definition        JSONB NOT NULL,
  responses         JSONB NOT NULL,
  plain_text        TEXT NOT NULL DEFAULT '',
  submitted_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CONSTRAINT training_logs_idempotency_key_check
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key !~ E'[\n\r]'),
  CONSTRAINT training_logs_template_key_check
    CHECK (char_length(template_key) BETWEEN 1 AND 200 AND template_key !~ E'[\n\r]'),
  CONSTRAINT training_logs_status_check
    CHECK (status IN ('draft', 'submitted')),
  CONSTRAINT training_logs_definition_object
    CHECK (jsonb_typeof(definition) = 'object'),
  CONSTRAINT training_logs_responses_object
    CHECK (jsonb_typeof(responses) = 'object'),
  CONSTRAINT training_logs_plain_text_check
    CHECK (char_length(plain_text) <= 20000)
);

CREATE INDEX IF NOT EXISTS training_logs_user_day
  ON training_logs (user_id, session_date DESC);

CREATE INDEX IF NOT EXISTS training_logs_template_id
  ON training_logs (template_id);

ALTER TABLE training_logs
  DROP CONSTRAINT IF EXISTS training_logs_template_id_fkey;

ALTER TABLE training_logs
  ADD CONSTRAINT training_logs_template_id_fkey
  FOREIGN KEY (template_id) REFERENCES training_templates (id) ON DELETE SET NULL;

ALTER TABLE training_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS training_templates_owner_all ON training_templates;
CREATE POLICY training_templates_owner_all ON training_templates
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS training_logs_owner_all ON training_logs;
CREATE POLICY training_logs_owner_all ON training_logs
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.training_templates TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.training_logs TO service_role;

COMMENT ON TABLE training_templates IS
  'One training-session template per user and idempotency key. source agent is the coach original and is not updated when the player edits. Not an XP input.';
COMMENT ON TABLE training_logs IS
  'A draft or submitted training session. plain_text is the coach export. Not an XP input.';
COMMENT ON COLUMN training_templates.forked_from_id IS
  'The coach or earlier template this player copy was saved from. Null for originals and for copies of the built-in sample.';
COMMENT ON COLUMN training_templates.session_date IS
  'The day this template is for. Null means a reusable library template. Thursday is not filled by the app.';
COMMENT ON COLUMN training_logs.responses IS
  'Filled inputs. Pain scores are integers 0–10, checked by the API because the site list is configurable.';
COMMENT ON COLUMN training_logs.plain_text IS
  'The filled session rendered in the coach plain-text format.';
