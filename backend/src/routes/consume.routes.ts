import { Router, Request, Response } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { pushLog } from '../services/activityLogStore';
import {
  consumeTemplate,
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from '../services/consumeTemplate.service';
import {
  ConsumptionError,
  correctConsumption,
  listConsumption,
  logConsumption,
  voidConsumption,
} from '../services/consumption.service';
import {
  listRecentConsumables,
  parseRecentLimit,
  relogRecentConsumable,
} from '../services/recentConsumables.service';
import { MealSplitError, presentSettings, readMealSplit, saveMealSplitSettings } from '../services/mealSplit.service';
import { MealSplitSettingsError } from '../services/mealSplit.store';
import { emitToUser } from '../realtime/userEmit';

const router = Router();

let io: SocketIOServer;
export function setConsumeSocketIO(socketInstance: SocketIOServer) {
  io = socketInstance;
}

function userIdOf(req: Request): string | null {
  return (req as Request & { userId?: string }).userId ?? null;
}

function sendFailure(res: Response, error: unknown, label: string) {
  if (error instanceof ConsumptionError || error instanceof MealSplitError || error instanceof MealSplitSettingsError) {
    return res.status(error.status).json({ success: false, error: error.code, message: error.message });
  }
  console.error(label, error);
  return res.status(500).json({ success: false, error: 'Failed to persist to database' });
}

// GET /api/consume/meal-split?date=YYYY-MM-DD
// Week is the main window (Sunday–Saturday, America/Chicago). Month is the rollup.
// Unmarked items are not meals. Flexible meals are excluded from the share.
// xpApplied is always empty.
router.get('/meal-split', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  const date = typeof req.query.date === 'string' ? req.query.date : undefined;
  try {
    const split = await readMealSplit(userId, date);
    return res.json({ success: true, ...split });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Meal split failed:');
  }
});

// PUT /api/consume/meal-split/settings
// campCleanTargetPct null means camp uses 90. The row is not written until this table exists.
router.put('/meal-split/settings', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const saved = await saveMealSplitSettings(userId, req.body ?? {});
    return res.json({ success: true, ...presentSettings(saved) });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Meal split settings failed:');
  }
});

// GET /api/consume/templates
// Pinned slots first, then use_count, then last_used_at.
router.get('/templates', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const templates = await listTemplates(userId);
    return res.json({ success: true, templates });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Template list failed:');
  }
});

// POST /api/consume/templates
// Body is a payload, or { entryId, date? } to copy an existing consumption row.
router.post('/templates', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const template = await createTemplate(userId, req.body ?? {});
    return res.status(201).json({ success: true, template });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Template create failed:');
  }
});

router.patch('/templates/:id', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const template = await updateTemplate(userId, req.params.id, req.body ?? {});
    return res.json({ success: true, template });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Template update failed:');
  }
});

router.delete('/templates/:id', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    await deleteTemplate(userId, req.params.id);
    return res.json({ success: true, id: req.params.id });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Template delete failed:');
  }
});

// POST /api/consume/templates/:id/consume
// Body: { idempotencyKey, portionMultiplier?: 0.5 | 1 | 2, consumedAt?, clientDate?, mealQuality?, mealHalf? }
// Writes a normal consumption entry. mealQuality is optional and is not saved on the slot.
// A repeated idempotencyKey does not log twice and does not increment use_count. XP is not awarded.
router.post('/templates/:id/consume', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const result = await consumeTemplate(userId, req.params.id, req.body ?? {});
    if (!result.idempotentReplay) {
      const water = result.hydration.addedOz;
      const protein = result.protein.addedGrams;
      const calories = result.portion.calories;
      const source = water > 0 && protein === 0 && calories === 0 ? 'water' as const : 'consume' as const;
      const logNotes = source === 'water'
        ? `+${water} oz`
        : [protein > 0 && `+${protein}g protein`, calories > 0 && `${calories} kcal`, result.effectsApplied[0]?.dose]
          .filter(Boolean)
          .join(' · ') || undefined;
      const logEntry = pushLog({ activityType: result.entry.itemName, xp: 0, notes: logNotes, source });
      emitToUser(io, userId, 'activity-logged', logEntry);
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Template consume failed:');
  }
});

// GET /api/consume/recent?limit=20
// Distinct foods, drinks, and supplements from the existing food log, newest first.
// Read-only. No new table.
router.get('/recent', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const limit = parseRecentLimit(req.query.limit);
    const items = await listRecentConsumables(userId, limit);
    return res.json({ success: true, limit, items });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Recent list failed:');
  }
});

// POST /api/consume/recent/relog
// Body: { itemName, idempotencyKey, clientDate? }
// Copies the newest stored row through logConsumption. consumedAt is the server clock.
// Diet flags and status effects match a normal log. XP is not awarded.
// Undo is POST /api/consume/:id/void.
router.post('/recent/relog', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  try {
    const result = await relogRecentConsumable(userId, req.body ?? {});
    if (!result.idempotentReplay) {
      const water = result.hydration.addedOz;
      const protein = result.protein.addedGrams;
      const calories = result.calories;
      const source = water > 0 && protein === 0 && calories === 0 ? 'water' as const : 'consume' as const;
      const logNotes = source === 'water'
        ? `+${water} oz`
        : [protein > 0 && `+${protein}g protein`, calories > 0 && `${calories} kcal`, result.effectsApplied[0]?.dose]
          .filter(Boolean)
          .join(' · ') || undefined;
      const logEntry = pushLog({ activityType: result.entry.itemName, xp: 0, notes: logNotes, source });
      emitToUser(io, userId, 'activity-logged', logEntry);
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Relog failed:');
  }
});

// POST /api/consume/:id/void
// There is no older delete path. This removes an entry logged in the last 10 minutes
// and reverses that entry's totals and status effects. The quick-slot toast uses it for Undo.
router.post('/:id/void', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  const date = typeof req.body?.date === 'string' ? req.body.date : (typeof req.query.date === 'string' ? req.query.date : undefined);
  try {
    const result = await voidConsumption(userId, req.params.id, { date });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendFailure(res, error, '[CONSUME] Void failed:');
  }
});

// GET /api/consume?date=YYYY-MM-DD
// Lists that day's food log. Rows logged before ids existed are assigned one and saved.
router.get('/', async (req: Request, res: Response) => {
  const userId = (req as Request & { userId?: string }).userId;
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  const date = typeof req.query.date === 'string' ? req.query.date : '';
  try {
    const result = await listConsumption(userId, date, { authKind: 'user' });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ConsumptionError) {
      return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    }
    console.error('[CONSUME] List failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to read consumption' });
  }
});

// PATCH /api/consume/:id
// Replaces fields on one entry and recalculates that day's totals, flags, and effects.
// Does not append a second activity-log row, so meal XP is not applied again.
router.patch('/:id', async (req: Request, res: Response) => {
  const userId = (req as Request & { userId?: string }).userId;
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });
  const date = typeof req.query.date === 'string' ? req.query.date : undefined;
  try {
    const result = await correctConsumption(userId, req.params.id, {
      ...(req.body ?? {}),
      date: req.body?.date ?? date,
    }, { notifySystem: false, authKind: 'user' });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ConsumptionError) {
      return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    }
    console.error('[CONSUME] Correction failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to persist to database' });
  }
});

// POST /api/consume
// Body: itemName, protein, calories, buffValue, plus optional waterOz, caffeineMg,
// addedSugarG, alcohol { volumeOz, abvPercent }, supplements[], consumedAt, clientDate,
// mealQuality? (clean | dirty | flexible), mealHalf?.
// Omitting mealQuality leaves the line unmarked. XP is not awarded.
// Alcohol sets abstinencePrompt and does not change ACM item 0 or the streak.
router.post('/', async (req: Request, res: Response) => {
  const userId = (req as Request & { userId?: string }).userId;
  if (!userId) return res.status(401).json({ success: false, error: 'Missing user' });

  try {
    const result = await logConsumption(userId, req.body ?? {}, { notifySystem: false, authKind: 'user' });
    const source = result.hydrationOz !== null && typeof req.body?.waterOz === 'number' && req.body.waterOz > 0
      ? 'water' as const
      : 'consume' as const;
    const protein = typeof req.body?.protein === 'number' ? req.body.protein : 0;
    const calories = typeof req.body?.calories === 'number' ? req.body.calories : 0;
    const waterOz = typeof req.body?.waterOz === 'number' ? req.body.waterOz : 0;
    const logNotes = source === 'water'
      ? `+${waterOz} oz`
      : [protein > 0 && `+${protein}g protein`, calories > 0 && `${calories} kcal`, result.effects[0]?.dose]
        .filter(Boolean)
        .join(' · ') || undefined;
    const logEntry = pushLog({ activityType: result.itemName, xp: 0, notes: logNotes, source });
    emitToUser(io, userId, 'activity-logged', logEntry);

    console.log(`[CONSUME] ${result.itemName} protein=${result.proteinGrams}g hydration=${result.hydrationOz ?? 0}oz effects=${result.effects.map(e => e.name).join(', ') || 'none'}`);
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ConsumptionError) {
      return res.status(error.status).json({ success: false, error: error.code, message: error.message });
    }
    console.error('[CONSUME] DB write failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to persist to database' });
  }
});

export default router;
