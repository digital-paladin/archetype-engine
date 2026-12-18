import { getSupabaseAdmin } from '../lib/supabase';

export interface StoredMealSplitSettings {
  userId: string;
  campActive: boolean;
  campCleanTargetPct: number | null;
  updatedAt: string;
}

export interface MealSplitSettingsStore {
  get(userId: string): Promise<StoredMealSplitSettings | null>;
  upsert(row: StoredMealSplitSettings): Promise<StoredMealSplitSettings>;
}

export class MealSplitSettingsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryMealSplitSettingsStore implements MealSplitSettingsStore {
  private rows: StoredMealSplitSettings[] = [];

  async get(userId: string): Promise<StoredMealSplitSettings | null> {
    const found = this.rows.find(row => row.userId === userId);
    return found ? clone(found) : null;
  }

  async upsert(row: StoredMealSplitSettings): Promise<StoredMealSplitSettings> {
    const next = clone(row);
    const idx = this.rows.findIndex(existing => existing.userId === row.userId);
    if (idx < 0) this.rows.push(next);
    else this.rows[idx] = next;
    return clone(next);
  }
}

function pct(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

export function rowToSettings(row: Record<string, unknown>): StoredMealSplitSettings {
  return {
    userId: String(row.user_id),
    campActive: row.camp_active === true,
    campCleanTargetPct: pct(row.camp_clean_target_pct),
    updatedAt: iso(row.updated_at),
  };
}

function mapSettingsError(error: { code?: string; message?: string }): never {
  const code = error.code ?? '';
  const message = error.message ?? 'meal split settings failed';
  const missing = code === '42P01' || code === 'PGRST205' || /meal_split_settings/i.test(message);
  if (missing) {
    throw new MealSplitSettingsError(
      'meal_split_settings_unavailable',
      'Meal split settings are not available until migration 023 is applied.',
      503,
    );
  }
  throw new MealSplitSettingsError('meal_split_settings_failed', message, 500);
}

export class SupabaseMealSplitSettingsStore implements MealSplitSettingsStore {
  async get(userId: string): Promise<StoredMealSplitSettings | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('meal_split_settings')
      .select('user_id, camp_active, camp_clean_target_pct, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) mapSettingsError(error);
    return data ? rowToSettings(data as Record<string, unknown>) : null;
  }

  async upsert(row: StoredMealSplitSettings): Promise<StoredMealSplitSettings> {
    const { data, error } = await getSupabaseAdmin()
      .from('meal_split_settings')
      .upsert({
        user_id: row.userId,
        camp_active: row.campActive,
        camp_clean_target_pct: row.campCleanTargetPct,
        updated_at: row.updatedAt,
      }, { onConflict: 'user_id' })
      .select('user_id, camp_active, camp_clean_target_pct, updated_at')
      .single();
    if (error) mapSettingsError(error);
    return rowToSettings(data as Record<string, unknown>);
  }
}

let store: MealSplitSettingsStore | null = null;

export function getMealSplitSettingsStore(): MealSplitSettingsStore {
  if (!store) store = new SupabaseMealSplitSettingsStore();
  return store;
}

export function setMealSplitSettingsStore(next: MealSplitSettingsStore | null): void {
  store = next;
}
