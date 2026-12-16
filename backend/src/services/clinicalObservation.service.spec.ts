import { ClinicalObservationError, StoredClinicalObservation } from '../domain/clinicalObservation';
import {
  ClinicalObservationStore,
  MemoryClinicalObservationStore,
  setClinicalObservationStore,
} from './clinicalObservation.store';
import { importClinicalObservations, listClinicalObservations } from './clinicalObservation.service';

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    idempotencyKey: 'example-vital-001',
    source: 'texas_health_mychart',
    category: 'vital',
    metricCode: 'systolic_bp',
    displayName: 'Example Systolic',
    valueNumeric: 120,
    unit: 'mmHg',
    observedAt: '2026-01-15T16:00:00.000Z',
    observedDate: '2026-01-15',
    ...overrides,
  };
}

function existingRow(): StoredClinicalObservation {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    userId: 'player-1',
    idempotencyKey: 'example-vital-001',
    source: 'texas_health_mychart',
    sourceRecordId: null,
    category: 'vital',
    panel: null,
    metricCode: 'systolic_bp',
    displayName: 'Example Systolic',
    loincCode: null,
    valueNumeric: 120,
    valueText: null,
    unit: 'mmHg',
    refLow: null,
    refHigh: null,
    refText: null,
    abnormalFlag: null,
    observedAt: '2026-01-15T16:00:00.000Z',
    observedDate: '2026-01-15',
    readingGroupId: null,
    encounterContext: null,
    notes: null,
    createdAt: '2026-01-15T16:00:01.000Z',
  };
}

/** find misses, insert loses the race, the next find returns the winner. */
class LostInsertStore implements ClinicalObservationStore {
  private visible: StoredClinicalObservation | null = null;

  constructor(private readonly winner: StoredClinicalObservation) {}

  async findByIdempotency(): Promise<StoredClinicalObservation | null> {
    return this.visible;
  }

  async insert(): Promise<StoredClinicalObservation> {
    this.visible = this.winner;
    const err = new Error('duplicate key value') as Error & { code: string };
    err.code = '23505';
    throw err;
  }

  async list(): Promise<StoredClinicalObservation[]> {
    return [];
  }
}

class BoomStore extends MemoryClinicalObservationStore {
  override async insert(observation: StoredClinicalObservation): Promise<StoredClinicalObservation> {
    if (observation.idempotencyKey === 'example-boom') {
      throw new Error('connection reset while writing 424242');
    }
    return super.insert(observation);
  }
}

beforeEach(() => {
  setClinicalObservationStore(new MemoryClinicalObservationStore());
});

describe('importClinicalObservations', () => {
  it('skips a repeated key without applying the second payload', async () => {
    const first = await importClinicalObservations('player-1', { observations: [row()] });
    expect(first.counts).toEqual({ inserted: 1, duplicate: 0, error: 0 });
    expect(first.results[0].status).toBe('inserted');
    expect(first.results[0].observation?.valueNumeric).toBe(120);
    expect(first.results[0].observation).not.toHaveProperty('userId');

    const second = await importClinicalObservations('player-1', {
      observations: [row({ valueNumeric: 180, unit: 'psi', metricCode: 'NOT A CODE' })],
    });
    expect(second.counts).toEqual({ inserted: 0, duplicate: 1, error: 0 });
    expect(second.results[0].observation?.id).toBe(first.results[0].observation?.id);
    expect(second.results[0].observation?.valueNumeric).toBe(120);
    expect(second.results[0].observation?.unit).toBe('mmHg');

    const otherUser = await importClinicalObservations('player-2', { observations: [row()] });
    expect(otherUser.counts.inserted).toBe(1);

    const sameBatch = await importClinicalObservations('player-1', {
      observations: [
        row({
          idempotencyKey: 'example-pair',
          metricCode: 'diastolic_bp',
          displayName: 'Example Diastolic',
          valueNumeric: 80,
        }),
        row({
          idempotencyKey: 'example-pair',
          metricCode: 'diastolic_bp',
          displayName: 'Example Diastolic',
          valueNumeric: 99,
        }),
      ],
    });
    expect(sameBatch.results.map(item => item.status)).toEqual(['inserted', 'duplicate']);
    expect(sameBatch.results[1].observation?.valueNumeric).toBe(80);
  });

  it('keeps going when one row is invalid and does not store that row', async () => {
    const result = await importClinicalObservations('player-1', {
      observations: [
        row(),
        row({ idempotencyKey: 'example-bad', metricCode: 'Not Snake', valueNumeric: 424242 }),
        row({
          idempotencyKey: 'example-lab-001',
          category: 'lab',
          metricCode: 'example_marker',
          displayName: 'Example Marker',
          valueNumeric: 7,
          unit: 'mg/dL',
          refLow: 10,
          refHigh: 50,
          observedAt: '2026-02-02T15:30:00.000Z',
          observedDate: '2026-02-02',
        }),
      ],
    });

    expect(result.results.map(item => item.status)).toEqual(['inserted', 'error', 'inserted']);
    expect(result.results[1].error).toBe('invalid_clinical_observation');
    expect(result.results[1].message).toMatch(/snake_case/);
    expect(result.counts).toEqual({ inserted: 2, duplicate: 0, error: 1 });

    const listed = await listClinicalObservations('player-1', {});
    expect(listed.map(item => item.idempotencyKey).sort()).toEqual(['example-lab-001', 'example-vital-001']);
  });

  it('treats a unique-constraint race as a duplicate of the stored row', async () => {
    setClinicalObservationStore(new LostInsertStore(existingRow()));
    const result = await importClinicalObservations('player-1', {
      observations: [row({ valueNumeric: 180 })],
    });
    expect(result.results[0].status).toBe('duplicate');
    expect(result.results[0].observation?.valueNumeric).toBe(120);
    expect(result.results[0].observation?.id).toBe(existingRow().id);
  });

  it('records an internal row failure without the payload and continues', async () => {
    setClinicalObservationStore(new BoomStore());
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await importClinicalObservations('player-1', {
      observations: [
        row({ idempotencyKey: 'example-before' }),
        row({ idempotencyKey: 'example-boom', valueNumeric: 424242 }),
        row({ idempotencyKey: 'example-after' }),
      ],
    });
    expect(result.results.map(item => item.status)).toEqual(['inserted', 'error', 'inserted']);
    expect(result.results[1]).toEqual({
      index: 1,
      status: 'error',
      error: 'internal',
      message: 'Could not store this observation',
    });
    const logged = spy.mock.calls.map(call => call.join(' ')).join('\n');
    expect(logged).not.toContain('424242');
    expect(logged).not.toContain('example-boom');
    spy.mockRestore();
  });

  it('rejects an oversized batch before inserting any row', async () => {
    const observations = Array.from({ length: 501 }, (_item, index) => row({
      idempotencyKey: `example-batch-${index}`,
    }));
    await expect(importClinicalObservations('player-1', { observations })).rejects.toBeInstanceOf(ClinicalObservationError);
    const listed = await listClinicalObservations('player-1', {});
    expect(listed).toEqual([]);
  });
});

describe('listClinicalObservations', () => {
  it('filters by metric, category, and inclusive dates, newest first', async () => {
    await importClinicalObservations('player-1', {
      observations: [
        row({ idempotencyKey: 'example-jan', observedAt: '2026-01-15T16:00:00.000Z', observedDate: '2026-01-15' }),
        row({
          idempotencyKey: 'example-mar',
          observedAt: '2026-03-01T12:00:00.000Z',
          observedDate: '2026-03-01',
          valueNumeric: 118,
        }),
        row({
          idempotencyKey: 'example-lab',
          category: 'lab',
          metricCode: 'example_marker',
          displayName: 'Example Marker',
          observedAt: '2026-02-02T12:00:00.000Z',
          observedDate: '2026-02-02',
          valueNumeric: 42,
          unit: 'mg/dL',
        }),
      ],
    });
    await importClinicalObservations('player-2', { observations: [row({ idempotencyKey: 'example-other-user' })] });

    const newest = await listClinicalObservations('player-1', { limit: 1 });
    expect(newest).toHaveLength(1);
    expect(newest[0].idempotencyKey).toBe('example-mar');

    const systolic = await listClinicalObservations('player-1', { metricCode: 'systolic_bp' });
    expect(systolic.map(item => item.idempotencyKey)).toEqual(['example-mar', 'example-jan']);

    const labs = await listClinicalObservations('player-1', { category: 'lab', from: '2026-02-01', to: '2026-02-28' });
    expect(labs.map(item => item.metricCode)).toEqual(['example_marker']);

    const window = await listClinicalObservations('player-1', { from: '2026-03-01', to: '2026-03-01' });
    expect(window.map(item => item.idempotencyKey)).toEqual(['example-mar']);

    await expect(listClinicalObservations('player-1', { from: '2026-04-01', to: '2026-03-01' }))
      .rejects.toBeInstanceOf(ClinicalObservationError);
  });
});
