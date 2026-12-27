import { Router, Request, Response } from 'express';
import { getDataService } from '../services/data/dataService';
import { OuraService } from '../services/oura.service';
import { GarminService } from '../services/garmin.service';
import { FitbitService } from '../services/fitbit.service';
import { GoogleHealthService } from '../services/googleHealth.service';
import { authMiddleware } from '../middleware/auth.middleware';
import { syncSleepDebtFromJournalSafe } from '../services/sleepDebt.service';
import { allowsGoogleHealthReads, allowsLegacyFitbitReads, fitbitDataSourceMode } from '../services/fitbitDataSource';

const router = Router();
const oura = new OuraService();
const garmin = new GarminService();
const fitbit = new FitbitService();
const googleHealth = new GoogleHealthService();

/**
 * Aggregated wearable status + sleep cascade: Oura → Google Health → Fitbit (Garmin stub skipped).
 * Mounted under /api/wearables AFTER global authMiddleware.
 */
router.get('/status', authMiddleware, async (req: Request, res: Response) => {
  const userId = (req as any).userId as string;
  try {
  const [ouraConnected, googleStatus, fitbitTokens] = await Promise.all([
    oura.hasTokens(userId),
    googleHealth.connectionStatus(userId),
    getDataService().getFitbitTokens(userId).catch(() => null),
  ]);

  res.json({
    success: true,
    fitbitDataSource: fitbitDataSourceMode(),
    providers: {
      oura: {
        configured: oura.isConfigured(),
        connected: ouraConnected,
        connectPath: '/api/oura/connect-url',
      },
      google: {
        configured: googleHealth.isConfigured(),
        connected: googleStatus.connected,
        needsReconnect: googleStatus.needsReconnect,
        connectPath: '/api/google-health/connect-url',
        label: 'Fitbit / Pixel Watch (Google Health)',
      },
      garmin: {
        configured: garmin.isConfigured(),
        connected: false,
        stub: true,
      },
      fitbit: {
        configured: fitbit.isConfigured(),
        // Authorized legacy account. Independent of Google Health — both can
        // be connected; the sleep cascade still prefers Oura, then Google.
        connected: !!fitbitTokens?.access_token,
        connectPath: '/api/fitbit/auth',
        legacy: true,
      },
    },
  });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Wearable status failed';
    res.status(500).json({ success: false, error: msg });
  }
});

router.get('/sleep/today', authMiddleware, async (req: Request, res: Response) => {
  const userId = (req as any).userId as string;
  const dateStr = typeof req.query.date === 'string'
    ? req.query.date
    : new Date().toLocaleDateString('en-CA');

  // Cache first, gated on sleep_hours (not fitbit_score) — this endpoint is
  // called on every dashboard load, so without this check a manual edit that
  // adds nap time the wearable didn't capture gets silently overwritten by
  // the very next reload's Oura/Google Health/Fitbit fetch.
  try {
    const cachedEntry = await getDataService().getJournalEntry(userId, dateStr);
    if (cachedEntry?.sleep_hours && cachedEntry.sleep_hours > 0) {
      return res.json({
        success: true,
        provider: 'cache',
        source: 'cache',
        sleep: {
          score: cachedEntry.fitbit_score ?? 0,
          hours: cachedEntry.sleep_hours,
          vitality: (cachedEntry.fitbit_score ?? 0) / 10,
          efficiency: 0,
          deep_min: 0, rem_min: 0, light_min: 0, awake_min: 0,
          startTime: cachedEntry.sleep_start ?? undefined,
          endTime: cachedEntry.sleep_end ?? undefined,
        },
      });
    }
  } catch (err) {
    console.warn(`[WEARABLES] Cache read failed (non-fatal): ${err instanceof Error ? err.message : err}`);
  }

  // Prefer Oura when connected
  try {
    if (oura.isConfigured() && await oura.hasTokens(userId)) {
      const sleep = await oura.getSleepData(dateStr, userId);
      if (sleep.score > 0) {
        await getDataService().upsertJournalEntry(userId, {
          user_id: userId,
          entry_date: dateStr,
          fitbit_score: sleep.score,
          sleep_hours: sleep.hours,
          sleep_start: sleep.startTime,
          sleep_end: sleep.endTime,
        });
        await syncSleepDebtFromJournalSafe(userId);
      }
      return res.json({ success: true, provider: 'oura', source: 'oura', sleep });
    }
  } catch (err) {
    console.warn(`[WEARABLES] Oura sleep failed, falling back: ${err instanceof Error ? err.message : err}`);
  }

  // Google Health (Fitbit / Pixel Watch)
  try {
    if (allowsGoogleHealthReads() && googleHealth.isConfigured() && await googleHealth.hasTokens(userId)) {
      const sleep = await googleHealth.getSleepData(dateStr, userId);
      if (sleep.score > 0 || sleep.hours > 0) {
        await getDataService().upsertJournalEntry(userId, {
          user_id: userId,
          entry_date: dateStr,
          fitbit_score: sleep.score,
          sleep_hours: sleep.hours,
          sleep_start: sleep.startTime,
          sleep_end: sleep.endTime,
        });
        await syncSleepDebtFromJournalSafe(userId);
      }
      return res.json({ success: true, provider: 'google', source: 'google-health', sleep });
    }
  } catch (err) {
    console.warn(`[WEARABLES] Google Health sleep failed, falling back: ${err instanceof Error ? err.message : err}`);
  }

  // Legacy Fitbit Web API fallback
  try {
    if (allowsLegacyFitbitReads() && fitbit.isConfigured()) {
      const sleep = await fitbit.getSleepData(dateStr, userId);
      return res.json({ success: true, provider: 'fitbit', source: 'fitbit', sleep });
    }
  } catch (err) {
    console.warn(`[WEARABLES] Fitbit sleep failed: ${err instanceof Error ? err.message : err}`);
  }

  // Journal cache last resort (only reached if the upfront cache read above
  // errored and every live provider also failed/wasn't connected)
  try {
    const entry = await getDataService().getJournalEntry(userId, dateStr);
    if (entry?.sleep_hours && entry.sleep_hours > 0) {
      return res.json({
        success: true,
        provider: 'cache',
        source: 'cache',
        sleep: {
          score: entry.fitbit_score ?? 0,
          hours: entry.sleep_hours ?? 0,
          vitality: (entry.fitbit_score ?? 0) / 10,
          efficiency: 0,
          deep_min: 0, rem_min: 0, light_min: 0, awake_min: 0,
          startTime: entry.sleep_start ?? undefined,
          endTime: entry.sleep_end ?? undefined,
        },
      });
    }
  } catch { /* ignore */ }

  return res.status(404).json({
    success: false,
    error: 'No wearable sleep data. Connect Oura or Google Health (Fitbit / Pixel Watch).',
  });
});

router.get('/readiness/today', authMiddleware, async (req: Request, res: Response) => {
  const userId = (req as any).userId as string;
  const dateStr = typeof req.query.date === 'string'
    ? req.query.date
    : new Date().toLocaleDateString('en-CA');

  try {
    if (!(await oura.hasTokens(userId))) {
      return res.status(404).json({ success: false, error: 'Oura not connected' });
    }
    const readiness = await oura.getReadiness(dateStr, userId);
    return res.json({ success: true, provider: 'oura', readiness });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return res.status(500).json({ success: false, error: msg });
  }
});

export default router;
