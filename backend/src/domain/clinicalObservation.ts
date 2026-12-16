/**
 * Clinical vitals and lab results imported from a patient portal.
 * Values, units, reference numbers, and abnormal flags are stored as reported.
 * Nothing here encodes a healthy range, converts a unit, or awards XP.
 * Length checks match supabase/migrations/022_clinical_observations.sql.
 */

export class ClinicalObservationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type ClinicalCategory = 'vital' | 'lab';

export interface ClinicalObservation {
  id: string;
  idempotencyKey: string;
  source: string;
  sourceRecordId: string | null;
  category: ClinicalCategory;
  panel: string | null;
  metricCode: string;
  displayName: string;
  loincCode: string | null;
  valueNumeric: number | null;
  valueText: string | null;
  unit: string | null;
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  abnormalFlag: string | null;
  observedAt: string;
  observedDate: string;
  readingGroupId: string | null;
  encounterContext: string | null;
  notes: string | null;
  createdAt: string;
}

export interface StoredClinicalObservation extends ClinicalObservation {
  userId: string;
}

export type ClinicalObservationDraft = Omit<ClinicalObservation, 'id' | 'createdAt'>;

export interface ClinicalObservationListQuery {
  metricCode: string | null;
  category: ClinicalCategory | null;
  from: string | null;
  to: string | null;
  limit: number;
}

export const MAX_OBSERVATION_BATCH = 500;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

const METRIC_CODE = /^[a-z0-9_]{1,60}$/;
const OBSERVED_AT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?([zZ]|[+-](\d{2}):(\d{2}))$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function fail(message: string): never {
  throw new ClinicalObservationError('invalid_clinical_observation', message, 400);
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

function idempotencyKeyFrom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key || key.length > 200 || /[\r\n]/.test(key)) return null;
  return key;
}

function readIdempotencyKey(body: Record<string, unknown>): string {
  const key = idempotencyKeyFrom(body.idempotencyKey);
  if (!key) fail('idempotencyKey is required (1–200 characters)');
  return key;
}

/** Usable key on a row, or null when the row cannot match an existing write. */
export function peekIdempotencyKey(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return idempotencyKeyFrom((body as Record<string, unknown>).idempotencyKey);
}

function readSource(body: Record<string, unknown>): string {
  if (typeof body.source !== 'string') fail('source is required (1–40 characters)');
  const source = body.source.trim();
  if (!source || source.length > 40 || /[\r\n]/.test(source)) {
    fail('source is required (1–40 characters)');
  }
  return source;
}

function readOptionalLine(
  body: Record<string, unknown>,
  key: string,
  max: number,
): string | null {
  if (!present(body, key) || body[key] == null) return null;
  if (typeof body[key] !== 'string') fail(`${key} must be a string or null`);
  const text = (body[key] as string).trim();
  if (!text) return null;
  if (text.length > max || /[\r\n]/.test(text)) {
    fail(`${key} must be a single line of at most ${max} characters`);
  }
  return text;
}

function readOptionalText(
  body: Record<string, unknown>,
  key: string,
  max: number,
): string | null {
  if (!present(body, key) || body[key] == null) return null;
  if (typeof body[key] !== 'string') fail(`${key} must be a string or null`);
  const text = (body[key] as string).trim();
  if (!text) return null;
  if (text.length > max) fail(`${key} must be at most ${max} characters`);
  return text;
}

function readOptionalNumber(body: Record<string, unknown>, key: string): number | null {
  if (!present(body, key) || body[key] == null) return null;
  const n = body[key];
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    fail(`${key} must be a finite number or null`);
  }
  return n;
}

function readMetricCode(body: Record<string, unknown>): string {
  if (typeof body.metricCode !== 'string') {
    fail('metricCode is required (snake_case, 1–60 characters)');
  }
  const code = body.metricCode.trim();
  if (!METRIC_CODE.test(code)) {
    fail('metricCode is required (snake_case, 1–60 characters)');
  }
  return code;
}

function readDisplayName(body: Record<string, unknown>): string {
  if (typeof body.displayName !== 'string') fail('displayName is required (1–200 characters)');
  const name = body.displayName.trim();
  if (!name || name.length > 200 || /[\r\n]/.test(name)) {
    fail('displayName is required (1–200 characters)');
  }
  return name;
}

function readCategory(body: Record<string, unknown>): ClinicalCategory {
  if (body.category !== 'vital' && body.category !== 'lab') {
    fail("category must be 'vital' or 'lab'");
  }
  return body.category;
}

/** A real YYYY-MM-DD. `2026-02-31` matches the shape and is rejected. */
export function isRealIsoDate(dateStr: string): boolean {
  const match = ISO_DATE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/**
 * ISO-8601 instant with a timezone offset (`Z` or `±HH:MM`).
 * Stored as UTC. The portal's civil date stays on `observedDate`.
 */
function readObservedAt(body: Record<string, unknown>): string {
  if (typeof body.observedAt !== 'string' || !body.observedAt.trim()) {
    fail('observedAt is required (ISO-8601 timestamp with a timezone offset)');
  }
  const text = body.observedAt.trim();
  const match = OBSERVED_AT.exec(text);
  if (!match) fail('observedAt is required (ISO-8601 timestamp with a timezone offset)');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] != null ? Number(match[6]) : 0;
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    fail('observedAt is not a valid calendar timestamp');
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    fail('observedAt is not a valid calendar timestamp');
  }
  if (match[8] !== 'Z' && match[8] !== 'z') {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) {
      fail('observedAt is required (ISO-8601 timestamp with a timezone offset)');
    }
  }
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) fail('observedAt is not a valid calendar timestamp');
  return new Date(ms).toISOString();
}

function readObservedDate(body: Record<string, unknown>): string {
  if (typeof body.observedDate !== 'string' || !isRealIsoDate(body.observedDate.trim())) {
    fail('observedDate is required (YYYY-MM-DD)');
  }
  return body.observedDate.trim();
}

/** One observation object. `xp` and any other unknown key are ignored. */
export function parseClinicalObservation(body: unknown): ClinicalObservationDraft {
  const record = asRecord(body);
  const valueNumeric = readOptionalNumber(record, 'valueNumeric');
  const valueText = readOptionalText(record, 'valueText', 1000);
  if (valueNumeric == null && valueText == null) {
    fail('valueNumeric or valueText is required');
  }
  return {
    idempotencyKey: readIdempotencyKey(record),
    source: readSource(record),
    sourceRecordId: readOptionalLine(record, 'sourceRecordId', 200),
    category: readCategory(record),
    panel: readOptionalLine(record, 'panel', 120),
    metricCode: readMetricCode(record),
    displayName: readDisplayName(record),
    loincCode: readOptionalLine(record, 'loincCode', 32),
    valueNumeric,
    valueText,
    unit: readOptionalLine(record, 'unit', 40),
    refLow: readOptionalNumber(record, 'refLow'),
    refHigh: readOptionalNumber(record, 'refHigh'),
    refText: readOptionalLine(record, 'refText', 400),
    abnormalFlag: readOptionalLine(record, 'abnormalFlag', 40),
    observedAt: readObservedAt(record),
    observedDate: readObservedDate(record),
    readingGroupId: readOptionalLine(record, 'readingGroupId', 200),
    encounterContext: readOptionalLine(record, 'encounterContext', 200),
    notes: readOptionalText(record, 'notes', 2000),
  };
}

/**
 * Batch envelope. Row contents are validated later so one bad row does not
 * reject the request. More than 500 rows rejects the whole request.
 */
export function readObservationBatch(body: unknown): unknown[] {
  const record = asRecord(body);
  if (!Array.isArray(record.observations)) {
    fail(`observations must be an array of at most ${MAX_OBSERVATION_BATCH} rows`);
  }
  if (record.observations.length > MAX_OBSERVATION_BATCH) {
    fail(`observations must be an array of at most ${MAX_OBSERVATION_BATCH} rows`);
  }
  return record.observations;
}

function queryRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('query parameters are invalid');
  }
  return raw as Record<string, unknown>;
}

function oneString(query: Record<string, unknown>, key: string): string | null {
  if (!present(query, key) || query[key] == null || query[key] === '') return null;
  const value = query[key];
  if (Array.isArray(value) || typeof value !== 'string') fail(`${key} must be a single value`);
  const text = value.trim();
  return text ? text : null;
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

/** GET filters. Dates are inclusive civil days on `observedDate`. */
export function parseClinicalObservationQuery(raw: unknown): ClinicalObservationListQuery {
  const query = queryRecord(raw);
  const metricCode = oneString(query, 'metricCode');
  if (metricCode && !METRIC_CODE.test(metricCode)) {
    fail('metricCode must be snake_case (1–60 characters)');
  }
  const categoryRaw = oneString(query, 'category');
  if (categoryRaw && categoryRaw !== 'vital' && categoryRaw !== 'lab') {
    fail("category must be 'vital' or 'lab'");
  }
  const from = oneString(query, 'from');
  const to = oneString(query, 'to');
  if (from && !isRealIsoDate(from)) fail('from must be YYYY-MM-DD');
  if (to && !isRealIsoDate(to)) fail('to must be YYYY-MM-DD');
  if (from && to && from > to) fail('from must be on or before to');
  const limitRaw = present(query, 'limit') ? query.limit : undefined;
  if (Array.isArray(limitRaw)) fail('limit must be an integer from 1 to 200');
  return {
    metricCode,
    category: categoryRaw as ClinicalCategory | null,
    from,
    to,
    limit: parseListLimit(limitRaw),
  };
}

export function toPublicObservation(row: StoredClinicalObservation): ClinicalObservation {
  const { userId: _userId, ...observation } = row;
  return observation;
}
