import { randomUUID } from 'crypto';
import { FieldEdit } from '../domain/bodyComposition';
import { formatFieldValue } from '../domain/bodyComposition';
import {
  HumeDailyDraft,
  HumeDailyError,
  HumeDailyReading,
  StoredHumeDaily,
  parseHumeDailyBody,
  parseHumeDailyCorrection,
  parseHumeDailyListQuery,
  toPublicHumeDaily,
} from '../domain/humeDaily';
import { JournalEntry } from './data/IDataService';
import { getDataService } from './data/dataService';
import { getHumeDailyStore } from './humeDaily.store';

export interface LogHumeDailyResult {
  reading: HumeDailyReading;
  idempotentReplay: boolean;
  /** Always empty. Hume steps, sleep, heart rate, and HRV do not pay XP. */
  xpApplied: [];
  journalVitalsMirrored: boolean;
}

export interface CorrectHumeDailyResult {
  reading: HumeDailyReading;
  idempotentReplay: boolean;
  changes: string[];
  xpApplied: [];
  journalVitalsMirrored: boolean;
}

const MAX_STORED_EDITS = 50;

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

function journalSource(source: string): JournalEntry['vitals_source'] | null {
  const normalized = source.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (normalized === 'hume' || normalized.startsWith('hume-')) return 'hume';
  if (normalized === 'fitbit' || normalized === 'oura' || normalized === 'manual') return normalized;
  return null;
}

/**
 * Copy HR, HRV, and SpO2 onto the journal columns that already exist.
 * Steps and sleep are not copied. A failure here does not roll back the Hume row.
 */
export async function mirrorHumeVitals(userId: string, reading: HumeDailyReading): Promise<boolean> {
  const source = journalSource(reading.source);
  if (!source) return false;
  const patch: Partial<JournalEntry> = { entry_date: reading.date };
  if (reading.hrvMs != null) patch.hrv_ms = reading.hrvMs;
  if (reading.hrBpm != null) patch.resting_hr = reading.hrBpm;
  if (reading.spo2Pct != null) patch.spo2_pct = reading.spo2Pct;
  if (patch.hrv_ms == null && patch.resting_hr == null && patch.spo2_pct == null) return false;
  patch.vitals_source = source;
  patch.vitals_proof_ref = reading.idempotencyKey.slice(0, 200);
  try {
    await getDataService().upsertJournalEntry(userId, patch);
    return true;
  } catch (err) {
    console.warn(`[HUME DAILY] journal vitals not mirrored: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

export async function logHumeDaily(userId: string, body: unknown): Promise<LogHumeDailyResult> {
  const draft = parseHumeDailyBody(body);
  const readings = getHumeDailyStore();
  const existing = await readings.findByIdempotency(userId, draft.idempotencyKey);
  if (existing) {
    return {
      reading: toPublicHumeDaily(existing),
      idempotentReplay: true,
      xpApplied: [],
      journalVitalsMirrored: false,
    };
  }

  const row: StoredHumeDaily = {
    ...draft,
    id: randomUUID(),
    userId,
    edits: [],
    createdAt: new Date().toISOString(),
  };
  let saved: StoredHumeDaily;
  try {
    saved = await readings.insert(row);
  } catch (err) {
    if (isUniqueViolation(err)) {
      const replay = await readings.findByIdempotency(userId, draft.idempotencyKey);
      if (replay) {
        return {
          reading: toPublicHumeDaily(replay),
          idempotentReplay: true,
          xpApplied: [],
          journalVitalsMirrored: false,
        };
      }
    }
    throw err;
  }
  const reading = toPublicHumeDaily(saved);
  const journalVitalsMirrored = await mirrorHumeVitals(userId, reading);
  return { reading, idempotentReplay: false, xpApplied: [], journalVitalsMirrored };
}

function draftOf(row: StoredHumeDaily): HumeDailyDraft {
  const { id: _id, userId: _userId, createdAt: _createdAt, edits: _edits, ...draft } = row;
  return draft;
}

export async function correctHumeDaily(
  userId: string,
  id: string,
  body: unknown,
  opts: { authKind: 'user' | 'service'; now?: Date },
): Promise<CorrectHumeDailyResult> {
  const correction = parseHumeDailyCorrection(body);
  const readings = getHumeDailyStore();
  const current = await readings.findById(userId, id);
  if (!current) throw new HumeDailyError('not_found', 'Hume daily reading not found', 404);

  const prior = (current.edits ?? []).find(edit => edit.idempotencyKey === correction.idempotencyKey);
  if (prior) {
    return {
      reading: toPublicHumeDaily(current),
      idempotentReplay: true,
      changes: prior.changes,
      xpApplied: [],
      journalVitalsMirrored: false,
    };
  }

  const nextDraft: HumeDailyDraft = { ...draftOf(current), ...correction.patch };
  const changes: string[] = [];
  const previous: Record<string, unknown> = {};
  for (const key of Object.keys(correction.patch) as Array<keyof HumeDailyDraft>) {
    const before = current[key];
    const after = nextDraft[key];
    if (before === after) continue;
    previous[key] = before ?? null;
    changes.push(`${key}: ${formatFieldValue(before)} -> ${formatFieldValue(after)}`);
  }
  if (changes.length === 0) {
    throw new HumeDailyError('no_change', 'The reading already has those values', 400);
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
  const reading = toPublicHumeDaily(saved);
  const journalVitalsMirrored = await mirrorHumeVitals(userId, reading);
  return { reading, idempotentReplay: false, changes, xpApplied: [], journalVitalsMirrored };
}

export async function listHumeDaily(userId: string, limitRaw: unknown, dateRaw: unknown): Promise<HumeDailyReading[]> {
  const { limit, date } = parseHumeDailyListQuery(limitRaw, dateRaw);
  const rows = await getHumeDailyStore().list(userId, limit, date);
  return rows.map(toPublicHumeDaily);
}
