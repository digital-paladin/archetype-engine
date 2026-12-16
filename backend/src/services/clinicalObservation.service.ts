import { randomUUID } from 'crypto';
import {
  ClinicalObservation,
  ClinicalObservationError,
  StoredClinicalObservation,
  parseClinicalObservation,
  parseClinicalObservationQuery,
  peekIdempotencyKey,
  readObservationBatch,
  toPublicObservation,
} from '../domain/clinicalObservation';
import { getClinicalObservationStore } from './clinicalObservation.store';

export interface ClinicalObservationRowResult {
  index: number;
  status: 'inserted' | 'duplicate' | 'error';
  observation?: ClinicalObservation;
  error?: string;
  message?: string;
}

export interface ImportClinicalObservationsResult {
  counts: { inserted: number; duplicate: number; error: number };
  results: ClinicalObservationRowResult[];
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

function countsOf(results: ClinicalObservationRowResult[]): ImportClinicalObservationsResult['counts'] {
  return {
    inserted: results.filter(row => row.status === 'inserted').length,
    duplicate: results.filter(row => row.status === 'duplicate').length,
    error: results.filter(row => row.status === 'error').length,
  };
}

function rowError(err: unknown): { error: string; message: string } {
  if (err instanceof ClinicalObservationError) {
    return { error: err.code, message: err.message };
  }
  const code = (err as { code?: string })?.code;
  console.error('[CLINICAL-OBSERVATIONS] row failed', code ?? 'unknown');
  return { error: 'internal', message: 'Could not store this observation' };
}

/**
 * Insert each row or skip it when (user_id, idempotency_key) already exists.
 * The first payload wins. A later payload with the same key is not applied.
 * One invalid or failed row does not roll back the rest. This does not award XP.
 */
export async function importClinicalObservations(
  userId: string,
  body: unknown,
): Promise<ImportClinicalObservationsResult> {
  const rows = readObservationBatch(body);
  const observations = getClinicalObservationStore();
  const results: ClinicalObservationRowResult[] = [];

  for (let index = 0; index < rows.length; index++) {
    try {
      const key = peekIdempotencyKey(rows[index]);
      if (key) {
        const existing = await observations.findByIdempotency(userId, key);
        if (existing) {
          results.push({ index, status: 'duplicate', observation: toPublicObservation(existing) });
          continue;
        }
      }
      const draft = parseClinicalObservation(rows[index]);
      const row: StoredClinicalObservation = {
        ...draft,
        id: randomUUID(),
        userId,
        createdAt: new Date().toISOString(),
      };
      try {
        const saved = await observations.insert(row);
        results.push({ index, status: 'inserted', observation: toPublicObservation(saved) });
      } catch (err) {
        if (isUniqueViolation(err)) {
          const replay = await observations.findByIdempotency(userId, draft.idempotencyKey);
          if (replay) {
            results.push({ index, status: 'duplicate', observation: toPublicObservation(replay) });
            continue;
          }
        }
        results.push({ index, status: 'error', ...rowError(err) });
      }
    } catch (err) {
      results.push({ index, status: 'error', ...rowError(err) });
    }
  }

  return { counts: countsOf(results), results };
}

/** Newest observedAt first. Filters apply before the limit. */
export async function listClinicalObservations(
  userId: string,
  query: unknown,
): Promise<ClinicalObservation[]> {
  const parsed = parseClinicalObservationQuery(query);
  const rows = await getClinicalObservationStore().list(userId, parsed);
  return rows.map(toPublicObservation);
}
