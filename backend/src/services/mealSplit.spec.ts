import {
  chicagoCivilDate,
  chicagoMonthWindow,
  chicagoWeekWindow,
  platePortions,
  resolveMealTarget,
  suggestDirtyMeal,
  tallyMealSplit,
  type MealMark,
} from './mealSplit';

function mark(date: string, quality: MealMark['quality'], share: MealMark['share'] = 1): MealMark {
  return { date, quality, share };
}

describe('meal split math', () => {
  it('counts meals, ignores unmarked lines, and keeps a half meal at 0.5 of the tapped quality', () => {
    const totals = tallyMealSplit([
      mark('2026-12-07', 'clean'),
      mark('2026-12-08', 'clean'),
      mark('2026-12-09', 'dirty', 0.5),
      mark('2026-12-10', 'flexible'),
    ], '2026-12-06', '2026-12-13');

    expect(totals).toEqual({
      clean: 2,
      dirty: 0.5,
      flexible: 1,
      judged: 3.5,
      cleanShare: 3 / 3.5,
      dirtyShare: 0.5 / 3.5,
    });
  });

  it('rolls item shares on one plate up to one meal and counts flexible as clean', () => {
    const portions = platePortions({
      mealItems: [
        { name: 'chicken', quality: 'clean', share: 0.5 },
        { name: 'rice', quality: 'flexible', share: 0.3 },
        { name: 'sauce', quality: 'dirty', share: 0.2 },
        { name: 'water', quality: null, share: null },
      ],
    });
    const totals = tallyMealSplit(portions.map(portion => ({ date: '2026-12-07', ...portion })), '2026-12-06', '2026-12-13');
    expect(totals.clean).toBeCloseTo(0.5, 10);
    expect(totals.flexible).toBeCloseTo(0.3, 10);
    expect(totals.dirty).toBeCloseTo(0.2, 10);
    expect(totals.judged).toBeCloseTo(1, 10);
    expect(totals.cleanShare).toBeCloseTo(0.8, 10);
    expect(totals.dirtyShare).toBeCloseTo(0.2, 10);
  });

  it('scales item shares that sum past 1 so the plate stays one meal', () => {
    const portions = platePortions({
      mealQuality: 'clean',
      mealShare: 1,
      mealItems: [
        { name: 'a', quality: 'clean', share: 0.8 },
        { name: 'b', quality: 'dirty', share: 0.8 },
      ],
    });
    expect(portions).toEqual([
      { quality: 'clean', share: 0.5 },
      { quality: 'dirty', share: 0.5 },
    ]);
    const totals = tallyMealSplit(portions.map(portion => ({ date: '2026-12-07', ...portion })), '2026-12-06', '2026-12-13');
    expect(totals.judged).toBe(1);
    expect(totals.cleanShare).toBe(0.5);
    expect(totals.dirtyShare).toBe(0.5);
  });

  it('uses a fine line share when the plate has no item marks', () => {
    const portions = platePortions({ mealQuality: 'dirty', mealShare: 0.1 });
    expect(portions).toEqual([{ quality: 'dirty', share: 0.1 }]);
  });

  it('does not add the other half of a partly off meal to the opposite bucket', () => {
    const totals = tallyMealSplit([
      mark('2026-12-07', 'clean'),
      mark('2026-12-07', 'dirty', 0.5),
    ], '2026-12-06', '2026-12-13');

    expect(totals.clean).toBe(1);
    expect(totals.dirty).toBe(0.5);
    expect(totals.judged).toBe(1.5);
    expect(totals.cleanShare).toBeCloseTo(1 / 1.5, 10);
    expect(totals.dirtyShare).toBeCloseTo(0.5 / 1.5, 10);
  });

  it('counts flexible portions as clean, including a half flexible portion', () => {
    const onlyFlexible = tallyMealSplit([
      mark('2026-12-07', 'flexible'),
      mark('2026-12-08', 'flexible', 0.5),
    ], '2026-12-06', '2026-12-13');
    expect(onlyFlexible.flexible).toBe(1.5);
    expect(onlyFlexible.clean).toBe(0);
    expect(onlyFlexible.judged).toBe(1.5);
    expect(onlyFlexible.cleanShare).toBe(1);
    expect(onlyFlexible.dirtyShare).toBe(0);

    const withDirty = tallyMealSplit([
      mark('2026-12-07', 'dirty'),
      mark('2026-12-08', 'flexible', 0.5),
    ], '2026-12-06', '2026-12-13');
    expect(withDirty.dirty).toBe(1);
    expect(withDirty.flexible).toBe(0.5);
    expect(withDirty.judged).toBe(1.5);
    expect(withDirty.cleanShare).toBeCloseTo(0.5 / 1.5, 10);
    expect(withDirty.dirtyShare).toBeCloseTo(1 / 1.5, 10);
  });

  it('returns null shares when the window has no judged meals', () => {
    expect(tallyMealSplit([], '2026-12-06', '2026-12-13')).toMatchObject({
      clean: 0,
      dirty: 0,
      flexible: 0,
      judged: 0,
      cleanShare: null,
      dirtyShare: null,
    });
  });

  it('does not let meals outside the window change the split', () => {
    const totals = tallyMealSplit([
      mark('2026-12-05', 'dirty'),
      mark('2026-12-06', 'clean'),
      mark('2026-12-13', 'dirty'),
    ], '2026-12-06', '2026-12-13');
    expect(totals.clean).toBe(1);
    expect(totals.dirty).toBe(0);
    expect(totals.dirtyShare).toBe(0);
  });
});

describe('America/Chicago week and month boundaries', () => {
  it('maps the Chicago midnight that is still the previous UTC evening', () => {
    expect(chicagoCivilDate(new Date('2026-12-06T05:59:00.000Z'))).toBe('2026-12-05');
    expect(chicagoCivilDate(new Date('2026-12-06T06:00:00.000Z'))).toBe('2026-12-06');
  });

  it('starts the week on Sunday and keeps Saturday night in the week that is ending', () => {
    const saturdayNight = chicagoWeekWindow('2026-12-05');
    expect(saturdayNight).toEqual({
      startDate: '2026-11-29',
      throughDate: '2026-12-05',
      endExclusive: '2026-12-06',
    });

    const sundayMorning = chicagoWeekWindow('2026-12-06');
    expect(sundayMorning).toEqual({
      startDate: '2026-12-06',
      throughDate: '2026-12-12',
      endExclusive: '2026-12-13',
    });

    const saturdayMeal = tallyMealSplit([mark('2026-12-05', 'clean')], saturdayNight.startDate, saturdayNight.endExclusive);
    const sundayView = tallyMealSplit([mark('2026-12-05', 'clean')], sundayMorning.startDate, sundayMorning.endExclusive);
    expect(saturdayMeal.clean).toBe(1);
    expect(sundayView.clean).toBe(0);
  });

  it('rolls the month on the Chicago civil date, not the UTC date', () => {
    expect(chicagoCivilDate(new Date('2026-12-01T05:59:00.000Z'))).toBe('2026-11-30');
    expect(chicagoCivilDate(new Date('2026-12-01T06:00:00.000Z'))).toBe('2026-12-01');
    expect(chicagoCivilDate(new Date('2027-01-01T05:59:00.000Z'))).toBe('2026-12-31');
    expect(chicagoCivilDate(new Date('2027-01-01T06:00:00.000Z'))).toBe('2027-01-01');

    expect(chicagoMonthWindow('2026-11-30')).toEqual({
      startDate: '2026-11-01',
      throughDate: '2026-11-30',
      endExclusive: '2026-12-01',
    });
    expect(chicagoMonthWindow('2026-12-01')).toEqual({
      startDate: '2026-12-01',
      throughDate: '2026-12-31',
      endExclusive: '2027-01-01',
    });

    const november = chicagoMonthWindow('2026-11-30');
    const december = chicagoMonthWindow('2026-12-01');
    const lateNovember = tallyMealSplit([mark('2026-11-30', 'dirty', 0.5)], november.startDate, november.endExclusive);
    const sameMealInDecember = tallyMealSplit([mark('2026-11-30', 'dirty', 0.5)], december.startDate, december.endExclusive);
    expect(lateNovember.dirty).toBe(0.5);
    expect(sameMealInDecember.dirty).toBe(0);
  });

  it('keeps a Chicago Saturday and the following Sunday in one month and in different weeks', () => {
    const week = chicagoWeekWindow('2026-11-30');
    const month = chicagoMonthWindow('2026-11-30');
    expect(week).toEqual({ startDate: '2026-11-29', throughDate: '2026-12-05', endExclusive: '2026-12-06' });
    const marks = [mark('2026-11-30', 'clean'), mark('2026-12-01', 'dirty')];
    const weekTotals = tallyMealSplit(marks, week.startDate, week.endExclusive);
    const monthTotals = tallyMealSplit(marks, month.startDate, month.endExclusive);
    expect(weekTotals.clean).toBe(1);
    expect(weekTotals.dirty).toBe(1);
    expect(monthTotals.clean).toBe(1);
    expect(monthTotals.dirty).toBe(0);
  });

  it('uses the Chicago civil date across the March daylight-saving change', () => {
    expect(chicagoCivilDate(new Date('2026-03-08T07:59:00.000Z'))).toBe('2026-03-08');
    expect(chicagoCivilDate(new Date('2026-03-08T05:59:00.000Z'))).toBe('2026-03-07');
    expect(chicagoWeekWindow('2026-03-08').startDate).toBe('2026-03-08');
  });
});

describe('flexible suggestion and camp target', () => {
  it('suggests dirty from seed oil, added sugar, or a recorded fried flag, not from the word fries', () => {
    expect(suggestDirtyMeal({ itemName: 'Chicken', notes: 'canola oil glaze' })).toBe(true);
    expect(suggestDirtyMeal({ itemName: 'Soda', addedSugarG: 12 })).toBe(true);
    expect(suggestDirtyMeal({ dietFlags: ['added-sugar'] })).toBe(true);
    expect(suggestDirtyMeal({ ingredientFlags: ['fried'] })).toBe(true);
    expect(suggestDirtyMeal({ ingredientFlags: ['seed-oil'], itemName: 'Side' })).toBe(true);
    expect(suggestDirtyMeal({ itemName: 'French fries' })).toBe(false);
    expect(suggestDirtyMeal({ itemName: 'Fried chicken' })).toBe(false);
    expect(suggestDirtyMeal({ itemName: 'Stir-fry vegetables' })).toBe(false);
    expect(suggestDirtyMeal({ itemName: 'Home fries', notes: 'deep fried' })).toBe(false);
    expect(suggestDirtyMeal({ itemName: 'Avocado', dietFlags: ['avocado'] })).toBe(false);
    expect(suggestDirtyMeal({ itemName: 'White rice', notes: 'around the session' })).toBe(false);
  });

  it('keeps the normal target at 80/20 and defaults camp to 90/10', () => {
    expect(resolveMealTarget({ campActive: false, campCleanTargetPct: null })).toMatchObject({
      mode: 'normal',
      cleanTargetPct: 80,
      dirtyTargetPct: 20,
      campTargetPending: false,
      label: '80/20',
    });
    expect(resolveMealTarget({ campActive: true, campCleanTargetPct: null })).toEqual({
      mode: 'camp',
      cleanTargetPct: 90,
      dirtyTargetPct: 10,
      campTargetPending: false,
      label: '90/10 camp',
    });
    expect(resolveMealTarget({ campActive: true, campCleanTargetPct: 95 })).toMatchObject({
      mode: 'camp',
      cleanTargetPct: 95,
      dirtyTargetPct: 5,
      label: '95/5 camp',
    });
  });
});
