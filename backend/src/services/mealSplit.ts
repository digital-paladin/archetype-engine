import { addCalendarDays, detectDietFlags, localDateInZone } from './consumptionEffects';

/**
 * Clean / dirty / flexible meal split.
 *
 * A meal counts only when the player tapped a quality. Unmarked items
 * (water, coffee, a side logged beside the plate) are not meals.
 * Flexible meals are intentional fast carbs around a hard session.
 * They are shown on their own and left out of the clean/dirty share,
 * so they are not treated as junk and they do not inflate the clean share.
 * A half meal counts as 0.5 of the tapped quality only.
 * Weeks are Sunday through Saturday in America/Chicago, matching casual social XP.
 * Nothing here awards or removes XP.
 */

export const MEAL_SPLIT_ZONE = 'America/Chicago';
export const NORMAL_CLEAN_TARGET_PCT = 80;
export const NORMAL_DIRTY_TARGET_PCT = 20;

export const MEAL_QUALITIES = ['clean', 'dirty', 'flexible'] as const;
export type MealQuality = (typeof MEAL_QUALITIES)[number];
export type MealWeight = 0.5 | 1;

export interface MealMark {
  /** Civil date the meal was filed under, YYYY-MM-DD. */
  date: string;
  quality: MealQuality;
  weight: MealWeight;
}

export interface MealSplitTotals {
  clean: number;
  dirty: number;
  flexible: number;
  /** Clean + dirty. Flexible is not included. */
  judged: number;
  /** clean / judged. Null when nothing was judged. */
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
  /** True during camp when Paul has not supplied the tighter ratio. */
  campTargetPending: boolean;
  label: string;
}

export interface MealSplitSettings {
  campActive: boolean;
  campCleanTargetPct: number | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Heavy fried food. "fry" alone is not enough, so a stir-fry is not suggested. */
const FRIED_RE = /(?:^|[^a-z0-9])(?:deep[ -]?fried|fried|fries)(?:[^a-z0-9]|$)/i;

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

/** Sum marks whose civil date is inside [startDate, endExclusive). */
export function tallyMealSplit(marks: readonly MealMark[], startDate: string, endExclusive: string): MealSplitTotals {
  let clean = 0;
  let dirty = 0;
  let flexible = 0;
  for (const mark of marks) {
    if (mark.date < startDate || mark.date >= endExclusive) continue;
    const weight: MealWeight = mark.weight === 0.5 ? 0.5 : 1;
    if (mark.quality === 'clean') clean += weight;
    else if (mark.quality === 'dirty') dirty += weight;
    else flexible += weight;
  }
  const judged = clean + dirty;
  if (judged === 0) {
    return { clean, dirty, flexible, judged: 0, cleanShare: null, dirtyShare: null };
  }
  return {
    clean,
    dirty,
    flexible,
    judged,
    cleanShare: clean / judged,
    dirtyShare: dirty / judged,
  };
}

export function windowFromMarks(
  marks: readonly MealMark[],
  bounds: { startDate: string; throughDate: string; endExclusive: string },
): MealWindow {
  return { ...bounds, ...tallyMealSplit(marks, bounds.startDate, bounds.endExclusive) };
}

/**
 * Suggest dirty from flags the logger already records, plus fried wording.
 * This is a hint. It is not stored and it does not count as a meal.
 */
export function suggestDirtyMeal(input: {
  itemName?: string | null;
  notes?: string | null;
  buffValue?: string | null;
  addedSugarG?: number | null;
  dietFlags?: readonly string[] | null;
}): boolean {
  const flags = new Set(input.dietFlags ?? []);
  if ((input.addedSugarG ?? 0) > 0) flags.add('added-sugar');
  const text = `${input.itemName ?? ''} ${input.notes ?? ''} ${input.buffValue ?? ''}`;
  for (const flag of detectDietFlags(input.itemName ?? '', text)) flags.add(flag);
  if (flags.has('seed-oil') || flags.has('added-sugar')) return true;
  return FRIED_RE.test(text);
}

export function readStoredMealMark(
  item: { mealQuality?: unknown; mealWeight?: unknown },
  date: string,
): MealMark | null {
  if (!isMealQuality(item.mealQuality)) return null;
  const weight: MealWeight = item.mealWeight === 0.5 ? 0.5 : 1;
  return { date, quality: item.mealQuality, weight };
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
  if (settings.campCleanTargetPct == null) {
    return {
      mode: 'camp',
      cleanTargetPct: null,
      dirtyTargetPct: null,
      campTargetPending: true,
      label: "Camp target needs Paul's number",
    };
  }
  const clean = settings.campCleanTargetPct;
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
