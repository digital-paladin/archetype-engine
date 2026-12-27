import {
  ANALYTICS_EMPTY_MSG,
  disciplineEntriesOf,
  hasDisciplineSummary,
} from './progression-analytics.component';

describe('ProgressionAnalyticsComponent empty copy', () => {
  it('does not blame the retired character-sheet parser', () => {
    expect(ANALYTICS_EMPTY_MSG).toBe('No XP history in the database yet');
    expect(ANALYTICS_EMPTY_MSG.toLowerCase()).not.toContain('character sheet');
  });
});

describe('ProgressionAnalyticsComponent discipline guard', () => {
  it('does not treat disciplineSummary: {} as iterable entries', () => {
    expect(hasDisciplineSummary({})).toBe(false);
    expect(disciplineEntriesOf({})).toEqual([]);
    expect(() => [...disciplineEntriesOf({})]).not.toThrow();
  });

  it('reads iterable discipline entries when the API returns a shaped summary', () => {
    const summary = {
      entries: [{
        dateLabel: 'Dec 26',
        breaches: { alcohol: false, lust: false, diet: false, sweets: false, redMeat: false, other: false },
        indulgenceCount: 0,
      }],
      alcoholPassRate: 100,
      lustPassRate: 100,
      dietPassRate: 100,
      sweetsBreachCount: 0,
      redMeatBreachCount: 0,
      otherBreachCount: 0,
      disciplineScore: 100,
      alcoholStreak: 1,
      lustStreak: 1,
      dietStreak: 1,
      mixingEvents: 0,
    };
    expect(hasDisciplineSummary(summary)).toBe(true);
    expect(disciplineEntriesOf(summary)).toHaveLength(1);
  });
});
