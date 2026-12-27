import {
  analyticsLookbackStart,
  buildAnalyticsFromDb,
  buildDisciplineSummaryFromAcm,
  emptyDisciplineSummary,
  HEATMAP_DAYS,
} from './analyticsFromDb';
import { CharacterStats, XPHistoryEntry } from './data/IDataService';

const sage: CharacterStats = {
  user_id: 'u1',
  class_name: 'Sage',
  level: 26,
  current_xp: 88,
  total_xp: 1000,
};

describe('buildAnalyticsFromDb', () => {
  it('returns timeToLevel from character_stats when xp_history is empty', () => {
    const payload = buildAnalyticsFromDb([], [sage], 90, '2026-12-26');
    expect(payload.recentEntries).toHaveLength(HEATMAP_DAYS);
    expect(payload.recentEntries[0].totalXP).toBe(0);
    expect(payload.recentEntries[0].dateLabel).toBe('Dec 26');
    expect(payload.recentEntries[HEATMAP_DAYS - 1].dateLabel).toBe('Nov 25');
    expect(payload.timeToLevel).toHaveLength(1);
    expect(payload.timeToLevel[0].className).toBe('Sage');
    expect(payload.timeToLevel[0].isInactive).toBe(true);
    expect(payload.timeToLevel[0].projectedDate).toBe('N/A');
  });

  it('groups history by earned_at day even if a Date-like string is longer', () => {
    const history: XPHistoryEntry[] = [{
      user_id: 'u1',
      earned_at: '2026-08-10T00:00:00.000Z',
      class_name: 'Sage',
      xp_pending: 0,
      xp_confirmed: 12,
    }];
    const payload = buildAnalyticsFromDb(history, [sage], 90, '2026-08-10');
    expect(payload.recentEntries[0].totalXP).toBe(12);
    expect(payload.timeToLevel[0].isInactive).toBe(false);
  });

  it('builds a trailing 32-day heatmap ending today, ignoring older xp_history days', () => {
    const history: XPHistoryEntry[] = [
      {
        user_id: 'u1',
        earned_at: '2026-04-30',
        class_name: 'Sage',
        xp_pending: 0,
        xp_confirmed: 40,
      },
      {
        user_id: 'u1',
        earned_at: '2026-12-26',
        class_name: 'Warrior',
        xp_pending: 0,
        xp_confirmed: 15,
      },
      {
        user_id: 'u1',
        earned_at: '2026-12-20',
        class_name: 'Sage',
        xp_pending: 0,
        xp_confirmed: 8,
      },
    ];
    const payload = buildAnalyticsFromDb(history, [sage], 90, '2026-12-26');
    expect(payload.recentEntries).toHaveLength(32);
    expect(payload.recentEntries[0]).toMatchObject({ dateLabel: 'Dec 26', totalXP: 15 });
    expect(payload.recentEntries.find(e => e.dateLabel === 'Dec 20')?.totalXP).toBe(8);
    expect(payload.recentEntries.some(e => e.dateLabel === 'Apr 30')).toBe(false);
    expect(analyticsLookbackStart('2026-12-26', 90)).toBe('2026-09-28');
  });
});

describe('buildDisciplineSummaryFromAcm', () => {
  it('returns a shaped empty summary when no ACM days exist', () => {
    expect(buildDisciplineSummaryFromAcm([])).toEqual(emptyDisciplineSummary());
    expect(Array.isArray(emptyDisciplineSummary().entries)).toBe(true);
  });

  it('scores alcohol, lust, and diet from ACM checks and exposes iterable entries', () => {
    const summary = buildDisciplineSummaryFromAcm([
      { date: '2026-12-26', items: { 0: true, 9: true, 10: true } },
      { date: '2026-12-25', items: { 0: false, 9: true, 10: true } },
    ]);
    expect(summary.entries).toHaveLength(2);
    expect(summary.entries[0].dateLabel).toBe('Dec 26');
    expect(summary.entries[0].indulgenceCount).toBe(0);
    expect(summary.entries[1].breaches.alcohol).toBe(true);
    expect(summary.alcoholPassRate).toBe(50);
    expect(summary.lustPassRate).toBe(100);
    expect(summary.dietPassRate).toBe(100);
    expect(summary.disciplineScore).toBe(83);
    expect(summary.alcoholStreak).toBe(1);
    expect([...summary.entries]).toHaveLength(2);
  });
});
