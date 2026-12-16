import request from 'supertest';
import express, { Express, Request } from 'express';
import { JournalEntry } from '../services/data/IDataService';
import { MemoryConsumeTemplateStore, setConsumeTemplateStore } from '../services/consumeTemplate.store';
import { MemoryStatusEffectStore, setStatusEffectStore } from '../services/statusEffect.store';
import { getLogs, resetActivityLogForTests } from '../services/activityLogStore';

const entries = new Map<string, JournalEntry>();

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    getJournalEntry: async (userId: string, date: string) => entries.get(`${userId}:${date}`) ?? null,
    upsertJournalEntry: async (userId: string, entry: Partial<JournalEntry>) => {
      const key = `${userId}:${entry.entry_date}`;
      entries.set(key, { ...(entries.get(key) ?? { user_id: userId, entry_date: entry.entry_date! }), ...entry, user_id: userId });
    },
    listJournalFoodDays: async (userId: string) => {
      const days = [];
      for (const [key, row] of entries) {
        if (!key.startsWith(`${userId}:`) || !Array.isArray(row.food_log)) continue;
        days.push({
          entry_date: row.entry_date,
          food_log: row.food_log,
          protein_grams_logged: row.protein_grams_logged,
          meal_count: row.meal_count,
          hydration_oz: row.hydration_oz,
          sleep_start: row.sleep_start,
        });
      }
      return days;
    },
  }),
}));

import consumeRouter from './consume.routes';

function app(): Express {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    const userId = req.header('x-test-user');
    if (userId) (req as Request & { userId?: string }).userId = userId;
    next();
  });
  server.use('/api/consume', consumeRouter);
  return server;
}

const fluid = {
  label: 'Test fluid',
  payload: {
    itemName: 'Test fluid',
    waterOz: 16,
    protein: 40,
    calories: 100,
    ingredientFlags: ['added-sugar'],
  },
};

beforeEach(() => {
  entries.clear();
  resetActivityLogForTests();
  setConsumeTemplateStore(new MemoryConsumeTemplateStore());
  setStatusEffectStore(new MemoryStatusEffectStore());
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  setConsumeTemplateStore(null);
  setStatusEffectStore(null);
  jest.restoreAllMocks();
});

describe('consume template routes', () => {
  it('requires a user', async () => {
    const res = await request(app()).get('/api/consume/templates');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Missing user');
  });

  it('scales a portion, replays an idempotency key, and hides another user\'s slot', async () => {
    const created = await request(app()).post('/api/consume/templates').set('x-test-user', 'player-a').send(fluid);
    expect(created.status).toBe(201);
    const id = created.body.template.id as string;

    const half = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-a')
      .send({ idempotencyKey: 'half-1', portionMultiplier: 0.5 });
    expect(half.status).toBe(200);
    expect(half.body.idempotentReplay).toBe(false);
    expect(half.body.hydration).toMatchObject({ addedOz: 8, ounces: 8, goalOz: 100, percent: 8 });
    expect(half.body.protein.addedGrams).toBe(20);
    expect(half.body.entry.id).toEqual(expect.any(String));
    expect(getLogs()[0]).toMatchObject({ xp: 0, activityType: 'Test fluid' });

    const replay = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-a')
      .send({ idempotencyKey: 'half-1', portionMultiplier: 2 });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.entry.id).toBe(half.body.entry.id);

    const doubled = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-a')
      .send({ idempotencyKey: 'double-1', portionMultiplier: 2 });
    expect(doubled.status).toBe(200);
    expect(doubled.body.hydration.addedOz).toBe(32);
    expect(doubled.body.protein.addedGrams).toBe(80);

    const listed = await request(app()).get('/api/consume/templates').set('x-test-user', 'player-a');
    expect(listed.body.templates).toHaveLength(1);
    expect(listed.body.templates[0].useCount).toBe(2);

    const day = await request(app())
      .get('/api/consume')
      .query({ date: half.body.entry.clientDate })
      .set('x-test-user', 'player-a');
    expect(day.body.entries.map((entry: { waterOz: number }) => entry.waterOz)).toEqual([8, 32]);

    const foreign = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-b')
      .send({ idempotencyKey: 'stolen' });
    expect(foreign.status).toBe(404);
    const foreignList = await request(app()).get('/api/consume/templates').set('x-test-user', 'player-b');
    expect(foreignList.body.templates).toEqual([]);
    const foreignPatch = await request(app())
      .patch(`/api/consume/templates/${id}`)
      .set('x-test-user', 'player-b')
      .send({ label: 'Taken' });
    expect(foreignPatch.status).toBe(404);

    const badPortion = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-a')
      .send({ idempotencyKey: 'bad', portionMultiplier: 3 });
    expect(badPortion.status).toBe(400);
    expect(badPortion.body.error).toBe('invalid_template');
  });

  it('passes status effects through consume and supports save-from-entry plus undo', async () => {
    const created = await request(app()).post('/api/consume/templates').set('x-test-user', 'player-a').send({
      label: 'Test brew',
      payload: { itemName: 'Test brew', waterOz: 8, caffeineMg: 95, addedSugarG: 10, ingredientFlags: ['added-sugar'] },
    });
    const id = created.body.template.id as string;
    const logged = await request(app())
      .post(`/api/consume/templates/${id}/consume`)
      .set('x-test-user', 'player-a')
      .send({ idempotencyKey: 'brew-1' });
    expect(logged.status).toBe(200);
    const effectNames = logged.body.effectsApplied.map((effect: { name: string }) => effect.name);
    expect(effectNames).toEqual(expect.arrayContaining(['Caffeine Clarity', 'Sugar Rush']));
    expect(logged.body.entry.dietFlags).toContain('added-sugar');
    expect(getLogs()[0].xp).toBe(0);

    const saved = await request(app()).post('/api/consume/templates').set('x-test-user', 'player-a').send({
      entryId: logged.body.entry.id,
      date: logged.body.entry.clientDate,
    });
    expect(saved.status).toBe(201);
    expect(saved.body.template.payload.caffeineMg).toBe(95);
    expect(saved.body.template.payload.ingredientFlags).toContain('added-sugar');
    expect(saved.body.template.label).toBe('Test brew');

    const undone = await request(app())
      .post(`/api/consume/${logged.body.entry.id}/void`)
      .set('x-test-user', 'player-a')
      .send({ date: logged.body.entry.clientDate });
    expect(undone.status).toBe(200);
    expect(undone.body.voided).toBe(true);

    const again = await request(app())
      .post(`/api/consume/${logged.body.entry.id}/void`)
      .set('x-test-user', 'player-a')
      .send({ date: logged.body.entry.clientDate });
    expect(again.status).toBe(404);

    const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    entries.set('player-a:2026-11-02', {
      user_id: 'player-a',
      entry_date: '2026-11-02',
      food_log: [{ id: 'old-row', item: 'Test fluid', protein: 0, calories: 0, ts: old, loggedAt: old, waterOz: 8 }],
      hydration_oz: 8,
      protein_grams_logged: 0,
      meal_count: 0,
    });
    const expired = await request(app())
      .post('/api/consume/old-row/void')
      .set('x-test-user', 'player-a')
      .send({ date: '2026-11-02' });
    expect(expired.status).toBe(409);
    expect(expired.body.error).toBe('void_expired');
  });
});
