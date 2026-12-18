import { addCalendarDays, detectDietFlags, localDateInZone } from './consumptionEffects';

/**
 * Clean / dirty / flexible meal split.
 *
 * A consumption line is one plate. Items on that line are portions of one meal.
 * A mark counts only when the player tapped a quality. Flexible portions count
 * as clean in the share and are also shown on their own.
 * Weeks are Sunday through Saturday in America/Chicago.
 * Nothing here awards or removes XP.
 */

export const MEAL_SPLIT_ZONE = 'America/Chicago';
export const NORMAL_CLEAN_TARGET_PCT = 80;
export const NORMAL_DIRTY_TARGET_PCT = 20;
/** Paul's camp ratio. Used when camp is on and no other percent is stored. */
export const CAMP_CLEAN_TARGET_PCT = 90;
export const CAMP_DIRTY_TARGET_PCT = 10;
export const MAX_PLATE_ITEMS = 12;

export const MEAL_QUALITIES = ['clean', 'dirty', 'flexible'] as const;
export type MealQuality = (typeof MEAL_QUALITIES)[number];

export interface MealPlateItem {
  name: string;
  quality: MealQuality | null;
  /** Fraction of this one plate, from 0.0001 to 1. Null when the item is not marked. */
  share: number | null;
}

export interface MealMark {
  /** Civil date the meal was filed under, YYYY-MM-DD. */
  date: string;
  quality: MealQuality;
  /** Fraction of one meal. A plate's marked items are scaled so they sum to at most 1. */
  share: number;
}

export interface MealSplitTotals {
  /** Portions tapped clean. Flexible is not included in this count. */
  clean: number;
  dirty: number;
  /** Shown on its own. Also included in cleanShare. */
  flexible: number;
  /** Clean + flexible + dirty. */
  judged: number;
  /** (clean + flexible) / judged. Null when nothing was judged. */
  cleanShare: number | null;
  /** dirty / judged. Null when nothing was judged. */
  dirtyShare: number | null;
}

export interface MealWindow extends MealSplitTotals {
  startDate: string;
  /** Last civil date inside the window. */
  throughDate: string;
  /** First civil date after the window. */
  endExclusive: string;
}

export interface MealSplitTarget {
  mode: 'normal' | 'camp';
  cleanTargetPct: number | null;
  dirtyTargetPct: number | null;
  /** Kept for the response shape. Camp now defaults to 90/10, so this is false. */
  campTargetPending: boolean;
  label: string;
}

export interface MealSplitSettings {
  campActive: boolean;
  campCleanTargetPct: number | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DIRTY_HINT_FLAGS = new Set(['seed-oil', 'added-sugar', 'fried']);

export function isMealQuality(value: unknown): value is MealQuality {
  return value === 'clean' || value === 'dirty' || value === 'flexible';
}

export function chicagoCivilDate(instant: Date): string {
  return localDateInZone(instant, MEAL_SPLIT_ZONE);
}

export function assertCivilDate(date: string): string {
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) {
    throw new Error('date must be YYYY-MM-DD');
  }
  const [year, month, day] = date.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day, 12));
  const back = probe.toISOString().slice(0, 10);
  if (back !== date) throw new Error('date must be YYYY-MM-DD');
  return date;
}

/** Week that contains `civilDate`. Sunday through Saturday, America/Chicago calendar dates. */
export function chicagoWeekWindow(civilDate: string): { startDate: string; throughDate: string; endExclusive: string } {
  const date = assertCivilDate(civilDate);
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  const startDate = addCalendarDays(date, -weekday);
  const endExclusive = addCalendarDays(startDate, 7);
  return { startDate, throughDate: addCalendarDays(endExclusive, -1), endExclusive };
}

export function chicagoMonthWindow(civilDate: string): { startDate: string; throughDate: string; endExclusive: string } {
  const date = assertCivilDate(civilDate);
  const [year, month] = date.split('-').map(Number);
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const endExclusive = month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return { startDate, throughDate: addCalendarDays(endExclusive, -1), endExclusive };
}

export function emptyMealSplit(): MealSplitTotals {
  return { clean: 0, dirty: 0, flexible: 0, judged: 0, cleanShare: null, dirtyShare: null };
}

/** Sum marks whose civil date is inside [startDate, endExclusive). Flexible counts as clean. */
export function tallyMealSplit(marks: readonly MealMark[], startDate: string, endExclusive: string): MealSplitTotals {
  let clean = 0;
  let dirty = 0;
  let flexible = 0;
  for (const mark of marks) {
    if (mark.date < startDate || mark.date >= endExclusive) continue;
    const share = normalizeShare(mark.share);
    if (share == null) continue;
    if (mark.quality === 'dirty') dirty += share;
    else if (mark.quality === 'flexible') flexible += share;
    else clean += share;
  }
  const judged = clean + flexible + dirty;
  if (judged === 0) {
    return { clean, dirty, flexible, judged: 0, cleanShare: null, dirtyShare: null };
  }
  return {
    clean,
    dirty,
    flexible,
    judged,
    cleanShare: (clean + flexible) / judged,
    dirtyShare: dirty / judged,
  };
}

/**
 * Portions of one plate.
 * Marked items on the line are the plate. Their shares are scaled to sum to at most 1,
 * so one line cannot count as more than one meal. If no item is marked, the line-level
 * tap is that one portion. Unmarked lines and unmarked items add nothing.
 */
export function platePortions(input: {
  mealQuality?: unknown;
  mealShare?: unknown;
  mealWeight?: unknown;
  mealItems?: unknown;
}): Array<{ quality: MealQuality; share: number }> {
  const items = readPlateItems(input.mealItems);
  const marked: Array<{ quality: MealQuality; share: number }> = [];
  for (const item of items) {
    if (item.quality != null && item.share != null) marked.push({ quality: item.quality, share: item.share });
  }
  if (marked.length > 0) return scaleToOneMeal(marked);
  if (!isMealQuality(input.mealQuality)) return [];
  const share = normalizeShare(input.mealShare ?? input.mealWeight ?? 1) ?? 1;
  return [{ quality: input.mealQuality, share }];
}

export function scaleToOneMeal(
  portions: readonly { quality: MealQuality; share: number }[],
): Array<{ quality: MealQuality; share: number }> {
  const sum = portions.reduce((total, portion) => total + portion.share, 0);
  if (sum <= 1) return portions.map(portion => ({ ...portion }));
  return portions.map(portion => ({ quality: portion.quality, share: portion.share / sum }));
}

/** A share of one meal: greater than 0, at most 1, at most four decimal places. */
export function normalizeShare(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1) return null;
  const rounded = Math.round(parsed * 10000) / 10000;
  if (Math.abs(rounded - parsed) > 1e-8) return null;
  return rounded;
}

export function windowFromMarks(
  marks: readonly MealMark[],
  bounds: { startDate: string; throughDate: string; endExclusive: string },
): MealWindow {
  return { ...bounds, ...tallyMealSplit(marks, bounds.startDate, bounds.endExclusive) };
}

/**
 * Suggest dirty from recorded flags and ingredient data.
 * Seed oil, added sugar, or an explicit fried flag. A name that merely says
 * fries, fry, or fried is not enough. This hint is not stored and does not count.
 */
export function suggestDirtyMeal(input: {
  itemName?: string | null;
  notes?: string | null;
  buffValue?: string | null;
  addedSugarG?: number | null;
  dietFlags?: readonly string[] | null;
  ingredientFlags?: readonly string[] | null;
}): boolean {
  const flags = new Set<string>([...(input.dietFlags ?? []), ...(input.ingredientFlags ?? [])]);
  if ((input.addedSugarG ?? 0) > 0) flags.add('added-sugar');
  const text = `${input.itemName ?? ''} ${input.notes ?? ''} ${input.buffValue ?? ''}`;
  for (const flag of detectDietFlags(input.itemName ?? '', text)) flags.add(flag);
  for (const flag of flags) {
    if (DIRTY_HINT_FLAGS.has(flag)) return true;
  }
  return false;
}

export function validateMealItems(value: unknown): { ok: true; items: MealPlateItem[] } | { ok: false; message: string } {
  if (!Array.isArray(value)) return { ok: false, message: 'mealItems must be an array' };
  if (value.length > MAX_PLATE_ITEMS) {
    return { ok: false, message: `mealItems accepts at most ${MAX_PLATE_ITEMS} items` };
  }
  const items: MealPlateItem[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return { ok: false, message: 'each meal item needs a name' };
    const record = entry as { name?: unknown; quality?: unknown; share?: unknown };
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name || name.length > 80 || /[\r\n]/.test(name)) {
      return { ok: false, message: 'each meal item name must be 1–80 characters' };
    }
    if (record.quality != null && record.quality !== '' && !isMealQuality(record.quality)) {
      return { ok: false, message: 'meal item quality must be clean, dirty, flexible, or null' };
    }
    const quality = isMealQuality(record.quality) ? record.quality : null;
    if (!quality) {
      items.push({ name, quality: null, share: null });
      continue;
    }
    const share = normalizeShare(record.share);
    if (share == null) return { ok: false, message: 'a marked meal item needs a share from 0.0001 to 1' };
    items.push({ name, quality, share });
  }
  return { ok: true, items };
}

export function readPlateItems(value: unknown): MealPlateItem[] {
  if (!Array.isArray(value)) return [];
  const items: MealPlateItem[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { name?: unknown; quality?: unknown; share?: unknown };
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) continue;
    const quality = isMealQuality(record.quality) ? record.quality : null;
    const share = quality ? normalizeShare(record.share) : null;
    items.push({ name, quality, share: quality ? share : null });
  }
  return items;
}

export function readStoredMealMarks(
  item: { mealQuality?: unknown; mealShare?: unknown; mealWeight?: unknown; mealItems?: unknown },
  date: string,
): MealMark[] {
  return platePortions(item).map(portion => ({ date, quality: portion.quality, share: portion.share }));
}

export function resolveMealTarget(settings: MealSplitSettings): MealSplitTarget {
  if (!settings.campActive) {
    return {
      mode: 'normal',
      cleanTargetPct: NORMAL_CLEAN_TARGET_PCT,
      dirtyTargetPct: NORMAL_DIRTY_TARGET_PCT,
      campTargetPending: false,
      label: '80/20',
    };
  }
  const clean = settings.campCleanTargetPct ?? CAMP_CLEAN_TARGET_PCT;
  const dirty = Math.round((100 - clean) * 100) / 100;
  return {
    mode: 'camp',
    cleanTargetPct: clean,
    dirtyTargetPct: dirty,
    campTargetPending: false,
    label: `${trimNumber(clean)}/${trimNumber(dirty)} camp`,
  };
}

function trimNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}
