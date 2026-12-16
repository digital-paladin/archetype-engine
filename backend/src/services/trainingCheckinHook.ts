import { getSystemQuestStore } from './systemQuest.store';
import {
  TRAINING_CHECKIN_OBJECTIVE_ID,
  trainingCheckinQuestKey,
} from '../domain/trainingTemplate';

export interface TrainingCheckinLink {
  linked: boolean;
  reason: 'objective_logged' | 'quest_not_found' | 'quest_not_active' | 'objective_missing' | 'hook_error';
  questId: string | null;
  /** Always empty. This hook does not award XP and does not clear the quest. */
  xpApplied: [];
}

/**
 * Mark the daily training check-in objective `logged` when a session is submitted.
 *
 * The quest key is `grokbot-daily-YYYY-MM-DD-training-checkin`. Open PR #53
 * (branch cursor/training-checkin-b940, migration 018, not merged) is what
 * documents that quest and adds POST /api/system/training-checkin. This hook
 * does not depend on that route or that migration. It only updates an objective
 * that already exists on an active daily quest.
 *
 * It does not create the quest, so Thursday is not given a check-in by this
 * module. It does not clear the quest, so stored quest XP is not paid.
 * Acquisition milestone XP is not involved because the quest must be a daily.
 *
 * TODO(#53): after PR #53 is merged, a follow-up can also send pain scores to
 * POST /api/system/training-checkin. Until then, pain lives on the training log.
 */
export async function markTrainingCheckinLogged(
  userId: string,
  sessionDate: string,
): Promise<TrainingCheckinLink> {
  try {
    const store = getSystemQuestStore();
    const quest = await store.findByIdempotency(userId, trainingCheckinQuestKey(sessionDate));
    if (!quest) return { linked: false, reason: 'quest_not_found', questId: null, xpApplied: [] };
    if (quest.kind !== 'daily' || quest.status !== 'active') {
      return { linked: false, reason: 'quest_not_active', questId: quest.id, xpApplied: [] };
    }
    const objective = quest.objectives.find(item => item.id === TRAINING_CHECKIN_OBJECTIVE_ID);
    if (!objective) return { linked: false, reason: 'objective_missing', questId: quest.id, xpApplied: [] };
    if (!objective.done) {
      objective.done = true;
      objective.progress = Math.max(objective.progress, objective.target || 1);
      quest.updatedAt = new Date().toISOString();
      await store.update(quest);
    }
    return { linked: true, reason: 'objective_logged', questId: quest.id, xpApplied: [] };
  } catch (err) {
    console.error('[TRAINING] check-in hook failed:', err instanceof Error ? err.message : err);
    return { linked: false, reason: 'hook_error', questId: null, xpApplied: [] };
  }
}
