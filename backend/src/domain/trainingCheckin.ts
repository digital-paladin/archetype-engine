/**
 * Training check-in shape.
 * Pain is a 0–10 score for wrist, elbow, and foot.
 * A no-session day records that score once. A session day records it before and after.
 * Sleep, steps, and clock times are rejected: wearables and Toggl already have them.
 */

import { chicagoDay } from '../services/activityOccurredAt';
import { isRealIsoDate } from '../services/recoveryQuests.service';
import {
  isProteinFloor,
  resolveProteinFloorGrams,
  roundGrams,
  type ResolvedProteinFloor,
} from '../config/trainingCheckin.config';

export const PAIN_SITES = ['wrist', 'elbow', 'foot'] as const;
export type PainSite = typeof PAIN_SITES[number];
export type PainScores = Record<PainSite, number>;

export interface RestPain {
  current: PainScores;
}

export interface SessionPain {
  before: PainScores;
  after: PainScores;
}

export type PainReading = RestPain | SessionPain;

export interface HardSession {
  sets: number;
  reps: number;
  load: number;
  loadUnit: 'lb' | 'kg';
}

export interface ParsedCheckin {
  date: string;
  noSession: boolean;
  trained: boolean;
  pain: PainReading;
  hardSession: HardSession | null;
  proteinFloorGrams?: number;
}

export interface LinkedBodyStatus {
  id: string | null;
  bodyPart: string;
  name: string;
  severity: string;
}

export class TrainingCheckinError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Reward the external System client should store on the logging daily.
 * This process does not create that quest and does not pay this map.
 * Clear pays whatever xpReward was stored. Physical training or therapy
 * stays a separate Warrior quest.
 */
export const TRAINING_CHECKIN_XP_PROPOSAL = { Sage: 5 } as const;

/** Idempotency key the external System client uses for the logging daily. */
export function trainingCheckinQuestKey(date: string): string {
  return `grokbot-daily-${date}-training-checkin`;
}

/**
 * Objective the check-in completes. One objective is the contract.
 * `logged` is the id the System client should send. A lone objective is
 * accepted so a small label change does not miss the logging credit.
 */
export const CHECKIN_OBJECTIVE_IDS = ['logged', 'check-in', 'checkin', 'training-checkin'] as const;

export function selectCheckinObjective<T extends { id: string; done?: boolean }>(objectives: readonly T[]): T | null {
  if (objectives.length === 0) return null;
  if (objectives.length === 1) return objectives[0];
  const preferred = objectives.find(objective =>
    (CHECKIN_OBJECTIVE_IDS as readonly string[]).includes(objective.id));
  if (preferred) return preferred;
  return objectives.find(objective => !objective.done) ?? objectives[0];
}

export function proteinTotalGrams(
  entries: ReadonlyArray<{ protein?: number | null }>,
  loggedTotal?: number | null,
): number {
  if (entries.length > 0) {
    const sum = entries.reduce((total, entry) => {
      const protein = entry.protein;
      if (typeof protein !== 'number' || !Number.isFinite(protein) || protein <= 0) return total;
      return total + protein;
    }, 0);
    return roundGrams(sum);
  }
  if (typeof loggedTotal === 'number' && Number.isFinite(loggedTotal) && loggedTotal > 0) {
    return roundGrams(loggedTotal);
  }
  return 0;
}

export function proteinRemainingGrams(totalGrams: number, floorGrams: number): number {
  return roundGrams(Math.max(0, floorGrams - totalGrams));
}

const REGION: Record<PainSite, RegExp> = {
  wrist: /wrist|forearm|hand/,
  elbow: /elbow|upper-arm/,
  foot: /foot|ankle/,
};

/** Active injury rows that sit on the same regions the check-in asks about. Read-only. */
export function linkedPainRegions(rows: ReadonlyArray<{
  id?: string;
  body_part: string;
  name: string;
  severity: string;
}>): LinkedBodyStatus[] {
  return rows
    .filter(row => {
      const haystack = `${row.body_part} ${row.name}`.toLowerCase();
      return (Object.values(REGION) as RegExp[]).some(pattern => pattern.test(haystack));
    })
    .map(row => ({
      id: row.id ?? null,
      bodyPart: row.body_part,
      name: row.name,
      severity: row.severity,
    }));
}

const ALLOWED_FIELDS = new Set(['date', 'noSession', 'trained', 'pain', 'hardSession', 'proteinFloorGrams']);

const REJECTED_FIELDS = new Set([
  'sleep', 'sleepHours', 'sleepScore', 'steps', 'stepCount',
  'duration', 'durationMin', 'start', 'end', 'startedAt', 'endedAt',
  'sessionStart', 'sessionEnd', 'protein', 'proteinGrams', 'calories',
]);

export function parseCheckinDate(raw: unknown, now: Date): string {
  const today = chicagoDay(now);
  if (raw == null || raw === '') return today;
  if (typeof raw !== 'string' || !isRealIsoDate(raw.trim())) {
    throw new TrainingCheckinError('invalid_date', 'date must be YYYY-MM-DD', 400);
  }
  const date = raw.trim();
  if (date > today) {
    throw new TrainingCheckinError('invalid_date', 'date cannot be in the future', 400);
  }
  return date;
}

export function parseCheckinBody(body: unknown, now: Date): ParsedCheckin {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new TrainingCheckinError('invalid_checkin', 'body must be an object', 400);
  }
  const row = body as Record<string, unknown>;
  const rejected = Object.keys(row).filter(key => REJECTED_FIELDS.has(key));
  if (rejected.length > 0) {
    throw new TrainingCheckinError(
      'invalid_checkin',
      'Sleep, steps, and session times are recorded elsewhere. Protein is totaled from meals already logged. This check-in does not accept them.',
      400,
    );
  }
  const unknown = Object.keys(row).filter(key => !ALLOWED_FIELDS.has(key));
  if (unknown.length > 0) {
    throw new TrainingCheckinError('invalid_checkin', `Unknown field: ${unknown[0]}`, 400);
  }
  if (typeof row.noSession !== 'boolean') {
    throw new TrainingCheckinError('invalid_checkin', 'noSession must be true or false', 400);
  }
  if (typeof row.trained !== 'boolean') {
    throw new TrainingCheckinError('invalid_checkin', 'trained must be true or false', 400);
  }
  if (row.noSession && row.trained) {
    throw new TrainingCheckinError(
      'session_conflict',
      'A no-session day records current pain once and trained=false. Rest days still complete the logging quest.',
      422,
    );
  }
  const proteinFloorGrams = readFloor(row.proteinFloorGrams);
  return {
    date: parseCheckinDate(row.date, now),
    noSession: row.noSession,
    trained: row.trained,
    pain: readPain(row.pain, row.noSession),
    hardSession: readHardSession(row.hardSession, row.trained),
    ...(proteinFloorGrams != null ? { proteinFloorGrams } : {}),
  };
}

export function floorAfterOverride(
  savedGrams: number | null | undefined,
  override: number | undefined,
): ResolvedProteinFloor {
  if (override != null) return resolveProteinFloorGrams(override);
  return resolveProteinFloorGrams(savedGrams);
}

function readFloor(raw: unknown): number | undefined {
  if (raw == null) return undefined;
  if (!isProteinFloor(raw)) {
    throw new TrainingCheckinError('invalid_checkin', 'proteinFloorGrams must be a number from 1 to 500', 400);
  }
  return roundGrams(raw);
}

function readPain(raw: unknown, noSession: boolean): PainReading {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TrainingCheckinError('invalid_checkin', 'pain must be an object', 400);
  }
  const row = raw as Record<string, unknown>;
  if (noSession) {
    const extra = Object.keys(row).filter(key => key !== 'current');
    if (extra.length > 0 || !('current' in row)) {
      throw new TrainingCheckinError('invalid_checkin', 'A no-session day records pain.current once', 400);
    }
    return { current: readScores(row.current, 'pain.current') };
  }
  const extra = Object.keys(row).filter(key => key !== 'before' && key !== 'after');
  if (extra.length > 0 || !('before' in row) || !('after' in row)) {
    throw new TrainingCheckinError('invalid_checkin', 'A session day records pain.before and pain.after', 400);
  }
  return {
    before: readScores(row.before, 'pain.before'),
    after: readScores(row.after, 'pain.after'),
  };
}

function readScores(raw: unknown, label: string): PainScores {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TrainingCheckinError('invalid_checkin', `${label} must include wrist, elbow, and foot`, 400);
  }
  const row = raw as Record<string, unknown>;
  const extra = Object.keys(row).filter(key => !(PAIN_SITES as readonly string[]).includes(key));
  if (extra.length > 0) {
    throw new TrainingCheckinError('invalid_checkin', `${label} only accepts wrist, elbow, and foot`, 400);
  }
  const scores = {} as PainScores;
  for (const site of PAIN_SITES) {
    const value = row[site];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10) {
      throw new TrainingCheckinError('invalid_checkin', `${label}.${site} must be an integer from 0 to 10`, 400);
    }
    scores[site] = value;
  }
  return scores;
}

function readHardSession(raw: unknown, trained: boolean): HardSession | null {
  if (raw == null) return null;
  if (!trained) {
    throw new TrainingCheckinError(
      'invalid_checkin',
      'Sets, reps, and load are only for a hard session on a day you trained',
      400,
    );
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TrainingCheckinError('invalid_checkin', 'hardSession must be an object', 400);
  }
  const row = raw as Record<string, unknown>;
  const allowed = new Set(['sets', 'reps', 'load', 'loadUnit']);
  const extra = Object.keys(row).filter(key => !allowed.has(key));
  if (extra.length > 0) {
    throw new TrainingCheckinError('invalid_checkin', `hardSession.${extra[0]} is not accepted`, 400);
  }
  const sets = readCount(row.sets, 'hardSession.sets');
  const reps = readCount(row.reps, 'hardSession.reps');
  if (typeof row.load !== 'number' || !Number.isFinite(row.load) || row.load <= 0 || row.load > 2000) {
    throw new TrainingCheckinError('invalid_checkin', 'hardSession.load must be a positive number up to 2000', 400);
  }
  const loadUnit = row.loadUnit == null ? 'lb' : row.loadUnit;
  if (loadUnit !== 'lb' && loadUnit !== 'kg') {
    throw new TrainingCheckinError('invalid_checkin', 'hardSession.loadUnit must be lb or kg', 400);
  }
  return { sets, reps, load: roundGrams(row.load), loadUnit };
}

function readCount(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 1000) {
    throw new TrainingCheckinError('invalid_checkin', `${label} must be an integer from 1 to 1000`, 400);
  }
  return raw;
}
