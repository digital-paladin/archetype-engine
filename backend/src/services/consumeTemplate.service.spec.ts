import { JournalEntry } from './data/IDataService';
import { MemoryConsumeTemplateStore, setConsumeTemplateStore } from './consumeTemplate.store';
import {
  consumeTemplate,
  createTemplate,
  deleteTemplate,
  listTemplates,
  sortTemplates,
  updateTemplate,
} from './consumeTemplate.service';
import { ConsumeTemplate } from './consumeTemplate.store';
import { ConsumptionError, listConsumption, logConsumption, voidConsumption } from './consumption.service';
import { MemoryStatusEffectStore, setStatusEffectStore } from './statusEffect.store';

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
          food_log: row.food_log ?? [],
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

function names(effects: Array<{ name: string }>): string[] {
  return effects.map(effect => effect.name);
}

describe('consume templates', () => {
  const userId = 'player-a';
  let journal: ReturnType<typeof journalFake>;
  let store: MemoryConsumeTemplateStore;

  beforeEach(() => {
    journal = journalFake();
    store = new MemoryConsumeTemplateStore();
    setConsumeTemplateStore(store);
    setStatusEffectStore(new MemoryStatusEffectStore());
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    setConsumeTemplateStore(null);
    setStatusEffectStore(null);
    jest.restoreAllMocks();
  });

  function opts() {
    return { journal, store };
  }

  it('sorts pinned slots ahead of higher use counts, then recent use', () => {
    const stamp = '2026-12-05T18:00:00.000Z';
    const base = {
      userId,
      icon: '🍽',
      payload: {
        itemName: 'Test bite',
        protein: 1,
        calories: 1,
        waterOz: 0,
        caffeineMg: 0,
        addedSugarG: 0,
        totalSugarG: null,
        alcohol: null,
        supplements: [],
        notes: null,
        buffValue: null,
        ingredientFlags: [] as string[],
      },
      sortOrder: 0,
      createdAt: stamp,
      updatedAt: stamp,
    };
    const rows: ConsumeTemplate[] = [
      { ...base, id: '1', label: 'Rare', pinned: false, useCount: 1, lastUsedAt: '2026-12-05T12:00:00.000Z' },
      { ...base, id: '2', label: 'Pinned', pinned: true, useCount: 0, lastUsedAt: null },
      { ...base, id: '3', label: 'Often', pinned: false, useCount: 4, lastUsedAt: '2026-12-04T12:00:00.000Z' },
      { ...base, id: '4', label: 'Often later', pinned: false, useCount: 4, lastUsedAt: '2026-12-05T15:00:00.000Z' },
    ];
    expect(sortTemplates(rows).map(row => row.label)).toEqual(['Pinned', 'Often later', 'Often', 'Rare']);
  });

  it('scales a portion, stays idempotent, and keeps the slot on its owner', async () => {
    const slot = await createTemplate(userId, {
      label: 'Test fluid',
      payload: { itemName: 'Test fluid', waterOz: 16, protein: 40, calories: 100, ingredientFlags: ['added-sugar'] },
    }, opts());

    const half = await consumeTemplate(userId, slot.id, {
      idempotencyKey: 'half-1',
      portionMultiplier: 0.5,
    }, opts());
    expect(half.idempotentReplay).toBe(false);
    expect(half.hydration.addedOz).toBe(8);
    expect(half.hydration.ounces).toBe(8);
    expect(half.hydration.percent).toBe(8);
    expect(half.protein.addedGrams).toBe(20);
    expect(half.protein.grams).toBe(20);
    expect(half.entry.dietFlags).toEqual([]);

    const again = await consumeTemplate(userId, slot.id, {
      idempotencyKey: 'half-1',
      portionMultiplier: 2,
    }, opts());
    expect(again.idempotentReplay).toBe(true);
    expect(again.entry.id).toBe(half.entry.id);

    const doubled = await consumeTemplate(userId, slot.id, {
      idempotencyKey: 'double-1',
      portionMultiplier: 2,
    }, opts());
    expect(doubled.hydration.addedOz).toBe(32);
    expect(doubled.protein.addedGrams).toBe(80);

    const day = await listConsumption(userId, half.entry.clientDate, opts());
    expect(day.entries).toHaveLength(2);
    expect(day.entries.map(entry => entry.waterOz)).toEqual([8, 32]);
    expect(day.entries.map(entry => entry.protein)).toEqual([20, 80]);

    const listed = await listTemplates(userId, opts());
    expect(listed[0].useCount).toBe(2);

    await expect(consumeTemplate('player-b', slot.id, { idempotencyKey: 'nope' }, opts()))
      .rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(updateTemplate('player-b', slot.id, { label: 'Taken' }, opts()))
      .rejects.toMatchObject({ status: 404 });
    await expect(deleteTemplate('player-b', slot.id, opts())).rejects.toMatchObject({ status: 404 });
    expect(await listTemplates('player-b', opts())).toEqual([]);
    expect((await listTemplates(userId, opts()))[0].label).toBe('Test fluid');

    await expect(consumeTemplate(userId, slot.id, { idempotencyKey: 'bad-portion', portionMultiplier: 3 }, opts()))
      .rejects.toBeInstanceOf(ConsumptionError);
  });

  it('passes caffeine and added sugar through the normal consumption effects', async () => {
    const slot = await createTemplate(userId, {
      label: 'Test brew',
      payload: {
        itemName: 'Test brew',
        waterOz: 8,
        caffeineMg: 95,
        addedSugarG: 10,
        ingredientFlags: ['added-sugar'],
      },
    }, opts());
    const logged = await consumeTemplate(userId, slot.id, { idempotencyKey: 'brew-1' }, opts());
    expect(names(logged.effectsApplied)).toEqual(expect.arrayContaining(['Caffeine Clarity', 'Sugar Rush']));
    expect(logged.entry.dietFlags).toContain('added-sugar');
    expect(logged.entry.effects).toBe(logged.effectsApplied);
  });

  it('saves a slot from an existing entry and undoes a fresh log', async () => {
    const logged = await logConsumption(userId, {
      itemName: 'Test fluid',
      waterOz: 16,
      consumedAt: '2026-12-01T15:00:00.000Z',
    }, { journal, notifySystem: false, authKind: 'user' });
    const slot = await createTemplate(userId, { entryId: logged.id, date: logged.clientDate }, opts());
    expect(slot.label).toBe('Test fluid');
    expect(slot.payload.waterOz).toBe(16);
    expect(slot.payload.ingredientFlags).toEqual([]);
    expect(slot.payload.itemName).toBe('Test fluid');

    const undone = await voidConsumption(userId, logged.id, { date: logged.clientDate }, { journal });
    expect(undone.voided).toBe(true);
    expect(undone.hydrationOz).toBe(0);
    const day = await listConsumption(userId, logged.clientDate, { journal });
    expect(day.entries).toHaveLength(0);

    const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    journal.rows.set(`${userId}:2026-11-01`, {
      user_id: userId,
      entry_date: '2026-11-01',
      food_log: [{ id: 'old-row', item: 'Test fluid', protein: 0, calories: 0, ts: old, loggedAt: old, waterOz: 8 }],
      hydration_oz: 8,
      protein_grams_logged: 0,
      meal_count: 0,
    });
    await expect(voidConsumption(userId, 'old-row', { date: '2026-11-01' }, { journal }))
      .rejects.toMatchObject({ status: 409, code: 'void_expired' });
    expect(journal.rows.get(`${userId}:2026-11-01`)?.food_log).toHaveLength(1);
  });
});
