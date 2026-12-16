-- Quick slots: reusable consumption payloads for one-tap logging.
--
-- 019_training_logs.sql is only on open PR #54. 020_hume_system_api.sql is on main.
-- This file is 021 so it does not collide with either. Renumber before merge if
-- another open branch also claims 021.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Do not apply it to production until the owner confirms. After that:
--
--   node backend/scripts/apply-migration.js supabase/migrations/021_consume_templates.sql
--
-- payload is a full consumption body: itemName, nutrition amounts, alcohol,
-- supplements, notes, buffValue, and ingredientFlags (structured flag keys).
-- The consume route still runs the existing diet-flag and status-effect path.

CREATE TABLE IF NOT EXISTS public.consume_templates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL,
  label        TEXT NOT NULL,
  icon         TEXT NOT NULL DEFAULT '🍽',
  payload      JSONB NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  pinned       BOOLEAN NOT NULL DEFAULT FALSE,
  use_count    INTEGER NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT consume_templates_label_check
    CHECK (char_length(label) BETWEEN 1 AND 80),
  CONSTRAINT consume_templates_icon_check
    CHECK (char_length(icon) BETWEEN 1 AND 16),
  CONSTRAINT consume_templates_payload_object
    CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT consume_templates_sort_order_check
    CHECK (sort_order >= 0 AND sort_order <= 10000),
  CONSTRAINT consume_templates_use_count_check
    CHECK (use_count >= 0)
);

-- List order is pinned, then use_count, then last_used_at.
-- The leftmost columns are (user_id, pinned, use_count), which also serves RLS.
CREATE INDEX IF NOT EXISTS consume_templates_user_pinned_use_idx
  ON public.consume_templates (user_id, pinned DESC, use_count DESC, last_used_at DESC NULLS LAST);

ALTER TABLE public.consume_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS consume_templates_owner_all ON public.consume_templates;
CREATE POLICY consume_templates_owner_all ON public.consume_templates
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.consume_templates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.consume_templates TO service_role;

COMMENT ON TABLE public.consume_templates IS
  'Per-user quick slots. payload is logged through the same consumption service as a manual entry. Logging does not award XP.';
COMMENT ON COLUMN public.consume_templates.payload IS
  'Consumption body plus ingredientFlags. Diet flags and status effects are applied when the slot is consumed, not when it is saved.';
COMMENT ON COLUMN public.consume_templates.use_count IS
  'Successful consumes. An idempotent replay of the same idempotency key does not increment this.';
