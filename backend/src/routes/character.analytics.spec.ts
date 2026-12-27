import request from 'supertest';
import express, { Express } from 'express';

const mockGetXPHistorySince = jest.fn();
const mockGetCharacterStats = jest.fn();
const mockListAcmDaysRange = jest.fn();

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    getXPHistorySince: (...args: unknown[]) => mockGetXPHistorySince(...args),
    getCharacterStats: (...args: unknown[]) => mockGetCharacterStats(...args),
    listAcmDaysRange: (...args: unknown[]) => mockListAcmDaysRange(...args),
  }),
}));

jest.mock('../services/archiveReader.service', () => ({
  ArchiveReaderService: {
    getFullCharacterHistory: () => { throw new Error('sheet missing'); },
  },
}));

jest.mock('../services/analyticsFromDb', () => {
  const actual = jest.requireActual('../services/analyticsFromDb');
  return {
    ...actual,
    chicagoToday: () => '2026-12-26',
  };
});

import { characterRouter } from './character.routes';

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = 'test-user-id'; next(); });
  app.use('/api/character', characterRouter);
  return app;
}

describe('GET /api/character/analytics (authed DB-first)', () => {
  beforeEach(() => {
    mockGetXPHistorySince.mockReset().mockResolvedValue([]);
    mockListAcmDaysRange.mockReset().mockResolvedValue([]);
    mockGetCharacterStats.mockReset().mockResolvedValue([
      { user_id: 'test-user-id', class_name: 'Sage', level: 26, current_xp: 88, total_xp: 1000 },
    ]);
  });

  it('returns timeToLevel from character_stats when xp_history is empty', async () => {
    const res = await request(makeApp()).get('/api/character/analytics');
    expect(res.status).toBe(200);
    expect(res.body.recentEntries).toHaveLength(32);
    expect(res.body.recentEntries[0].dateLabel).toBe('Dec 26');
    expect(res.body.timeToLevel).toHaveLength(1);
    expect(res.body.timeToLevel[0].className).toBe('Sage');
    expect(res.body._error).toBeUndefined();
    expect(mockGetXPHistorySince).toHaveBeenCalledWith('test-user-id', '2026-09-28');
  });

  it('returns a disciplineSummary with iterable entries instead of an empty object', async () => {
    mockListAcmDaysRange.mockResolvedValue([
      { date: '2026-12-26', items: { 0: true, 9: false, 10: true } },
    ]);
    const res = await request(makeApp()).get('/api/character/analytics');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.disciplineSummary.entries)).toBe(true);
    expect(res.body.disciplineSummary.entries).toHaveLength(1);
    expect(res.body.disciplineSummary.dietPassRate).toBe(0);
    expect(typeof res.body.disciplineSummary.disciplineScore).toBe('number');
    expect(mockListAcmDaysRange).toHaveBeenCalledWith('test-user-id', '2026-09-28', '2026-12-26');
  });

  it('places today at the newest heatmap cell even when older xp_history rows exist', async () => {
    mockGetXPHistorySince.mockResolvedValue([
      { user_id: 'test-user-id', earned_at: '2026-12-26', class_name: 'Sage', xp_pending: 0, xp_confirmed: 11 },
      { user_id: 'test-user-id', earned_at: '2026-04-30', class_name: 'Sage', xp_pending: 0, xp_confirmed: 99 },
    ]);
    const res = await request(makeApp()).get('/api/character/analytics');
    expect(res.body.recentEntries).toHaveLength(32);
    expect(res.body.recentEntries[0].totalXP).toBe(11);
    expect(res.body.recentEntries.some((e: { dateLabel: string }) => e.dateLabel === 'Apr 30')).toBe(false);
  });
});
