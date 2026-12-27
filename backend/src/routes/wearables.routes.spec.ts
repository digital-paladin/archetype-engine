import express from 'express';
import request from 'supertest';

const mockGoogle = {
  isConfigured: jest.fn(),
  hasTokens: jest.fn(),
  connectionStatus: jest.fn(),
};
const mockOura = {
  isConfigured: jest.fn(),
  hasTokens: jest.fn(),
};
const mockFitbit = {
  isConfigured: jest.fn(),
};
const mockGarmin = {
  isConfigured: jest.fn(),
};
const mockGetFitbitTokens = jest.fn();

jest.mock('../services/googleHealth.service', () => ({
  GoogleHealthService: jest.fn().mockImplementation(() => mockGoogle),
}));
jest.mock('../services/oura.service', () => ({
  OuraService: jest.fn().mockImplementation(() => mockOura),
}));
jest.mock('../services/fitbit.service', () => ({
  FitbitService: jest.fn().mockImplementation(() => mockFitbit),
}));
jest.mock('../services/garmin.service', () => ({
  GarminService: jest.fn().mockImplementation(() => mockGarmin),
}));
jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    getFitbitTokens: (...args: unknown[]) => mockGetFitbitTokens(...args),
  }),
}));
jest.mock('../middleware/auth.middleware', () => ({
  authMiddleware: (req: { userId?: string }, _res: unknown, next: () => void) => {
    req.userId = 'user-1';
    next();
  },
}));

import router from './wearables.routes';

function app() {
  const server = express();
  server.use('/api/wearables', router);
  return server;
}

beforeEach(() => {
  mockGoogle.isConfigured.mockReturnValue(true);
  mockGoogle.connectionStatus.mockResolvedValue({ connected: true, needsReconnect: false });
  mockOura.isConfigured.mockReturnValue(true);
  mockOura.hasTokens.mockResolvedValue(false);
  mockFitbit.isConfigured.mockReturnValue(false);
  mockGarmin.isConfigured.mockReturnValue(false);
  mockGetFitbitTokens.mockResolvedValue(null);
});

describe('GET /api/wearables/status', () => {
  it('reports Google Health as connected when the refresh token still works', async () => {
    const res = await request(app()).get('/api/wearables/status');
    expect(res.status).toBe(200);
    expect(res.body.providers.google).toEqual(expect.objectContaining({
      connected: true,
      needsReconnect: false,
    }));
  });

  it('does not claim Fitbit / Pixel Watch is connected when reconnect is required', async () => {
    mockGoogle.connectionStatus.mockResolvedValue({ connected: false, needsReconnect: true });

    const res = await request(app()).get('/api/wearables/status');

    expect(res.status).toBe(200);
    expect(res.body.providers.google.connected).toBe(false);
    expect(res.body.providers.google.needsReconnect).toBe(true);
  });
});
