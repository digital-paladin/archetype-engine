/**
 * POST/GET/PATCH /api/system/hume-daily — player session or system service key.
 * Hume steps, sleep, heart rate, and HRV are stored and do not pay XP.
 * HR, HRV, and SpO2 are mirrored onto the journal vitals columns.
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
import { MemoryHumeDailyStore, setHumeDailyStore } from '../services/humeDaily.store';
import {
  MemoryWearableXpAwardStore,
  setWearableXpAwardStore,
} from '../services/wearableXpAward.store';

const mockGetUser = jest.fn();
const mockLogActivity = jest.fn();
const mockUpsertJournal = jest.fn();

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
    upsertJournalEntry: (...args: unknown[]) => mockUpsertJournal(...args),
    getActivityLog: () => Promise.resolve([]),
  }),
}));

import systemRouter from './system.routes';
import dailyMetricsRouter from './dailyMetrics.routes';

function userApp(): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string; authKind?: string }).userId = 'player-1';
    (req as express.Request & { authKind?: string }).authKind = 'user';
    next();
  });
  app.use('/api/system', systemRouter);
  app.use('/api/daily-metrics', dailyMetricsRouter);
  return app;
}

function authedApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/system', systemRouter);
  app.use('/api/daily-metrics', dailyMetricsRouter);
  return app;
}

const day = {
  idempotencyKey: 'hume-daily:2026-11-09',
  source: 'hume',
  date: '2026-11-09',
  readAt: '2026-11-09T18:00:00.000Z',
  bandLastDate: '2026-11-09',
  steps: 20000,
  sleepMin: 480,
  hrBpm: 55,
  hrvMs: 42.5,
  stress: 18,
  bpCategory: 'Example',
  bpSystolicMmhg: 118,
  bpDiastolicMmhg: 76,
  spo2Pct: 98,
  healthScore: 80,
  healthScoreMax: 100,
  healthScoreLabel: 'Example',
  recovery: 70,
  strain: 12,
  sourceNote: 'humeHandoffVersion 1',
  nutritionLoggedInHume: false,
  notes: 'synthetic fixture',
  xp: 99999,
};

beforeEach(() => {
  setHumeDailyStore(new MemoryHumeDailyStore());
  setSystemQuestStore(new MemorySystemQuestStore());
  setServiceCredentialStore(new MemoryServiceCredentialStore());
  setWearableXpAwardStore(new MemoryWearableXpAwardStore());
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
  mockLogActivity.mockReset().mockResolvedValue(undefined);
  mockUpsertJournal.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  setHumeDailyStore(null);
  setWearableXpAwardStore(null);
});

describe('POST /api/system/hume-daily', () => {
  it('stores band vitals for display, mirrors journal columns, and pays no XP', async () => {
    const created = await request(userApp()).post('/api/system/hume-daily').send(day);
    expect(created.status).toBe(201);
    expect(created.body.xpApplied).toEqual([]);
    expect(created.body.journalVitalsMirrored).toBe(true);
    expect(created.body.reading.steps).toBe(20000);
    expect(created.body.reading.sleepMin).toBe(480);
    expect(created.body.reading.hrBpm).toBe(55);
    expect(created.body.reading).not.toHaveProperty('xp');
    expect(mockLogActivity).not.toHaveBeenCalled();
    expect(mockUpsertJournal).toHaveBeenCalledWith('player-1', expect.objectContaining({
      entry_date: '2026-11-09',
      hrv_ms: 42.5,
      resting_hr: 55,
      spo2_pct: 98,
      vitals_source: 'hume',
      vitals_proof_ref: 'hume-daily:2026-11-09',
    }));
    const journalPatch = mockUpsertJournal.mock.calls[0][1] as Record<string, unknown>;
    expect(journalPatch.sleep_hours).toBeUndefined();
    expect(journalPatch.steps).toBeUndefined();

    const replay = await request(userApp()).post('/api/system/hume-daily').send({ ...day, steps: 1, hrBpm: 90 });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.reading.steps).toBe(20000);
    expect(replay.body.reading.hrBpm).toBe(55);
    expect(replay.body.xpApplied).toEqual([]);
    expect(mockUpsertJournal).toHaveBeenCalledTimes(1);
  });

  it('requires an idempotency key and does not accept a heart rate outside the journal range', async () => {
    const missing = await request(userApp()).post('/api/system/hume-daily').send({ date: '2026-11-09', readAt: '2026-11-09T18:00:00.000Z' });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/idempotencyKey/);
    const hr = await request(userApp()).post('/api/system/hume-daily').send({ ...day, idempotencyKey: 'bad-hr', hrBpm: 10 });
    expect(hr.status).toBe(400);
    expect(hr.body.message).toMatch(/hrBpm/);
  });

  it('lets a service key write and read, and still blocks /api/daily-metrics', async () => {
    const minted = await request(userApp()).post('/api/system/credentials').send({ name: 'Band Bot' });
    const token = minted.body.token as string;
    const app = authedApp();

    const created = await request(app)
      .post('/api/system/hume-daily')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...day, idempotencyKey: 'hume-daily:service' });
    expect(created.status).toBe(201);
    expect(created.body.xpApplied).toEqual([]);

    const listed = await request(app)
      .get('/api/system/hume-daily?date=2026-11-09')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.readings).toHaveLength(1);

    const blocked = await request(app)
      .post('/api/daily-metrics')
      .set('Authorization', `Bearer ${token}`)
      .send({ date: '2026-11-09', metrics: { steps: 20000 } });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe('service_key_scope');

    const open = await request(app).get('/api/system/hume-daily');
    expect(open.status).toBe(401);
  });
});

describe('PATCH /api/system/hume-daily/:id', () => {
  it('corrects one field once per correction key', async () => {
    const created = await request(userApp()).post('/api/system/hume-daily').send(day);
    const id = created.body.reading.id as string;
    const corrected = await request(userApp()).patch(`/api/system/hume-daily/${id}`).send({
      idempotencyKey: 'fix-hr',
      reason: 'later screenshot',
      hrBpm: 58,
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.idempotentReplay).toBe(false);
    expect(corrected.body.reading.hrBpm).toBe(58);
    expect(corrected.body.reading.steps).toBe(20000);
    expect(corrected.body.xpApplied).toEqual([]);
    expect(corrected.body.changes).toEqual(['hrBpm: 55 -> 58']);
    expect(mockUpsertJournal).toHaveBeenLastCalledWith('player-1', expect.objectContaining({ resting_hr: 58 }));

    const replay = await request(userApp()).patch(`/api/system/hume-daily/${id}`).send({
      idempotencyKey: 'fix-hr',
      hrBpm: 70,
      steps: 1,
    });
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.reading.hrBpm).toBe(58);
    expect(replay.body.reading.steps).toBe(20000);
    expect(mockLogActivity).not.toHaveBeenCalled();
  });
});
