import { mapHumeHandoff } from './humeHandoff';

describe('mapHumeHandoff', () => {
  const handoff = {
    humeHandoffVersion: 1,
    readAt: '2026-11-09T18:00:00.000Z',
    bandLastDate: '2026-11-09',
    bodyUpdated: '2026-11-09T15:00:00.000Z',
    healthReportPeriod: '2026-11-03/2026-11-09',
    band: {
      steps: 20000,
      sleepMin: 480,
      hrBpm: 55,
      hrvMs: 42.5,
      stress: 18,
      bpCategory: 'Example',
      bpSystolicMmhg: 118,
      bpDiastolicMmhg: 76,
      spo2Pct: 98,
    },
    body: {
      weightLb: 180,
      leanMassLb: 120,
      skeletalMuscleMassLb: 50,
      fatMassLb: 36,
      bodyFatPct: 20,
      bmi: 24,
    },
    scores: {
      healthScore: 80,
      healthScoreMax: 100,
      recovery: 70,
      strain: 12,
      paceOfAging: 0.9,
      biologicalAgeYears: 30,
      chronologicalAgeYears: 40,
    },
    nutritionLoggedInHume: false,
    notes: 'synthetic fixture',
  };

  it('maps each YAML key onto a daily field or a body-composition field', () => {
    const mapped = mapHumeHandoff(handoff, {
      dailyKey: 'hume-daily:2026-11-09',
      bodyKey: 'hume-body:2026-11-09T15:00:00.000Z',
    });
    expect(mapped.humeHandoffVersion).toBe('1');
    expect(mapped.daily).toMatchObject({
      idempotencyKey: 'hume-daily:2026-11-09',
      source: 'hume',
      date: '2026-11-09',
      readAt: '2026-11-09T18:00:00.000Z',
      bandLastDate: '2026-11-09',
      steps: 20000,
      sleepMin: 480,
      hrBpm: 55,
      hrvMs: 42.5,
      stress: 18,
      bpCategory: 'Example',
      bpSystolicMmhg: 118,
      bpDiastolicMmhg: 76,
      spo2Pct: 98,
      healthScore: 80,
      healthScoreMax: 100,
      recovery: 70,
      strain: 12,
      paceOfAging: 0.9,
      biologicalAgeYears: 30,
      chronologicalAgeYears: 40,
      healthReportPeriod: '2026-11-03/2026-11-09',
      nutritionLoggedInHume: false,
      notes: 'synthetic fixture',
      sourceNote: 'humeHandoffVersion 1; healthReportPeriod 2026-11-03/2026-11-09',
    });
    expect(mapped.body).toMatchObject({
      idempotencyKey: 'hume-body:2026-11-09T15:00:00.000Z',
      source: 'hume',
      measuredAt: '2026-11-09T15:00:00.000Z',
      weightLb: 180,
      leanMassLb: 120,
      skeletalMuscleMassLb: 50,
      fatMassLb: 36,
      bodyFatPct: 20,
      bmi: 24,
      notes: 'synthetic fixture',
    });
    expect(mapped.daily).not.toHaveProperty('xp');
    expect(mapped.body).not.toHaveProperty('xp');
  });

  it('skips the scan when bodyUpdated is absent and skips the day when bandLastDate is absent', () => {
    const mapped = mapHumeHandoff({
      humeHandoffVersion: 1,
      readAt: '2026-11-09T18:00:00.000Z',
      body: { leanMassLb: 120 },
      band: { steps: 1000 },
    }, { dailyKey: 'day', bodyKey: 'scan' });
    expect(mapped.daily).toBeNull();
    expect(mapped.body).toBeNull();
  });
});
