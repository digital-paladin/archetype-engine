import { getSupabaseAdmin } from '../lib/supabase';
import { FieldEdit } from '../domain/bodyComposition';
import { StoredHumeDaily } from '../domain/humeDaily';

export interface HumeDailyStore {
  findByIdempotency(userId: string, key: string): Promise<StoredHumeDaily | null>;
  findById(userId: string, id: string): Promise<StoredHumeDaily | null>;
  insert(reading: StoredHumeDaily): Promise<StoredHumeDaily>;
  update(reading: StoredHumeDaily): Promise<StoredHumeDaily>;
  list(userId: string, limit: number, date: string | null): Promise<StoredHumeDaily[]>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

export class MemoryHumeDailyStore implements HumeDailyStore {
  private rows: StoredHumeDaily[] = [];

  async findByIdempotency(userId: string, key: string): Promise<StoredHumeDaily | null> {
    const found = this.rows.find(row => row.userId === userId && row.idempotencyKey === key);
    return found ? clone(found) : null;
  }

  async findById(userId: string, id: string): Promise<StoredHumeDaily | null> {
    const found = this.rows.find(row => row.userId === userId && row.id === id);
    return found ? clone(found) : null;
  }

  async insert(reading: StoredHumeDaily): Promise<StoredHumeDaily> {
    if (this.rows.some(row => row.userId === reading.userId && row.idempotencyKey === reading.idempotencyKey)) {
      const err = new Error('duplicate key') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    this.rows.push(clone(reading));
    return clone(reading);
  }

  async update(reading: StoredHumeDaily): Promise<StoredHumeDaily> {
    const index = this.rows.findIndex(row => row.userId === reading.userId && row.id === reading.id);
    if (index < 0) throw new Error('reading not found');
    this.rows[index] = clone(reading);
    return clone(reading);
  }

  async list(userId: string, limit: number, date: string | null): Promise<StoredHumeDaily[]> {
    return this.rows
      .filter(row => row.userId === userId && (date == null || row.date === date))
      .sort((a, b) => b.date.localeCompare(a.date) || b.readAt.localeCompare(a.readAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(row => clone(row));
  }
}

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  return String(value);
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function day(value: unknown): string {
  return String(value).slice(0, 10);
}

function editsOf(value: unknown): FieldEdit[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is FieldEdit => !!row && typeof row === 'object' && typeof (row as FieldEdit).idempotencyKey === 'string');
}

export function humeDailyToRow(reading: StoredHumeDaily): Record<string, unknown> {
  return {
    id: reading.id,
    user_id: reading.userId,
    idempotency_key: reading.idempotencyKey,
    source: reading.source,
    entry_date: reading.date,
    read_at: reading.readAt,
    band_last_date: reading.bandLastDate,
    steps: reading.steps,
    sleep_min: reading.sleepMin,
    hr_bpm: reading.hrBpm,
    hrv_ms: reading.hrvMs,
    stress: reading.stress,
    bp_category: reading.bpCategory,
    bp_systolic_mmhg: reading.bpSystolicMmhg,
    bp_diastolic_mmhg: reading.bpDiastolicMmhg,
    spo2_pct: reading.spo2Pct,
    health_score: reading.healthScore,
    health_score_max: reading.healthScoreMax,
    health_score_label: reading.healthScoreLabel,
    health_score_confidence_pct: reading.healthScoreConfidencePct,
    body_composition_grade: reading.bodyCompositionGrade,
    recovery: reading.recovery,
    strain: reading.strain,
    metabolic_capacity: reading.metabolicCapacity,
    momentum: reading.momentum,
    life_added_week_days: reading.lifeAddedWeekDays,
    life_added_overall_days: reading.lifeAddedOverallDays,
    pace_of_aging: reading.paceOfAging,
    biological_age_years: reading.biologicalAgeYears,
    chronological_age_years: reading.chronologicalAgeYears,
    source_note: reading.sourceNote,
    health_report_period: reading.healthReportPeriod,
    nutrition_logged: reading.nutritionLoggedInHume,
    notes: reading.notes,
    edits: reading.edits ?? [],
    created_at: reading.createdAt,
  };
}

export function rowToHumeDaily(row: Record<string, unknown>): StoredHumeDaily {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    idempotencyKey: String(row.idempotency_key),
    source: String(row.source),
    date: day(row.entry_date),
    readAt: iso(row.read_at),
    bandLastDate: row.band_last_date == null ? null : day(row.band_last_date),
    steps: num(row.steps),
    sleepMin: num(row.sleep_min),
    hrBpm: num(row.hr_bpm),
    hrvMs: num(row.hrv_ms),
    stress: num(row.stress),
    bpCategory: text(row.bp_category),
    bpSystolicMmhg: num(row.bp_systolic_mmhg),
    bpDiastolicMmhg: num(row.bp_diastolic_mmhg),
    spo2Pct: num(row.spo2_pct),
    healthScore: num(row.health_score),
    healthScoreMax: num(row.health_score_max),
    healthScoreLabel: text(row.health_score_label),
    healthScoreConfidencePct: num(row.health_score_confidence_pct),
    bodyCompositionGrade: text(row.body_composition_grade),
    recovery: num(row.recovery),
    strain: num(row.strain),
    metabolicCapacity: num(row.metabolic_capacity),
    momentum: num(row.momentum),
    lifeAddedWeekDays: num(row.life_added_week_days),
    lifeAddedOverallDays: num(row.life_added_overall_days),
    paceOfAging: num(row.pace_of_aging),
    biologicalAgeYears: num(row.biological_age_years),
    chronologicalAgeYears: num(row.chronological_age_years),
    sourceNote: text(row.source_note),
    healthReportPeriod: text(row.health_report_period),
    nutritionLoggedInHume: bool(row.nutrition_logged),
    notes: text(row.notes),
    edits: editsOf(row.edits),
    createdAt: iso(row.created_at),
  };
}

export class SupabaseHumeDailyStore implements HumeDailyStore {
  async findByIdempotency(userId: string, key: string): Promise<StoredHumeDaily | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('hume_daily_readings')
      .select('*')
      .eq('user_id', userId)
      .eq('idempotency_key', key)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToHumeDaily(data as Record<string, unknown>) : null;
  }

  async findById(userId: string, id: string): Promise<StoredHumeDaily | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('hume_daily_readings')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToHumeDaily(data as Record<string, unknown>) : null;
  }

  async insert(reading: StoredHumeDaily): Promise<StoredHumeDaily> {
    const { data, error } = await getSupabaseAdmin()
      .from('hume_daily_readings')
      .insert(humeDailyToRow(reading))
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error)) {
        const err = new Error(error.message) as Error & { code: string };
        err.code = '23505';
        throw err;
      }
      throw error;
    }
    return rowToHumeDaily(data as Record<string, unknown>);
  }

  async update(reading: StoredHumeDaily): Promise<StoredHumeDaily> {
    const { data, error } = await getSupabaseAdmin()
      .from('hume_daily_readings')
      .update(humeDailyToRow(reading))
      .eq('user_id', reading.userId)
      .eq('id', reading.id)
      .select('*')
      .single();
    if (error) throw error;
    return rowToHumeDaily(data as Record<string, unknown>);
  }

  async list(userId: string, limit: number, date: string | null): Promise<StoredHumeDaily[]> {
    let query = getSupabaseAdmin()
      .from('hume_daily_readings')
      .select('*')
      .eq('user_id', userId);
    if (date) query = query.eq('entry_date', date);
    const { data, error } = await query
      .order('entry_date', { ascending: false })
      .order('read_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []).map(row => rowToHumeDaily(row as Record<string, unknown>));
  }
}

let store: HumeDailyStore | null = null;

export function getHumeDailyStore(): HumeDailyStore {
  if (!store) store = new SupabaseHumeDailyStore();
  return store;
}

export function setHumeDailyStore(next: HumeDailyStore | null): void {
  store = next;
}
