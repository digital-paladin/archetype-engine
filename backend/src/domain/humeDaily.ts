/**
 * Hume Band day: steps, sleep, vitals, and scores stored as reported.
 * Steps and sleep are display-only. Heart rate and HRV never pay XP.
 * Bounds are unit limits, not vendor healthy ranges.
 */

import { FieldEdit } from './bodyComposition';

export class HumeDailyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface HumeDailyReading {
  id: string;
  source: string;
  date: string;
  readAt: string;
  bandLastDate: string | null;
  idempotencyKey: string;
  steps: number | null;
  sleepMin: number | null;
  hrBpm: number | null;
  hrvMs: number | null;
  stress: number | null;
  bpCategory: string | null;
  bpSystolicMmhg: number | null;
  bpDiastolicMmhg: number | null;
  spo2Pct: number | null;
  healthScore: number | null;
  healthScoreMax: number | null;
  healthScoreLabel: string | null;
  healthScoreConfidencePct: number | null;
  bodyCompositionGrade: string | null;
  recovery: number | null;
  strain: number | null;
  metabolicCapacity: number | null;
  momentum: number | null;
  lifeAddedWeekDays: number | null;
  lifeAddedOverallDays: number | null;
  paceOfAging: number | null;
  biologicalAgeYears: number | null;
  chronologicalAgeYears: number | null;
  sourceNote: string | null;
  healthReportPeriod: string | null;
  nutritionLoggedInHume: boolean | null;
  notes: string | null;
  edits: FieldEdit[];
  createdAt: string;
}

export interface StoredHumeDaily extends HumeDailyReading {
  userId: string;
}

export type HumeDailyDraft = Omit<HumeDailyReading, 'id' | 'createdAt' | 'edits'>;

export interface HumeDailyCorrection {
  idempotencyKey: string;
  reason: string | null;
  patch: Partial<HumeDailyDraft>;
}

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

interface NumberBound {
  min: number;
  max: number;
  integer?: boolean;
}

interface NumberField {
  key: keyof HumeDailyDraft;
  bound: NumberBound;
  unit: string;
}

const SCORE: NumberBound = { min: 0, max: 10000 };
const LIFE: NumberBound = { min: -100000, max: 100000 };

const NUMBER_FIELDS: NumberField[] = [
  { key: 'steps', bound: { min: 0, max: 200000, integer: true }, unit: 'step count' },
  { key: 'sleepMin', bound: { min: 0, max: 1440 }, unit: 'minutes' },
  { key: 'hrBpm', bound: { min: 20, max: 220, integer: true }, unit: 'heart rate in bpm' },
  { key: 'hrvMs', bound: { min: 1, max: 500 }, unit: 'milliseconds' },
  { key: 'stress', bound: { min: 0, max: 1000 }, unit: 'stress index' },
  { key: 'bpSystolicMmhg', bound: { min: 40, max: 300, integer: true }, unit: 'mmHg' },
  { key: 'bpDiastolicMmhg', bound: { min: 20, max: 200, integer: true }, unit: 'mmHg' },
  { key: 'spo2Pct', bound: { min: 0, max: 100 }, unit: 'percent' },
  { key: 'healthScore', bound: { min: 0, max: 100000, integer: true }, unit: 'health score' },
  { key: 'healthScoreMax', bound: { min: 0, max: 100000, integer: true }, unit: 'health score' },
  { key: 'healthScoreConfidencePct', bound: { min: 0, max: 100 }, unit: 'percent' },
  { key: 'recovery', bound: SCORE, unit: 'score' },
  { key: 'strain', bound: SCORE, unit: 'score' },
  { key: 'metabolicCapacity', bound: SCORE, unit: 'score' },
  { key: 'momentum', bound: SCORE, unit: 'score' },
  { key: 'lifeAddedWeekDays', bound: LIFE, unit: 'days' },
  { key: 'lifeAddedOverallDays', bound: LIFE, unit: 'days' },
  { key: 'paceOfAging', bound: { min: 0, max: 100 }, unit: 'pace' },
  { key: 'biologicalAgeYears', bound: { min: 0, max: 200 }, unit: 'age in years' },
  { key: 'chronologicalAgeYears', bound: { min: 0, max: 200 }, unit: 'age in years' },
];

interface TextField {
  key: keyof HumeDailyDraft;
  max: number;
}

const TEXT_FIELDS: TextField[] = [
  { key: 'bpCategory', max: 40 },
  { key: 'healthScoreLabel', max: 80 },
  { key: 'bodyCompositionGrade', max: 16 },
  { key: 'sourceNote', max: 500 },
  { key: 'healthReportPeriod', max: 80 },
];

function fail(message: string): never {
  throw new HumeDailyError('invalid_hume_daily', message, 400);
}

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('JSON object body is required');
  return body as Record<string, unknown>;
}

function present(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function readIdempotencyKey(body: Record<string, unknown>): string {
  const raw = body.idempotencyKey;
  if (typeof raw !== 'string') fail('idempotencyKey is required (1–200 characters)');
  const key = raw.trim();
  if (!key || key.length > 200 || /[\r\n]/.test(key)) {
    fail('idempotencyKey is required (1–200 characters)');
  }
  return key;
}

function readSource(body: Record<string, unknown>, required: boolean): string {
  if (!present(body, 'source') || body.source == null || body.source === '') {
    if (!required) return 'hume';
    fail('source is required (1–40 characters)');
  }
  if (typeof body.source !== 'string') fail('source is required (1–40 characters)');
  const source = body.source.trim();
  if (!source || source.length > 40 || /[\r\n]/.test(source)) {
    fail('source is required (1–40 characters)');
  }
  return source;
}

export function readCivilDate(value: unknown, key: string): string {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) fail(`${key} is required (YYYY-MM-DD)`);
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    fail(`${key} is not a valid calendar date`);
  }
  return value;
}

function readOptionalDate(body: Record<string, unknown>, key: string): string | null {
  if (!present(body, key) || body[key] == null) return null;
  return readCivilDate(body[key], key);
}

function readTimestamp(body: Record<string, unknown>, key: string): string {
  if (typeof body[key] !== 'string' || !(body[key] as string).trim()) {
    fail(`${key} is required (ISO-8601 timestamp)`);
  }
  const ms = Date.parse(body[key] as string);
  if (!Number.isFinite(ms)) fail(`${key} is required (ISO-8601 timestamp)`);
  return new Date(ms).toISOString();
}

function readOptionalText(body: Record<string, unknown>, key: string, max: number, allowNewlines: boolean): string | null {
  if (!present(body, key) || body[key] == null) return null;
  if (typeof body[key] !== 'string') fail(`${key} must be a string or null`);
  const text = (body[key] as string).trim();
  if (!text) return null;
  if (text.length > max) fail(`${key} must be at most ${max} characters`);
  if (!allowNewlines && /[\r\n]/.test(text)) fail(`${key} must be a single line`);
  return text;
}

function readOptionalNumber(body: Record<string, unknown>, key: string, bound: NumberBound, unit: string): number | null {
  if (!present(body, key) || body[key] == null) return null;
  const n = body[key];
  const kind = bound.integer ? `an integer ${unit}` : `a ${unit}`;
  if (typeof n !== 'number' || !Number.isFinite(n) || (bound.integer && !Number.isInteger(n)) || n < bound.min || n > bound.max) {
    fail(`${key} must be ${kind} from ${bound.min} to ${bound.max}, or null`);
  }
  return n;
}

function readBool(body: Record<string, unknown>, key: string): boolean | null {
  if (!present(body, key) || body[key] == null) return null;
  if (typeof body[key] !== 'boolean') fail(`${key} must be a boolean or null`);
  return body[key] as boolean;
}

function readNumbers(record: Record<string, unknown>, onlyPresent: boolean): Partial<HumeDailyDraft> {
  const patch: Partial<HumeDailyDraft> = {};
  for (const field of NUMBER_FIELDS) {
    if (onlyPresent && !present(record, field.key)) continue;
    (patch as Record<string, unknown>)[field.key] = readOptionalNumber(record, field.key, field.bound, field.unit);
  }
  return patch;
}

function readTexts(record: Record<string, unknown>, onlyPresent: boolean): Partial<HumeDailyDraft> {
  const patch: Partial<HumeDailyDraft> = {};
  for (const field of TEXT_FIELDS) {
    if (onlyPresent && !present(record, field.key)) continue;
    (patch as Record<string, unknown>)[field.key] = readOptionalText(record, field.key, field.max, false);
  }
  return patch;
}

/** Accept a write body. Measurement fields are optional. `xp` is ignored and never applied. */
export function parseHumeDailyBody(body: unknown): HumeDailyDraft {
  const record = asRecord(body);
  const bandLastDate = readOptionalDate(record, 'bandLastDate');
  const date = present(record, 'date') && record.date != null
    ? readCivilDate(record.date, 'date')
    : bandLastDate;
  if (!date) fail('date is required (YYYY-MM-DD)');
  return {
    idempotencyKey: readIdempotencyKey(record),
    source: readSource(record, false),
    date,
    readAt: readTimestamp(record, 'readAt'),
    bandLastDate,
    notes: readOptionalText(record, 'notes', 2000, true),
    nutritionLoggedInHume: readBool(record, 'nutritionLoggedInHume'),
    ...readTexts(record, false),
    ...readNumbers(record, false),
  } as HumeDailyDraft;
}

export function parseHumeDailyCorrection(body: unknown): HumeDailyCorrection {
  const record = asRecord(body);
  const idempotencyKey = readIdempotencyKey(record);
  const reason = readOptionalText(record, 'reason', 500, false);
  const patch: Partial<HumeDailyDraft> = {
    ...readTexts(record, true),
    ...readNumbers(record, true),
  };
  if (present(record, 'notes')) patch.notes = readOptionalText(record, 'notes', 2000, true);
  if (present(record, 'source')) patch.source = readSource(record, true);
  if (present(record, 'date')) patch.date = readCivilDate(record.date, 'date');
  if (present(record, 'readAt')) patch.readAt = readTimestamp(record, 'readAt');
  if (present(record, 'bandLastDate')) patch.bandLastDate = readOptionalDate(record, 'bandLastDate');
  if (present(record, 'nutritionLoggedInHume')) patch.nutritionLoggedInHume = readBool(record, 'nutritionLoggedInHume');
  if (Object.keys(patch).length === 0) fail('at least one field to correct is required');
  return { idempotencyKey, reason, patch };
}

export function parseHumeDailyListQuery(rawLimit: unknown, rawDate: unknown): { limit: number; date: string | null } {
  let date: string | null = null;
  if (typeof rawDate === 'string' && rawDate.trim()) date = readCivilDate(rawDate.trim(), 'date');
  if (rawLimit == null || rawLimit === '') return { limit: DEFAULT_LIST_LIMIT, date };
  if (Array.isArray(rawLimit) || (typeof rawLimit !== 'string' && typeof rawLimit !== 'number')) {
    fail('limit must be an integer from 1 to 200');
  }
  const n = typeof rawLimit === 'number' ? rawLimit : Number(rawLimit);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_LIMIT) fail('limit must be an integer from 1 to 200');
  return { limit: n, date };
}

export function toPublicHumeDaily(row: StoredHumeDaily): HumeDailyReading {
  const { userId: _userId, ...reading } = row;
  return reading;
}

export { formatFieldValue } from './bodyComposition';
