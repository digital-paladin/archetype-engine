import { randomUUID } from 'crypto';
import {
  BodyCompositionDraft,
  BodyCompositionError,
  BodyCompositionReading,
  FieldEdit,
  StoredBodyComposition,
  formatFieldValue,
  parseBodyCompositionBody,
  parseBodyCompositionCorrection,
  parseListLimit,
  toPublicReading,
} from '../domain/bodyComposition';
import { getBodyCompositionStore } from './bodyComposition.store';

export interface LogBodyCompositionResult {
  reading: BodyCompositionReading;
  idempotentReplay: boolean;
}

export interface CorrectBodyCompositionResult {
  reading: BodyCompositionReading;
  idempotentReplay: boolean;
  changes: string[];
}

const MAX_STORED_EDITS = 50;

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

/**
 * Insert one scale reading. A repeated idempotency key returns the original
 * row and does not apply the second payload. This function does not award XP.
 * The system route calls the wearable awarder after a successful write.
 */
export async function logBodyComposition(userId: string, body: unknown): Promise<LogBodyCompositionResult> {
  const draft: BodyCompositionDraft = parseBodyCompositionBody(body);
  const readings = getBodyCompositionStore();
  const existing = await readings.findByIdempotency(userId, draft.idempotencyKey);
  if (existing) return { reading: toPublicReading(existing), idempotentReplay: true };

  const row: StoredBodyComposition = {
    ...draft,
    id: randomUUID(),
    userId,
    edits: [],
    createdAt: new Date().toISOString(),
  };

  try {
    const saved = await readings.insert(row);
    return { reading: toPublicReading(saved), idempotentReplay: false };
  } catch (err) {
    if (isUniqueViolation(err)) {
      const replay = await readings.findByIdempotency(userId, draft.idempotencyKey);
      if (replay) return { reading: toPublicReading(replay), idempotentReplay: true };
    }
    throw err;
  }
}

function draftOf(row: StoredBodyComposition): BodyCompositionDraft {
  const { id: _id, userId: _userId, createdAt: _createdAt, edits: _edits, ...draft } = row;
  return draft;
}

/**
 * Field-level correction. A repeated correction key returns the row as it is
 * now and the original change list. It does not apply the second payload.
 */
export async function correctBodyComposition(
  userId: string,
  id: string,
  body: unknown,
  opts: { authKind: 'user' | 'service'; now?: Date },
): Promise<CorrectBodyCompositionResult> {
  const correction = parseBodyCompositionCorrection(body);
  const readings = getBodyCompositionStore();
  const current = await readings.findById(userId, id);
  if (!current) throw new BodyCompositionError('not_found', 'Body composition reading not found', 404);

  const prior = (current.edits ?? []).find(edit => edit.idempotencyKey === correction.idempotencyKey);
  if (prior) {
    return { reading: toPublicReading(current), idempotentReplay: true, changes: prior.changes };
  }

  const nextDraft: BodyCompositionDraft = { ...draftOf(current), ...correction.patch };
  const changes: string[] = [];
  const previous: Record<string, unknown> = {};
  for (const key of Object.keys(correction.patch) as Array<keyof BodyCompositionDraft>) {
    const before = current[key];
    const after = nextDraft[key];
    if (before === after) continue;
    previous[key] = before ?? null;
    changes.push(`${key}: ${formatFieldValue(before)} -> ${formatFieldValue(after)}`);
  }
  if (changes.length === 0) {
    throw new BodyCompositionError('no_change', 'The reading already has those values', 400);
  }

  const edit: FieldEdit = {
    idempotencyKey: correction.idempotencyKey,
    reason: correction.reason,
    changes,
    previous,
    at: (opts.now ?? new Date()).toISOString(),
    source: opts.authKind === 'service' ? 'service' : 'user',
  };
  const saved = await readings.update({
    ...current,
    ...nextDraft,
    edits: [...(current.edits ?? []), edit].slice(-MAX_STORED_EDITS),
  });
  return { reading: toPublicReading(saved), idempotentReplay: false, changes };
}

/** Newest measured_at first. `limit` defaults to 50 and caps at 200. */
export async function listBodyComposition(userId: string, limitRaw: unknown): Promise<BodyCompositionReading[]> {
  const limit = parseListLimit(limitRaw);
  const rows = await getBodyCompositionStore().list(userId, limit);
  return rows.map(toPublicReading);
}
