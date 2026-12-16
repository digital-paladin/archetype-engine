import {
  SAMPLE_TEMPLATE_KEY,
  TrainingDefinition,
  TrainingResponses,
  TrainingTemplateError,
  forkIdempotencyKey,
  isThursday,
  parseDefinition,
  parseResponses,
  readIdempotencyKey,
  renderSession,
  sampleDefinition,
} from '../domain/trainingTemplate';
import {
  StoredTrainingLog,
  StoredTrainingTemplate,
  getTrainingTemplateStore,
  newTrainingId,
} from './trainingTemplate.store';
import { markTrainingCheckinLogged, TrainingCheckinLink } from './trainingCheckinHook';

export interface PublicTemplate {
  id: string;
  idempotencyKey: string;
  source: 'agent' | 'user';
  lineageKey: string;
  forkedFromId: string | null;
  sessionDate: string | null;
  definition: TrainingDefinition;
  createdAt: string;
  updatedAt: string;
}

export interface PublicLog {
  id: string;
  templateId: string | null;
  templateKey: string;
  idempotencyKey: string;
  sessionDate: string;
  status: 'draft' | 'submitted';
  definition: TrainingDefinition;
  responses: TrainingResponses;
  plainText: string;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SampleTemplate {
  key: typeof SAMPLE_TEMPLATE_KEY;
  source: 'sample';
  definition: TrainingDefinition;
}

function presentTemplate(row: StoredTrainingTemplate): PublicTemplate {
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    source: row.source,
    lineageKey: row.lineageKey,
    forkedFromId: row.forkedFromId,
    sessionDate: row.sessionDate,
    definition: row.definition,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function presentLog(row: StoredTrainingLog): PublicLog {
  return {
    id: row.id,
    templateId: row.templateId,
    templateKey: row.templateKey,
    idempotencyKey: row.idempotencyKey,
    sessionDate: row.sessionDate,
    status: row.status,
    definition: row.definition,
    responses: row.responses,
    plainText: row.plainText,
    submittedAt: row.submittedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isUnique(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

function rejectXp(body: Record<string, unknown>): void {
  if ('xp' in body || 'xpReward' in body || 'xpApplied' in body) {
    throw new TrainingTemplateError(
      'invalid_training_template',
      'Logging a session does not award XP',
      400,
    );
  }
}

function asBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new TrainingTemplateError('invalid_training_template', 'JSON object body is required', 400);
  }
  return body as Record<string, unknown>;
}

function definitionFrom(body: Record<string, unknown>): TrainingDefinition {
  const definition = parseDefinition(body.definition);
  const top = body.sessionDate;
  if (top == null || top === '') return definition;
  if (typeof top !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(top)) {
    throw new TrainingTemplateError('invalid_training_template', 'sessionDate must be YYYY-MM-DD', 400);
  }
  if (definition.sessionDate && definition.sessionDate !== top) {
    throw new TrainingTemplateError(
      'invalid_training_template',
      'sessionDate does not match definition.sessionDate',
      400,
    );
  }
  return { ...definition, sessionDate: top };
}

export function sampleTemplate(): SampleTemplate {
  return { key: SAMPLE_TEMPLATE_KEY, source: 'sample', definition: sampleDefinition() };
}

export async function createTrainingTemplate(
  userId: string,
  body: unknown,
  authKind: 'user' | 'service',
): Promise<{ template: PublicTemplate; created: boolean; idempotentReplay: boolean; thursdayRestDay: boolean }> {
  const raw = asBody(body);
  rejectXp(raw);
  const idempotencyKey = readIdempotencyKey(raw.idempotencyKey);
  const store = getTrainingTemplateStore();
  const existing = await store.findTemplateByIdempotency(userId, idempotencyKey);
  if (existing) {
    return {
      template: presentTemplate(existing),
      created: false,
      idempotentReplay: true,
      thursdayRestDay: existing.sessionDate != null && isThursday(existing.sessionDate),
    };
  }
  const definition = definitionFrom(raw);
  const now = new Date().toISOString();
  const lineage = typeof raw.lineageKey === 'string' && raw.lineageKey.trim()
    ? readIdempotencyKey(raw.lineageKey)
    : idempotencyKey;
  const row: StoredTrainingTemplate = {
    id: newTrainingId(),
    userId,
    idempotencyKey,
    source: authKind === 'service' ? 'agent' : 'user',
    lineageKey: lineage,
    forkedFromId: null,
    sessionDate: definition.sessionDate,
    definition,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const stored = await store.insertTemplate(row);
    return {
      template: presentTemplate(stored),
      created: true,
      idempotentReplay: false,
      thursdayRestDay: stored.sessionDate != null && isThursday(stored.sessionDate),
    };
  } catch (err) {
    if (!isUnique(err)) throw err;
    const replay = await store.findTemplateByIdempotency(userId, idempotencyKey);
    if (!replay) throw err;
    return {
      template: presentTemplate(replay),
      created: false,
      idempotentReplay: true,
      thursdayRestDay: replay.sessionDate != null && isThursday(replay.sessionDate),
    };
  }
}

/**
 * Save Paul's edit of a coach or sample template.
 * The parent row is not updated. A repeated save updates only the user copy.
 */
export async function forkTrainingTemplate(
  userId: string,
  body: unknown,
): Promise<{ template: PublicTemplate; created: boolean; thursdayRestDay: boolean }> {
  const raw = asBody(body);
  rejectXp(raw);
  const parentKey = readIdempotencyKey(raw.parentKey);
  const mode = raw.mode === 'library' ? 'library' : raw.mode === 'day' ? 'day' : null;
  if (!mode) {
    throw new TrainingTemplateError('invalid_training_template', 'mode must be day or library', 400);
  }
  const sessionDate = mode === 'library'
    ? null
    : (typeof raw.sessionDate === 'string' ? raw.sessionDate : null);
  const key = forkIdempotencyKey(parentKey, mode, sessionDate);
  const store = getTrainingTemplateStore();

  let forkedFromId: string | null = null;
  if (parentKey !== SAMPLE_TEMPLATE_KEY) {
    const parent = await store.findTemplateByIdempotency(userId, parentKey)
      ?? (typeof raw.forkedFromId === 'string'
        ? await store.findTemplateById(userId, raw.forkedFromId)
        : null);
    if (!parent) {
      throw new TrainingTemplateError('not_found', 'Template not found', 404);
    }
    if (parent.idempotencyKey === key) {
      throw new TrainingTemplateError(
        'agent_template_immutable',
        'Coach templates are not edited in place. Save your own version or a copy for this day.',
        409,
      );
    }
    forkedFromId = parent.id;
  }

  const definition = { ...parseDefinition(raw.definition), sessionDate };
  const now = new Date().toISOString();
  const existing = await store.findTemplateByIdempotency(userId, key);
  if (existing) {
    if (existing.source !== 'user' || existing.id === forkedFromId) {
      throw new TrainingTemplateError(
        'agent_template_immutable',
        'Coach templates are not edited in place. Save your own version or a copy for this day.',
        409,
      );
    }
    existing.definition = definition;
    existing.sessionDate = sessionDate;
    existing.updatedAt = now;
    const stored = await store.updateTemplate(existing);
    return {
      template: presentTemplate(stored),
      created: false,
      thursdayRestDay: sessionDate != null && isThursday(sessionDate),
    };
  }

  const row: StoredTrainingTemplate = {
    id: newTrainingId(),
    userId,
    idempotencyKey: key,
    source: 'user',
    lineageKey: parentKey,
    forkedFromId,
    sessionDate,
    definition,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const stored = await store.insertTemplate(row);
    return {
      template: presentTemplate(stored),
      created: true,
      thursdayRestDay: sessionDate != null && isThursday(sessionDate),
    };
  } catch (err) {
    if (!isUnique(err)) throw err;
    const replay = await store.findTemplateByIdempotency(userId, key);
    if (!replay || replay.source !== 'user') throw err;
    return { template: presentTemplate(replay), created: false, thursdayRestDay: sessionDate != null && isThursday(sessionDate) };
  }
}

export async function updateOwnTemplate(
  userId: string,
  id: string,
  body: unknown,
): Promise<{ template: PublicTemplate; thursdayRestDay: boolean }> {
  const raw = asBody(body);
  rejectXp(raw);
  const store = getTrainingTemplateStore();
  const existing = await store.findTemplateById(userId, id);
  if (!existing) throw new TrainingTemplateError('not_found', 'Template not found', 404);
  if (existing.source !== 'user') {
    throw new TrainingTemplateError(
      'agent_template_immutable',
      'Coach templates are not edited in place. Save your own version or a copy for this day.',
      409,
    );
  }
  const definition = definitionFrom(raw);
  existing.definition = definition;
  existing.sessionDate = definition.sessionDate;
  existing.updatedAt = new Date().toISOString();
  const stored = await store.updateTemplate(existing);
  return {
    template: presentTemplate(stored),
    thursdayRestDay: stored.sessionDate != null && isThursday(stored.sessionDate),
  };
}

export async function listTrainingTemplates(
  userId: string,
  date: string | null,
): Promise<{
  date: string | null;
  thursdayRestDay: boolean;
  samples: SampleTemplate[];
  templates: PublicTemplate[];
  logs: PublicLog[];
}> {
  const store = getTrainingTemplateStore();
  const [templates, logs] = await Promise.all([
    store.listTemplates(userId, date),
    store.listLogs(userId, date),
  ]);
  return {
    date,
    thursdayRestDay: date != null && isThursday(date),
    samples: [sampleTemplate()],
    templates: templates.map(presentTemplate),
    logs: logs.map(presentLog),
  };
}

export async function getTrainingLog(userId: string, id: string): Promise<PublicLog> {
  const row = await getTrainingTemplateStore().findLogById(userId, id);
  if (!row) throw new TrainingTemplateError('not_found', 'Training log not found', 404);
  return presentLog(row);
}

export async function saveTrainingLog(
  userId: string,
  body: unknown,
): Promise<{ log: PublicLog; created: boolean; checkin: TrainingCheckinLink | null }> {
  const raw = asBody(body);
  rejectXp(raw);
  const idempotencyKey = readIdempotencyKey(raw.idempotencyKey, 200);
  const status = raw.status === 'submitted' ? 'submitted' : raw.status === 'draft' ? 'draft' : null;
  if (!status) throw new TrainingTemplateError('invalid_training_template', 'status must be draft or submitted', 400);
  const sessionDate = typeof raw.sessionDate === 'string' ? raw.sessionDate : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
    throw new TrainingTemplateError('invalid_training_template', 'sessionDate must be YYYY-MM-DD', 400);
  }
  const templateKey = readIdempotencyKey(raw.templateKey, 180);
  const templateId = raw.templateId == null || raw.templateId === ''
    ? null
    : (typeof raw.templateId === 'string' ? raw.templateId : null);
  if (raw.templateId != null && raw.templateId !== '' && templateId == null) {
    throw new TrainingTemplateError('invalid_training_template', 'templateId must be a string', 400);
  }
  const definition = parseDefinition(raw.definition);
  const responses = parseResponses(definition, raw.responses);
  const plainText = renderSession(definition, responses, sessionDate);
  const store = getTrainingTemplateStore();
  if (templateId) {
    const owner = await store.findTemplateById(userId, templateId);
    if (!owner) throw new TrainingTemplateError('not_found', 'Template not found', 404);
  }
  const now = new Date().toISOString();
  const existing = await store.findLogByIdempotency(userId, idempotencyKey);
  if (existing && existing.status === 'submitted' && status === 'draft') {
    throw new TrainingTemplateError('not_draft', 'A submitted session cannot return to a draft', 409);
  }

  let stored: StoredTrainingLog;
  let created = false;
  if (!existing) {
    created = true;
    const row: StoredTrainingLog = {
      id: newTrainingId(),
      userId,
      templateId,
      templateKey,
      idempotencyKey,
      sessionDate,
      status,
      definition,
      responses,
      plainText,
      submittedAt: status === 'submitted' ? now : null,
      createdAt: now,
      updatedAt: now,
    };
    try {
      stored = await store.insertLog(row);
    } catch (err) {
      if (!isUnique(err)) throw err;
      const replay = await store.findLogByIdempotency(userId, idempotencyKey);
      if (!replay) throw err;
      stored = replay;
      created = false;
    }
  } else {
    existing.templateId = templateId;
    existing.templateKey = templateKey;
    existing.sessionDate = sessionDate;
    existing.status = status;
    existing.definition = definition;
    existing.responses = responses;
    existing.plainText = plainText;
    existing.updatedAt = now;
    if (status === 'submitted' && !existing.submittedAt) existing.submittedAt = now;
    stored = await store.updateLog(existing);
  }

  let checkin: TrainingCheckinLink | null = null;
  if (stored.status === 'submitted') {
    checkin = await markTrainingCheckinLogged(userId, stored.sessionDate);
  }
  return { log: presentLog(stored), created, checkin };
}
