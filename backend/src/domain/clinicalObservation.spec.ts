import { ClinicalObservationError } from './clinicalObservation';
import {
  isRealIsoDate,
  parseClinicalObservation,
  parseClinicalObservationQuery,
  peekIdempotencyKey,
  readObservationBatch,
} from './clinicalObservation';

function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    idempotencyKey: 'example-vital-001',
    source: 'texas_health_mychart',
    category: 'vital',
    metricCode: 'systolic_bp',
    displayName: 'Example Systolic',
    valueNumeric: 120,
    unit: 'mmHg',
    observedAt: '2026-01-15T10:00:00-06:00',
    observedDate: '2026-01-15',
    ...overrides,
  };
}

function rejected(body: unknown): ClinicalObservationError {
  try {
    parseClinicalObservation(body);
  } catch (err) {
    if (err instanceof ClinicalObservationError) return err;
    throw err;
  }
  throw new Error('expected a validation error');
}

describe('parseClinicalObservation', () => {
  it('stores a portal row as reported, including a value outside the reference numbers', () => {
    const draft = parseClinicalObservation(valid({
      sourceRecordId: 'portal-row-example-1',
      panel: 'Example Vitals',
      loincCode: '0000-0',
      valueNumeric: 7,
      valueText: null,
      unit: 'mg/dL',
      refLow: 10,
      refHigh: 50,
      refText: 'example range',
      abnormalFlag: 'L',
      readingGroupId: 'example-group-bp-1',
      encounterContext: 'example office visit',
      notes: 'synthetic fixture',
      xp: 99999,
      patientName: 'should-not-stick',
    }));

    expect(draft.valueNumeric).toBe(7);
    expect(draft.unit).toBe('mg/dL');
    expect(draft.refLow).toBe(10);
    expect(draft.refHigh).toBe(50);
    expect(draft.abnormalFlag).toBe('L');
    expect(draft.observedAt).toBe('2026-01-15T16:00:00.000Z');
    expect(draft.observedDate).toBe('2026-01-15');
    expect(draft).not.toHaveProperty('xp');
    expect(draft).not.toHaveProperty('patientName');
  });

  it('keeps the portal civil date when it differs from the UTC day of observedAt', () => {
    const draft = parseClinicalObservation(valid({
      observedAt: '2026-01-15T22:00:00-06:00',
      observedDate: '2026-01-15',
    }));
    expect(draft.observedAt).toBe('2026-01-16T04:00:00.000Z');
    expect(draft.observedDate).toBe('2026-01-15');
  });

  it('accepts a text result, a zero, and an offset of Z', () => {
    const textOnly = parseClinicalObservation(valid({
      category: 'lab',
      metricCode: 'example_qualitative',
      displayName: 'Example Qualitative',
      valueNumeric: null,
      valueText: 'not detected',
      unit: null,
    }));
    expect(textOnly.valueNumeric).toBeNull();
    expect(textOnly.valueText).toBe('not detected');

    const zero = parseClinicalObservation(valid({ valueNumeric: 0, valueText: null }));
    expect(zero.valueNumeric).toBe(0);

    const zoned = parseClinicalObservation(valid({ observedAt: '2026-03-01T15:30:00.000Z' }));
    expect(zoned.observedAt).toBe('2026-03-01T15:30:00.000Z');
  });

  it('rejects a row with no value, a bad code, or a timestamp without an offset', () => {
    expect(rejected(valid({ valueNumeric: null, valueText: null })).message).toMatch(/valueNumeric or valueText/);
    expect(rejected(valid({ valueNumeric: '120' })).message).toMatch(/valueNumeric/);
    expect(rejected(valid({ valueNumeric: Number.POSITIVE_INFINITY })).message).toMatch(/finite/);
    expect(rejected(valid({ metricCode: 'Systolic BP' })).message).toMatch(/snake_case/);
    expect(rejected(valid({ metricCode: 'a'.repeat(61) })).message).toMatch(/snake_case/);
    expect(rejected(valid({ category: 'score' })).message).toMatch(/vital/);
    expect(rejected(valid({ observedAt: '2026-01-15T10:00:00' })).message).toMatch(/timezone offset/);
    expect(rejected(valid({ observedAt: '2026-02-31T10:00:00Z' })).message).toMatch(/calendar/);
    expect(rejected(valid({ observedDate: '2026-02-31' })).message).toMatch(/YYYY-MM-DD/);
    expect(rejected(valid({ idempotencyKey: 'line\nbreak' })).message).toMatch(/idempotencyKey/);
    expect(rejected(valid({ idempotencyKey: 'x'.repeat(201) })).message).toMatch(/idempotencyKey/);
    expect(rejected(valid({ source: 's'.repeat(41) })).message).toMatch(/source/);
    expect(rejected(valid({ notes: 'n'.repeat(2001) })).message).toMatch(/notes/);
    expect(rejected(valid({ abnormalFlag: 'F'.repeat(41) })).message).toMatch(/abnormalFlag/);
    expect(rejected(valid({ displayName: '' })).message).toMatch(/displayName/);
    expect(rejected(null).message).toMatch(/JSON object/);
  });

  it('accepts a 2000-character note and a negative number', () => {
    const draft = parseClinicalObservation(valid({
      notes: 'n'.repeat(2000),
      valueNumeric: -1,
      refLow: 5,
      refHigh: 1,
    }));
    expect(draft.notes).toHaveLength(2000);
    expect(draft.valueNumeric).toBe(-1);
    expect(draft.refLow).toBe(5);
    expect(draft.refHigh).toBe(1);
  });
});

describe('readObservationBatch', () => {
  it('returns the rows and ignores an xp field on the envelope', () => {
    const rows = readObservationBatch({ observations: [valid(), valid()], xp: 40 });
    expect(rows).toHaveLength(2);
  });

  it('rejects a missing array and a batch over 500 before any row is read', () => {
    expect(() => readObservationBatch({})).toThrow(ClinicalObservationError);
    expect(() => readObservationBatch({ observations: 'nope' })).toThrow(/at most 500/);
    const tooMany = Array.from({ length: 501 }, () => valid());
    expect(() => readObservationBatch({ observations: tooMany })).toThrow(/at most 500/);
    expect(readObservationBatch({ observations: [] })).toEqual([]);
    expect(readObservationBatch({ observations: Array.from({ length: 500 }, () => ({})) })).toHaveLength(500);
  });
});

describe('parseClinicalObservationQuery', () => {
  it('defaults the limit and accepts inclusive date filters', () => {
    expect(parseClinicalObservationQuery({})).toEqual({
      metricCode: null,
      category: null,
      from: null,
      to: null,
      limit: 50,
    });
    expect(parseClinicalObservationQuery({
      metricCode: 'example_marker',
      category: 'lab',
      from: '2026-01-01',
      to: '2026-01-31',
      limit: '10',
    })).toEqual({
      metricCode: 'example_marker',
      category: 'lab',
      from: '2026-01-01',
      to: '2026-01-31',
      limit: 10,
    });
  });

  it('rejects an impossible date, a reversed window, and a bad code', () => {
    expect(() => parseClinicalObservationQuery({ from: '2026-02-31' })).toThrow(/from/);
    expect(() => parseClinicalObservationQuery({ from: '2026-02-02', to: '2026-02-01' })).toThrow(/on or before/);
    expect(() => parseClinicalObservationQuery({ category: 'score' })).toThrow(/category/);
    expect(() => parseClinicalObservationQuery({ metricCode: 'Not_Snake' })).toThrow(/snake_case/);
    expect(() => parseClinicalObservationQuery({ limit: '0' })).toThrow(/limit/);
    expect(() => parseClinicalObservationQuery({ limit: ['1', '2'] })).toThrow(/limit/);
    expect(() => parseClinicalObservationQuery({ metricCode: ['a', 'b'] })).toThrow(/single value/);
  });
});

describe('peekIdempotencyKey', () => {
  it('returns a trimmed key and ignores a row that cannot match', () => {
    expect(peekIdempotencyKey(valid({ idempotencyKey: '  example-vital-001  ' }))).toBe('example-vital-001');
    expect(peekIdempotencyKey(valid({ idempotencyKey: 'bad\nkey' }))).toBeNull();
    expect(peekIdempotencyKey(null)).toBeNull();
    expect(peekIdempotencyKey([])).toBeNull();
  });
});

describe('isRealIsoDate', () => {
  it('accepts a real day and rejects a rolled-over one', () => {
    expect(isRealIsoDate('2026-01-15')).toBe(true);
    expect(isRealIsoDate('2026-02-31')).toBe(false);
    expect(isRealIsoDate('2026-1-15')).toBe(false);
  });
});
