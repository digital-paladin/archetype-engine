import { Router, Request, Response } from 'express';
import { SystemQuestError } from '../domain/systemQuest';
import {
  createServiceCredential,
  listServiceCredentials,
  revokeServiceCredential,
} from '../services/serviceCredential.service';
import {
  correctSystemQuest,
  createSystemQuest,
  decideRewardApproval,
  getSystemQuest,
  listSystemMessages,
  listSystemQuests,
  postSystemMessage,
  revealSystemQuest,
  resolveSystemQuest,
  updateAcquisitionBudget,
  updateQuestProgress,
} from '../services/systemQuest.service';
import { ConsumptionError, correctConsumption, listConsumption, logConsumption } from '../services/consumption.service';
import { readCaffeineSleepFlag } from '../services/caffeineRule';
import { chicagoDay } from '../services/activityOccurredAt';
import { isRealIsoDate } from '../services/recoveryQuests.service';
import { getDataService } from '../services/data/dataService';
import type { CharacterStats } from '../services/data/IDataService';
import { BodyCompositionError, BodyCompositionReading } from '../domain/bodyComposition';
import { ClinicalObservationError } from '../domain/clinicalObservation';
import { HumeDailyError } from '../domain/humeDaily';
import { TrainingCheckinError } from '../domain/trainingCheckin';
import { correctBodyComposition, listBodyComposition, logBodyComposition } from '../services/bodyComposition.service';
import { importClinicalObservations, listClinicalObservations } from '../services/clinicalObservation.service';
import { correctHumeDaily, listHumeDaily, logHumeDaily } from '../services/humeDaily.service';
import { adaptBodyCompositionReading } from '../services/humeScanSource';
import { getTrainingCheckin, submitTrainingCheckin } from '../services/trainingCheckin.service';
import { awardPostedHumeScan, PostedHumeScanXp } from '../services/wearableMetricXp.service';

const router = Router();

function authOf(req: Request): { userId: string; authKind: 'user' | 'service' } {
  const userId = (req as Request & { userId?: string }).userId;
  const authKind = ((req as Request & { authKind?: string }).authKind ?? 'user') as 'user' | 'service';
  if (!userId) throw new SystemQuestError('unauthorized', 'Missing user', 401);
  return { userId, authKind };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof SystemQuestError) {
    res.status(err.status).json({
      success: false,
      error: err.code,
      message: err.message,
      ...(err.extra ?? {}),
    });
    return;
  }
  console.error('[SYSTEM]', err instanceof Error ? err.message : err);
  res.status(500).json({
    success: false,
    error: 'internal',
    message: err instanceof Error ? err.message : 'Unknown error',
  });
}

/** Class rows only. `character_stats` is selected with `*`, so extra columns must not leak. */
function toStatusTree(stat: CharacterStats): {
  className: string;
  level: number;
  currentXp: number;
  totalXp: number;
} {
  return {
    className: stat.class_name,
    level: stat.level,
    currentXp: stat.current_xp,
    totalXp: stat.total_xp,
  };
}

function sendBodyCompositionError(res: Response, err: unknown): boolean {
  if (err instanceof BodyCompositionError || err instanceof HumeDailyError) {
    res.status(err.status).json({ success: false, error: err.code, message: err.message });
    return true;
  }
  return false;
}

function sendClinicalObservationError(res: Response, err: unknown): boolean {
  if (err instanceof ClinicalObservationError) {
    res.status(err.status).json({ success: false, error: err.code, message: err.message });
    return true;
  }
  return false;
}

async function xpForStoredReading(userId: string, reading: BodyCompositionReading): Promise<PostedHumeScanXp> {
  const adapted = adaptBodyCompositionReading(reading as unknown as Record<string, unknown>);
  if (!adapted) {
    return {
      metric: 'hume-scan',
      xp: 0,
      replay: false,
      reason: 'no_award',
      dedupeKey: null,
      activityType: null,
      className: null,
      awardDate: null,
      previouslyAwarded: null,
      countsTowardPassiveCap: false,
    };
  }
  return awardPostedHumeScan(userId, adapted);
}

function requirePlayer(authKind: 'user' | 'service'): void {
  if (authKind === 'service') {
    throw new SystemQuestError(
      'service_key_scope',
      'Service credentials cannot manage credentials or approve money rewards',
      403,
    );
  }
}

router.post('/quests', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await createSystemQuest(userId, req.body ?? {}, authKind);
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/quests', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const includeHidden = req.query.includeHidden === 'true';
    if (status && !['active', 'cleared', 'failed', 'expired'].includes(status)) {
      throw new SystemQuestError('invalid_quest', 'status filter is invalid', 400);
    }
    const result = await listSystemQuests(userId, {
      status: status as 'active' | 'cleared' | 'failed' | 'expired' | undefined,
      includeHidden,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/quests/:id', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const quest = await getSystemQuest(userId, req.params.id, {
      includeHidden: req.query.includeHidden === 'true',
    });
    res.json({ success: true, quest });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch('/quests/:id/progress', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await updateQuestProgress(userId, req.params.id, req.body ?? {});
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch('/quests/:id/budget', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const quest = await updateAcquisitionBudget(userId, req.params.id, req.body ?? {});
    res.json({ success: true, quest, xpApplied: [] });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch('/quests/:id', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await correctSystemQuest(userId, req.params.id, req.body ?? {}, authKind);
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/quests/:id/clear', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    // XP is read from the stored quest. req.body.xp is intentionally ignored.
    const result = await resolveSystemQuest(userId, req.params.id, 'cleared');
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/quests/:id/fail', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await resolveSystemQuest(userId, req.params.id, 'failed');
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/quests/:id/reveal', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const quest = await revealSystemQuest(userId, req.params.id);
    res.json({ success: true, quest });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/quests/:id/reward-approval', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const quest = await decideRewardApproval(userId, req.params.id, req.body?.decision, authKind);
    res.json({ success: true, quest });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/messages', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await postSystemMessage(userId, req.body ?? {}, authKind);
    res.status(result.idempotentReplay ? 200 : 201).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/body-composition', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    // Raw scale values. req.body.xp is ignored. The weekly Hume scan uses the
    // existing wearable awarder (outside the 40/day passive cap, 3-day window).
    const result = await logBodyComposition(userId, req.body ?? {});
    const xpApplied = await xpForStoredReading(userId, result.reading);
    res.status(result.idempotentReplay ? 200 : 201).json({ success: true, ...result, xpApplied });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

router.patch('/body-composition/:id', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await correctBodyComposition(userId, req.params.id, req.body ?? {}, { authKind });
    const xpApplied = await xpForStoredReading(userId, result.reading);
    res.json({ success: true, ...result, xpApplied });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

/**
 * GET /api/system/training-checkin?date=YYYY-MM-DD
 * Today's check-in, the live protein total against the floor, and whether
 * the logging quest's objective is already done. Does not award XP.
 */
router.get('/training-checkin', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const result = await getTrainingCheckin(userId, date);
    res.json({ success: true, ...result });
  } catch (err) {
    if (sendTrainingCheckinError(res, err)) return;
    sendError(res, err);
  }
});

/**
 * POST /api/system/training-checkin
 * Save the 2-minute check-in. Protein is summed from consumption.
 * When today's logging quest exists, its objective is marked done.
 * The quest is not cleared and its XP is not paid here.
 */
router.post('/training-checkin', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await submitTrainingCheckin(userId, req.body ?? {});
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    if (sendTrainingCheckinError(res, err)) return;
    sendError(res, err);
  }
});

function sendTrainingCheckinError(res: Response, err: unknown): boolean {
  if (err instanceof TrainingCheckinError) {
    res.status(err.status).json({ success: false, error: err.code, message: err.message });
    return true;
  }
  return false;
}

router.get('/body-composition', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const readings = await listBodyComposition(userId, req.query.limit);
    res.json({ success: true, readings });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

/**
 * POST /api/system/clinical-observations
 * Batch of portal vitals and labs. Each row is inserted or skipped when
 * (user_id, idempotency_key) already exists. One bad row does not reject
 * the rest. Units and flags are stored verbatim. This does not award XP.
 */
router.post('/clinical-observations', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await importClinicalObservations(userId, req.body ?? {});
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    if (sendClinicalObservationError(res, err)) return;
    sendError(res, err);
  }
});

/** GET /api/system/clinical-observations — metricCode, category, from, to, limit. */
router.get('/clinical-observations', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const observations = await listClinicalObservations(userId, req.query);
    res.json({ success: true, observations });
  } catch (err) {
    if (sendClinicalObservationError(res, err)) return;
    sendError(res, err);
  }
});

router.post('/hume-daily', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    // Display and journal vitals only. Steps, sleep, HR, and HRV pay nothing.
    const result = await logHumeDaily(userId, req.body ?? {});
    res.status(result.idempotentReplay ? 200 : 201).json({ success: true, ...result });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

router.get('/hume-daily', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const readings = await listHumeDaily(userId, req.query.limit, req.query.date);
    res.json({ success: true, readings });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

router.patch('/hume-daily/:id', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await correctHumeDaily(userId, req.params.id, req.body ?? {}, { authKind });
    res.json({ success: true, ...result });
  } catch (err) {
    if (sendBodyCompositionError(res, err)) return;
    sendError(res, err);
  }
});

/**
 * GET /api/system/caffeine-sleep-flag?date=YYYY-MM-DD
 * One line when that night's sleep score is under 70 and caffeine was logged
 * at or after 2:00 PM America/Chicago the prior day. xpDelta is always 0.
 * `date` is the sleep night (Oura summary day). It defaults to today in Chicago.
 */
router.get('/caffeine-sleep-flag', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const raw = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const date = raw || chicagoDay(new Date());
    if (!isRealIsoDate(date)) {
      res.status(400).json({
        success: false,
        error: 'invalid_date',
        message: 'date must be YYYY-MM-DD',
      });
      return;
    }
    const flag = await readCaffeineSleepFlag(userId, date);
    res.json({ success: true, ...flag });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/consumption', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    const result = await listConsumption(userId, date, { authKind: 'user' });
    res.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof ConsumptionError) {
      res.status(err.status).json({ success: false, error: err.code, message: err.message });
      return;
    }
    sendError(res, err);
  }
});

router.patch('/consumption/:id', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!key || key.length > 200 || /[\r\n]/.test(key)) {
      throw new ConsumptionError('invalid_consumption', 'idempotencyKey is required (1–200 characters)', 400);
    }
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const result = await correctConsumption(userId, req.params.id, {
      ...(req.body ?? {}),
      idempotencyKey: key,
      date: req.body?.date ?? date,
    }, { notifySystem: true, authKind });
    res.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof ConsumptionError) {
      res.status(err.status).json({ success: false, error: err.code, message: err.message });
      return;
    }
    sendError(res, err);
  }
});

router.post('/consumption', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!key || key.length > 200 || /[\r\n]/.test(key)) {
      throw new SystemQuestError('invalid_consumption', 'idempotencyKey is required (1–200 characters)', 400);
    }
    const result = await logConsumption(userId, { ...(req.body ?? {}), idempotencyKey: key }, {
      notifySystem: true,
      authKind,
    });
    res.status(result.idempotentReplay ? 200 : 201).json({ success: true, ...result });
  } catch (err) {
    if (err instanceof ConsumptionError) {
      res.status(err.status).json({ success: false, error: err.code, message: err.message });
      return;
    }
    sendError(res, err);
  }
});

router.get('/messages', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const messages = await listSystemMessages(userId, Number.isFinite(limit) ? limit : 50);
    res.json({ success: true, messages });
  } catch (err) {
    sendError(res, err);
  }
});

/**
 * GET /api/system/status
 * Levels and XP per class for the credential's user.
 * Reads `character_stats` only. Does not fall back to the markdown character sheet,
 * and does not return profile, birth date, or rpg_stats (the personal API key lives there).
 */
router.get('/status', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const stats = await getDataService().getCharacterStats(userId);
    const trees = stats
      .map(toStatusTree)
      .sort((a, b) => a.className.localeCompare(b.className));
    res.json({ success: true, trees });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/credentials', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    requirePlayer(authKind);
    const result = await createServiceCredential(userId, req.body ?? {});
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/credentials', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    requirePlayer(authKind);
    const credentials = await listServiceCredentials(userId);
    res.json({ success: true, credentials });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/credentials/:id', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    requirePlayer(authKind);
    const credential = await revokeServiceCredential(userId, req.params.id);
    res.json({ success: true, credential });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
