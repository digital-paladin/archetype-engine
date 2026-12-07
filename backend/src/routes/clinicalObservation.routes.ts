import { Router, Request, Response } from 'express';
import { ClinicalObservationError } from '../domain/clinicalObservation';
import { listClinicalObservations } from '../services/clinicalObservation.service';

const router = Router();

function sendError(res: Response, err: unknown): void {
  if (err instanceof ClinicalObservationError) {
    res.status(err.status).json({ success: false, error: err.code, message: err.message });
    return;
  }
  console.error('[CLINICAL-OBSERVATIONS]', err instanceof Error ? err.message : err);
  res.status(500).json({
    success: false,
    error: 'internal',
    message: err instanceof Error ? err.message : 'Unknown error',
  });
}

// GET /api/clinical-observations — player session. Service keys cannot call this path.
router.get('/', async (req: Request, res: Response) => {
  const userId = (req as Request & { userId?: string }).userId;
  if (!userId) {
    res.status(401).json({ success: false, error: 'Unauthorized' });
    return;
  }

  try {
    const observations = await listClinicalObservations(userId, req.query);
    res.json({ success: true, observations });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
