const mockAward = jest.fn();
const mockGetJournal = jest.fn();
const mockUpsertJournal = jest.fn();
const mockSleepDebt = jest.fn();

jest.mock('./wearableMetricXp.service', () => ({
  awardDailyWearableMetrics: (...args: unknown[]) => mockAward(...args),
}));

jest.mock('./data/dataService', () => ({
  getDataService: () => ({
    getJournalEntry: (...args: unknown[]) => mockGetJournal(...args),
    upsertJournalEntry: (...args: unknown[]) => mockUpsertJournal(...args),
  }),
}));

jest.mock('./sleepDebt.service', () => ({
  syncSleepDebtFromJournalSafe: (...args: unknown[]) => mockSleepDebt(...args),
}));

import { chicagoDay } from './activityOccurredAt';
import { awardAfterOuraSync, runNightlyWearableSleepSync } from './nightlyWearableSync';

const NOW = new Date('2026-11-15T05:50:00.000Z');

function clients() {
  return {
    oura: {
      isConfigured: jest.fn().mockReturnValue(false),
      hasTokens: jest.fn().mockResolvedValue(false),
      syncDay: jest.fn(),
    },
    googleHealth: {
      isConfigured: jest.fn().mockReturnValue(false),
      hasTokens: jest.fn().mockResolvedValue(false),
      getSleepData: jest.fn(),
    },
    fitbit: {
      isConfigured: jest.fn().mockReturnValue(false),
      getSleepData: jest.fn(),
    },
  };
}

describe('awardAfterOuraSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('pays a stored summary and leaves steps null', async () => {
    mockAward.mockResolvedValue({
      date: '2026-11-14',
      awards: [],
      skipped: [{ metric: 'steps', reason: 'steps_source' }],
      passiveXp: 15,
      totalXp: 15,
      readinessEffect: null,
    });
    const result = await awardAfterOuraSync('owner-1', { status: 'ok', date: '2026-11-14' });
    expect(mockAward).toHaveBeenCalledWith({
      userId: 'owner-1',
      date: '2026-11-14',
      fetchDevices: true,
      steps: null,
      stepsSource: null,
    });
    expect(result?.totalXp).toBe(15);
    const line = (console.log as jest.Mock).mock.calls.map(call => String(call[0])).join('\n');
    expect(line).toContain('awarded=15');
    expect(line).toContain('skipped=1');
    expect(line).not.toContain('owner-1');
  });

  it('also pays a partial summary', async () => {
    mockAward.mockResolvedValue({
      date: '2026-11-14',
      awards: [],
      skipped: [],
      passiveXp: 10,
      totalXp: 10,
      readinessEffect: null,
    });
    await awardAfterOuraSync('owner-1', { status: 'partial', date: '2026-11-14' });
    expect(mockAward).toHaveBeenCalledTimes(1);
  });

  it.each(['no_data', 'forbidden', 'rate_limited', 'revoked', 'error', 'no-tokens'])(
    'does not award status %s',
    async (status) => {
      const result = await awardAfterOuraSync('owner-1', { status, date: '2026-11-14' });
      expect(result).toBeNull();
      expect(mockAward).not.toHaveBeenCalled();
    },
  );

  it('swallows an award failure', async () => {
    mockAward.mockRejectedValue(new Error('xp store down'));
    await expect(awardAfterOuraSync('owner-1', { status: 'ok', date: '2026-11-14' })).resolves.toBeNull();
    const errors = (console.error as jest.Mock).mock.calls.map(call => String(call[0])).join('\n');
    expect(errors).toContain('award failed');
    expect(errors).toContain('xp store down');
    expect(errors).not.toContain('owner-1');
  });
});

describe('runNightlyWearableSleepSync', () => {
  const env = {
    OWNER_USER_ID: process.env.OWNER_USER_ID,
    FITBIT_DATA_SOURCE: process.env.FITBIT_DATA_SOURCE,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    process.env.OWNER_USER_ID = 'owner-1';
    process.env.FITBIT_DATA_SOURCE = 'auto';
    mockGetJournal.mockResolvedValue(null);
    mockUpsertJournal.mockResolvedValue(undefined);
    mockSleepDebt.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('awards after a stored Oura sync and does not run the Google Health fallback', async () => {
    const wearable = clients();
    wearable.oura.isConfigured.mockReturnValue(true);
    wearable.oura.hasTokens.mockResolvedValue(true);
    wearable.oura.syncDay.mockResolvedValue({
      date: '2026-11-14',
      status: 'ok',
      journalUpdated: false,
    });
    mockAward.mockResolvedValue({
      date: '2026-11-14',
      awards: [],
      skipped: [],
      passiveXp: 15,
      totalXp: 15,
      readinessEffect: null,
    });

    await runNightlyWearableSleepSync(wearable, NOW);

    expect(chicagoDay(NOW)).toBe('2026-11-14');
    expect(wearable.oura.syncDay).toHaveBeenCalledWith('owner-1', '2026-11-14');
    expect(mockAward).toHaveBeenCalledWith({
      userId: 'owner-1',
      date: '2026-11-14',
      fetchDevices: true,
      steps: null,
      stepsSource: null,
    });
    expect(wearable.googleHealth.getSleepData).not.toHaveBeenCalled();
    expect(wearable.fitbit.getSleepData).not.toHaveBeenCalled();
    const line = (console.log as jest.Mock).mock.calls.map(call => String(call[0])).join('\n');
    expect(line).toContain('awarded=15');
    expect(line).not.toContain('owner-1');
  });

  it('does not award an empty Oura day and still skips the fallback', async () => {
    const wearable = clients();
    wearable.oura.isConfigured.mockReturnValue(true);
    wearable.oura.hasTokens.mockResolvedValue(true);
    wearable.oura.syncDay.mockResolvedValue({
      date: '2026-11-14',
      status: 'no_data',
      journalUpdated: false,
    });

    await runNightlyWearableSleepSync(wearable, NOW);

    expect(mockAward).not.toHaveBeenCalled();
    expect(wearable.googleHealth.getSleepData).not.toHaveBeenCalled();
  });

  it('keeps a failed award from failing the sync or the fallback', async () => {
    const wearable = clients();
    wearable.oura.isConfigured.mockReturnValue(true);
    wearable.oura.hasTokens.mockResolvedValue(true);
    wearable.oura.syncDay.mockResolvedValue({
      date: '2026-11-14',
      status: 'partial',
      journalUpdated: true,
    });
    mockAward.mockRejectedValue(new Error('xp store down'));

    await expect(runNightlyWearableSleepSync(wearable, NOW)).resolves.toBeUndefined();

    const errors = (console.error as jest.Mock).mock.calls.map(call => String(call[0])).join('\n');
    expect(errors).toContain('award failed');
    expect(errors).not.toContain('Daily sync failed');
    expect(wearable.googleHealth.getSleepData).not.toHaveBeenCalled();
    expect(mockUpsertJournal).not.toHaveBeenCalled();
  });

  it('still runs the Google Health fallback when Oura is not connected', async () => {
    const wearable = clients();
    wearable.googleHealth.isConfigured.mockReturnValue(true);
    wearable.googleHealth.hasTokens.mockResolvedValue(true);
    wearable.googleHealth.getSleepData.mockResolvedValue({ score: 80, hours: 7 });
    mockAward.mockRejectedValue(new Error('should not be called'));

    await runNightlyWearableSleepSync(wearable, NOW);

    expect(wearable.oura.syncDay).not.toHaveBeenCalled();
    expect(mockAward).not.toHaveBeenCalled();
    expect(wearable.googleHealth.getSleepData).toHaveBeenCalledWith('today', 'owner-1');
    const today = NOW.toLocaleDateString('en-CA');
    expect(mockUpsertJournal).toHaveBeenCalledWith('owner-1', {
      user_id: 'owner-1',
      entry_date: today,
      fitbit_score: 80,
      sleep_hours: 7,
    });
    expect(mockSleepDebt).toHaveBeenCalledWith('owner-1');
  });

  it('does not award when Oura sync throws, and does not fall through', async () => {
    const wearable = clients();
    wearable.oura.isConfigured.mockReturnValue(true);
    wearable.oura.hasTokens.mockResolvedValue(true);
    wearable.oura.syncDay.mockRejectedValue(new Error('oura down'));

    await runNightlyWearableSleepSync(wearable, NOW);

    expect(mockAward).not.toHaveBeenCalled();
    expect(wearable.googleHealth.getSleepData).not.toHaveBeenCalled();
    const errors = (console.error as jest.Mock).mock.calls.map(call => String(call[0])).join('\n');
    expect(errors).toContain('Daily sync failed');
  });

  it('skips the run when OWNER_USER_ID is unset', async () => {
    delete process.env.OWNER_USER_ID;
    const wearable = clients();
    wearable.oura.isConfigured.mockReturnValue(true);

    await runNightlyWearableSleepSync(wearable, NOW);

    expect(wearable.oura.hasTokens).not.toHaveBeenCalled();
    expect(mockAward).not.toHaveBeenCalled();
    expect(wearable.googleHealth.getSleepData).not.toHaveBeenCalled();
  });
});
