/**
 * Daily training check-in.
 *
 * The check-in pays for logging, not for training. It does not create a quest
 * and it does not clear one. When the external System client has already
 * issued grokbot-daily-YYYY-MM-DD-training-checkin, submit marks that
 * objective done. Quest XP stays on POST /api/system/quests/:id/clear,
 * the same rule as every other daily. The proposed reward on that quest is
 * Sage +5 (TRAINING_CHECKIN_XP_PROPOSAL). Physical training or therapy
 * stays Warrior and is a different quest.
 *
 * Pain is stored on the check-in. It is not written to body_status.
 * body_status rows are injuries that can reduce activity XP, and a 0–10
 * score is not a new injury. Active rows for wrist, elbow, or foot are
 * returned alongside the check-in so the Health tab can show them together.
 */

import { ClassXp } from '../domain/systemQuest';
import {
  floorAfterOverride,
  linkedPainRegions,
  LinkedBodyStatus,
  parseCheckinBody,
  parseCheckinDate,
  proteinRemainingGrams,
  proteinTotalGrams,
  selectCheckinObjective,
  trainingCheckinQuestKey,
  TrainingCheckinError,
} from '../domain/trainingCheckin';
import { ResolvedProteinFloor } from '../config/trainingCheckin.config';
import { getActiveBodyStatuses } from './bodyStatus.service';
import { listConsumption } from './consumption.service';
import { getSystemQuestStore } from './systemQuest.store';
import { updateQuestProgress } from './systemQuest.service';
import { getTrainingCheckinStore, newCheckinId, StoredTrainingCheckin } from './trainingCheckin.store';

export interface ProteinSnapshot {
  totalGrams: number;
  floorGrams: number;
  remainingGrams: number;
  entryCount: number;
}

export interface QuestLink {
  found: boolean;
  id?: string;
  status?: string;
  idempotencyKey: string;
  objectiveId?: string;
  objectiveDone: boolean;
  cleared: boolean;
  /** XP this request applied. Daily logging does not apply any. */
  xpApplied: ClassXp[];
  /** Reward stored on the quest. Paid only when that quest is cleared. */
  storedXpReward: Record<string, number>;
  awaitingClear: boolean;
  error?: string;
}

export interface PublicCheckin {
  id: string;
  date: string;
  noSession: boolean;
  trained: boolean;
  pain: StoredTrainingCheckin['pain'];
  hardSession: StoredTrainingCheckin['hardSession'];
  proteinGrams: number;
  proteinFloorGrams: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingCheckinView {
  date: string;
  questKey: string;
  protein: ProteinSnapshot;
  proteinFloor: ResolvedProteinFloor;
  checkin: PublicCheckin | null;
  quest: QuestLink;
  linkedBodyStatus: LinkedBodyStatus[];
}

export interface SubmitResult extends TrainingCheckinView {
  created: boolean;
}

export async function getTrainingCheckin(
  userId: string,
  rawDate: unknown,
  opts?: { now?: Date },
): Promise<TrainingCheckinView> {
  const now = opts?.now ?? new Date();
  const date = parseCheckinDate(rawDate, now);
  return assemble(userId, date);
}

export async function submitTrainingCheckin(
  userId: string,
  body: unknown,
  opts?: { now?: Date },
): Promise<SubmitResult> {
  const now = opts?.now ?? new Date();
  const parsed = parseCheckinBody(body, now);
  const store = getTrainingCheckinStore();
  if (parsed.proteinFloorGrams != null) {
    await store.setProteinFloor(userId, parsed.proteinFloorGrams);
  }
  const protein = await readProtein(userId, parsed.date);
  const prefs = await store.getPreferences(userId);
  const floor = floorAfterOverride(prefs?.proteinFloorGrams, parsed.proteinFloorGrams);
  const existing = await store.findByDate(userId, parsed.date);
  const stamp = now.toISOString();
  const saved = await store.upsert({
    id: existing?.id ?? newCheckinId(),
    userId,
    checkinDate: parsed.date,
    noSession: parsed.noSession,
    trained: parsed.trained,
    pain: parsed.pain,
    hardSession: parsed.hardSession,
    proteinGrams: protein.totalGrams,
    proteinFloorGrams: floor.grams,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
  });
  const quest = await completeCheckinQuest(userId, parsed.date);
  const linked = await readLinked(userId);
  console.log(`[TRAINING-CHECKIN] ${saved.created ? 'created' : 'updated'} ${parsed.date} noSession=${parsed.noSession} trained=${parsed.trained}`);
  return {
    created: saved.created,
    ...view(parsed.date, protein, floor, saved.row, quest, linked),
  };
}

async function assemble(userId: string, date: string): Promise<TrainingCheckinView> {
  const store = getTrainingCheckinStore();
  const [row, prefs, protein, quest, linked] = await Promise.all([
    store.findByDate(userId, date),
    store.getPreferences(userId),
    readProtein(userId, date),
    readQuest(userId, date),
    readLinked(userId),
  ]);
  const floor = floorAfterOverride(prefs?.proteinFloorGrams, undefined);
  return view(date, protein, floor, row, quest, linked);
}

function view(
  date: string,
  protein: { totalGrams: number; entryCount: number },
  floor: ResolvedProteinFloor,
  row: StoredTrainingCheckin | null,
  quest: QuestLink,
  linked: LinkedBodyStatus[],
): TrainingCheckinView {
  return {
    date,
    questKey: trainingCheckinQuestKey(date),
    protein: {
      totalGrams: protein.totalGrams,
      floorGrams: floor.grams,
      remainingGrams: proteinRemainingGrams(protein.totalGrams, floor.grams),
      entryCount: protein.entryCount,
    },
    proteinFloor: floor,
    checkin: row ? presentCheckin(row) : null,
    quest,
    linkedBodyStatus: linked,
  };
}

function presentCheckin(row: StoredTrainingCheckin): PublicCheckin {
  return {
    id: row.id,
    date: row.checkinDate,
    noSession: row.noSession,
    trained: row.trained,
    pain: row.pain,
    hardSession: row.hardSession,
    proteinGrams: row.proteinGrams,
    proteinFloorGrams: row.proteinFloorGrams,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function readProtein(userId: string, date: string): Promise<{ totalGrams: number; entryCount: number }> {
  const listed = await listConsumption(userId, date);
  return {
    totalGrams: proteinTotalGrams(listed.entries, listed.proteinGrams),
    entryCount: listed.entries.length,
  };
}

/**
 * Show active injuries on the check-in regions. Never insert or update them.
 * A failed read leaves the check-in usable.
 */
async function readLinked(userId: string): Promise<LinkedBodyStatus[]> {
  try {
    const rows = await getActiveBodyStatuses(userId);
    return linkedPainRegions(rows);
  } catch (err) {
    console.warn('[TRAINING-CHECKIN] body status unread:', err instanceof Error ? err.message : err);
    return [];
  }
}

async function readQuest(userId: string, date: string): Promise<QuestLink> {
  const key = trainingCheckinQuestKey(date);
  const quest = await getSystemQuestStore().findByIdempotency(userId, key);
  if (!quest) return emptyQuest(key);
  return describeQuest(quest, []);
}

async function completeCheckinQuest(userId: string, date: string): Promise<QuestLink> {
  const key = trainingCheckinQuestKey(date);
  const store = getSystemQuestStore();
  const quest = await store.findByIdempotency(userId, key);
  if (!quest) return emptyQuest(key);
  if (quest.status !== 'active') return describeQuest(quest, []);
  const objective = selectCheckinObjective(quest.objectives);
  if (!objective) {
    return { ...describeQuest(quest, []), error: 'no_objective' };
  }
  try {
    const result = await updateQuestProgress(userId, quest.id, { objectiveId: objective.id, done: true });
    const saved = await store.findById(userId, quest.id);
    return describeQuest(saved ?? quest, result.xpApplied, result.quest.status);
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? String((err as { code: string }).code) : 'quest_update_failed';
    console.warn(`[TRAINING-CHECKIN] quest objective not updated: ${code}`);
    return { ...describeQuest(quest, []), error: code };
  }
}

function emptyQuest(key: string): QuestLink {
  return {
    found: false,
    idempotencyKey: key,
    objectiveDone: false,
    cleared: false,
    xpApplied: [],
    storedXpReward: {},
    awaitingClear: false,
  };
}

function describeQuest(
  quest: {
    id: string;
    status: string;
    idempotencyKey: string;
    objectives: { id: string; done?: boolean }[];
    xpReward: Record<string, number>;
  },
  xpApplied: ClassXp[],
  status = quest.status,
): QuestLink {
  const objective = selectCheckinObjective(quest.objectives);
  const objectiveDone = objective?.done === true;
  return {
    found: true,
    id: quest.id,
    status,
    idempotencyKey: quest.idempotencyKey,
    objectiveId: objective?.id,
    objectiveDone,
    cleared: status === 'cleared',
    xpApplied,
    storedXpReward: { ...quest.xpReward },
    awaitingClear: status === 'active' && objectiveDone,
  };
}

export { TrainingCheckinError };
