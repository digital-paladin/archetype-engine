import { DEFAULT_PROTEIN_FLOOR_GRAMS, PROTEIN_FLOOR_ENV, resolveProteinFloorGrams } from '../config/trainingCheckin.config';
import {
  linkedPainRegions,
  parseCheckinBody,
  proteinRemainingGrams,
  proteinTotalGrams,
  selectCheckinObjective,
  TRAINING_CHECKIN_XP_PROPOSAL,
  trainingCheckinQuestKey,
  TrainingCheckinError,
} from './trainingCheckin';

const NOW = new Date('2026-12-01T18:00:00.000Z');

describe('protein floor', () => {
  const previous = process.env[PROTEIN_FLOOR_ENV];

  afterEach(() => {
    if (previous == null) delete process.env[PROTEIN_FLOOR_ENV];
    else process.env[PROTEIN_FLOOR_ENV] = previous;
  });

  it('uses the single default when the hunter has not set a floor', () => {
    delete process.env[PROTEIN_FLOOR_ENV];
    expect(DEFAULT_PROTEIN_FLOOR_GRAMS).toBe(124);
    expect(resolveProteinFloorGrams(null)).toEqual({ grams: 124, source: 'default' });
  });

  it('lets the env override the default and a saved floor override the env', () => {
    process.env[PROTEIN_FLOOR_ENV] = '110';
    expect(resolveProteinFloorGrams(null)).toEqual({ grams: 110, source: 'env' });
    expect(resolveProteinFloorGrams(100)).toEqual({ grams: 100, source: 'user' });
  });

  it('ignores a blank or unusable env value', () => {
    process.env[PROTEIN_FLOOR_ENV] = 'nope';
    expect(resolveProteinFloorGrams(undefined)).toEqual({ grams: 124, source: 'default' });
  });
});

describe('protein total', () => {
  it('sums logged consumption entries and ignores a stale aggregate', () => {
    expect(proteinTotalGrams(
      [{ protein: 40 }, { protein: 34 }, { protein: 0 }, { protein: null }],
      999,
    )).toBe(74);
    expect(proteinRemainingGrams(74, 124)).toBe(50);
  });

  it('keeps a tenth of a gram', () => {
    expect(proteinTotalGrams([{ protein: 40.2 }, { protein: 30.4 }], 0)).toBe(70.6);
  });

  it('falls back to the stored day total only when no entries exist', () => {
    expect(proteinTotalGrams([], 80)).toBe(80);
    expect(proteinTotalGrams([], null)).toBe(0);
  });
});

describe('check-in body', () => {
  it('names the logging quest and proposes Sage +5, not the Warrior session quest', () => {
    expect(trainingCheckinQuestKey('2026-11-26')).toBe('grokbot-daily-2026-11-26-training-checkin');
    expect(TRAINING_CHECKIN_XP_PROPOSAL).toEqual({ Sage: 5 });
  });

  it('completes the lone objective, or the logging id when there are several', () => {
    expect(selectCheckinObjective([{ id: 'only', done: false }])?.id).toBe('only');
    expect(selectCheckinObjective([
      { id: 'session', done: false },
      { id: 'logged', done: false },
    ])?.id).toBe('logged');
  });

  it('rejects sleep, steps, session times, and a typed protein total', () => {
    expect(() => parseCheckinBody({
      date: '2026-11-30',
      noSession: true,
      trained: false,
      pain: { current: { wrist: 0, elbow: 0, foot: 0 } },
      steps: 8000,
    }, NOW)).toThrow(TrainingCheckinError);
    try {
      parseCheckinBody({
        date: '2026-11-30',
        noSession: false,
        trained: true,
        pain: {
          before: { wrist: 1, elbow: 1, foot: 1 },
          after: { wrist: 1, elbow: 1, foot: 1 },
        },
        proteinGrams: 90,
      }, NOW);
      throw new Error('expected proteinGrams to be rejected');
    } catch (err) {
      expect(err).toBeInstanceOf(TrainingCheckinError);
      expect((err as TrainingCheckinError).status).toBe(400);
    }
  });

  it('rejects trained=true on a no-session day', () => {
    try {
      parseCheckinBody({
        date: '2026-11-26',
        noSession: true,
        trained: true,
        pain: { current: { wrist: 1, elbow: 1, foot: 1 } },
      }, NOW);
      throw new Error('expected a conflict');
    } catch (err) {
      expect(err).toBeInstanceOf(TrainingCheckinError);
      expect((err as TrainingCheckinError).code).toBe('session_conflict');
      expect((err as TrainingCheckinError).status).toBe(422);
    }
  });
});

describe('linked body status', () => {
  it('keeps wrist, elbow, and foot rows and skips unrelated parts', () => {
    const linked = linkedPainRegions([
      { id: 'foot', body_part: 'left-foot', name: 'Sample foot status', severity: 'minor' },
      { id: 'head', body_part: 'head', name: 'Sample head status', severity: 'minor' },
      { id: 'arm', body_part: 'left-upper-arm', name: 'Sample elbow status', severity: 'moderate' },
    ]);
    expect(linked.map(row => row.id)).toEqual(['foot', 'arm']);
  });
});
