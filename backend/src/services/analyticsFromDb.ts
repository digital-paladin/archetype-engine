import { CharacterStats, XPHistoryEntry } from './data/IDataService';
import {
  parseSystemAlerts,
  type DayDisciplineData,
  type DisciplineSummary,
} from '../parser/analyticsParser';
import { addCalendarDays, calendarDaysNewestFirst } from './sleepHistoryCalendar';

/** Heatmap title is driven by recentEntries length; keep a trailing calendar window. */
export const HEATMAP_DAYS = 32;
/** Velocity / time-to-level lookback. Queried by date, not by xp_history row count. */
export const ANALYTICS_LOOKBACK_DAYS = 90;

/** ACM indices that feed Sage Paladin Discipline (see acm.config.ts). */
export const DISCIPLINE_ACM = {
  alcohol: 0,
  diet: 9,
  lust: 10,
} as const;

export interface AcmDayRecord {
  date: string;
  items: Record<number, boolean>;
}

/** Matches xpThresholdForLevel in character.routes.ts */
export function xpThresholdForLevel(level: number): number {
  return Math.max(100, Math.round(836 * level));
}

export function earnedAtDay(earnedAt: string | Date | number): string {
  return String(earnedAt).slice(0, 10);
}

export function chicagoToday(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

export function analyticsLookbackStart(today: string, lookbackDays = ANALYTICS_LOOKBACK_DAYS): string {
  return addCalendarDays(today, -(Math.max(1, lookbackDays) - 1));
}

function dateLabelFor(dateStr: string): string {
  const d = new Date(dateStr + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function emptyDisciplineSummary(): DisciplineSummary {
  return {
    entries: [],
    alcoholPassRate: 0,
    lustPassRate: 0,
    dietPassRate: 0,
    sweetsBreachCount: 0,
    redMeatBreachCount: 0,
    otherBreachCount: 0,
    disciplineScore: 0,
    alcoholStreak: 0,
    lustStreak: 0,
    dietStreak: 0,
    mixingEvents: 0,
  };
}

/**
 * Build a Sage Paladin Discipline summary from ACM day rows.
 * A checked item is a pass. An unchecked or missing item on a logged day is a breach.
 * Days with no ACM rows are omitted (unlogged), matching the retired sheet parser.
 */
export function buildDisciplineSummaryFromAcm(days: AcmDayRecord[]): DisciplineSummary {
  const entries: DayDisciplineData[] = [...days]
    .filter(day => day.items && Object.keys(day.items).length > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(day => {
      const alcohol = day.items[DISCIPLINE_ACM.alcohol] !== true;
      const lust    = day.items[DISCIPLINE_ACM.lust] !== true;
      const diet    = day.items[DISCIPLINE_ACM.diet] !== true;
      const breaches = {
        alcohol,
        lust,
        diet,
        sweets: false,
        redMeat: false,
        other: diet,
      };
      return {
        dateLabel: dateLabelFor(day.date),
        breaches,
        indulgenceCount: [alcohol, lust, diet].filter(Boolean).length,
      };
    });

  if (entries.length === 0) return emptyDisciplineSummary();

  const n = entries.length;
  const alcoholBreaches    = entries.filter(e => e.breaches.alcohol).length;
  const lustBreaches       = entries.filter(e => e.breaches.lust).length;
  const dietBreaches       = entries.filter(e => e.breaches.diet).length;
  const sweetsBreachCount  = entries.filter(e => e.breaches.sweets).length;
  const redMeatBreachCount = entries.filter(e => e.breaches.redMeat).length;
  const otherBreachCount   = entries.filter(e => e.breaches.other).length;
  const mixingEvents       = entries.filter(e => e.indulgenceCount >= 2).length;

  const alcoholPassRate = Math.round((1 - alcoholBreaches / n) * 100);
  const lustPassRate    = Math.round((1 - lustBreaches / n) * 100);
  const dietPassRate    = Math.round((1 - dietBreaches / n) * 100);
  const disciplineScore = Math.round(
    alcoholPassRate * 0.35 + lustPassRate * 0.30 + dietPassRate * 0.35
  );

  function streak(key: keyof DayDisciplineData['breaches']): number {
    let s = 0;
    for (const e of entries) { if (!e.breaches[key]) s++; else break; }
    return s;
  }

  return {
    entries,
    alcoholPassRate,
    lustPassRate,
    dietPassRate,
    sweetsBreachCount,
    redMeatBreachCount,
    otherBreachCount,
    disciplineScore,
    alcoholStreak: streak('alcohol'),
    lustStreak:    streak('lust'),
    dietStreak:    streak('diet'),
    mixingEvents,
  };
}

function groupHistoryByDay(history: XPHistoryEntry[]): Map<string, Record<string, number>> {
  const dayMap = new Map<string, Record<string, number>>();
  for (const entry of history) {
    const day = earnedAtDay(entry.earned_at);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!dayMap.has(day)) dayMap.set(day, {});
    const cm = dayMap.get(day)!;
    cm[entry.class_name] = (cm[entry.class_name] ?? 0) + (entry.xp_confirmed ?? 0);
  }
  return dayMap;
}

function entriesFromDayMap(
  dayMap: Map<string, Record<string, number>>,
  datesNewestFirst: string[],
) {
  return datesNewestFirst.map(dateStr => {
    const classXP = dayMap.get(dateStr) ?? {};
    const totalXP = Object.values(classXP).reduce((a, b) => a + b, 0);
    return { dateLabel: dateLabelFor(dateStr), classXP, totalXP };
  });
}

export function buildAnalyticsFromDb(
  history: XPHistoryEntry[],
  stats: CharacterStats[],
  maxEntries: number,
  today: string = chicagoToday(),
) {
  const dayMap = groupHistoryByDay(history);
  const heatmapDays = Math.min(HEATMAP_DAYS, Math.max(1, maxEntries));
  const heatmapDates = calendarDaysNewestFirst(today, heatmapDays);
  const recentEntries = entriesFromDayMap(dayMap, heatmapDates);

  const lookbackDates = calendarDaysNewestFirst(today, Math.max(1, maxEntries));
  const lookbackEntries = entriesFromDayMap(dayMap, lookbackDates);

  const classMap: Record<string, { totalXP: number; days: Set<string> }> = {};
  for (const entry of history) {
    const cls = entry.class_name;
    const day = earnedAtDay(entry.earned_at);
    if (!classMap[cls]) classMap[cls] = { totalXP: 0, days: new Set() };
    classMap[cls].totalXP += entry.xp_confirmed ?? 0;
    classMap[cls].days.add(day);
  }
  const projections: Record<string, {
    totalXP: number;
    daysTracked: number;
    avgDailyXP: number;
    avgWeeklyXP: number;
    projected6mo: number;
    projected12mo: number;
  }> = {};
  for (const [cls, data] of Object.entries(classMap)) {
    const daysTracked = Math.max(1, data.days.size);
    const avg = data.totalXP / daysTracked;
    projections[cls] = {
      totalXP:      data.totalXP,
      daysTracked,
      avgDailyXP:   Number(avg.toFixed(2)),
      avgWeeklyXP:  Number((avg * 7).toFixed(2)),
      projected6mo: Math.round(avg * 182.5),
      projected12mo: Math.round(avg * 365),
    };
  }

  const timeToLevel = stats.map(stat => {
    const avg      = projections[stat.class_name]?.avgDailyXP ?? 0;
    const xpNeeded = Math.max(0, xpThresholdForLevel(stat.level) - stat.current_xp);
    const days     = avg > 0 ? Math.ceil(xpNeeded / avg) : 9999;
    const projDate = new Date();
    projDate.setDate(projDate.getDate() + days);
    return {
      className:     stat.class_name,
      level:         stat.level,
      currentXP:     stat.current_xp,
      xpNeeded,
      avgDailyXP:    Number(avg.toFixed(2)),
      daysRemaining: days,
      projectedDate: days < 9999
        ? projDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
        : 'N/A',
      isInactive:    avg === 0,
    };
  });

  return {
    recentEntries,
    timeToLevel,
    projections,
    systemAlerts: parseSystemAlerts(lookbackEntries),
  };
}
