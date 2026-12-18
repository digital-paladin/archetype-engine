import { FoodLogItem, JournalFoodDay } from './data/IDataService';
import { getDataService } from './data/dataService';
import { ConsumptionJournal, ConsumptionOptions } from './consumption.service';
import {
  MealMark,
  MealSplitSettings,
  MealSplitTarget,
  MealWindow,
  chicagoCivilDate,
  chicagoMonthWindow,
  chicagoWeekWindow,
  readStoredMealMarks,
  resolveMealTarget,
  suggestDirtyMeal,
  windowFromMarks,
} from './mealSplit';
import {
  MealSplitSettingsError,
  StoredMealSplitSettings,
  getMealSplitSettingsStore,
  MealSplitSettingsStore,
} from './mealSplit.store';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface MealSplitView {
  zone: 'America/Chicago';
  anchorDate: string;
  countedBy: 'meals';
  flexibleHandling: 'counted as clean and also shown on its own';
  portionHandling: 'marked items on one line are fractions of that one meal, scaled to at most 1';
  xpApplied: [];
  week: MealWindow;
  month: MealWindow;
  target: MealSplitTarget;
  settings: MealSplitSettings & { available: boolean; message: string | null };
}

export class MealSplitError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function journalOf(options: ConsumptionOptions): ConsumptionJournal {
  return options.journal ?? getDataService();
}

export function marksFromFoodDays(days: readonly JournalFoodDay[]): MealMark[] {
  const marks: MealMark[] = [];
  for (const day of days) {
    if (!DATE_RE.test(day.entry_date)) continue;
    for (const item of day.food_log ?? []) {
      marks.push(...readStoredMealMarks(item, day.entry_date));
    }
  }
  return marks;
}

export function mealQualitySuggestion(item: FoodLogItem): 'dirty' | null {
  return suggestDirtyMeal({
    itemName: item.item,
    notes: item.notes,
    buffValue: item.buffValue,
    addedSugarG: item.addedSugarG,
    dietFlags: item.dietFlags,
    ingredientFlags: item.ingredientFlags,
  }) ? 'dirty' : null;
}

async function loadDays(userId: string, options: ConsumptionOptions): Promise<JournalFoodDay[]> {
  const journal = journalOf(options);
  if (!journal.listJournalFoodDays) {
    throw new MealSplitError('meal_split_unavailable', 'Meal history is unavailable', 500);
  }
  return journal.listJournalFoodDays(userId);
}

async function loadSettings(
  userId: string,
  store: MealSplitSettingsStore,
): Promise<{ settings: MealSplitSettings; available: boolean; message: string | null }> {
  try {
    const row = await store.get(userId);
    return {
      available: true,
      message: null,
      settings: {
        campActive: row?.campActive ?? false,
        campCleanTargetPct: row?.campCleanTargetPct ?? null,
      },
    };
  } catch (error) {
    if (error instanceof MealSplitSettingsError && error.code === 'meal_split_settings_unavailable') {
      return {
        available: false,
        message: error.message,
        settings: { campActive: false, campCleanTargetPct: null },
      };
    }
    throw error;
  }
}

export async function readMealSplit(
  userId: string,
  date: string | undefined,
  options: ConsumptionOptions = {},
  store: MealSplitSettingsStore = getMealSplitSettingsStore(),
): Promise<MealSplitView> {
  const anchorDate = date && date.trim() ? date.trim() : chicagoCivilDate(options.now ?? new Date());
  if (!DATE_RE.test(anchorDate)) {
    throw new MealSplitError('invalid_meal_split', 'date must be YYYY-MM-DD', 400);
  }
  let weekBounds;
  let monthBounds;
  try {
    weekBounds = chicagoWeekWindow(anchorDate);
    monthBounds = chicagoMonthWindow(anchorDate);
  } catch {
    throw new MealSplitError('invalid_meal_split', 'date must be YYYY-MM-DD', 400);
  }
  const marks = marksFromFoodDays(await loadDays(userId, options));
  const loaded = await loadSettings(userId, store);
  return {
    zone: 'America/Chicago',
    anchorDate,
    countedBy: 'meals',
    flexibleHandling: 'counted as clean and also shown on its own',
    portionHandling: 'marked items on one line are fractions of that one meal, scaled to at most 1',
    xpApplied: [],
    week: windowFromMarks(marks, weekBounds),
    month: windowFromMarks(marks, monthBounds),
    target: resolveMealTarget(loaded.settings),
    settings: { ...loaded.settings, available: loaded.available, message: loaded.message },
  };
}

export function parseCampSettingsPatch(body: unknown, current: MealSplitSettings): MealSplitSettings {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new MealSplitError('invalid_meal_split', 'body must be an object', 400);
  }
  const record = body as Record<string, unknown>;
  const hasCamp = Object.prototype.hasOwnProperty.call(record, 'campActive');
  const hasPct = Object.prototype.hasOwnProperty.call(record, 'campCleanTargetPct');
  if (!hasCamp && !hasPct) {
    throw new MealSplitError('invalid_meal_split', 'Provide campActive or campCleanTargetPct', 400);
  }
  let campActive = current.campActive;
  if (hasCamp) {
    if (typeof record.campActive !== 'boolean') {
      throw new MealSplitError('invalid_meal_split', 'campActive must be true or false', 400);
    }
    campActive = record.campActive;
  }
  let campCleanTargetPct = current.campCleanTargetPct;
  if (hasPct) campCleanTargetPct = readCampPct(record.campCleanTargetPct);
  return { campActive, campCleanTargetPct };
}

function readCampPct(value: unknown): number | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 100) {
    throw new MealSplitError(
      'invalid_meal_split',
      'campCleanTargetPct must be a number between 0 and 100, or null',
      400,
    );
  }
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded - value) > 1e-9) {
    throw new MealSplitError('invalid_meal_split', 'campCleanTargetPct supports at most two decimal places', 400);
  }
  return rounded;
}

export async function saveMealSplitSettings(
  userId: string,
  body: unknown,
  options: { now?: Date; store?: MealSplitSettingsStore } = {},
): Promise<StoredMealSplitSettings> {
  const store = options.store ?? getMealSplitSettingsStore();
  let current: MealSplitSettings = { campActive: false, campCleanTargetPct: null };
  try {
    const existing = await store.get(userId);
    if (existing) {
      current = { campActive: existing.campActive, campCleanTargetPct: existing.campCleanTargetPct };
    }
  } catch (error) {
    if (error instanceof MealSplitSettingsError) throw error;
    throw error;
  }
  const next = parseCampSettingsPatch(body, current);
  try {
    return await store.upsert({
      userId,
      campActive: next.campActive,
      campCleanTargetPct: next.campCleanTargetPct,
      updatedAt: (options.now ?? new Date()).toISOString(),
    });
  } catch (error) {
    if (error instanceof MealSplitSettingsError) throw error;
    throw error;
  }
}

export function presentSettings(row: StoredMealSplitSettings): MealSplitSettings & { target: MealSplitTarget; xpApplied: [] } {
  const settings = { campActive: row.campActive, campCleanTargetPct: row.campCleanTargetPct };
  return { ...settings, target: resolveMealTarget(settings), xpApplied: [] };
}
