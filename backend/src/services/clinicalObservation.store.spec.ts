import { StoredClinicalObservation } from '../domain/clinicalObservation';
import {
  MemoryClinicalObservationStore,
  SupabaseClinicalObservationStore,
  observationToRow,
  rowToObservation,
} from './clinicalObservation.store';

const mockState: {
  result: { data: unknown; error: { code?: string; message: string } | null };
  sessions: { table: string; calls: { method: string; args: unknown[] }[] }[];
} = {
  result: { data: null, error: null },
  sessions: [],
};

function mockQueryBuilder(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const calls: { method: string; args: unknown[] }[] = [];
  const api: Record<string, unknown> = {};
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args });
    return api;
  };
  for (const method of ['select', 'insert', 'eq', 'gte', 'lte', 'order', 'limit']) {
    api[method] = record(method);
  }
  api.maybeSingle = () => {
    calls.push({ method: 'maybeSingle', args: [] });
    return Promise.resolve(result);
  };
  api.single = () => {
    calls.push({ method: 'single', args: [] });
    return Promise.resolve(result);
  };
  api.then = (resolve: (value: unknown) => unknown, reject?: (err: unknown) => unknown) => {
    calls.push({ method: 'then', args: [] });
    return Promise.resolve(result).then(resolve, reject);
  };
  return { api, calls };
}

jest.mock('../lib/supabase', () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const built = mockQueryBuilder(mockState.result);
      mockState.sessions.push({ table, calls: built.calls });
      return built.api;
    },
  }),
}));

function stored(): StoredClinicalObservation {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'player-1',
    idempotencyKey: 'example-vital-001',
    source: 'texas_health_mychart',
    sourceRecordId: 'portal-row-example-1',
    category: 'vital',
    panel: 'Example Vitals',
    metricCode: 'systolic_bp',
    displayName: 'Example Systolic',
    loincCode: '0000-0',
    valueNumeric: 120,
    valueText: null,
    unit: 'mmHg',
    refLow: 90,
    refHigh: 120,
    refText: null,
    abnormalFlag: 'N',
    observedAt: '2026-01-15T16:00:00.000Z',
    observedDate: '2026-01-15',
    readingGroupId: 'example-group-bp-1',
    encounterContext: 'example office visit',
    notes: 'synthetic fixture',
    createdAt: '2026-01-15T16:01:00.000Z',
  };
}

describe('clinical observation row mapping', () => {
  it('uses the clinical_observations column names and reads numeric strings back', () => {
    expect(Object.keys(observationToRow(stored())).sort()).toEqual([
      'abnormal_flag',
      'category',
      'created_at',
      'display_name',
      'encounter_context',
      'id',
      'idempotency_key',
      'loinc_code',
      'metric_code',
      'notes',
      'observed_at',
      'observed_date',
      'panel',
      'reading_group_id',
      'ref_high',
      'ref_low',
      'ref_text',
      'source',
      'source_record_id',
      'unit',
      'user_id',
      'value_numeric',
      'value_text',
    ]);

    const roundTrip = rowToObservation({
      ...observationToRow(stored()),
      value_numeric: '120.5',
      ref_low: '90',
      ref_high: '120',
      observed_date: '2026-01-15',
    });
    expect(roundTrip.valueNumeric).toBe(120.5);
    expect(roundTrip.refLow).toBe(90);
    expect(roundTrip.observedDate).toBe('2026-01-15');
    expect(roundTrip.unit).toBe('mmHg');
    expect(roundTrip.userId).toBe('player-1');
  });

  it('rejects a category the check constraint would not have stored', () => {
    expect(() => rowToObservation({ ...observationToRow(stored()), category: 'score' })).toThrow(/category/);
  });
});

describe('SupabaseClinicalObservationStore', () => {
  const store = new SupabaseClinicalObservationStore();

  beforeEach(() => {
    mockState.sessions = [];
    mockState.result = { data: null, error: null };
  });

  it('loads one row by user and idempotency key', async () => {
    mockState.result = { data: observationToRow(stored()), error: null };
    const found = await store.findByIdempotency('player-1', 'example-vital-001');
    expect(found?.metricCode).toBe('systolic_bp');
    const session = mockState.sessions[0];
    expect(session.table).toBe('clinical_observations');
    expect(session.calls.map(call => call.method)).toEqual(['select', 'eq', 'eq', 'maybeSingle']);
    expect(session.calls[1].args).toEqual(['user_id', 'player-1']);
    expect(session.calls[2].args).toEqual(['idempotency_key', 'example-vital-001']);
  });

  it('returns null when the key is new', async () => {
    mockState.result = { data: null, error: null };
    await expect(store.findByIdempotency('player-1', 'missing')).resolves.toBeNull();
  });

  it('inserts the column row and maps a unique violation to 23505', async () => {
    mockState.result = { data: observationToRow(stored()), error: null };
    const saved = await store.insert(stored());
    expect(saved.id).toBe(stored().id);
    expect(mockState.sessions[0].calls[0]).toEqual({
      method: 'insert',
      args: [observationToRow(stored())],
    });

    mockState.result = { data: null, error: { code: '23505', message: 'duplicate key' } };
    await expect(store.insert(stored())).rejects.toMatchObject({ code: '23505' });

    mockState.result = { data: null, error: { code: '42P01', message: 'relation missing' } };
    await expect(store.insert(stored())).rejects.toMatchObject({ code: '42P01' });
  });

  it('applies metric, category, and inclusive date filters before the limit', async () => {
    mockState.result = { data: [observationToRow(stored())], error: null };
    const rows = await store.list('player-1', {
      metricCode: 'systolic_bp',
      category: 'vital',
      from: '2026-01-01',
      to: '2026-01-31',
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    const methods = mockState.sessions[0].calls.map(call => `${call.method}:${JSON.stringify(call.args)}`);
    expect(methods).toEqual([
      'select:["*"]',
      'eq:["user_id","player-1"]',
      'eq:["metric_code","systolic_bp"]',
      'eq:["category","vital"]',
      'gte:["observed_date","2026-01-01"]',
      'lte:["observed_date","2026-01-31"]',
      'order:["observed_at",{"ascending":false}]',
      'order:["created_at",{"ascending":false}]',
      'limit:[10]',
      'then:[]',
    ]);
  });

  it('lists by user only when no optional filter is set', async () => {
    mockState.result = { data: [], error: null };
    await store.list('player-1', {
      metricCode: null,
      category: null,
      from: null,
      to: null,
      limit: 50,
    });
    const methods = mockState.sessions[0].calls.map(call => call.method);
    expect(methods).toEqual(['select', 'eq', 'order', 'order', 'limit', 'then']);
  });
});

describe('MemoryClinicalObservationStore', () => {
  it('rejects a second insert of the same user and key', async () => {
    const store = new MemoryClinicalObservationStore();
    await store.insert(stored());
    await expect(store.insert({ ...stored(), valueNumeric: 180 })).rejects.toMatchObject({ code: '23505' });
    const listed = await store.list('player-2', {
      metricCode: null,
      category: null,
      from: null,
      to: null,
      limit: 50,
    });
    expect(listed).toEqual([]);
  });
});
