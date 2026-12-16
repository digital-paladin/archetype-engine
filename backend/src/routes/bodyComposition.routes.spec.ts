/**
 * Smart-scale readings.
 * POST /api/system/body-composition — player session or system service key.
 * GET  /api/system/body-composition — same credentials.
 * GET  /api/body-composition — player session only.
 * A reading in the 3-day window pays the weekly Hume scan through the wearable awarder.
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
  MemoryBodyCompositionStore,
  setBodyCompositionStore,
} from '../services/bodyComposition.store';
import {
  MemoryWearableXpAwardStore,
  setWearableXpAwardStore,
} from '../services/wearableXpAward.store';
import { setWearableAwardNow } from '../services/wearableMetricXp.service';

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
      throw new Error('body composition must not write XP history directly');
    },
    upsertCharacterStats: () => {
      throw new Error('body composition must not write stats directly');
    },
  }),
}));

jest.mock('../services/xpAward.service', () => ({
  ...jest.requireActual('../services/xpAward.service'),
  persistClassXpAwards: (...args: unknown[]) => mockPersist(...args),
}));

import systemRouter from './system.routes';
import bodyCompositionRouter from './bodyComposition.routes';

function userApp(): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string; authKind?: string }).userId = 'player-1';
    (req as express.Request & { authKind?: string }).authKind = 'user';
    next();
  });
  app.use('/api/system', systemRouter);
  app.use('/api/body-composition', bodyCompositionRouter);
  return app;
}

function playerApp(userId?: string): Express {
  const app = express();
  app.use(express.json());
  if (userId) {
    app.use((req, _res, next) => {
      (req as express.Request & { userId?: string }).userId = userId;
      next();
    });
  }
  app.use('/api/body-composition', bodyCompositionRouter);
  return app;
}

function authedApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/system', systemRouter);
  app.use('/api/body-composition', bodyCompositionRouter);
  return app;
}

const sparse = {
  idempotencyKey: 'scale-example-001',
  source: 'hume',
  measuredAt: '2026-01-15T15:00:00.000Z',
  fasted: true,
  context: 'morning',
  notes: 'synthetic fixture',
  healthScore: 111,
  healthScoreLabel: 'Example Band',
  healthScoreConfidencePct: 42,
  biologicalAgeYears: 30,
  metabolicAgeYears: 28.5,
  bodyFatPct: 15.5,
  bodyWaterPct: 60,
  skeletalMuscleMassLb: 50.25,
  weightLb: null,
  bodyCompositionGrade: 'B',
  activityGrade: 'C',
  sleepGrade: 'A-',
  bodyFatLabel: 'Example High',
  bodyWaterLabel: 'Example Standard',
  xp: 99999,
};

const AWARD_NOW = new Date('2026-11-11T18:00:00.000Z');

beforeEach(() => {
  setBodyCompositionStore(new MemoryBodyCompositionStore());
  setSystemQuestStore(new MemorySystemQuestStore());
  setServiceCredentialStore(new MemoryServiceCredentialStore());
  setWearableXpAwardStore(new MemoryWearableXpAwardStore());
  setWearableAwardNow(() => AWARD_NOW);
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
  mockLogActivity.mockReset().mockResolvedValue(undefined);
  mockPersist.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  setWearableXpAwardStore(null);
  setWearableAwardNow(null);
});

describe('POST /api/system/body-composition', () => {
  it('requires an idempotency key', async () => {
    const res = await request(userApp()).post('/api/system/body-composition').send({
      source: 'hume',
      measuredAt: '2026-01-15T15:00:00.000Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_body_composition');
  });

  it('stores a reading outside the award window and does not pay XP', async () => {
    const created = await request(userApp()).post('/api/system/body-composition').send(sparse);
    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    expect(created.body.idempotentReplay).toBe(false);
    expect(created.body.reading.weightLb).toBeNull();
    expect(created.body.reading.healthScore).toBe(111);
    expect(created.body.reading.sleepGrade).toBe('A-');
    expect(created.body.reading.bodyFatLabel).toBe('Example High');
    expect(created.body.reading).not.toHaveProperty('xp');
    expect(created.body.xpApplied).toMatchObject({ xp: 0, reason: 'outside_window', countsTowardPassiveCap: false });
    expect(mockLogActivity).not.toHaveBeenCalled();
    expect(mockPersist).not.toHaveBeenCalled();

    const replay = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      healthScore: 999,
      weightLb: 400,
    });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.reading.id).toBe(created.body.reading.id);
    expect(replay.body.reading.healthScore).toBe(111);
    expect(replay.body.reading.weightLb).toBeNull();
  });

  it('lets a service key write and read, and blocks the player path', async () => {
    const minted = await request(userApp()).post('/api/system/credentials').send({ name: 'Scale Bot' });
    const token = minted.body.token as string;
    const app = authedApp();

    const created = await request(app)
      .post('/api/system/body-composition')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...sparse, idempotencyKey: 'scale-example-service' });
    expect(created.status).toBe(201);
    expect(created.body.reading.source).toBe('hume');

    const listed = await request(app)
      .get('/api/system/body-composition')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.readings).toHaveLength(1);
    expect(listed.body.readings[0].idempotencyKey).toBe('scale-example-service');

    const playerPath = await request(app)
      .get('/api/body-composition')
      .set('Authorization', `Bearer ${token}`);
    expect(playerPath.status).toBe(403);
    expect(playerPath.body.error).toBe('service_key_scope');
  });
});

describe('GET /api/body-composition', () => {
  it('returns 401 when unauthenticated', async () => {
    const res = await request(playerApp()).get('/api/body-composition');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Unauthorized');
  });

  it('returns the player readings newest first', async () => {
    await request(userApp()).post('/api/system/body-composition').send(sparse);
    await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'scale-example-002',
      measuredAt: '2026-04-01T12:00:00.000Z',
      weightLb: 160.4,
    });

    const res = await request(playerApp('player-1')).get('/api/body-composition?limit=1');
    expect(res.status).toBe(200);
    expect(res.body.readings).toHaveLength(1);
    expect(res.body.readings[0].weightLb).toBe(160.4);
    expect(res.body.readings[0].idempotencyKey).toBe('scale-example-002');
  });

  it('pays the weekly Hume scan once, then nothing for the same ISO week', async () => {
    const first = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'hume-body:2026-11-09',
      measuredAt: '2026-11-09T18:00:00.000Z',
      leanMassLb: 120,
      skeletalMuscleMassLb: 50,
    });
    expect(first.status).toBe(201);
    expect(first.body.xpApplied).toMatchObject({
      xp: 15,
      replay: false,
      dedupeKey: 'wearable:hume-scan:2026-W46',
      className: 'Warrior',
      awardDate: '2026-11-09',
    });
    expect(first.body.reading.leanMassLb).toBe(120);
    expect(first.body.reading.skeletalMuscleMassLb).toBe(50);

    const sameWeek = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'hume-body:2026-11-10',
      measuredAt: '2026-11-10T18:00:00.000Z',
      leanMassLb: 121,
    });
    expect(sameWeek.status).toBe(201);
    expect(sameWeek.body.xpApplied).toMatchObject({
      xp: 0,
      replay: true,
      previouslyAwarded: 15,
      dedupeKey: 'wearable:hume-scan:2026-W46',
    });

    const priorWeek = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'hume-body:2026-11-08',
      measuredAt: '2026-11-08T18:00:00.000Z',
    });
    expect(priorWeek.body.xpApplied).toMatchObject({
      xp: 15,
      dedupeKey: 'wearable:hume-scan:2026-W45',
    });
    expect(mockPersist).toHaveBeenCalledTimes(2);
    expect(mockLogActivity).toHaveBeenCalledTimes(2);
  });

  it('corrects measuredAt once per correction key and can pay the week the new time falls in', async () => {
    const created = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'hume-body:wrong-day',
      measuredAt: '2026-01-15T15:00:00.000Z',
    });
    expect(created.body.xpApplied.xp).toBe(0);

    const corrected = await request(userApp())
      .patch(`/api/system/body-composition/${created.body.reading.id}`)
      .send({
        idempotencyKey: 'fix-measured-at',
        reason: 'screenshot was Monday',
        measuredAt: '2026-11-09T18:00:00.000Z',
      });
    expect(corrected.status).toBe(200);
    expect(corrected.body.idempotentReplay).toBe(false);
    expect(corrected.body.reading.measuredAt).toBe('2026-11-09T18:00:00.000Z');
    expect(corrected.body.reading.healthScore).toBe(111);
    expect(corrected.body.xpApplied.xp).toBe(15);
    expect(corrected.body.changes[0]).toContain('measuredAt:');

    const replay = await request(userApp())
      .patch(`/api/system/body-composition/${created.body.reading.id}`)
      .send({
        idempotencyKey: 'fix-measured-at',
        measuredAt: '2026-11-10T18:00:00.000Z',
        leanMassLb: 140,
      });
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.reading.measuredAt).toBe('2026-11-09T18:00:00.000Z');
    expect(replay.body.reading.leanMassLb).toBeNull();
    expect(replay.body.xpApplied).toMatchObject({ xp: 0, replay: true, previouslyAwarded: 15 });

    const missingKey = await request(userApp())
      .patch(`/api/system/body-composition/${created.body.reading.id}`)
      .send({ leanMassLb: 130 });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.message).toMatch(/idempotencyKey/);
  });

  it('pays the scan when passive XP for that day is already at 40', async () => {
    const awards = new MemoryWearableXpAwardStore();
    await awards.insert({
      userId: 'player-1',
      dedupeKey: 'wearable:sleep:2026-11-09',
      metric: 'sleep',
      awardDate: '2026-11-09',
      source: 'oura',
      activityType: 'recovery-wearable-sleep',
      className: 'Warrior',
      xpAwarded: 40,
    });
    setWearableXpAwardStore(awards);
    const res = await request(userApp()).post('/api/system/body-composition').send({
      ...sparse,
      idempotencyKey: 'hume-body:capped',
      measuredAt: '2026-11-09T18:00:00.000Z',
    });
    expect(res.status).toBe(201);
    expect(res.body.xpApplied.xp).toBe(15);
    expect(res.body.xpApplied.countsTowardPassiveCap).toBe(false);
    expect(await awards.passiveXpOnDate('player-1', '2026-11-09')).toBe(40);
  });

  it('rejects a bad limit', async () => {
    const res = await request(playerApp('player-1')).get('/api/body-composition?limit=0');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_body_composition');
  });
});
