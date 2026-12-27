-- Treasury settings plus the spending_entries columns the API already reads.
--
-- GET /api/treasury loads treasury_settings and spending_entries together.
-- Production has neither public.treasury_settings nor the date/merchant
-- columns on spending_entries (that table still has spent_at from 001).
-- Either miss throws a PostgREST error object from an Express 4 async
-- handler, which becomes an unhandled rejection and can crash Node.
--
-- 019_training_logs.sql is open PR #54. 023_meal_split_settings.sql is open
-- PR #66. This file is 024 so it does not collide with either.
--
-- Railway deploys the backend from main and does not run this SQL.
-- Do not apply it to production until the owner confirms. After that:
--
--   node backend/scripts/apply-migration.js supabase/migrations/024_treasury_settings.sql

CREATE TABLE IF NOT EXISTS public.treasury_settings (
  user_id        UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  budgets        JSONB NOT NULL DEFAULT '{}'::jsonb,
  currency       TEXT NOT NULL DEFAULT 'USD',
  current_month  TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT treasury_settings_budgets_object
    CHECK (jsonb_typeof(budgets) = 'object'),
  CONSTRAINT treasury_settings_currency_check
    CHECK (char_length(currency) BETWEEN 1 AND 8),
  CONSTRAINT treasury_settings_current_month_check
    CHECK (current_month IS NULL OR current_month ~ '^[0-9]{4}-[0-9]{2}$')
);

ALTER TABLE public.treasury_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS treasury_settings_owner_all ON public.treasury_settings;
CREATE POLICY treasury_settings_owner_all ON public.treasury_settings
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.treasury_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.treasury_settings TO service_role;

COMMENT ON TABLE public.treasury_settings IS
  'Per-user treasury budgets, currency, and current month. GET /api/treasury reads this row and falls back to USD and the calendar month when it is absent.';
COMMENT ON COLUMN public.treasury_settings.budgets IS
  'Category name to monthly limit. PUT /api/treasury/budgets merges into this object.';
COMMENT ON COLUMN public.treasury_settings.current_month IS
  'YYYY-MM. POST /api/treasury/rollover writes the next month. Null means the API uses the current calendar month.';

-- spending_entries on production still matches 001: spent_at, category, amount, notes.
-- The treasury routes read and write date and merchant.
ALTER TABLE public.spending_entries
  ADD COLUMN IF NOT EXISTS date DATE;

ALTER TABLE public.spending_entries
  ADD COLUMN IF NOT EXISTS merchant TEXT;

UPDATE public.spending_entries
SET date = spent_at
WHERE date IS NULL
  AND spent_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS spending_entries_user_date_idx
  ON public.spending_entries (user_id, date DESC);

COMMENT ON COLUMN public.spending_entries.date IS
  'YYYY-MM-DD spend date used by /api/treasury. Backfilled from spent_at when that older column is present.';
COMMENT ON COLUMN public.spending_entries.merchant IS
  'Payee shown on the treasury transaction list and used for CSV duplicate detection.';
