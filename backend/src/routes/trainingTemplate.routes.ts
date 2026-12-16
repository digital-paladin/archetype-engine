import { Router, Request, Response } from 'express';
import { TrainingTemplateError, isRealIsoDate } from '../domain/trainingTemplate';
import {
  createTrainingTemplate,
  forkTrainingTemplate,
  getTrainingLog,
  listTrainingTemplates,
  saveTrainingLog,
  updateOwnTemplate,
} from '../services/trainingTemplate.service';

const router = Router();

function authOf(req: Request): { userId: string; authKind: 'user' | 'service' } {
  const userId = (req as Request & { userId?: string }).userId;
  const authKind = ((req as Request & { authKind?: string }).authKind ?? 'user') as 'user' | 'service';
  if (!userId) {
    throw new TrainingTemplateError('unauthorized', 'Missing user', 401);
  }
  return { userId, authKind };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof TrainingTemplateError) {
    res.status(err.status).json({ success: false, error: err.code, message: err.message });
    return;
  }
  console.error('[TRAINING]', err instanceof Error ? err.message : err);
  res.status(500).json({
    success: false,
    error: 'internal',
    message: err instanceof Error ? err.message : 'Unknown error',
  });
}

function queryDate(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !isRealIsoDate(value)) {
    throw new TrainingTemplateError('invalid_training_template', 'date must be YYYY-MM-DD', 400);
  }
  return value;
}

router.get('/training-templates', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await listTrainingTemplates(userId, queryDate(req.query.date));
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/training-templates/fork', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await forkTrainingTemplate(userId, req.body ?? {});
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/training-templates', async (req: Request, res: Response) => {
  try {
    const { userId, authKind } = authOf(req);
    const result = await createTrainingTemplate(userId, req.body ?? {}, authKind);
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch('/training-templates/:id', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await updateOwnTemplate(userId, req.params.id, req.body ?? {});
    res.json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/training-logs/:id/text', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const log = await getTrainingLog(userId, req.params.id);
    res.type('text/plain').send(log.plainText);
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/training-logs/:id', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const log = await getTrainingLog(userId, req.params.id);
    res.json({ success: true, log });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/training-logs', async (req: Request, res: Response) => {
  try {
    const { userId } = authOf(req);
    const result = await saveTrainingLog(userId, req.body ?? {});
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
