/**
 * POST/GET /api/system/training-checkin
 * Protein is summed from consumption. The logging quest objective is marked
 * done. The quest is not cleared and its stored Sage XP is not paid here.
 */

import request from 'supertest';
import express, { Express } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { JournalEntry } from '../services/data/IDataService';
import {
  MemoryServiceCredentialStore,
  setServiceCredentialStore,
} from '../services/serviceCredential.store';
import {
  MemorySystemQuestStore,
  setSystemQuestStore,
} from '../services/systemQuest.store';
import {
  MemoryTrainingCheckinStore,
  setTrainingCheckinStore,
} from '../services/trainingCheckin.store';
import { TRAINING_CHECKIN_XP_PROPOSAL } from '../domain/trainingCheckin';

const mockGetUser = jest.fn();
const mockUpsertCharacterStats = jest.fn();
const days = new Map<string, Partial<JournalEntry>>();
const bodyStatuses: Array<Record<string, unknown>> = [];

jest.mock('../lib/supabase', () => ({
  getSupabaseAuth: () => ({
    auth: { getUser: (token: string) => mockGetUser(token) },
  }),
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          limit: () => Promise.resolve({ data: [] }),
        }),
      }),
    }),
  }),
}));

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    getJournalEntry: async (userId: string, date: string) => days.get(`${userId}:${date}`) ?? null,
    upsertJournalEntry: async (userId: string, entry: Partial<JournalEntry>) => {
      const key = `${userId}:${entry.entry_date}`;
      days.set(key, { ...(days.get(key) ?? {}), ...entry, user_id: userId });
    },
    getBodyStatuses: async () => bodyStatuses.map(row => ({ ...row })),
    addBodyStatus: () => {
      throw new Error('check-in must not write body_status');
    },
    updateBodyStatus: () => {
      throw new Error('check-in must not write body_status');
    },
    removeBodyStatus: () => {
      throw new Error('check-in must not write body_status');
    },
    upsertCharacterStats: (...args: unknown[]) => mockUpsertCharacterStats(...args),
    logActivity: () => {
      throw new Error('check-in must not log an activity');
    },
    appendXPHistory: () => {
      throw new Error('check-in must not write xp history');
    },
  }),
}));

import systemRouter from './system.routes';

function userApp(): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string; authKind?: string }).userId = 'player-1';
    (req as express.Request & { authKind?: string }).authKind = 'user';
    next();
  });
  app.use('/api/system', systemRouter);
  return app;
}

function authedApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/system', systemRouter);
  return app;
}

function scores(wrist: number, elbow: number, foot: number) {
  return { wrist, elbow, foot };
}

function restDay(date: string, extra: Record<string, unknown> = {}) {
  return {
    date,
    noSession: true,
    trained: false,
    pain: { current: scores(1, 2, 3) },
    ...extra,
  };
}

function sessionDay(date: string, extra: Record<string, unknown> = {}) {
  return {
    date,
    noSession: false,
    trained: true,
    pain: {
      before: scores(1, 0, 2),
      after: scores(2, 1, 4),
    },
    ...extra,
  };
}

beforeEach(() => {
  setSystemQuestStore(new MemorySystemQuestStore());
  setServiceCredentialStore(new MemoryServiceCredentialStore());
  setTrainingCheckinStore(new MemoryTrainingCheckinStore());
  days.clear();
  bodyStatuses.length = 0;
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
  mockUpsertCharacterStats.mockReset().mockResolvedValue(undefined);
});

describe('GET/POST /api/system/training-checkin', () => {
  it('returns 401 without a bearer token', async () => {
    const res = await request(authedApp()).get('/api/system/training-checkin');
    expect(res.status).toBe(401);
  });

  it('sums today\'s meals against the default floor and does not ask the client for protein', async () => {
    days.set('player-1:2026-11-30', {
      user_id: 'player-1',
      entry_date: '2026-11-30',
      protein_grams_logged: 999,
      food_log: [
        { id: 'a', item: 'Meal A', protein: 40, calories: 0, ts: '2026-11-30T15:00:00.000Z' },
        { id: 'b', item: 'Meal B', protein: 34, calories: 0, ts: '2026-11-30T18:00:00.000Z' },
      ],
    });

    const open = await request(userApp()).get('/api/system/training-checkin?date=2026-11-30');
    expect(open.status).toBe(200);
    expect(open.body.protein).toEqual({
      totalGrams: 74,
      floorGrams: 124,
      remainingGrams: 50,
      entryCount: 2,
    });
    expect(open.body.proteinFloor).toEqual({ grams: 124, source: 'default' });
    expect(open.body.checkin).toBeNull();
    expect(open.body.quest.found).toBe(false);
    expect(open.body.questKey).toBe('grokbot-daily-2026-11-30-training-checkin');

    const saved = await request(userApp()).post('/api/system/training-checkin').send(sessionDay('2026-11-30'));
    expect(saved.status).toBe(201);
    expect(saved.body.created).toBe(true);
    expect(saved.body.checkin.proteinGrams).toBe(74);
    expect(saved.body.checkin.proteinFloorGrams).toBe(124);
    expect(saved.body.checkin.hardSession).toBeNull();
    expect(saved.body.protein.totalGrams).toBe(74);
    expect(mockUpsertCharacterStats).not.toHaveBeenCalled();
  });

  it('keeps a user floor and uses it for the remaining grams', async () => {
    days.set('player-1:2026-11-30', {
      user_id: 'player-1',
      entry_date: '2026-11-30',
      food_log: [
        { id: 'a', item: 'Meal A', protein: 40, calories: 0, ts: '2026-11-30T15:00:00.000Z' },
        { id: 'b', item: 'Meal B', protein: 34, calories: 0, ts: '2026-11-30T18:00:00.000Z' },
      ],
    });

    const saved = await request(userApp())
      .post('/api/system/training-checkin')
      .send(sessionDay('2026-11-30', { proteinFloorGrams: 100 }));
    expect(saved.status).toBe(201);
    expect(saved.body.protein).toMatchObject({ totalGrams: 74, floorGrams: 100, remainingGrams: 26 });
    expect(saved.body.proteinFloor.source).toBe('user');

    const later = await request(userApp()).get('/api/system/training-checkin?date=2026-11-25');
    expect(later.status).toBe(200);
    expect(later.body.proteinFloor).toEqual({ grams: 100, source: 'user' });
    expect(later.body.protein.totalGrams).toBe(0);
    expect(later.body.protein.remainingGrams).toBe(100);
  });

  it('marks the logging objective done, including a no-session Thursday, and does not clear XP', async () => {
    const logging = await request(userApp()).post('/api/system/quests').send({
      idempotencyKey: 'grokbot-daily-2026-11-26-training-checkin',
      kind: 'daily',
      title: 'Training check-in',
      description: 'Log pain and whether you trained.',
      objectives: [{ id: 'logged', label: 'Submit the training check-in', target: 1 }],
      scheduledFor: '2026-11-26',
      xpReward: { ...TRAINING_CHECKIN_XP_PROPOSAL },
      training: false,
    });
    expect(logging.status).toBe(201);
    const physical = await request(userApp()).post('/api/system/quests').send({
      idempotencyKey: 'grokbot-daily-2026-11-26-physical',
      kind: 'daily',
      title: 'Physical training or therapy',
      description: 'Do a session.',
      objectives: [{ id: 'session', label: 'Train or do therapy', target: 1 }],
      scheduledFor: '2026-11-26',
      xpReward: { Warrior: 10 },
      training: false,
    });
    expect(physical.status).toBe(201);

    const saved = await request(userApp()).post('/api/system/training-checkin').send(restDay('2026-11-26'));
    expect(saved.status).toBe(201);
    expect(saved.body.checkin.noSession).toBe(true);
    expect(saved.body.checkin.trained).toBe(false);
    expect(saved.body.checkin.pain).toEqual({ current: scores(1, 2, 3) });
    expect(saved.body.quest).toMatchObject({
      found: true,
      id: logging.body.quest.id,
      status: 'active',
      objectiveId: 'logged',
      objectiveDone: true,
      cleared: false,
      xpApplied: [],
      storedXpReward: { Sage: 5 },
      awaitingClear: true,
    });
    expect(mockUpsertCharacterStats).not.toHaveBeenCalled();

    const loggingAfter = await request(userApp()).get(`/api/system/quests/${logging.body.quest.id}`);
    expect(loggingAfter.body.quest.status).toBe('active');
    expect(loggingAfter.body.quest.objectives[0].done).toBe(true);
    const physicalAfter = await request(userApp()).get(`/api/system/quests/${physical.body.quest.id}`);
    expect(physicalAfter.body.quest.objectives[0].done).toBe(false);
    expect(physicalAfter.body.quest.status).toBe('active');

    const again = await request(userApp()).post('/api/system/training-checkin').send(restDay('2026-11-26', {
      pain: { current: scores(0, 0, 1) },
    }));
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    expect(again.body.quest.xpApplied).toEqual([]);
    expect(again.body.quest.cleared).toBe(false);
    expect(mockUpsertCharacterStats).not.toHaveBeenCalled();
  });

  it('stores an optional hard session and links an existing foot status without writing one', async () => {
    bodyStatuses.push(
      {
        id: 'foot-1',
        user_id: 'player-1',
        body_part: 'left-foot',
        type: 'injury',
        severity: 'minor',
        name: 'Sample foot status',
        start_date: '2026-11-01T00:00:00.000Z',
        impacts_actions: [],
        xp_penalty: 0,
      },
      {
        id: 'head-1',
        user_id: 'player-1',
        body_part: 'head',
        type: 'injury',
        severity: 'minor',
        name: 'Sample head status',
        start_date: '2026-11-01T00:00:00.000Z',
        impacts_actions: [],
        xp_penalty: 0,
      },
    );

    const saved = await request(userApp()).post('/api/system/training-checkin').send(sessionDay('2026-11-30', {
      hardSession: { sets: 3, reps: 5, load: 40, loadUnit: 'lb' },
    }));
    expect(saved.status).toBe(201);
    expect(saved.body.checkin.hardSession).toEqual({ sets: 3, reps: 5, load: 40, loadUnit: 'lb' });
    expect(saved.body.linkedBodyStatus).toEqual([
      { id: 'foot-1', bodyPart: 'left-foot', name: 'Sample foot status', severity: 'minor' },
    ]);
  });

  it('rejects a typed protein total and a no-session day that also claims training', async () => {
    const protein = await request(userApp()).post('/api/system/training-checkin').send({
      ...sessionDay('2026-11-30'),
      proteinGrams: 90,
    });
    expect(protein.status).toBe(400);
    expect(protein.body.error).toBe('invalid_checkin');

    const conflict = await request(userApp()).post('/api/system/training-checkin').send({
      date: '2026-11-26',
      noSession: true,
      trained: true,
      pain: { current: scores(1, 1, 1) },
    });
    expect(conflict.status).toBe(422);
    expect(conflict.body.error).toBe('session_conflict');
  });

  it('lets a system service key save and read a check-in', async () => {
    const minted = await request(userApp()).post('/api/system/credentials').send({ name: 'Grok Bot' });
    const token = minted.body.token as string;
    const app = authedApp();

    const saved = await request(app)
      .post('/api/system/training-checkin')
      .set('Authorization', `Bearer ${token}`)
      .send(restDay('2026-11-26'));
    expect(saved.status).toBe(201);

    const listed = await request(app)
      .get('/api/system/training-checkin?date=2026-11-26')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.checkin.noSession).toBe(true);
    expect(listed.body.checkin.pain.current).toEqual(scores(1, 2, 3));
  });
});
