import { chicagoCivilDate } from './chicago-date';

describe('chicagoCivilDate', () => {
  it('keeps Saturday night Chicago on Saturday when UTC is already Sunday', () => {
    expect(chicagoCivilDate(new Date('2026-12-06T05:59:00.000Z'))).toBe('2026-12-05');
    expect(chicagoCivilDate(new Date('2026-12-06T06:00:00.000Z'))).toBe('2026-12-06');
  });

  it('rolls the month on the Chicago civil date', () => {
    expect(chicagoCivilDate(new Date('2026-12-01T05:59:00.000Z'))).toBe('2026-11-30');
    expect(chicagoCivilDate(new Date('2026-12-01T06:00:00.000Z'))).toBe('2026-12-01');
    expect(chicagoCivilDate(new Date('2027-01-01T05:59:00.000Z'))).toBe('2026-12-31');
    expect(chicagoCivilDate(new Date('2027-01-01T06:00:00.000Z'))).toBe('2027-01-01');
  });
});
