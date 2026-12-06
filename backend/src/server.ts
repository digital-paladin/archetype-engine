import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import dotenv from 'dotenv';
import path from 'path';
import chokidar from 'chokidar';
import { FileWatcherService } from './services/fileWatcher.service';
import { characterRouter } from './routes/character.routes';
import characterProjectionRouter from './routes/characterProjection.routes';
import { activityRouter, setSocketIO } from './routes/activity.routes';
import authRouter from './routes/auth.routes';
import actionLogRouter from './routes/actionLog.routes';
import dailyMetricsRouter from './routes/dailyMetrics.routes';
import consumeRouter, { setConsumeSocketIO } from './routes/consume.routes';
import { setConsumptionSocketIO } from './services/consumption.service';
import foodEstimateRouter from './routes/foodEstimate.routes';
import fitbitRouter from './routes/fitbit.routes';
import ouraRouter from './routes/oura.routes';
import googleHealthRouter from './routes/googleHealth.routes';
import wearablesRouter from './routes/wearables.routes';
import billingRouter from './routes/billing.routes';
import stripeWebhookRouter from './routes/stripeWebhook.routes';
import aiRouter from './routes/ai.routes';
import acmRouter from './routes/acm.routes';
import questsRouter from './routes/quests.routes';
import fastingRouter from './routes/fasting.routes';
import statusEffectsRouter from './routes/statusEffects.routes';
import bodyStatusRouter from './routes/bodyStatus.routes';
import bodyCompositionRouter from './routes/bodyComposition.routes';
import clinicalObservationRouter from './routes/clinicalObservation.routes';
import vaultRouter from './routes/vault.routes';
import courageRouter from './routes/courage.routes';
import consolidationRouter from './routes/consolidation.routes';
import { rewardsCatalogRouter } from './routes/rewardsCatalog.routes';
import inventoryRouter from './routes/inventory.routes';
import treasuryRouter from './routes/treasury.routes';
import todoistRouter from './routes/todoist.routes';
import abstinenceRouter from './routes/abstinence.routes';
import { authMiddleware } from './middleware/auth.middleware';
import systemRouter from './routes/system.routes';
import { setSystemSocketIO, expireDueQuests } from './services/systemQuest.service';
import { socketAuthMiddleware } from './realtime/socketAuth';
import { requireTier } from './middleware/requireTier.middleware';
import { FitbitService } from './services/fitbit.service';
import { OuraService } from './services/oura.service';
import { GoogleHealthService } from './services/googleHealth.service';
import { allowsGoogleHealthReads, allowsLegacyFitbitReads, fitbitDataSourceMode, legacyFitbitRetired } from './services/fitbitDataSource';
import { getDataService } from './services/data/dataService';
import { runDailyIncrement } from './services/abstinence.service';
import { syncSleepDebtFromJournalSafe } from './services/sleepDebt.service';
import { ConsolidationService } from './services/consolidation.service';
import { chicagoDay } from './services/activityOccurredAt';
import { CONSOLIDATION_CRON_EXPR } from './services/consolidationSchedule';
import { schedule as cronSchedule } from 'node-cron';

// Load environment variables
dotenv.config();

const app: Express = express();
const PORT = process.env.PORT || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',')
  : ['http://localhost:4201', 'http://localhost:4300'];


// CORS middleware (must be first)
const allowedOrigins = CORS_ORIGIN.map(origin => origin.trim().replace(/\/$/, ''));
console.log('[CORS] Allowed origins:', allowedOrigins);

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// Create HTTP server and Socket.IO instance
const httpServer = createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: CORS_ORIGIN,
    methods: ['GET', 'POST']
  }
});

// Stripe webhook MUST receive raw body (before express.json)
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhookRouter);

// Other middleware.
// 1mb so a 500-row clinical observation import fits. The default 100kb
// parser rejects a full portal batch.
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check endpoint (no auth required)
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    service: 'Archetype Engine Backend'
  });
});

// Auth routes (no auth required for login)
app.use('/api/auth', authRouter);

// Fitbit + Oura + Google Health OAuth — registered BEFORE global authMiddleware so /callback is reachable.
// Protected sub-routes apply authMiddleware internally.
app.use('/api/fitbit', fitbitRouter);
app.use('/api/oura', ouraRouter);
app.use('/api/google-health', googleHealthRouter);

// Apply authentication middleware to all other API routes
app.use('/api', authMiddleware);

// Protected API Routes
app.use('/api/character', characterRouter);
app.use('/api', characterProjectionRouter);
app.use('/api/activities', activityRouter);
app.use('/api/action-log', actionLogRouter);
app.use('/api/daily-metrics', dailyMetricsRouter);
app.use('/api/consume', consumeRouter);
app.use('/api/food-estimate', foodEstimateRouter);
app.use('/api/billing', billingRouter);
app.use('/api/ai', aiRouter);
// Wearables: Paladin+ gate (Owner / BILLING_BYPASS still pass via getUserTier)
app.use('/api/wearables', requireTier('paladin'), wearablesRouter);
app.use('/api/acm', acmRouter);
app.use('/api/quests', questsRouter);
app.use('/api/system', systemRouter);
app.use('/api/fasting', fastingRouter);
app.use('/api/status-effects', statusEffectsRouter);
app.use('/api/body-status', bodyStatusRouter);
app.use('/api/body-composition', bodyCompositionRouter);
app.use('/api/clinical-observations', clinicalObservationRouter);
app.use('/api/vault', vaultRouter);
app.use('/api/courage', courageRouter);
app.use('/api/consolidation', consolidationRouter);
app.use('/api/rewards-catalog', rewardsCatalogRouter);
app.use('/api/treasury', treasuryRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/todoist', todoistRouter);
app.use('/api/abstinence', abstinenceRouter);

// GET /api/journal/today — ensure today's entry exists in Supabase, return status
app.get('/api/journal/today', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId as string;
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    const dateStr = `${today} (${days[now.getDay()]})`;

    if (userId) {
      const db = getDataService();
      const existing = await db.getJournalEntry(userId, today);
      if (!existing) {
        await db.upsertJournalEntry(userId, { user_id: userId, entry_date: today });
        console.log(`[JOURNAL] Created new entry for ${today} (user ${userId})`);
      }
    }

    res.json({ success: true, date: dateStr });
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// Configure Socket.IO for activity routes
setSocketIO(io);
setConsumeSocketIO(io);
setConsumptionSocketIO(io);
setSystemSocketIO(io);
io.use(socketAuthMiddleware);

// WebSocket connection handling
io.on('connection', (socket) => {
  console.log(`✅ Client connected: ${socket.id}`);
  
  socket.on('disconnect', () => {
    console.log(`❌ Client disconnected: ${socket.id}`);
  });
});

// Initialize file watcher

// Use environment variable for file paths
const CHARACTER_FILE_PATH = process.env.CHARACTER_FILE_PATH || path.join(__dirname, '../../character-progression/character-sheet.md');
console.log(`[WATCHER DEBUG] Character sheet path: ${CHARACTER_FILE_PATH}`);

const fileWatcher = new FileWatcherService(CHARACTER_FILE_PATH, io);
fileWatcher.start();

// Journal file watcher (local dev only) — emits 'journal:updated' to clients when journal changes on disk
const JOURNAL_WATCH_PATH = process.env.JOURNAL_PATH || path.join(__dirname, '../character-progression/progression-report/daily manual journal compendium(final version).md');
if (process.env.NODE_ENV !== 'production' && require('fs').existsSync(JOURNAL_WATCH_PATH)) {
  console.log('[JOURNAL WATCHER] 👁️  Watching journal at:', JOURNAL_WATCH_PATH);
  const emitJournalUpdate = () => io.emit('journal:updated', { timestamp: new Date().toISOString() });
  chokidar.watch(JOURNAL_WATCH_PATH, {
    persistent: true, ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 600, pollInterval: 100 },
  }).on('change', () => {
    console.log('[JOURNAL WATCHER] 📝 Journal changed — broadcasting journal:updated');
    emitJournalUpdate();
  }).on('add', emitJournalUpdate)
    .on('error', (err) => console.error('[JOURNAL WATCHER] ❌ Watcher error:', err));
} else {
  console.log('[JOURNAL WATCHER] Skipping disk watcher — journal persisted in Supabase');
}

// Error handling middleware
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('❌ Error:', err.message);
  res.status(500).json({ 
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// Start server
const PORT_NUMBER = Number(PORT);
httpServer.listen(PORT_NUMBER, '0.0.0.0', () => {
  console.log(`🚀 Server running on http://0.0.0.0:${PORT_NUMBER}`);
  console.log(`📡 WebSocket ready for real-time updates`);
  console.log(`📡 Supabase Realtime: active`);
  console.log(`📓 Journal: ${process.env.JOURNAL_PATH || 'local path'}`);
});

{
  // Daily wearable sleep sync — 11:50pm CST (Oura → Google Health → Fitbit)
  const ouraCron = new OuraService();
  const googleHealthCron = new GoogleHealthService();
  const fitbitCronService = new FitbitService();

  cronSchedule('50 23 * * *', async () => {
    console.log('\n[CRON] ═══ Daily wearable sleep sync triggered ═══');
    console.log(`[CRON] Time: ${new Date().toISOString()}`);

    const ownerUserId = process.env.OWNER_USER_ID;
    if (!ownerUserId) {
      console.warn('[CRON] ⚠ OWNER_USER_ID not set — skipping journal update');
      return;
    }

    try {
      const db = getDataService();
      // Oura summaries follow the Chicago civil day this cron already runs in.
      // Readiness and activity are stored. They do not award workout XP.
      if (ouraCron.isConfigured() && await ouraCron.hasTokens(ownerUserId)) {
        const date = chicagoDay(new Date());
        const result = await ouraCron.syncDay(ownerUserId, date);
        console.log(
          `[CRON] Oura sync status=${result.status} date=${result.date} journalUpdated=${result.journalUpdated}`,
        );
        return;
      }

      const today = new Date().toLocaleDateString('en-CA');
      const cached = await db.getJournalEntry(ownerUserId, today);
      if (cached && cached.fitbit_score && cached.fitbit_score > 0) {
        console.log(`[CRON] ✓ Sleep already synced today (score=${cached.fitbit_score}) — skipping`);
        return;
      }

      let score = 0;
      let hours = 0;
      let provider = '';

      if (allowsGoogleHealthReads() && googleHealthCron.isConfigured() && await googleHealthCron.hasTokens(ownerUserId)) {
        const sleep = await googleHealthCron.getSleepData('today', ownerUserId);
        score = sleep.score;
        hours = sleep.hours;
        provider = 'google';
      } else if (allowsLegacyFitbitReads() && fitbitCronService.isConfigured()) {
        const sleep = await fitbitCronService.getSleepData('today', ownerUserId);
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
  }, { timezone: 'America/Chicago' });

  console.log('[CRON] 📅 11:50pm America/Chicago: Oura daily summaries when connected, else Google Health / Fitbit sleep');
}

{
  // Phase 2.10 — midnight abstinence streak increment (America/Chicago)
  cronSchedule('5 0 * * *', async () => {
    console.log('\n[CRON] ═══ Abstinence streak daily increment ═══');
    try {
      const result = await runDailyIncrement();
      console.log(
        `[CRON] ✅ abstinence scanned=${result.scanned} incremented=${result.incremented} new_records=${result.new_records.length}`,
      );
      for (const nr of result.new_records) {
        console.log(`[CRON] 🏆 new-record user=${nr.user_id} item=${nr.item_index} day=${nr.streak}`);
      }
    } catch (err) {
      console.error(`[CRON] ❌ Abstinence increment failed: ${err instanceof Error ? err.message : err}`);
    }
    console.log('[CRON] ═══════════════════════════════════════════\n');
  }, { timezone: 'America/Chicago' });

  console.log('[CRON] 📅 Abstinence streak increment scheduled at 12:05am CST');
}

{
  // End-of-day XP + sleep consolidation — 00:05 UTC (previous UTC calendar date)
  cronSchedule(CONSOLIDATION_CRON_EXPR, async () => {
    console.log('\n[CRON] ═══ Daily UTC consolidation ═══');
    console.log(`[CRON] Time: ${new Date().toISOString()}`);
    try {
      const result = await new ConsolidationService().runDailyUtc();
      console.log(
        `[CRON] ✅ consolidation date=${result.date} users=${result.users} ` +
        `ok=${result.ok} skippedXp=${result.skippedXp} failed=${result.failed}`,
      );
    } catch (err) {
      console.error(`[CRON] ❌ Consolidation failed: ${err instanceof Error ? err.message : err}`);
    }
    console.log('[CRON] ═══════════════════════════════════════════\n');
  }, { timezone: 'UTC' });

  console.log('[CRON] 📅 Daily consolidation scheduled at 00:05 UTC (previous UTC date)');
}

{
  // System quest deadlines — every minute. Expiry applies the stored penalty once.
  cronSchedule('* * * * *', async () => {
    try {
      const changed = await expireDueQuests();
      if (changed > 0) console.log(`[CRON] System quests expired: ${changed}`);
    } catch (err) {
      console.error(`[CRON] ❌ System quest expiry failed: ${err instanceof Error ? err.message : err}`);
    }
  });
  console.log('[CRON] 📅 System quest expiry sweep scheduled every minute');
}

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('⚠️  SIGTERM received, shutting down gracefully...');
  fileWatcher.stop();
  httpServer.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });
});
