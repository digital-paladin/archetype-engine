import request from 'supertest';
import express, { Express, Request } from 'express';
import { JournalEntry } from '../services/data/IDataService';
import { MemoryStatusEffectStore, setStatusEffectStore } from '../services/statusEffect.store';
import { MemoryMealSplitSettingsStore, setMealSplitSettingsStore } from '../services/mealSplit.store';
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

function log(userId: string, body: Record<string, unknown>) {
  return request(app()).post('/api/consume').set('x-test-user', userId).send(body);
}

beforeEach(() => {
  entries.clear();
  resetActivityLogForTests();
  setStatusEffectStore(new MemoryStatusEffectStore());
  setMealSplitSettingsStore(new MemoryMealSplitSettingsStore());
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  setStatusEffectStore(null);
  setMealSplitSettingsStore(null);
  jest.restoreAllMocks();
});

describe('meal split', () => {
  it('counts tapped meals, a half portion, and counts flexible as clean', async () => {
    const clean = await log('paul', {
      itemName: 'Chicken plate',
      calories: 500,
      protein: 40,
      mealQuality: 'clean',
      consumedAt: '2026-12-07T18:00:00.000Z',
    });
    expect(clean.status).toBe(200);
    expect(clean.body.mealQuality).toBe('clean');
    expect(clean.body.mealShare).toBe(1);
    expect(clean.body.xpApplied).toBeUndefined();

    const side = await log('paul', {
      itemName: 'Broccoli',
      calories: 40,
      consumedAt: '2026-12-07T18:05:00.000Z',
    });
    expect(side.body.mealQuality).toBeNull();

    const half = await log('paul', {
      itemName: 'Plate with a fried side',
      calories: 700,
      mealQuality: 'dirty',
      mealHalf: true,
      consumedAt: '2026-12-08T18:00:00.000Z',
    });
    expect(half.body.mealShare).toBe(0.5);

    const rice = await log('paul', {
      itemName: 'White rice',
      calories: 300,
      mealQuality: 'flexible',
      mealHalf: true,
      consumedAt: '2026-12-09T18:00:00.000Z',
    });
    expect(rice.body.mealQuality).toBe('flexible');

    const unmarked = await log('paul', {
      itemName: 'French fries',
      calories: 400,
      consumedAt: '2026-12-09T19:00:00.000Z',
    });
    expect(unmarked.body.mealQuality).toBeNull();
    expect(unmarked.body.mealQualitySuggestion).toBeNull();

    const split = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-09' }).set('x-test-user', 'paul');
    expect(split.status).toBe(200);
    expect(split.body.zone).toBe('America/Chicago');
    expect(split.body.countedBy).toBe('meals');
    expect(split.body.xpApplied).toEqual([]);
    expect(split.body.week).toMatchObject({
      startDate: '2026-12-06',
      throughDate: '2026-12-12',
      clean: 1,
      dirty: 0.5,
      flexible: 0.5,
      judged: 2,
    });
    expect(split.body.week.cleanShare).toBeCloseTo(1.5 / 2, 10);
    expect(split.body.week.dirtyShare).toBeCloseTo(0.5 / 2, 10);
    expect(split.body.flexibleHandling).toBe('counted as clean and also shown on its own');
    expect(split.body.target).toMatchObject({ mode: 'normal', label: '80/20', cleanTargetPct: 80, dirtyTargetPct: 20 });
    expect(getLogs().every(entry => entry.xp === 0)).toBe(true);
    expect(getLogs().some(entry => entry.xp !== 0)).toBe(false);
  });

  it('keeps a manual clean tap when a later correction adds sugar', async () => {
    const logged = await log('paul', {
      idempotencyKey: 'plate-1',
      itemName: 'Chicken plate',
      calories: 500,
      mealQuality: 'clean',
      consumedAt: '2026-12-07T18:00:00.000Z',
    });
    const id = logged.body.id as string;
    const corrected = await request(app())
      .patch(`/api/consume/${id}`)
      .set('x-test-user', 'paul')
      .send({ idempotencyKey: 'sugar-1', addedSugarG: 12, notes: 'canola glaze' });
    expect(corrected.status).toBe(200);
    expect(corrected.body.entry.mealQuality).toBe('clean');
    expect(corrected.body.entry.mealShare).toBe(1);
    expect(corrected.body.entry.dietFlags).toEqual(expect.arrayContaining(['added-sugar', 'seed-oil']));
    expect(corrected.body.entry.mealQualitySuggestion).toBe('dirty');

    const split = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-07' }).set('x-test-user', 'paul');
    expect(split.body.week.clean).toBe(1);
    expect(split.body.week.dirty).toBe(0);

    const retap = await request(app())
      .patch(`/api/consume/${id}`)
      .set('x-test-user', 'paul')
      .send({ idempotencyKey: 'retap-1', mealQuality: 'dirty', mealHalf: true });
    expect(retap.body.entry.mealQuality).toBe('dirty');
    expect(retap.body.entry.mealShare).toBe(0.5);
    expect(retap.body.dietFlags).toEqual(expect.arrayContaining(['added-sugar']));

    const cleared = await request(app())
      .patch(`/api/consume/${id}`)
      .set('x-test-user', 'paul')
      .send({ idempotencyKey: 'clear-sugar', addedSugarG: 0, notes: '' });
    expect(cleared.body.entry.mealQuality).toBe('dirty');
    expect(cleared.body.entry.mealShare).toBe(0.5);
    expect(cleared.body.entry.mealQualitySuggestion).toBeNull();
  });

  it('rolls items on one plate into one meal and does not hint from the word fries', async () => {
    const plate = await log('paul', {
      itemName: 'Dinner plate',
      calories: 800,
      mealItems: [
        { name: 'chicken', quality: 'clean', share: 0.5 },
        { name: 'rice', quality: 'flexible', share: 0.3 },
        { name: 'sauce', quality: 'dirty', share: 0.2 },
      ],
      consumedAt: '2026-12-08T18:00:00.000Z',
    });
    expect(plate.status).toBe(200);
    expect(plate.body.mealItems).toHaveLength(3);

    const fries = await log('paul', {
      itemName: 'French fries',
      calories: 300,
      notes: 'deep fried',
      consumedAt: '2026-12-08T18:10:00.000Z',
    });
    expect(fries.body.mealQualitySuggestion).toBeNull();

    const canola = await log('paul', {
      itemName: 'Side',
      calories: 100,
      notes: 'canola oil',
      consumedAt: '2026-12-08T18:12:00.000Z',
    });
    expect(canola.body.mealQualitySuggestion).toBe('dirty');
    expect(canola.body.mealQuality).toBeNull();

    const split = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-08' }).set('x-test-user', 'paul');
    expect(split.body.week.clean).toBeCloseTo(0.5, 10);
    expect(split.body.week.flexible).toBeCloseTo(0.3, 10);
    expect(split.body.week.dirty).toBeCloseTo(0.2, 10);
    expect(split.body.week.cleanShare).toBeCloseTo(0.8, 10);
    expect(split.body.week.dirtyShare).toBeCloseTo(0.2, 10);
    expect(getLogs().every(entry => entry.xp === 0)).toBe(true);
  });

  it('rejects a half mark that has no quality and does not award XP', async () => {
    const res = await log('paul', { itemName: 'Plate', calories: 100, mealHalf: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_consumption');
    expect(getLogs()).toHaveLength(0);
  });

  it('puts Saturday night Chicago in the week that is ending and Sunday in the next week', async () => {
    const saturday = await log('paul', {
      itemName: 'Saturday plate',
      calories: 400,
      mealQuality: 'clean',
      consumedAt: '2026-12-06T05:30:00.000Z',
    });
    expect(saturday.body.clientDate).toBe('2026-12-05');
    const sunday = await log('paul', {
      itemName: 'Sunday plate',
      calories: 400,
      mealQuality: 'dirty',
      consumedAt: '2026-12-06T06:30:00.000Z',
    });
    expect(sunday.body.clientDate).toBe('2026-12-06');

    const ending = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-05' }).set('x-test-user', 'paul');
    expect(ending.body.week).toMatchObject({ startDate: '2026-11-29', throughDate: '2026-12-05', clean: 1, dirty: 0 });
    expect(ending.body.month).toMatchObject({ startDate: '2026-12-01', clean: 1, dirty: 1 });

    const starting = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-06' }).set('x-test-user', 'paul');
    expect(starting.body.week).toMatchObject({ startDate: '2026-12-06', throughDate: '2026-12-12', clean: 0, dirty: 1 });
    expect(starting.body.month.clean).toBe(1);
    expect(starting.body.month.dirty).toBe(1);
  });

  it('rolls the month on the Chicago civil date while the week still contains both days', async () => {
    const november = await log('paul', {
      itemName: 'Late November',
      calories: 300,
      mealQuality: 'clean',
      mealHalf: true,
      consumedAt: '2026-12-01T05:30:00.000Z',
    });
    expect(november.body.clientDate).toBe('2026-11-30');
    const december = await log('paul', {
      itemName: 'December first',
      calories: 300,
      mealQuality: 'dirty',
      consumedAt: '2026-12-01T06:30:00.000Z',
    });
    expect(december.body.clientDate).toBe('2026-12-01');

    const nov = await request(app()).get('/api/consume/meal-split').query({ date: '2026-11-30' }).set('x-test-user', 'paul');
    expect(nov.body.month).toMatchObject({ startDate: '2026-11-01', throughDate: '2026-11-30', clean: 0.5, dirty: 0 });
    expect(nov.body.week).toMatchObject({ startDate: '2026-11-29', throughDate: '2026-12-05', clean: 0.5, dirty: 1 });

    const dec = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-01' }).set('x-test-user', 'paul');
    expect(dec.body.month).toMatchObject({ startDate: '2026-12-01', throughDate: '2026-12-31', clean: 0, dirty: 1 });
    expect(dec.body.week.clean).toBe(0.5);
    expect(dec.body.week.dirty).toBe(1);
  });

  it('does not invent a camp ratio and leaves another player out of the split', async () => {
    await log('paul', {
      itemName: 'Camp plate',
      calories: 400,
      mealQuality: 'clean',
      consumedAt: '2026-12-08T18:00:00.000Z',
    });
    await log('someone-else', {
      itemName: 'Other plate',
      calories: 900,
      mealQuality: 'dirty',
      consumedAt: '2026-12-08T18:00:00.000Z',
    });

    const open = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-08' }).set('x-test-user', 'paul');
    expect(open.body.week.clean).toBe(1);
    expect(open.body.week.dirty).toBe(0);
    expect(open.body.target.campTargetPending).toBe(false);

    const camp = await request(app())
      .put('/api/consume/meal-split/settings')
      .set('x-test-user', 'paul')
      .send({ campActive: true });
    expect(camp.status).toBe(200);
    expect(camp.body.campCleanTargetPct).toBeNull();
    expect(camp.body.target).toEqual({
      mode: 'camp',
      cleanTargetPct: 90,
      dirtyTargetPct: 10,
      campTargetPending: false,
      label: '90/10 camp',
    });
    expect(camp.body.xpApplied).toEqual([]);

    const set = await request(app())
      .put('/api/consume/meal-split/settings')
      .set('x-test-user', 'paul')
      .send({ campCleanTargetPct: 90 });
    expect(set.body.target.label).toBe('90/10 camp');
    expect(set.body.campActive).toBe(true);

    const shown = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-08' }).set('x-test-user', 'paul');
    expect(shown.body.target.label).toBe('90/10 camp');
    expect(shown.body.week.clean).toBe(1);

    const other = await request(app()).get('/api/consume/meal-split').query({ date: '2026-12-08' }).set('x-test-user', 'someone-else');
    expect(other.body.week.dirty).toBe(1);
    expect(other.body.week.clean).toBe(0);
    expect(other.body.target.label).toBe('80/20');
  });
});
