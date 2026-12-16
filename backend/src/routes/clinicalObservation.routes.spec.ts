/**
 * Portal vitals and labs.
 * POST /api/system/clinical-observations — player session or system service key.
 * GET  /api/system/clinical-observations — same credentials.
 * GET  /api/clinical-observations — player session only.
 * A batch never awards XP. One bad row does not reject the rest.
 */

import request from 'supertest';
import express, { Express } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import {
  MemoryServiceCredentialStore,
  setServiceCredentialStore,
} from '../services/serviceCredential.store';
import {
  MemorySystemQuestStore,
  setSystemQuestStore,
} from '../services/systemQuest.store';
import {
  MemoryClinicalObservationStore,
  setClinicalObservationStore,
} from '../services/clinicalObservation.store';

const mockGetUser = jest.fn();
const mockLogActivity = jest.fn();
const mockPersist = jest.fn();

jest.mock('../lib/supabase', () => ({
  getSupabaseAuth: () => ({
    auth: { getUser: (token: string) => mockGetUser(token) },
  }),
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        neq: () => Promise.resolve({ data: [] }),
      }),
    }),
  }),
}));

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    logActivity: (...args: unknown[]) => mockLogActivity(...args),
    appendXPHistory: () => {
      throw new Error('clinical observations must not write XP history');
    },
    upsertCharacterStats: () => {
      throw new Error('clinical observations must not write stats');
    },
  }),
}));

jest.mock('../services/xpAward.service', () => ({
  ...jest.requireActual('../services/xpAward.service'),
  persistClassXpAwards: (...args: unknown[]) => mockPersist(...args),
}));

import systemRouter from './system.routes';
import clinicalObservationRouter from './clinicalObservation.routes';

function userApp(userId = 'player-1'): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string; authKind?: string }).userId = userId;
    (req as express.Request & { authKind?: string }).authKind = 'user';
    next();
  });
  app.use('/api/system', systemRouter);
  app.use('/api/clinical-observations', clinicalObservationRouter);
  return app;
}

function bareApp(): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/system', systemRouter);
  app.use('/api/clinical-observations', clinicalObservationRouter);
  return app;
}

function authedApp(): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', authMiddleware);
  app.use('/api/system', systemRouter);
  app.use('/api/clinical-observations', clinicalObservationRouter);
  return app;
}

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
    observedAt: '2026-01-15T10:00:00-06:00',
    observedDate: '2026-01-15',
    readingGroupId: 'example-group-bp-1',
    encounterContext: 'example office visit',
    notes: 'synthetic fixture',
    xp: 99999,
    ...overrides,
  };
}

beforeEach(() => {
  setClinicalObservationStore(new MemoryClinicalObservationStore());
  setSystemQuestStore(new MemorySystemQuestStore());
  setServiceCredentialStore(new MemoryServiceCredentialStore());
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
  mockLogActivity.mockReset().mockResolvedValue(undefined);
  mockPersist.mockReset().mockResolvedValue([]);
});

describe('POST /api/system/clinical-observations', () => {
  it('requires an observations array', async () => {
    const res = await request(userApp()).post('/api/system/clinical-observations').send({ xp: 40 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_clinical_observation');
    expect(mockLogActivity).not.toHaveBeenCalled();
    expect(mockPersist).not.toHaveBeenCalled();
  });

  it('inserts a batch, skips a duplicate, and keeps a bad row from failing the rest', async () => {
    const created = await request(userApp()).post('/api/system/clinical-observations').send({
      observations: [
        row(),
        row({
          idempotencyKey: 'example-diastolic',
          metricCode: 'diastolic_bp',
          displayName: 'Example Diastolic',
          valueNumeric: 80,
          loincCode: '0000-0',
        }),
        row({ idempotencyKey: 'example-bad', metricCode: 'Not Snake', valueNumeric: 424242 }),
        row({
          idempotencyKey: 'example-lab-001',
          category: 'lab',
          panel: 'Example Panel',
          metricCode: 'example_marker',
          displayName: 'Example Marker',
          valueNumeric: 7,
          unit: 'mg/dL',
          refLow: 10,
          refHigh: 50,
          abnormalFlag: 'L',
          observedAt: '2026-02-02T15:30:00.000Z',
          observedDate: '2026-02-02',
          readingGroupId: 'example-group-panel-1',
        }),
      ],
    });

    expect(created.status).toBe(200);
    expect(created.body.success).toBe(true);
    expect(created.body.counts).toEqual({ inserted: 3, duplicate: 0, error: 1 });
    expect(created.body.results.map((item: { status: string }) => item.status)).toEqual([
      'inserted',
      'inserted',
      'error',
      'inserted',
    ]);
    expect(created.body.results[0].observation.unit).toBe('mmHg');
    expect(created.body.results[0].observation.observedAt).toBe('2026-01-15T16:00:00.000Z');
    expect(created.body.results[0].observation.readingGroupId).toBe('example-group-bp-1');
    expect(created.body.results[0].observation).not.toHaveProperty('xp');
    expect(created.body.results[0].observation).not.toHaveProperty('userId');
    expect(created.body.results[3].observation.valueNumeric).toBe(7);
    expect(created.body.results[3].observation.unit).toBe('mg/dL');
    expect(created.body).not.toHaveProperty('xpApplied');
    expect(mockLogActivity).not.toHaveBeenCalled();
    expect(mockPersist).not.toHaveBeenCalled();

    const replay = await request(userApp()).post('/api/system/clinical-observations').send({
      observations: [
        row({ valueNumeric: 180, unit: 'psi' }),
        row(),
      ],
    });
    expect(replay.status).toBe(200);
    expect(replay.body.results.map((item: { status: string }) => item.status)).toEqual(['duplicate', 'duplicate']);
    expect(replay.body.results[0].observation.valueNumeric).toBe(120);
    expect(replay.body.results[0].observation.unit).toBe('mmHg');
    expect(replay.body.results[0].observation.id).toBe(created.body.results[0].observation.id);
  });

  it('accepts 500 rows and rejects 501 without storing them', async () => {
    const batch = Array.from({ length: 500 }, (_item, index) => row({
      idempotencyKey: `example-batch-${index}`,
      valueNumeric: index,
    }));
    const created = await request(userApp()).post('/api/system/clinical-observations').send({ observations: batch });
    expect(created.status).toBe(200);
    expect(created.body.counts.inserted).toBe(500);

    const tooMany = [...batch, row({ idempotencyKey: 'example-batch-extra' })];
    const rejected = await request(userApp('player-2')).post('/api/system/clinical-observations').send({
      observations: tooMany,
    });
    expect(rejected.status).toBe(400);
    const empty = await request(userApp('player-2')).get('/api/clinical-observations');
    expect(empty.body.observations).toEqual([]);
  });

  it('lets a service key write and read, and blocks the player path', async () => {
    const minted = await request(userApp()).post('/api/system/credentials').send({ name: 'Portal Bot' });
    const token = minted.body.token as string;
    expect(minted.status).toBe(201);
    const app = authedApp();

    const created = await request(app)
      .post('/api/system/clinical-observations')
      .set('Authorization', `Bearer ${token}`)
      .send({ observations: [row({ idempotencyKey: 'example-service' })] });
    expect(created.status).toBe(200);
    expect(created.body.results[0].status).toBe('inserted');

    const listed = await request(app)
      .get('/api/system/clinical-observations?metricCode=systolic_bp')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.observations).toHaveLength(1);
    expect(listed.body.observations[0].idempotencyKey).toBe('example-service');

    const playerPath = await request(app)
      .get('/api/clinical-observations')
      .set('Authorization', `Bearer ${token}`);
    expect(playerPath.status).toBe(403);
    expect(playerPath.body.error).toBe('service_key_scope');
  });

  it('returns 401 when the system route has no user', async () => {
    const missing = await request(bareApp()).post('/api/system/clinical-observations').send({ observations: [] });
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe('unauthorized');

    const header = await request(authedApp()).get('/api/system/clinical-observations');
    expect(header.status).toBe(401);
    expect(header.body.error).toBe('Authorization header missing');

    const bad = await request(authedApp())
      .get('/api/system/clinical-observations')
      .set('Authorization', 'Bearer not-a-token');
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe('Invalid or expired token');
  });
});

describe('GET /api/clinical-observations', () => {
  it('returns 401 when unauthenticated', async () => {
    const res = await request(bareApp()).get('/api/clinical-observations');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Unauthorized');
  });

  it('filters the player rows and hides another user', async () => {
    await request(userApp()).post('/api/system/clinical-observations').send({
      observations: [
        row(),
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
    await request(userApp('player-2')).post('/api/system/clinical-observations').send({
      observations: [row({ idempotencyKey: 'example-other-user' })],
    });

    const newest = await request(userApp()).get('/api/clinical-observations?limit=1');
    expect(newest.status).toBe(200);
    expect(newest.body.observations.map((item: { idempotencyKey: string }) => item.idempotencyKey))
      .toEqual(['example-mar']);

    const systolic = await request(userApp()).get('/api/clinical-observations?metricCode=systolic_bp');
    expect(systolic.body.observations.map((item: { idempotencyKey: string }) => item.idempotencyKey))
      .toEqual(['example-mar', 'example-vital-001']);

    const labs = await request(userApp()).get(
      '/api/clinical-observations?category=lab&from=2026-02-01&to=2026-02-28',
    );
    expect(labs.body.observations).toHaveLength(1);
    expect(labs.body.observations[0].metricCode).toBe('example_marker');
    expect(labs.body.observations[0].unit).toBe('mg/dL');

    const other = await request(userApp('player-2')).get('/api/clinical-observations');
    expect(other.body.observations.map((item: { idempotencyKey: string }) => item.idempotencyKey))
      .toEqual(['example-other-user']);

    const reversed = await request(userApp()).get('/api/clinical-observations?from=2026-04-01&to=2026-03-01');
    expect(reversed.status).toBe(400);
    expect(reversed.body.error).toBe('invalid_clinical_observation');

    const badLimit = await request(userApp()).get('/api/clinical-observations?limit=0');
    expect(badLimit.status).toBe(400);
  });
});
