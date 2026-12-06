import { FoodLogItem, JournalEntry } from './data/IDataService';
import { logConsumption } from './consumption.service';
import { MemoryStatusEffectStore, setStatusEffectStore } from './statusEffect.store';
import {
  listRecentConsumables,
  parseRecentLimit,
  relogRecentConsumable,
} from './recentConsumables.service';

function journalFake() {
  const rows = new Map<string, JournalEntry>();
  return {
    rows,
    async getJournalEntry(userId: string, date: string): Promise<JournalEntry | null> {
      return rows.get(`${userId}:${date}`) ?? null;
    },
    async upsertJournalEntry(userId: string, entry: Partial<JournalEntry>): Promise<void> {
      const key = `${userId}:${entry.entry_date}`;
      const prev = rows.get(key);
      rows.set(key, { ...(prev ?? { user_id: userId, entry_date: entry.entry_date! }), ...entry, user_id: userId });
    },
    async listJournalFoodDays(userId: string) {
      const days = [];
      for (const [key, row] of rows) {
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
  };
}

describe('recent consumables', () => {
  const userId = 'player-a';
  let journal: ReturnType<typeof journalFake>;

  beforeEach(() => {
    setStatusEffectStore(new MemoryStatusEffectStore());
    journal = journalFake();
  });

  afterEach(() => {
    setStatusEffectStore(null);
  });

  function put(user: string, date: string, food: FoodLogItem[]): void {
    journal.rows.set(`${user}:${date}`, { user_id: user, entry_date: date, food_log: food });
  }

  it('groups by normalized name and keeps the newest stored values', async () => {
    put('player-a', '2026-12-01', [
      {
        id: 'old-brew',
        item: 'Test Brew',
        protein: 1,
        calories: 5,
        ts: '2026-12-01T15:00:00.000Z',
        waterOz: 8,
        caffeineMg: 40,
        addedSugarG: 0,
      },
      { id: 'blank', item: '   ', protein: 0, calories: 0, ts: '2026-12-01T16:00:00.000Z' },
    ]);
    put('player-a', '2026-12-04', [
      {
        id: 'soda',
        item: 'Citrus soda',
        protein: 0,
        calories: 140,
        ts: '2026-12-04T18:00:00.000Z',
        waterOz: 12,
        caffeineMg: 34,
        addedSugarG: 36,
        totalSugarG: 39,
        notes: 'evening glass',
        ...({
          portion: '12 oz can',
          serving: '1 can',
          carbs: 35,
          fat: 0,
        } as Record<string, unknown>),
      } as FoodLogItem,
    ]);
    put('player-a', '2026-12-05', [
      {
        id: 'new-brew',
        item: 'test  brew',
        protein: 2,
        calories: 15,
        ts: '2026-12-05T16:00:00.000Z',
        waterOz: 10,
        caffeineMg: 95,
        addedSugarG: 10,
        totalSugarG: 12,
        notes: 'second cup',
      },
    ]);
    put('player-b', '2026-12-05', [
      { id: 'other', item: 'Other bite', protein: 20, calories: 200, ts: '2026-12-05T20:00:00.000Z' },
    ]);

    const items = await listRecentConsumables(userId, undefined, { journal });
    expect(items.map(item => item.itemName)).toEqual(['test  brew', 'Citrus soda']);
    expect(items[0]).toMatchObject({
      calories: 15,
      protein: 2,
      waterOz: 10,
      caffeine: 95,
      caffeineMg: 95,
      addedSugarG: 10,
      totalSugarG: 12,
      notes: 'second cup',
      timesLogged: 2,
      entryId: 'new-brew',
      date: '2026-12-05',
      lastConsumedAt: '2026-12-05T16:00:00.000Z',
      portion: null,
      serving: null,
      carbs: null,
      fat: null,
      dietFlags: ['added-sugar'],
    });
    expect(items[1]).toMatchObject({
      portion: '12 oz can',
      serving: '1 can',
      carbs: 35,
      fat: 0,
      calories: 140,
      addedSugarG: 36,
      totalSugarG: 39,
      notes: 'evening glass',
      timesLogged: 1,
      caffeine: 34,
    });

    const top = await listRecentConsumables(userId, 1, { journal });
    expect(top).toHaveLength(1);
    expect(top[0].itemName).toBe('test  brew');
    expect(parseRecentLimit('20')).toBe(20);
    expect(parseRecentLimit(undefined)).toBe(20);
    await expect(listRecentConsumables(userId, 0, { journal })).rejects.toMatchObject({
      status: 400,
      code: 'invalid_recent',
    });
    expect(() => parseRecentLimit('101')).toThrow(/1 to 100/);
    expect(() => parseRecentLimit('nope')).toThrow(/1 to 100/);
  });

  it('reports history as unavailable when the journal cannot list food days', async () => {
    const empty = {
      async getJournalEntry() { return null; },
      async upsertJournalEntry() { return undefined; },
    };
    await expect(listRecentConsumables(userId, 20, { journal: empty })).rejects.toMatchObject({
      status: 500,
      code: 'recent_unavailable',
    });
  });

  it('copies the last values at the server clock and replays an idempotency key', async () => {
    const loggedAt = new Date('2026-12-05T15:00:00.000Z');
    await logConsumption(userId, {
      itemName: 'Test brew',
      waterOz: 8,
      caffeineMg: 95,
      addedSugarG: 10,
      totalSugarG: 12,
      calories: 5,
      protein: 1,
      notes: 'evening glass',
      consumedAt: loggedAt.toISOString(),
      clientDate: '2026-12-05',
    }, { journal, now: loggedAt });

    const now = new Date('2026-12-06T15:00:00.000Z');
    const again = await relogRecentConsumable(userId, {
      itemName: '  test   brew ',
      idempotencyKey: 'again-1',
      clientDate: '2026-12-06',
      consumedAt: '2020-01-01T00:00:00.000Z',
    }, { journal, now });

    expect(again.idempotentReplay).toBe(false);
    expect(again.entry.consumedAt).toBe(now.toISOString());
    expect(again.entry.clientDate).toBe('2026-12-06');
    expect(again.entry.itemName).toBe('Test brew');
    expect(again.entry.dietFlags).toContain('added-sugar');
    expect(again.effectsApplied.map(effect => effect.name)).toEqual(
      expect.arrayContaining(['Caffeine Clarity', 'Sugar Rush']),
    );
    expect(again.hydration.addedOz).toBe(8);
    expect(again.protein.addedGrams).toBe(1);
    expect(again.calories).toBe(5);
    const created = journal.rows.get(`${userId}:2026-12-06`)?.food_log ?? [];
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      item: 'Test brew',
      waterOz: 8,
      caffeineMg: 95,
      addedSugarG: 10,
      calories: 5,
      protein: 1,
      notes: 'evening glass',
      ts: now.toISOString(),
    });
    expect(journal.rows.get(`${userId}:2026-12-05`)?.food_log).toHaveLength(1);

    const dose = again.effectsApplied.find(effect => effect.name === 'Sugar Rush')?.dose;
    const replay = await relogRecentConsumable(userId, {
      itemName: 'Test brew',
      idempotencyKey: 'again-1',
      clientDate: '2026-12-06',
    }, { journal, now });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.entry.id).toBe(again.entry.id);
    expect(replay.effectsApplied.find(effect => effect.name === 'Sugar Rush')?.dose).toBe(dose);
    expect(journal.rows.get(`${userId}:2026-12-06`)?.food_log).toHaveLength(1);

    const listed = await listRecentConsumables(userId, 20, { journal });
    expect(listed[0]).toMatchObject({ itemName: 'Test brew', timesLogged: 2, calories: 5, addedSugarG: 10 });
  });

  it('copies alcohol and supplements through the same logger', async () => {
    const loggedAt = new Date('2026-12-05T18:00:00.000Z');
    await logConsumption(userId, {
      itemName: 'Test pour',
      calories: 96,
      alcohol: { volumeOz: 12, abvPercent: 4.2 },
      supplements: [{ key: 'creatine', amount: 5, unit: 'g' }],
      consumedAt: loggedAt.toISOString(),
      clientDate: '2026-12-05',
    }, { journal, now: loggedAt });

    const now = new Date('2026-12-06T18:00:00.000Z');
    const again = await relogRecentConsumable(userId, {
      itemName: 'Test pour',
      idempotencyKey: 'pour-again',
      clientDate: '2026-12-06',
    }, { journal, now });
    expect(again.effectsApplied.map(effect => effect.name)).toContain('Alcohol Shadow');
    const row = journal.rows.get(`${userId}:2026-12-06`)?.food_log?.[0];
    expect(row?.alcohol).toEqual({ volumeOz: 12, abvPercent: 4.2 });
    expect(row?.supplements).toEqual([{ key: 'creatine', amount: 5, unit: 'g' }]);
    expect(row?.ts).toBe(now.toISOString());
  });

  it('rejects an unknown item and a missing idempotency key', async () => {
    await expect(relogRecentConsumable(userId, {
      itemName: 'Missing bite',
      idempotencyKey: 'missing-1',
    }, { journal })).rejects.toMatchObject({ status: 404, code: 'not_found' });

    await expect(relogRecentConsumable(userId, {
      itemName: 'Test brew',
    }, { journal })).rejects.toMatchObject({ status: 400, code: 'invalid_recent' });

    await expect(relogRecentConsumable(userId, {
      itemName: 'Test brew',
      idempotencyKey: 'ok',
      clientDate: 'yesterday',
    }, { journal })).rejects.toMatchObject({ status: 400, code: 'invalid_recent' });
  });
});
