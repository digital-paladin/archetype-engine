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

describe('recent consumable routes', () => {
  it('requires a user', async () => {
    const listed = await request(app()).get('/api/consume/recent');
    expect(listed.status).toBe(401);
    const relog = await request(app()).post('/api/consume/recent/relog').send({ itemName: 'Test brew', idempotencyKey: 'k' });
    expect(relog.status).toBe(401);
  });

  it('lists distinct items and re-logs the last values through the effect pipeline', async () => {
    const server = app();
    const first = await request(server).post('/api/consume').set('x-test-user', 'player-a').send({
      itemName: 'Test brew',
      waterOz: 8,
      caffeineMg: 95,
      addedSugarG: 10,
      calories: 5,
      protein: 0,
      clientDate: '2026-12-05',
      consumedAt: '2026-12-05T15:00:00.000Z',
    });
    expect(first.status).toBe(200);

    await request(server).post('/api/consume').set('x-test-user', 'player-a').send({
      itemName: 'test  brew',
      waterOz: 12,
      caffeineMg: 95,
      addedSugarG: 12,
      calories: 8,
      protein: 0,
      clientDate: '2026-12-05',
      consumedAt: '2026-12-05T18:00:00.000Z',
    });
    await request(server).post('/api/consume').set('x-test-user', 'player-a').send({
      itemName: 'Citrus soda',
      waterOz: 12,
      calories: 140,
      addedSugarG: 36,
      clientDate: '2026-12-04',
      consumedAt: '2026-12-04T18:00:00.000Z',
    });
    await request(server).post('/api/consume').set('x-test-user', 'player-b').send({
      itemName: 'Other bite',
      calories: 200,
      protein: 20,
      clientDate: '2026-12-05',
      consumedAt: '2026-12-05T21:00:00.000Z',
    });

    const listed = await request(server).get('/api/consume/recent').set('x-test-user', 'player-a');
    expect(listed.status).toBe(200);
    expect(listed.body.limit).toBe(20);
    expect(listed.body.items.map((item: { itemName: string }) => item.itemName)).toEqual(['test  brew', 'Citrus soda']);
    expect(listed.body.items[0]).toMatchObject({
      calories: 8,
      waterOz: 12,
      caffeine: 95,
      addedSugarG: 12,
      timesLogged: 2,
      carbs: null,
      fat: null,
      portion: null,
      notes: null,
    });
    expect(listed.body.items[0].entryId).toEqual(expect.any(String));
    expect(listed.body.items[0].dietFlags).toContain('added-sugar');

    const limited = await request(server).get('/api/consume/recent').query({ limit: 1 }).set('x-test-user', 'player-a');
    expect(limited.body.items).toHaveLength(1);
    const badLimit = await request(server).get('/api/consume/recent').query({ limit: 'nope' }).set('x-test-user', 'player-a');
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error).toBe('invalid_recent');

    const hidden = await request(server).get('/api/consume/recent').set('x-test-user', 'player-b');
    expect(hidden.body.items.map((item: { itemName: string }) => item.itemName)).toEqual(['Other bite']);

    const before = Date.now();
    const relog = await request(server).post('/api/consume/recent/relog').set('x-test-user', 'player-a').send({
      itemName: 'Test Brew',
      idempotencyKey: 'relog-1',
      clientDate: '2026-12-06',
      consumedAt: '2020-01-01T00:00:00.000Z',
    });
    expect(relog.status).toBe(200);
    expect(relog.body.idempotentReplay).toBe(false);
    expect(relog.body.entry.clientDate).toBe('2026-12-06');
    expect(relog.body.entry.itemName).toBe('test  brew');
    expect(Date.parse(relog.body.entry.consumedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(relog.body.entry.consumedAt.startsWith('2020')).toBe(false);
    expect(relog.body.hydration.addedOz).toBe(12);
    expect(relog.body.calories).toBe(8);
    expect(relog.body.effectsApplied.map((effect: { name: string }) => effect.name)).toEqual(
      expect.arrayContaining(['Caffeine Clarity', 'Sugar Rush']),
    );
    expect(relog.body.entry.dietFlags).toContain('added-sugar');
    expect(getLogs().every(row => row.xp === 0)).toBe(true);

    const day = await request(server).get('/api/consume').query({ date: '2026-12-06' }).set('x-test-user', 'player-a');
    expect(day.body.entries).toHaveLength(1);
    expect(day.body.entries[0].addedSugarG).toBe(12);
    expect(day.body.entries[0].caffeineMg).toBe(95);

    const logsAfter = getLogs().length;
    const replay = await request(server).post('/api/consume/recent/relog').set('x-test-user', 'player-a').send({
      itemName: 'Test brew',
      idempotencyKey: 'relog-1',
      clientDate: '2026-12-06',
    });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.entry.id).toBe(relog.body.entry.id);
    expect(getLogs()).toHaveLength(logsAfter);
    const dayAgain = await request(server).get('/api/consume').query({ date: '2026-12-06' }).set('x-test-user', 'player-a');
    expect(dayAgain.body.entries).toHaveLength(1);

    const stolen = await request(server).post('/api/consume/recent/relog').set('x-test-user', 'player-c').send({
      itemName: 'Test brew',
      idempotencyKey: 'stolen',
    });
    expect(stolen.status).toBe(404);
    expect(stolen.body.error).toBe('not_found');

    const pinned = await request(server).post('/api/consume/templates').set('x-test-user', 'player-a').send({
      entryId: relog.body.entry.id,
      date: '2026-12-06',
      label: relog.body.entry.itemName,
      pinned: true,
    });
    expect(pinned.status).toBe(201);
    expect(pinned.body.template.pinned).toBe(true);
    expect(pinned.body.template.payload).toMatchObject({
      itemName: 'test  brew',
      caffeineMg: 95,
      addedSugarG: 12,
      waterOz: 12,
    });
    expect(pinned.body.template.payload.ingredientFlags).toContain('added-sugar');

    const undone = await request(server).post(`/api/consume/${relog.body.entry.id}/void`).set('x-test-user', 'player-a').send({
      date: '2026-12-06',
    });
    expect(undone.status).toBe(200);
    expect(undone.body.voided).toBe(true);
  });
});
