/**
 * 11:50pm America/Chicago wearable sleep sync.
 *
 * Oura, when connected, stores the Chicago day's summaries and pays the
 * already-approved sleep and readiness wearable XP. Steps stay unset here.
 * Google Health owns steps, on the activity sync. When Oura is not connected,
 * the previous Google Health / Fitbit journal-sleep path still runs.
 */

import { chicagoDay } from './activityOccurredAt';
import { getDataService } from './data/dataService';
import {
  allowsGoogleHealthReads,
  allowsLegacyFitbitReads,
  fitbitDataSourceMode,
  legacyFitbitRetired,
} from './fitbitDataSource';
import { syncSleepDebtFromJournalSafe } from './sleepDebt.service';
import {
  awardDailyWearableMetrics,
  DailyWearableXpResult,
} from './wearableMetricXp.service';

/**
 * syncDay upserts a row for every status it returns. XP runs only when that
 * row holds a summary. no_data and forbidden did not. rate_limited and revoked
 * throw before the upsert. A missing token never calls syncDay.
 */
const OURA_STORED_SUMMARY_STATUSES = new Set(['ok', 'partial']);

export function ouraSyncStoredSummary(status: string): boolean {
  return OURA_STORED_SUMMARY_STATUSES.has(status);
}

/**
 * Pay sleep and readiness for a day whose summary was just stored.
 * An award failure is logged and swallowed so the sync result still stands
 * and the Google Health / Fitbit fallback is not pulled into the error.
 * Steps are left null. Google Health owns them.
 */
export async function awardAfterOuraSync(
  userId: string,
  sync: { status: string; date: string },
): Promise<DailyWearableXpResult | null> {
  if (!ouraSyncStoredSummary(sync.status)) return null;
  try {
    const awarded = await awardDailyWearableMetrics({
      userId,
      date: sync.date,
      fetchDevices: true,
      steps: null,
      stepsSource: null,
    });
    console.log(
      `[OURA XP] date=${awarded.date} awarded=${awarded.totalXp} skipped=${awarded.skipped.length}`,
    );
    return awarded;
  } catch (err) {
    console.error(`[OURA XP] award failed: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

export interface NightlyWearableClients {
  oura: {
    isConfigured(): boolean;
    hasTokens(userId: string): Promise<boolean>;
    syncDay(userId: string, date: string): Promise<{
      date: string;
      status: string;
      journalUpdated: boolean;
    }>;
  };
  googleHealth: {
    isConfigured(): boolean;
    hasTokens(userId: string): Promise<boolean>;
    getSleepData(date: string, userId: string): Promise<{ score: number; hours: number }>;
  };
  fitbit: {
    isConfigured(): boolean;
    getSleepData(date: string, userId: string): Promise<{ score: number; hours: number }>;
  };
}

export async function runNightlyWearableSleepSync(
  clients: NightlyWearableClients,
  now: Date = new Date(),
): Promise<void> {
  console.log('\n[CRON] ═══ Daily wearable sleep sync triggered ═══');
  console.log(`[CRON] Time: ${now.toISOString()}`);

  const ownerUserId = process.env.OWNER_USER_ID;
  if (!ownerUserId) {
    console.warn('[CRON] ⚠ OWNER_USER_ID not set — skipping journal update');
    return;
  }

  try {
    const db = getDataService();
    if (clients.oura.isConfigured() && await clients.oura.hasTokens(ownerUserId)) {
      const date = chicagoDay(now);
      const result = await clients.oura.syncDay(ownerUserId, date);
      console.log(
        `[CRON] Oura sync status=${result.status} date=${result.date} journalUpdated=${result.journalUpdated}`,
      );
      await awardAfterOuraSync(ownerUserId, result);
      return;
    }

    const today = now.toLocaleDateString('en-CA');
    const cached = await db.getJournalEntry(ownerUserId, today);
    if (cached && cached.fitbit_score && cached.fitbit_score > 0) {
      console.log(`[CRON] ✓ Sleep already synced today (score=${cached.fitbit_score}) — skipping`);
      return;
    }

    let score = 0;
    let hours = 0;
    let provider = '';

    if (allowsGoogleHealthReads() && clients.googleHealth.isConfigured() && await clients.googleHealth.hasTokens(ownerUserId)) {
      const sleep = await clients.googleHealth.getSleepData('today', ownerUserId);
      score = sleep.score;
      hours = sleep.hours;
      provider = 'google';
    } else if (allowsLegacyFitbitReads() && clients.fitbit.isConfigured()) {
      const sleep = await clients.fitbit.getSleepData('today', ownerUserId);
      score = sleep.score;
      hours = sleep.hours;
      provider = 'fitbit';
    } else if (legacyFitbitRetired() && fitbitDataSourceMode() !== 'google') {
      console.warn('[CRON] Fitbit Web API shut down on 2026-10-30 — skipping legacy sync. Connect Google Health.');
      return;
    } else {
      console.warn('[CRON] ⚠ No wearable configured — skipping');
      return;
    }

    console.log(`[CRON] ✅ Fetched sleep (${provider}): score=${score} hrs=${hours}`);
    await db.upsertJournalEntry(ownerUserId, {
      user_id: ownerUserId,
      entry_date: today,
      fitbit_score: score,
      sleep_hours: hours,
    });
    console.log('[CRON] ✅ Supabase journal_entries updated with sleep data');
    await syncSleepDebtFromJournalSafe(ownerUserId);
  } catch (err) {
    console.error(`[CRON] ❌ Daily sync failed: ${err instanceof Error ? err.message : err}`);
  }
  console.log('[CRON] ═══════════════════════════════════════════\n');
}
