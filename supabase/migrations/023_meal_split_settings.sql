-- Camp target for the clean/dirty meal split.
--
-- The meal mark itself is optional JSON on daily_journal_entries.food_log
-- (mealQuality, mealShare, mealItems). That column already exists. This table
-- stores only whether camp is on and an optional override of the 90/10 default.
-- It does not change XP, quests, or existing nutrition totals.
--
-- 019_training_logs.sql is only on open PR #54.
-- 021_consume_templates.sql and 022_clinical_observations.sql are on main.
-- This file is 023.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Do not apply it until Paul types yes. After that:
--
--   node backend/scripts/apply-migration.js supabase/migrations/023_meal_split_settings.sql
--
-- camp_clean_target_pct null means the app uses Paul's camp default, 90.
-- Do not invent any other ratio. Do not apply this file until Paul types yes.

CREATE TABLE IF NOT EXISTS public.meal_split_settings (
  user_id                 UUID PRIMARY KEY,
  camp_active             BOOLEAN NOT NULL DEFAULT FALSE,
  camp_clean_target_pct   NUMERIC,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meal_split_settings_camp_clean_target_pct_check
    CHECK (
      camp_clean_target_pct IS NULL
      OR (camp_clean_target_pct > 0 AND camp_clean_target_pct < 100)
    )
);

ALTER TABLE public.meal_split_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meal_split_settings_owner_all ON public.meal_split_settings;
CREATE POLICY meal_split_settings_owner_all ON public.meal_split_settings
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.meal_split_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meal_split_settings TO service_role;

COMMENT ON TABLE public.meal_split_settings IS
  'Per-user camp switch for the meal split. The normal target is 80/20 and is not stored. A null camp percent means 90/10. No XP is read or written.';
COMMENT ON COLUMN public.meal_split_settings.camp_clean_target_pct IS
  'Clean-meal percent during camp. Null uses the app default of 90. A stored number overrides that default.';
