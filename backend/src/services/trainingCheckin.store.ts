import { randomUUID } from 'crypto';
import { getSupabaseAdmin } from '../lib/supabase';
import { HardSession, PainReading } from '../domain/trainingCheckin';

export interface StoredTrainingCheckin {
  id: string;
  userId: string;
  checkinDate: string;
  noSession: boolean;
  trained: boolean;
  pain: PainReading;
  hardSession: HardSession | null;
  proteinGrams: number;
  proteinFloorGrams: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingPreferences {
  userId: string;
  proteinFloorGrams: number | null;
  updatedAt: string;
}

export interface TrainingCheckinStore {
  findByDate(userId: string, date: string): Promise<StoredTrainingCheckin | null>;
  upsert(row: StoredTrainingCheckin): Promise<{ row: StoredTrainingCheckin; created: boolean }>;
  getPreferences(userId: string): Promise<TrainingPreferences | null>;
  setProteinFloor(userId: string, grams: number): Promise<void>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryTrainingCheckinStore implements TrainingCheckinStore {
  private rows: StoredTrainingCheckin[] = [];
  private preferences: TrainingPreferences[] = [];

  async findByDate(userId: string, date: string): Promise<StoredTrainingCheckin | null> {
    const found = this.rows.find(row => row.userId === userId && row.checkinDate === date);
    return found ? clone(found) : null;
  }

  async upsert(row: StoredTrainingCheckin): Promise<{ row: StoredTrainingCheckin; created: boolean }> {
    const idx = this.rows.findIndex(existing => existing.userId === row.userId && existing.checkinDate === row.checkinDate);
    if (idx < 0) {
      this.rows.push(clone(row));
      return { row: clone(row), created: true };
    }
    const kept: StoredTrainingCheckin = {
      ...clone(row),
      id: this.rows[idx].id,
      createdAt: this.rows[idx].createdAt,
    };
    this.rows[idx] = kept;
    return { row: clone(kept), created: false };
  }

  async getPreferences(userId: string): Promise<TrainingPreferences | null> {
    const found = this.preferences.find(row => row.userId === userId);
    return found ? clone(found) : null;
  }

  async setProteinFloor(userId: string, grams: number): Promise<void> {
    const next: TrainingPreferences = {
      userId,
      proteinFloorGrams: grams,
      updatedAt: new Date().toISOString(),
    };
    const idx = this.preferences.findIndex(row => row.userId === userId);
    if (idx < 0) this.preferences.push(next);
    else this.preferences[idx] = next;
  }
}

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function day(value: unknown): string {
  return String(value).slice(0, 10);
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

export function checkinToRow(row: StoredTrainingCheckin): Record<string, unknown> {
  return {
    id: row.id,
    user_id: row.userId,
    checkin_date: row.checkinDate,
    no_session: row.noSession,
    trained: row.trained,
    pain: row.pain,
    hard_session: row.hardSession,
    protein_grams: row.proteinGrams,
    protein_floor_grams: row.proteinFloorGrams,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function rowToCheckin(row: Record<string, unknown>): StoredTrainingCheckin {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    checkinDate: day(row.checkin_date),
    noSession: row.no_session === true,
    trained: row.trained === true,
    pain: row.pain as PainReading,
    hardSession: (row.hard_session ?? null) as HardSession | null,
    proteinGrams: num(row.protein_grams) ?? 0,
    proteinFloorGrams: num(row.protein_floor_grams) ?? 0,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function rowToPreferences(row: Record<string, unknown>): TrainingPreferences {
  return {
    userId: String(row.user_id),
    proteinFloorGrams: num(row.protein_floor_grams),
    updatedAt: iso(row.updated_at),
  };
}

export function newCheckinId(): string {
  return randomUUID();
}

export class SupabaseTrainingCheckinStore implements TrainingCheckinStore {
  async findByDate(userId: string, date: string): Promise<StoredTrainingCheckin | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_checkins')
      .select('*')
      .eq('user_id', userId)
      .eq('checkin_date', date)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToCheckin(data as Record<string, unknown>) : null;
  }

  async upsert(row: StoredTrainingCheckin): Promise<{ row: StoredTrainingCheckin; created: boolean }> {
    const existing = await this.findByDate(row.userId, row.checkinDate);
    const payload = checkinToRow(existing
      ? { ...row, id: existing.id, createdAt: existing.createdAt }
      : row);
    const { data, error } = await getSupabaseAdmin()
      .from('training_checkins')
      .upsert(payload, { onConflict: 'user_id,checkin_date' })
      .select('*')
      .single();
    if (error) throw error;
    return { row: rowToCheckin(data as Record<string, unknown>), created: !existing };
  }

  async getPreferences(userId: string): Promise<TrainingPreferences | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToPreferences(data as Record<string, unknown>) : null;
  }

  async setProteinFloor(userId: string, grams: number): Promise<void> {
    const { error } = await getSupabaseAdmin()
      .from('training_preferences')
      .upsert({
        user_id: userId,
        protein_floor_grams: grams,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
    if (error) throw error;
  }
}

let store: TrainingCheckinStore | null = null;

export function getTrainingCheckinStore(): TrainingCheckinStore {
  if (!store) store = new SupabaseTrainingCheckinStore();
  return store;
}

export function setTrainingCheckinStore(next: TrainingCheckinStore | null): void {
  store = next;
}
