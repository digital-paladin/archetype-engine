import { classesFromQuestsToday } from './dashboard.component';

describe('classesFromQuestsToday', () => {
  it('reads classes from the GET /api/quests/today object shape', () => {
    const classes = classesFromQuestsToday({
      success: true,
      date: '2026-12-26',
      classes: [{ name: 'Web App Developer', fields: [{ label: 'Job (TTI)', value: 'Ship' }] }],
    });
    expect(classes).toHaveLength(1);
    expect(classes[0].name).toBe('Web App Developer');
  });

  it('still accepts a bare array and returns [] for unexpected payloads', () => {
    expect(classesFromQuestsToday([{ name: 'Artist', fields: [] }])).toHaveLength(1);
    expect(classesFromQuestsToday(null)).toEqual([]);
    expect(classesFromQuestsToday({ success: true })).toEqual([]);
  });
});
