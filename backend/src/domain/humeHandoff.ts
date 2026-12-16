/**
 * Map one nightly Hume YAML object onto the two System API bodies.
 * This does not post anything and does not award XP.
 *
 * The YAML keys are the handoff contract. Endpoint fields are the API contract.
 * A missing `body` object means there is no scan to post. Band and scores
 * still produce a daily body when `readAt` and a civil date are present.
 */

export interface HumeHandoffPosts {
  humeHandoffVersion: string | null;
  daily: Record<string, unknown> | null;
  body: Record<string, unknown> | null;
}

const BAND_FIELDS = [
  'steps',
  'sleepMin',
  'hrBpm',
  'hrvMs',
  'stress',
  'bpCategory',
  'bpSystolicMmhg',
  'bpDiastolicMmhg',
  'spo2Pct',
] as const;

const SCORE_FIELDS = [
  'healthScore',
  'healthScoreMax',
  'healthScoreLabel',
  'healthScoreConfidencePct',
  'bodyCompositionGrade',
  'recovery',
  'strain',
  'metabolicCapacity',
  'momentum',
  'lifeAddedWeekDays',
  'lifeAddedOverallDays',
  'paceOfAging',
  'biologicalAgeYears',
  'chronologicalAgeYears',
] as const;

const BODY_FIELDS = [
  'weightLb',
  'bodyFatPct',
  'bodyWaterPct',
  'skeletalMuscleMassLb',
  'leanMassLb',
  'leanMassPct',
  'fatMassLb',
  'bmi',
  'visceralFatIndex',
  'subcutaneousFatLb',
  'subcutaneousFatPct',
  'agRatioPct',
  'androidFatLb',
  'gynoidFatLb',
  'bmrKcal',
  'healthScore',
  'healthScoreLabel',
  'healthScoreConfidencePct',
  'biologicalAgeYears',
  'metabolicAgeYears',
  'bodyCompositionGrade',
  'activityGrade',
  'sleepGrade',
  'fasted',
  'bodyFatLabel',
  'bodyWaterLabel',
  'skeletalMuscleMassLabel',
  'weightLabel',
  'biologicalAgeLabel',
  'metabolicAgeLabel',
  'leanMassLabel',
  'fatMassLabel',
  'bmiLabel',
  'visceralFatLabel',
  'subcutaneousFatLabel',
  'agRatioLabel',
  'androidFatLabel',
  'gynoidFatLabel',
  'bmrLabel',
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function copyFields(target: Record<string, unknown>, source: Record<string, unknown> | null, keys: readonly string[]): void {
  if (!source) return;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] != null) {
      target[key] = source[key];
    }
  }
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * `dailyKey` and `bodyKey` are the idempotency keys the caller will post.
 * Suggested shape: `hume-daily:YYYY-MM-DD` and `hume-body:<bodyUpdated>`.
 */
export function mapHumeHandoff(
  input: unknown,
  keys: { dailyKey: string; bodyKey: string },
): HumeHandoffPosts {
  const record = asRecord(input) ?? {};
  const band = asRecord(record.band);
  const scores = asRecord(record.scores);
  const body = asRecord(record.body);
  const version = record.humeHandoffVersion == null ? null : String(record.humeHandoffVersion);
  const period = text(record.healthReportPeriod);
  const noteParts = [
    version ? `humeHandoffVersion ${version}` : null,
    period ? `healthReportPeriod ${period}` : null,
  ].filter((part): part is string => !!part);
  const sourceNote = noteParts.join('; ') || null;

  const bandLastDate = text(record.bandLastDate);
  const readAt = text(record.readAt);
  let daily: Record<string, unknown> | null = null;
  if (readAt && bandLastDate) {
    daily = {
      idempotencyKey: keys.dailyKey,
      source: 'hume',
      readAt,
      date: bandLastDate,
      bandLastDate,
      sourceNote,
      healthReportPeriod: period,
      nutritionLoggedInHume: typeof record.nutritionLoggedInHume === 'boolean' ? record.nutritionLoggedInHume : null,
      notes: text(record.notes),
    };
    copyFields(daily, band, BAND_FIELDS);
    copyFields(daily, scores, SCORE_FIELDS);
  }

  let scan: Record<string, unknown> | null = null;
  const measuredAt = text(record.bodyUpdated);
  if (body && measuredAt) {
    scan = {
      idempotencyKey: keys.bodyKey,
      source: 'hume',
      measuredAt,
      notes: text(record.notes),
    };
    copyFields(scan, body, BODY_FIELDS);
  }

  return { humeHandoffVersion: version, daily, body: scan };
}
