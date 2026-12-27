import cors from 'cors';
import express, { Express, Request } from 'express';
import request from 'supertest';

const mockGetTreasurySettings = jest.fn();
const mockGetSpendingEntries = jest.fn();
const mockAddSpendingEntry = jest.fn();
const mockDeleteSpendingEntry = jest.fn();
const mockUpsertTreasurySettings = jest.fn();

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    getTreasurySettings: (...args: unknown[]) => mockGetTreasurySettings(...args),
    getSpendingEntries: (...args: unknown[]) => mockGetSpendingEntries(...args),
    addSpendingEntry: (...args: unknown[]) => mockAddSpendingEntry(...args),
    deleteSpendingEntry: (...args: unknown[]) => mockDeleteSpendingEntry(...args),
    upsertTreasurySettings: (...args: unknown[]) => mockUpsertTreasurySettings(...args),
  }),
}));

import treasuryRouter from './treasury.routes';

function app(): Express {
  const server = express();
  server.use(cors({ origin: 'https://digital-paladin-gamification-system.vercel.app' }));
  server.use(express.json());
  server.use((req, _res, next) => {
    (req as Request & { userId?: string }).userId = 'user-1';
    next();
  });
  server.use('/api/treasury', treasuryRouter);
  return server;
}

const missingTable = {
  message: 'relation "public.treasury_settings" does not exist',
  code: '42P01',
  details: null,
  hint: null,
};

beforeEach(() => {
  mockGetTreasurySettings.mockReset();
  mockGetSpendingEntries.mockReset();
  mockAddSpendingEntry.mockReset();
  mockDeleteSpendingEntry.mockReset();
  mockUpsertTreasurySettings.mockReset();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('treasury routes', () => {
  it('returns current-month spending when settings are absent', async () => {
    mockGetTreasurySettings.mockResolvedValue(null);
    mockGetSpendingEntries.mockResolvedValue([
      { date: '2026-12-02', amount: 12, merchant: 'Cafe', category: 'groceries' },
    ]);

    const res = await request(app())
      .get('/api/treasury')
      .set('Origin', 'https://digital-paladin-gamification-system.vercel.app');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.currency).toBe('USD');
    expect(res.body.data.transactions).toHaveLength(1);
    expect(res.headers['access-control-allow-origin']).toBe(
      'https://digital-paladin-gamification-system.vercel.app',
    );
  });

  it('returns JSON with CORS headers when treasury_settings is missing', async () => {
    mockGetTreasurySettings.mockRejectedValue(missingTable);
    mockGetSpendingEntries.mockResolvedValue([]);

    const res = await request(app())
      .get('/api/treasury')
      .set('Origin', 'https://digital-paladin-gamification-system.vercel.app');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: 'relation "public.treasury_settings" does not exist',
    });
    expect(res.headers['access-control-allow-origin']).toBe(
      'https://digital-paladin-gamification-system.vercel.app',
    );
  });

  it('returns JSON when spending_entries is missing the date column', async () => {
    mockGetTreasurySettings.mockResolvedValue(null);
    mockGetSpendingEntries.mockRejectedValue({
      message: 'column spending_entries.date does not exist',
      code: '42703',
    });

    const res = await request(app()).get('/api/treasury');

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain('spending_entries.date');
  });

  it('returns JSON when a write hits a database error', async () => {
    mockAddSpendingEntry.mockRejectedValue(missingTable);

    const res = await request(app())
      .post('/api/treasury/transactions')
      .send({ date: '2026-12-02', amount: 9, merchant: 'Shop', category: 'other' });

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain('treasury_settings');
  });
});
