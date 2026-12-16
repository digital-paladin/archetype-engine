import { randomUUID } from 'crypto';
import { getSupabaseAdmin } from '../lib/supabase';
import type { AlcoholInput, SupplementInput } from './consumption.service';

/** Nutrition plus structured ingredient flag keys. Logging still re-checks the text. */
export interface ConsumeTemplatePayload {
  itemName: string;
  protein: number;
  calories: number;
  waterOz: number;
  caffeineMg: number;
  addedSugarG: number;
  totalSugarG: number | null;
  alcohol: AlcoholInput | null;
  supplements: SupplementInput[];
  notes: string | null;
  buffValue: string | null;
  ingredientFlags: string[];
}

export interface ConsumeTemplate {
  id: string;
  userId: string;
  label: string;
  icon: string;
  payload: ConsumeTemplatePayload;
  sortOrder: number;
  pinned: boolean;
  useCount: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsumeTemplateStore {
  list(userId: string): Promise<ConsumeTemplate[]>;
  find(userId: string, id: string): Promise<ConsumeTemplate | null>;
  insert(row: ConsumeTemplate): Promise<ConsumeTemplate>;
  update(userId: string, id: string, patch: Partial<ConsumeTemplate>): Promise<ConsumeTemplate | null>;
  remove(userId: string, id: string): Promise<boolean>;
  /** Increment use_count and stamp last_used_at. Returns null when the row is not this user's. */
  markUsed(userId: string, id: string, usedAt: string): Promise<ConsumeTemplate | null>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function newTemplateId(): string {
  return randomUUID();
}

export class MemoryConsumeTemplateStore implements ConsumeTemplateStore {
  private rows: ConsumeTemplate[] = [];

  async list(userId: string): Promise<ConsumeTemplate[]> {
    return this.rows.filter(row => row.userId === userId).map(clone);
  }

  async find(userId: string, id: string): Promise<ConsumeTemplate | null> {
    const found = this.rows.find(row => row.userId === userId && row.id === id);
    return found ? clone(found) : null;
  }

  async insert(row: ConsumeTemplate): Promise<ConsumeTemplate> {
    this.rows.push(clone(row));
    return clone(row);
  }

  async update(userId: string, id: string, patch: Partial<ConsumeTemplate>): Promise<ConsumeTemplate | null> {
    const idx = this.rows.findIndex(row => row.userId === userId && row.id === id);
    if (idx < 0) return null;
    const next: ConsumeTemplate = {
      ...this.rows[idx],
      ...patch,
      id: this.rows[idx].id,
      userId: this.rows[idx].userId,
      createdAt: this.rows[idx].createdAt,
      payload: patch.payload ? clone(patch.payload) : clone(this.rows[idx].payload),
    };
    this.rows[idx] = next;
    return clone(next);
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const before = this.rows.length;
    this.rows = this.rows.filter(row => !(row.userId === userId && row.id === id));
    return this.rows.length !== before;
  }

  async markUsed(userId: string, id: string, usedAt: string): Promise<ConsumeTemplate | null> {
    const idx = this.rows.findIndex(row => row.userId === userId && row.id === id);
    if (idx < 0) return null;
    const next: ConsumeTemplate = {
      ...this.rows[idx],
      payload: clone(this.rows[idx].payload),
      useCount: this.rows[idx].useCount + 1,
      lastUsedAt: usedAt,
      updatedAt: usedAt,
    };
    this.rows[idx] = next;
    return clone(next);
  }
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function isoOrNull(value: unknown): string | null {
  if (value == null || value === '') return null;
  return iso(value);
}

export function templateToRow(row: ConsumeTemplate): Record<string, unknown> {
  return {
    id: row.id,
    user_id: row.userId,
    label: row.label,
    icon: row.icon,
    payload: row.payload,
    sort_order: row.sortOrder,
    pinned: row.pinned,
    use_count: row.useCount,
    last_used_at: row.lastUsedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function rowToTemplate(row: Record<string, unknown>): ConsumeTemplate {
  const payload = (row.payload ?? {}) as ConsumeTemplatePayload;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    label: String(row.label),
    icon: String(row.icon),
    payload,
    sortOrder: num(row.sort_order),
    pinned: row.pinned === true,
    useCount: num(row.use_count),
    lastUsedAt: isoOrNull(row.last_used_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export class SupabaseConsumeTemplateStore implements ConsumeTemplateStore {
  async list(userId: string): Promise<ConsumeTemplate[]> {
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .select('*')
      .eq('user_id', userId)
      .order('pinned', { ascending: false })
      .order('use_count', { ascending: false })
      .order('last_used_at', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return (data ?? []).map(row => rowToTemplate(row as Record<string, unknown>));
  }

  async find(userId: string, id: string): Promise<ConsumeTemplate | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToTemplate(data as Record<string, unknown>) : null;
  }

  async insert(row: ConsumeTemplate): Promise<ConsumeTemplate> {
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .insert(templateToRow(row))
      .select('*')
      .single();
    if (error) throw error;
    return rowToTemplate(data as Record<string, unknown>);
  }

  async update(userId: string, id: string, patch: Partial<ConsumeTemplate>): Promise<ConsumeTemplate | null> {
    const existing = await this.find(userId, id);
    if (!existing) return null;
    const next: ConsumeTemplate = {
      ...existing,
      ...patch,
      id: existing.id,
      userId: existing.userId,
      createdAt: existing.createdAt,
      payload: patch.payload ?? existing.payload,
    };
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .update(templateToRow(next))
      .eq('user_id', userId)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    return data ? rowToTemplate(data as Record<string, unknown>) : null;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .delete()
      .eq('user_id', userId)
      .eq('id', id)
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  }

  async markUsed(userId: string, id: string, usedAt: string): Promise<ConsumeTemplate | null> {
    const existing = await this.find(userId, id);
    if (!existing) return null;
    const { data, error } = await getSupabaseAdmin()
      .from('consume_templates')
      .update({
        use_count: existing.useCount + 1,
        last_used_at: usedAt,
        updated_at: usedAt,
      })
      .eq('user_id', userId)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    return data ? rowToTemplate(data as Record<string, unknown>) : null;
  }
}

let store: ConsumeTemplateStore | null = null;

export function getConsumeTemplateStore(): ConsumeTemplateStore {
  if (!store) store = new SupabaseConsumeTemplateStore();
  return store;
}

export function setConsumeTemplateStore(next: ConsumeTemplateStore | null): void {
  store = next;
}
