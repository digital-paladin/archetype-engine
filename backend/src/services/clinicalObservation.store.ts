import { getSupabaseAdmin } from '../lib/supabase';
import {
  ClinicalCategory,
  ClinicalObservationListQuery,
  StoredClinicalObservation,
} from '../domain/clinicalObservation';

export interface ClinicalObservationStore {
  findByIdempotency(userId: string, key: string): Promise<StoredClinicalObservation | null>;
  insert(observation: StoredClinicalObservation): Promise<StoredClinicalObservation>;
  list(userId: string, query: ClinicalObservationListQuery): Promise<StoredClinicalObservation[]>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

function matches(row: StoredClinicalObservation, query: ClinicalObservationListQuery): boolean {
  if (query.metricCode && row.metricCode !== query.metricCode) return false;
  if (query.category && row.category !== query.category) return false;
  if (query.from && row.observedDate < query.from) return false;
  if (query.to && row.observedDate > query.to) return false;
  return true;
}

export class MemoryClinicalObservationStore implements ClinicalObservationStore {
  private rows: StoredClinicalObservation[] = [];

  async findByIdempotency(userId: string, key: string): Promise<StoredClinicalObservation | null> {
    const found = this.rows.find(row => row.userId === userId && row.idempotencyKey === key);
    return found ? clone(found) : null;
  }

  async insert(observation: StoredClinicalObservation): Promise<StoredClinicalObservation> {
    if (this.rows.some(row => row.userId === observation.userId && row.idempotencyKey === observation.idempotencyKey)) {
      const err = new Error('duplicate key') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    this.rows.push(clone(observation));
    return clone(observation);
  }

  async list(userId: string, query: ClinicalObservationListQuery): Promise<StoredClinicalObservation[]> {
    return this.rows
      .filter(row => row.userId === userId && matches(row, query))
      .sort((a, b) => {
        const byObserved = b.observedAt.localeCompare(a.observedAt);
        if (byObserved !== 0) return byObserved;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, query.limit)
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

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function dateOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value));
  return match ? match[1] : String(value);
}

function categoryOf(value: unknown): ClinicalCategory {
  if (value !== 'vital' && value !== 'lab') {
    throw new Error('clinical observation category is invalid');
  }
  return value;
}

export function observationToRow(observation: StoredClinicalObservation): Record<string, unknown> {
  return {
    id: observation.id,
    user_id: observation.userId,
    idempotency_key: observation.idempotencyKey,
    source: observation.source,
    source_record_id: observation.sourceRecordId,
    category: observation.category,
    panel: observation.panel,
    metric_code: observation.metricCode,
    display_name: observation.displayName,
    loinc_code: observation.loincCode,
    value_numeric: observation.valueNumeric,
    value_text: observation.valueText,
    unit: observation.unit,
    ref_low: observation.refLow,
    ref_high: observation.refHigh,
    ref_text: observation.refText,
    abnormal_flag: observation.abnormalFlag,
    observed_at: observation.observedAt,
    observed_date: observation.observedDate,
    reading_group_id: observation.readingGroupId,
    encounter_context: observation.encounterContext,
    notes: observation.notes,
    created_at: observation.createdAt,
  };
}

export function rowToObservation(row: Record<string, unknown>): StoredClinicalObservation {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    idempotencyKey: String(row.idempotency_key),
    source: String(row.source),
    sourceRecordId: text(row.source_record_id),
    category: categoryOf(row.category),
    panel: text(row.panel),
    metricCode: String(row.metric_code),
    displayName: String(row.display_name),
    loincCode: text(row.loinc_code),
    valueNumeric: num(row.value_numeric),
    valueText: text(row.value_text),
    unit: text(row.unit),
    refLow: num(row.ref_low),
    refHigh: num(row.ref_high),
    refText: text(row.ref_text),
    abnormalFlag: text(row.abnormal_flag),
    observedAt: iso(row.observed_at),
    observedDate: dateOf(row.observed_date),
    readingGroupId: text(row.reading_group_id),
    encounterContext: text(row.encounter_context),
    notes: text(row.notes),
    createdAt: iso(row.created_at),
  };
}

export class SupabaseClinicalObservationStore implements ClinicalObservationStore {
  async findByIdempotency(userId: string, key: string): Promise<StoredClinicalObservation | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('clinical_observations')
      .select('*')
      .eq('user_id', userId)
      .eq('idempotency_key', key)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToObservation(data as Record<string, unknown>) : null;
  }

  async insert(observation: StoredClinicalObservation): Promise<StoredClinicalObservation> {
    const { data, error } = await getSupabaseAdmin()
      .from('clinical_observations')
      .insert(observationToRow(observation))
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
    return rowToObservation(data as Record<string, unknown>);
  }

  async list(userId: string, query: ClinicalObservationListQuery): Promise<StoredClinicalObservation[]> {
    let request = getSupabaseAdmin()
      .from('clinical_observations')
      .select('*')
      .eq('user_id', userId);
    if (query.metricCode) request = request.eq('metric_code', query.metricCode);
    if (query.category) request = request.eq('category', query.category);
    if (query.from) request = request.gte('observed_date', query.from);
    if (query.to) request = request.lte('observed_date', query.to);
    const { data, error } = await request
      .order('observed_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(query.limit);
    if (error) throw error;
    return (data ?? []).map(row => rowToObservation(row as Record<string, unknown>));
  }
}

let store: ClinicalObservationStore | null = null;

export function getClinicalObservationStore(): ClinicalObservationStore {
  if (!store) store = new SupabaseClinicalObservationStore();
  return store;
}

export function setClinicalObservationStore(next: ClinicalObservationStore | null): void {
  store = next;
}
