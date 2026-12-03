/**
 * Smart-scale body composition. Values are stored as reported.
 * Bounds below are unit limits (a percent, a positive pound-mass), not vendor
 * healthy ranges — those bands are inconsistent and are not computed here.
 * Logging a reading does not itself award XP. POST /api/system/body-composition
 * asks the wearable awarder for the weekly Hume scan after the row is stored.
 */

export class BodyCompositionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface FieldEdit {
  idempotencyKey: string;
  reason: string | null;
  changes: string[];
  previous: Record<string, unknown>;
  at: string;
  source: 'user' | 'service';
}

export interface BodyCompositionReading {
  id: string;
  source: string;
  measuredAt: string;
  fasted: boolean | null;
  context: string | null;
  notes: string | null;
  idempotencyKey: string;
  healthScore: number | null;
  healthScoreLabel: string | null;
  healthScoreConfidencePct: number | null;
  biologicalAgeYears: number | null;
  metabolicAgeYears: number | null;
  bodyFatPct: number | null;
  bodyWaterPct: number | null;
  skeletalMuscleMassLb: number | null;
  weightLb: number | null;
  leanMassLb: number | null;
  leanMassPct: number | null;
  fatMassLb: number | null;
  bmi: number | null;
  visceralFatIndex: number | null;
  subcutaneousFatLb: number | null;
  subcutaneousFatPct: number | null;
  agRatioPct: number | null;
  androidFatLb: number | null;
  gynoidFatLb: number | null;
  bmrKcal: number | null;
  bodyCompositionGrade: string | null;
  activityGrade: string | null;
  sleepGrade: string | null;
  bodyFatLabel: string | null;
  bodyWaterLabel: string | null;
  skeletalMuscleMassLabel: string | null;
  weightLabel: string | null;
  biologicalAgeLabel: string | null;
  metabolicAgeLabel: string | null;
  leanMassLabel: string | null;
  fatMassLabel: string | null;
  bmiLabel: string | null;
  visceralFatLabel: string | null;
  subcutaneousFatLabel: string | null;
  agRatioLabel: string | null;
  androidFatLabel: string | null;
  gynoidFatLabel: string | null;
  bmrLabel: string | null;
  edits: FieldEdit[];
  createdAt: string;
}

export interface StoredBodyComposition extends BodyCompositionReading {
  userId: string;
}

export type BodyCompositionDraft = Omit<BodyCompositionReading, 'id' | 'createdAt' | 'edits'>;

export interface BodyCompositionCorrection {
  idempotencyKey: string;
  reason: string | null;
  patch: Partial<BodyCompositionDraft>;
}

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

interface NumberBound {
  min: number;
  max: number;
  /** When true, `min` is exclusive (pound-mass must be greater than 0). */
  exclusiveMin?: boolean;
  integer?: boolean;
}

const MASS: NumberBound = { min: 0, max: 2000, exclusiveMin: true };
const PCT: NumberBound = { min: 0, max: 100 };
const AGE: NumberBound = { min: 0, max: 200 };

interface NumberField {
  key: keyof BodyCompositionDraft;
  bound: NumberBound;
  unit: string;
}

const NUMBER_FIELDS: NumberField[] = [
  { key: 'healthScore', bound: { min: 0, max: 100000, integer: true }, unit: 'health score' },
  { key: 'healthScoreConfidencePct', bound: PCT, unit: 'percent' },
  { key: 'biologicalAgeYears', bound: AGE, unit: 'age in years' },
  { key: 'metabolicAgeYears', bound: AGE, unit: 'age in years' },
  { key: 'bodyFatPct', bound: PCT, unit: 'percent' },
  { key: 'bodyWaterPct', bound: PCT, unit: 'percent' },
  { key: 'skeletalMuscleMassLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'weightLb', bound: MASS, unit: 'weight in pounds' },
  { key: 'leanMassLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'leanMassPct', bound: PCT, unit: 'percent' },
  { key: 'fatMassLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'bmi', bound: { min: 0, max: 200, exclusiveMin: true }, unit: 'BMI' },
  { key: 'visceralFatIndex', bound: { min: 0, max: 1000 }, unit: 'index' },
  { key: 'subcutaneousFatLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'subcutaneousFatPct', bound: PCT, unit: 'percent' },
  { key: 'agRatioPct', bound: { min: 0, max: 1000 }, unit: 'ratio or percent' },
  { key: 'androidFatLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'gynoidFatLb', bound: MASS, unit: 'mass in pounds' },
  { key: 'bmrKcal', bound: { min: 0, max: 20000, exclusiveMin: true }, unit: 'kcal' },
];

interface TextField {
  key: keyof BodyCompositionDraft;
  max: number;
}

const TEXT_FIELDS: TextField[] = [
  { key: 'context', max: 200 },
  { key: 'healthScoreLabel', max: 80 },
  { key: 'bodyCompositionGrade', max: 16 },
  { key: 'activityGrade', max: 16 },
  { key: 'sleepGrade', max: 16 },
  { key: 'bodyFatLabel', max: 80 },
  { key: 'bodyWaterLabel', max: 80 },
  { key: 'skeletalMuscleMassLabel', max: 80 },
  { key: 'weightLabel', max: 80 },
  { key: 'biologicalAgeLabel', max: 80 },
  { key: 'metabolicAgeLabel', max: 80 },
  { key: 'leanMassLabel', max: 80 },
  { key: 'fatMassLabel', max: 80 },
  { key: 'bmiLabel', max: 80 },
  { key: 'visceralFatLabel', max: 80 },
  { key: 'subcutaneousFatLabel', max: 80 },
  { key: 'agRatioLabel', max: 80 },
  { key: 'androidFatLabel', max: 80 },
  { key: 'gynoidFatLabel', max: 80 },
  { key: 'bmrLabel', max: 80 },
];

const IGNORED_KEYS = new Set(['xp', 'xpReward', 'xpApplied', 'edits', 'id', 'userId', 'createdAt']);

function fail(message: string): never {
  throw new BodyCompositionError('invalid_body_composition', message, 400);
}

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail('JSON object body is required');
  }
  return body as Record<string, unknown>;
}

function present(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

export function readIdempotencyKey(body: Record<string, unknown>): string {
  const raw = body.idempotencyKey;
  if (typeof raw !== 'string') fail('idempotencyKey is required (1–200 characters)');
  const key = raw.trim();
  if (!key || key.length > 200 || /[\r\n]/.test(key)) {
    fail('idempotencyKey is required (1–200 characters)');
  }
  return key;
}

function readSource(body: Record<string, unknown>): string {
  if (typeof body.source !== 'string') fail('source is required (1–40 characters)');
  const source = body.source.trim();
  if (!source || source.length > 40 || /[\r\n]/.test(source)) {
    fail('source is required (1–40 characters)');
  }
  return source;
}

function readMeasuredAt(body: Record<string, unknown>): string {
  if (typeof body.measuredAt !== 'string' || !body.measuredAt.trim()) {
    fail('measuredAt is required (ISO-8601 timestamp)');
  }
  const ms = Date.parse(body.measuredAt);
  if (!Number.isFinite(ms)) fail('measuredAt is required (ISO-8601 timestamp)');
  return new Date(ms).toISOString();
}

function readFasted(body: Record<string, unknown>): boolean | null {
  if (!present(body, 'fasted') || body.fasted == null) return null;
  if (typeof body.fasted !== 'boolean') fail('fasted must be a boolean or null');
  return body.fasted;
}

function readOptionalText(
  body: Record<string, unknown>,
  key: string,
  max: number,
  allowNewlines: boolean,
): string | null {
  if (!present(body, key) || body[key] == null) return null;
  if (typeof body[key] !== 'string') fail(`${key} must be a string or null`);
  const text = (body[key] as string).trim();
  if (!text) return null;
  if (text.length > max) fail(`${key} must be at most ${max} characters`);
  if (!allowNewlines && /[\r\n]/.test(text)) fail(`${key} must be a single line`);
  return text;
}

function readOptionalNumber(
  body: Record<string, unknown>,
  key: string,
  bound: NumberBound,
  unit: string,
): number | null {
  if (!present(body, key) || body[key] == null) return null;
  const n = body[key];
  const span = bound.exclusiveMin
    ? `greater than ${bound.min} and at most ${bound.max}`
    : `from ${bound.min} to ${bound.max}`;
  const kind = bound.integer ? `an integer ${unit}` : `a ${unit}`;
  if (typeof n !== 'number' || !Number.isFinite(n) || (bound.integer && !Number.isInteger(n))) {
    fail(`${key} must be ${kind} ${span}, or null`);
  }
  if ((bound.exclusiveMin ? n <= bound.min : n < bound.min) || n > bound.max) {
    fail(`${key} must be ${kind} ${span}, or null`);
  }
  return n;
}

function readNumbers(record: Record<string, unknown>, onlyPresent: boolean): Partial<BodyCompositionDraft> {
  const patch: Partial<BodyCompositionDraft> = {};
  for (const field of NUMBER_FIELDS) {
    if (onlyPresent && !present(record, field.key)) continue;
    (patch as Record<string, unknown>)[field.key] = readOptionalNumber(record, field.key, field.bound, field.unit);
  }
  return patch;
}

function readTexts(record: Record<string, unknown>, onlyPresent: boolean): Partial<BodyCompositionDraft> {
  const patch: Partial<BodyCompositionDraft> = {};
  for (const field of TEXT_FIELDS) {
    if (onlyPresent && !present(record, field.key)) continue;
    (patch as Record<string, unknown>)[field.key] = readOptionalText(record, field.key, field.max, false);
  }
  return patch;
}

/** Accept a write body. Measurement fields are optional. `xp` is ignored. */
export function parseBodyCompositionBody(body: unknown): BodyCompositionDraft {
  const record = asRecord(body);
  return {
    idempotencyKey: readIdempotencyKey(record),
    source: readSource(record),
    measuredAt: readMeasuredAt(record),
    fasted: readFasted(record),
    notes: readOptionalText(record, 'notes', 2000, true),
    ...readTexts(record, false),
    ...readNumbers(record, false),
  } as BodyCompositionDraft;
}

/**
 * Field-level correction. `idempotencyKey` identifies the correction, not the
 * row. Only keys present on the body are applied. `xp` is ignored.
 */
export function parseBodyCompositionCorrection(body: unknown): BodyCompositionCorrection {
  const record = asRecord(body);
  const idempotencyKey = readIdempotencyKey(record);
  const reason = readOptionalText(record, 'reason', 500, false);
  const patch: Partial<BodyCompositionDraft> = {
    ...readTexts(record, true),
    ...readNumbers(record, true),
  };
  if (present(record, 'notes')) patch.notes = readOptionalText(record, 'notes', 2000, true);
  if (present(record, 'source')) patch.source = readSource(record);
  if (present(record, 'measuredAt')) patch.measuredAt = readMeasuredAt(record);
  if (present(record, 'fasted')) patch.fasted = readFasted(record);
  if (present(record, 'idempotencyKey') && Object.keys(record).every(key => key === 'idempotencyKey' || key === 'reason' || IGNORED_KEYS.has(key))) {
    fail('at least one field to correct is required');
  }
  if (Object.keys(patch).length === 0) fail('at least one field to correct is required');
  return { idempotencyKey, reason, patch };
}

export function parseListLimit(raw: unknown): number {
  if (raw == null || raw === '') return DEFAULT_LIST_LIMIT;
  if (Array.isArray(raw) || (typeof raw !== 'string' && typeof raw !== 'number')) {
    fail('limit must be an integer from 1 to 200');
  }
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_LIMIT) {
    fail('limit must be an integer from 1 to 200');
  }
  return n;
}

export function toPublicReading(row: StoredBodyComposition): BodyCompositionReading {
  const { userId: _userId, ...reading } = row;
  return reading;
}

export function formatFieldValue(value: unknown): string {
  if (value == null) return 'null';
  return String(value);
}
