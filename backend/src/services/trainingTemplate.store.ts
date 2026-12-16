import { randomUUID } from 'crypto';
import { getSupabaseAdmin } from '../lib/supabase';
import { TrainingDefinition, TrainingResponses } from '../domain/trainingTemplate';

export type StoredTemplateSource = 'agent' | 'user';
export type TrainingLogStatus = 'draft' | 'submitted';

export interface StoredTrainingTemplate {
  id: string;
  userId: string;
  idempotencyKey: string;
  source: StoredTemplateSource;
  lineageKey: string;
  forkedFromId: string | null;
  sessionDate: string | null;
  definition: TrainingDefinition;
  createdAt: string;
  updatedAt: string;
}

export interface StoredTrainingLog {
  id: string;
  userId: string;
  templateId: string | null;
  templateKey: string;
  idempotencyKey: string;
  sessionDate: string;
  status: TrainingLogStatus;
  definition: TrainingDefinition;
  responses: TrainingResponses;
  plainText: string;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingTemplateStore {
  findTemplateByIdempotency(userId: string, key: string): Promise<StoredTrainingTemplate | null>;
  findTemplateById(userId: string, id: string): Promise<StoredTrainingTemplate | null>;
  insertTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate>;
  updateTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate>;
  listTemplates(userId: string, date: string | null): Promise<StoredTrainingTemplate[]>;
  findLogByIdempotency(userId: string, key: string): Promise<StoredTrainingLog | null>;
  findLogById(userId: string, id: string): Promise<StoredTrainingLog | null>;
  insertLog(row: StoredTrainingLog): Promise<StoredTrainingLog>;
  updateLog(row: StoredTrainingLog): Promise<StoredTrainingLog>;
  listLogs(userId: string, date: string | null): Promise<StoredTrainingLog[]>;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

export function newTrainingId(): string {
  return randomUUID();
}

export class MemoryTrainingTemplateStore implements TrainingTemplateStore {
  private templates: StoredTrainingTemplate[] = [];
  private logs: StoredTrainingLog[] = [];

  async findTemplateByIdempotency(userId: string, key: string): Promise<StoredTrainingTemplate | null> {
    return clone(this.templates.find(row => row.userId === userId && row.idempotencyKey === key) ?? null);
  }

  async findTemplateById(userId: string, id: string): Promise<StoredTrainingTemplate | null> {
    return clone(this.templates.find(row => row.userId === userId && row.id === id) ?? null);
  }

  async insertTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate> {
    if (this.templates.some(item => item.userId === row.userId && item.idempotencyKey === row.idempotencyKey)) {
      const err = new Error('duplicate key') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    this.templates.push(clone(row));
    return clone(row);
  }

  async updateTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate> {
    const index = this.templates.findIndex(item => item.userId === row.userId && item.id === row.id);
    if (index < 0) throw new Error('template not found');
    this.templates[index] = clone(row);
    return clone(row);
  }

  async listTemplates(userId: string, date: string | null): Promise<StoredTrainingTemplate[]> {
    return this.templates
      .filter(row => row.userId === userId)
      .filter(row => !date || row.sessionDate === date || row.sessionDate == null)
      .sort((a, b) => (a.sessionDate ?? '9999').localeCompare(b.sessionDate ?? '9999') || a.definition.title.localeCompare(b.definition.title))
      .map(row => clone(row));
  }

  async findLogByIdempotency(userId: string, key: string): Promise<StoredTrainingLog | null> {
    return clone(this.logs.find(row => row.userId === userId && row.idempotencyKey === key) ?? null);
  }

  async findLogById(userId: string, id: string): Promise<StoredTrainingLog | null> {
    return clone(this.logs.find(row => row.userId === userId && row.id === id) ?? null);
  }

  async insertLog(row: StoredTrainingLog): Promise<StoredTrainingLog> {
    if (this.logs.some(item => item.userId === row.userId && item.idempotencyKey === row.idempotencyKey)) {
      const err = new Error('duplicate key') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    this.logs.push(clone(row));
    return clone(row);
  }

  async updateLog(row: StoredTrainingLog): Promise<StoredTrainingLog> {
    const index = this.logs.findIndex(item => item.userId === row.userId && item.id === row.id);
    if (index < 0) throw new Error('log not found');
    this.logs[index] = clone(row);
    return clone(row);
  }

  async listLogs(userId: string, date: string | null): Promise<StoredTrainingLog[]> {
    return this.logs
      .filter(row => row.userId === userId)
      .filter(row => !date || row.sessionDate === date)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(row => clone(row));
  }
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function dateOnly(value: unknown): string | null {
  if (value == null || value === '') return null;
  return String(value).slice(0, 10);
}

function text(value: unknown): string | null {
  if (value == null) return null;
  return String(value);
}

export function templateToRow(row: StoredTrainingTemplate): Record<string, unknown> {
  return {
    id: row.id,
    user_id: row.userId,
    idempotency_key: row.idempotencyKey,
    source: row.source,
    lineage_key: row.lineageKey,
    forked_from_id: row.forkedFromId,
    session_date: row.sessionDate,
    definition: row.definition,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function rowToTemplate(row: Record<string, unknown>): StoredTrainingTemplate {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    idempotencyKey: String(row.idempotency_key),
    source: row.source === 'user' ? 'user' : 'agent',
    lineageKey: String(row.lineage_key),
    forkedFromId: text(row.forked_from_id),
    sessionDate: dateOnly(row.session_date),
    definition: row.definition as TrainingDefinition,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function logToRow(row: StoredTrainingLog): Record<string, unknown> {
  return {
    id: row.id,
    user_id: row.userId,
    template_id: row.templateId,
    template_key: row.templateKey,
    idempotency_key: row.idempotencyKey,
    session_date: row.sessionDate,
    status: row.status,
    definition: row.definition,
    responses: row.responses,
    plain_text: row.plainText,
    submitted_at: row.submittedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function rowToLog(row: Record<string, unknown>): StoredTrainingLog {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    templateId: text(row.template_id),
    templateKey: String(row.template_key),
    idempotencyKey: String(row.idempotency_key),
    sessionDate: String(row.session_date).slice(0, 10),
    status: row.status === 'submitted' ? 'submitted' : 'draft',
    definition: row.definition as TrainingDefinition,
    responses: row.responses as TrainingResponses,
    plainText: String(row.plain_text ?? ''),
    submittedAt: row.submitted_at == null ? null : iso(row.submitted_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export class SupabaseTrainingTemplateStore implements TrainingTemplateStore {
  async findTemplateByIdempotency(userId: string, key: string): Promise<StoredTrainingTemplate | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_templates')
      .select('*')
      .eq('user_id', userId)
      .eq('idempotency_key', key)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToTemplate(data as Record<string, unknown>) : null;
  }

  async findTemplateById(userId: string, id: string): Promise<StoredTrainingTemplate | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_templates')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToTemplate(data as Record<string, unknown>) : null;
  }

  async insertTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_templates')
      .insert(templateToRow(row))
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
    return rowToTemplate(data as Record<string, unknown>);
  }

  async updateTemplate(row: StoredTrainingTemplate): Promise<StoredTrainingTemplate> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_templates')
      .update(templateToRow(row))
      .eq('user_id', row.userId)
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw error;
    return rowToTemplate(data as Record<string, unknown>);
  }

  async listTemplates(userId: string, date: string | null): Promise<StoredTrainingTemplate[]> {
    let query = getSupabaseAdmin().from('training_templates').select('*').eq('user_id', userId);
    if (date) query = query.or(`session_date.eq.${date},session_date.is.null`);
    const { data, error } = await query.order('created_at', { ascending: true }).limit(200);
    if (error) throw error;
    return (data ?? []).map(row => rowToTemplate(row as Record<string, unknown>));
  }

  async findLogByIdempotency(userId: string, key: string): Promise<StoredTrainingLog | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('idempotency_key', key)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLog(data as Record<string, unknown>) : null;
  }

  async findLogById(userId: string, id: string): Promise<StoredTrainingLog | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLog(data as Record<string, unknown>) : null;
  }

  async insertLog(row: StoredTrainingLog): Promise<StoredTrainingLog> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_logs')
      .insert(logToRow(row))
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
    return rowToLog(data as Record<string, unknown>);
  }

  async updateLog(row: StoredTrainingLog): Promise<StoredTrainingLog> {
    const { data, error } = await getSupabaseAdmin()
      .from('training_logs')
      .update(logToRow(row))
      .eq('user_id', row.userId)
      .eq('id', row.id)
      .select('*')
      .single();
    if (error) throw error;
    return rowToLog(data as Record<string, unknown>);
  }

  async listLogs(userId: string, date: string | null): Promise<StoredTrainingLog[]> {
    let query = getSupabaseAdmin().from('training_logs').select('*').eq('user_id', userId);
    if (date) query = query.eq('session_date', date);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(100);
    if (error) throw error;
    return (data ?? []).map(row => rowToLog(row as Record<string, unknown>));
  }
}

let store: TrainingTemplateStore | null = null;

export function getTrainingTemplateStore(): TrainingTemplateStore {
  if (!store) store = new SupabaseTrainingTemplateStore();
  return store;
}

export function setTrainingTemplateStore(next: TrainingTemplateStore | null): void {
  store = next;
}
