import { proteinGoalGrams, resolveConsumptionConfig } from '../config/consumptionEffects.config';
import { StatusEffect } from '../models/statusEffect';
import { FoodLogItem, JournalFoodDay } from './data/IDataService';
import { getDataService } from './data/dataService';
import { detectDietFlags } from './consumptionEffects';
import {
  AlcoholInput,
  ConsumptionError,
  ConsumptionInput,
  ConsumptionJournal,
  ConsumptionOptions,
  ConsumptionResult,
  SupplementInput,
  logConsumption,
} from './consumption.service';

/** Default page size for GET /api/consume/recent. */
export const DEFAULT_RECENT_LIMIT = 20;
/** Upper bound for `limit`. The list is grouped in memory from the existing food log. */
export const MAX_RECENT_LIMIT = 100;

export interface RecentConsumable {
  itemName: string;
  /** Portion text already stored on the row. Null when the food log has none. */
  portion: string | null;
  /** Serving text already stored on the row. Null when the food log has none. */
  serving: string | null;
  calories: number;
  protein: number;
  /** Present only when the stored JSON has carbs or carbsG. The logger does not write this. */
  carbs: number | null;
  /** Present only when the stored JSON has fat or fatG. The logger does not write this. */
  fat: number | null;
  waterOz: number;
  /** Milligrams. Same number as `caffeineMg`. */
  caffeine: number;
  caffeineMg: number;
  addedSugarG: number;
  totalSugarG: number | null;
  notes: string | null;
  lastConsumedAt: string;
  timesLogged: number;
  entryId: string | null;
  date: string;
  alcohol: AlcoholInput | null;
  supplements: SupplementInput[];
  dietFlags: string[];
  buffValue: string | null;
}

export interface RecentRelogResult {
  entry: ConsumptionResult;
  effectsApplied: StatusEffect[];
  hydration: { addedOz: number; ounces: number; goalOz: number; percent: number };
  protein: { addedGrams: number; grams: number; goalGrams: number; percent: number };
  calories: number;
  idempotentReplay: boolean;
}

interface Group {
  item: FoodLogItem;
  ms: number;
  iso: string;
  date: string;
  index: number;
  times: number;
}

/**
 * Collapse case and inner whitespace so "Test Brew" and "test  brew" are one item.
 * Punctuation stays, so a 12 oz pour and a different size stay distinct.
 */
export function normalizeConsumableName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseRecentLimit(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_RECENT_LIMIT;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_RECENT_LIMIT) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (parsed >= 1 && parsed <= MAX_RECENT_LIMIT) return parsed;
  }
  throw new ConsumptionError('invalid_recent', 'limit must be an integer from 1 to 100', 400);
}

function journalOf(options: ConsumptionOptions): ConsumptionJournal {
  return options.journal ?? getDataService();
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readOptionalNumber(raw: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function readOptionalText(raw: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function consumedWhen(item: FoodLogItem, day: string): { ms: number; iso: string } {
  const stamps = [item.ts, item.loggedAt];
  for (const stamp of stamps) {
    if (typeof stamp !== 'string' || !stamp) continue;
    const ms = Date.parse(stamp);
    if (Number.isFinite(ms)) return { ms, iso: new Date(ms).toISOString() };
  }
  const dayMs = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isFinite(dayMs)) return { ms: dayMs, iso: new Date(dayMs).toISOString() };
  return { ms: 0, iso: new Date(0).toISOString() };
}

function isNewer(candidate: Group, current: Group): boolean {
  if (candidate.ms !== current.ms) return candidate.ms > current.ms;
  if (candidate.date !== current.date) return candidate.date > current.date;
  return candidate.index > current.index;
}

function flagsFor(itemName: string, notes: string | null, buffValue: string | null, addedSugarG: number): string[] {
  const flags = detectDietFlags(itemName, `${notes ?? ''} ${buffValue ?? ''}`);
  if (addedSugarG > 0) flags.push('added-sugar');
  return flags;
}

function readAlcohol(item: FoodLogItem): AlcoholInput | null {
  const alcohol = item.alcohol;
  if (!alcohol) return null;
  const volumeOz = finite(alcohol.volumeOz);
  const abvPercent = finite(alcohol.abvPercent);
  if (volumeOz <= 0 || abvPercent <= 0 || abvPercent > 100) return null;
  return { volumeOz, abvPercent };
}

function readSupplements(item: FoodLogItem): SupplementInput[] {
  if (!Array.isArray(item.supplements)) return [];
  const supplements: SupplementInput[] = [];
  for (const entry of item.supplements) {
    const key = typeof entry?.key === 'string' ? entry.key.trim().toLowerCase() : '';
    const amount = finite(entry?.amount);
    if (!key || amount <= 0) continue;
    const supplement: SupplementInput = { key, amount };
    if (typeof entry.unit === 'string' && entry.unit.trim()) supplement.unit = entry.unit.trim();
    supplements.push(supplement);
  }
  return supplements;
}

function presentGroup(group: Group): RecentConsumable {
  const item = group.item;
  const raw = item as FoodLogItem & Record<string, unknown>;
  const itemName = typeof item.item === 'string' ? item.item.trim() : '';
  const notes = typeof item.notes === 'string' && item.notes.trim() ? item.notes.trim() : null;
  const buffValue = typeof item.buffValue === 'string' && item.buffValue.trim() ? item.buffValue.trim() : null;
  const addedSugarG = finite(item.addedSugarG);
  const caffeineMg = finite(item.caffeineMg);
  const entryId = typeof item.id === 'string' && item.id.trim() ? item.id : null;
  return {
    itemName,
    portion: readOptionalText(raw, ['portion', 'portionLabel', 'servingSize']),
    serving: readOptionalText(raw, ['serving', 'servingSize']),
    calories: finite(item.calories),
    protein: finite(item.protein),
    carbs: readOptionalNumber(raw, ['carbs', 'carbsG']),
    fat: readOptionalNumber(raw, ['fat', 'fatG']),
    waterOz: finite(item.waterOz),
    caffeine: caffeineMg,
    caffeineMg,
    addedSugarG,
    totalSugarG: item.totalSugarG == null ? null : finite(item.totalSugarG),
    notes,
    lastConsumedAt: group.iso,
    timesLogged: group.times,
    entryId,
    date: group.date,
    alcohol: readAlcohol(item),
    supplements: readSupplements(item),
    dietFlags: flagsFor(itemName, notes, buffValue, addedSugarG),
    buffValue,
  };
}

async function loadDays(userId: string, options: ConsumptionOptions): Promise<JournalFoodDay[]> {
  const journal = journalOf(options);
  if (!journal.listJournalFoodDays) {
    throw new ConsumptionError('recent_unavailable', 'Consumption history is unavailable', 500);
  }
  return journal.listJournalFoodDays(userId);
}

/** Every distinct consumable, newest last-use first. Read-only. */
export async function collectRecentConsumables(
  userId: string,
  options: ConsumptionOptions = {},
): Promise<RecentConsumable[]> {
  const days = await loadDays(userId, options);
  const groups = new Map<string, Group>();
  for (const day of days) {
    const log = Array.isArray(day.food_log) ? day.food_log : [];
    log.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const rawName = typeof item.item === 'string' ? item.item : '';
      const key = normalizeConsumableName(rawName);
      if (!key) return;
      const when = consumedWhen(item, day.entry_date);
      const prev = groups.get(key);
      const times = (prev?.times ?? 0) + 1;
      const candidate: Group = {
        item,
        ms: when.ms,
        iso: when.iso,
        date: day.entry_date,
        index,
        times,
      };
      if (!prev || isNewer(candidate, prev)) groups.set(key, candidate);
      else prev.times = times;
    });
  }
  return [...groups.values()]
    .sort((a, b) => b.ms - a.ms || b.date.localeCompare(a.date) || b.index - a.index || a.item.item.localeCompare(b.item.item))
    .map(presentGroup);
}

export async function listRecentConsumables(
  userId: string,
  limit: unknown = DEFAULT_RECENT_LIMIT,
  options: ConsumptionOptions = {},
): Promise<RecentConsumable[]> {
  const capped = parseRecentLimit(limit);
  const items = await collectRecentConsumables(userId, options);
  return items.slice(0, capped);
}

function readItemName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ConsumptionError('invalid_recent', 'itemName is required (1–200 characters)', 400);
  }
  const itemName = value.trim();
  if (!itemName || itemName.length > 200) {
    throw new ConsumptionError('invalid_recent', 'itemName is required (1–200 characters)', 400);
  }
  return itemName;
}

function readIdempotencyKey(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ConsumptionError('invalid_recent', 'idempotencyKey is required (1–200 characters)', 400);
  }
  const key = value.trim();
  if (!key || key.length > 200 || /[\r\n]/.test(key)) {
    throw new ConsumptionError('invalid_recent', 'idempotencyKey is required (1–200 characters)', 400);
  }
  return key;
}

function readClientDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ConsumptionError('invalid_recent', 'clientDate must be YYYY-MM-DD', 400);
  }
  return value;
}

function percent(current: number, goal: number): number {
  if (!(goal > 0) || !(current > 0)) return 0;
  return Math.round((current / goal) * 100);
}

function presentRelog(logged: ConsumptionResult, copied: RecentConsumable): RecentRelogResult {
  const cfg = resolveConsumptionConfig();
  const goalOz = cfg.hydration.goalOz;
  const goalGrams = proteinGoalGrams(cfg);
  const ounces = logged.hydrationOz ?? 0;
  return {
    entry: logged,
    effectsApplied: logged.effects,
    hydration: {
      addedOz: copied.waterOz,
      ounces,
      goalOz,
      percent: percent(ounces, goalOz),
    },
    protein: {
      addedGrams: copied.protein,
      grams: logged.proteinGrams,
      goalGrams,
      percent: percent(logged.proteinGrams, goalGrams),
    },
    calories: copied.calories,
    idempotentReplay: logged.idempotentReplay,
  };
}

/**
 * Copy the newest stored row for this item and log it again at `now`.
 * `logConsumption` runs the diet-flag and status-effect pipeline. This does not award XP.
 * A client `consumedAt` is ignored so the new row is stamped with the server clock.
 */
export async function relogRecentConsumable(
  userId: string,
  body: {
    itemName?: unknown;
    idempotencyKey?: unknown;
    clientDate?: unknown;
    /** Ignored. The new row is stamped with the server clock. */
    consumedAt?: unknown;
  },
  options: ConsumptionOptions = {},
): Promise<RecentRelogResult> {
  const itemName = readItemName(body?.itemName);
  const idempotencyKey = readIdempotencyKey(body?.idempotencyKey);
  const clientDate = readClientDate(body?.clientDate);
  const items = await collectRecentConsumables(userId, options);
  const key = normalizeConsumableName(itemName);
  const match = items.find(item => normalizeConsumableName(item.itemName) === key);
  if (!match) throw new ConsumptionError('not_found', 'No recent consumable matches that item', 404);

  const now = options.now ?? new Date();
  const input: ConsumptionInput = {
    idempotencyKey,
    itemName: match.itemName,
    protein: match.protein,
    calories: match.calories,
    waterOz: match.waterOz,
    caffeineMg: match.caffeineMg,
    addedSugarG: match.addedSugarG,
    totalSugarG: match.totalSugarG,
    alcohol: match.alcohol,
    supplements: match.supplements,
    ...(match.notes ? { notes: match.notes } : {}),
    ...(match.buffValue ? { buffValue: match.buffValue } : {}),
    ...(clientDate ? { clientDate } : {}),
  };
  const logged = await logConsumption(userId, input, {
    notifySystem: false,
    authKind: options.authKind ?? 'user',
    now,
    journal: options.journal,
    config: options.config,
  });
  return presentRelog(logged, match);
}
