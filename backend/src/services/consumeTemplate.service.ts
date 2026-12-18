import { proteinGoalGrams, resolveConsumptionConfig } from '../config/consumptionEffects.config';
import { StatusEffect } from '../models/statusEffect';
import {
  ConsumeTemplate,
  ConsumeTemplatePayload,
  ConsumeTemplateStore,
  getConsumeTemplateStore,
  newTemplateId,
} from './consumeTemplate.store';
import {
  AlcoholInput,
  ConsumptionError,
  ConsumptionInput,
  ConsumptionOptions,
  ConsumptionResult,
  SupplementInput,
  assertConsumptionInput,
  findConsumptionEntry,
  logConsumption,
} from './consumption.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FLAG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PORTIONS = [0.5, 1, 2] as const;
const PAYLOAD_MAX = 8000;

export interface TemplateWriteInput {
  label?: unknown;
  icon?: unknown;
  payload?: unknown;
  entryId?: unknown;
  date?: unknown;
  sortOrder?: unknown;
  pinned?: unknown;
}

export interface TemplateConsumeInput {
  idempotencyKey?: unknown;
  portionMultiplier?: unknown;
  consumedAt?: unknown;
  clientDate?: unknown;
  /** Optional. A quick-slot tap that omits this does not mark the meal. */
  mealQuality?: unknown;
  mealShare?: unknown;
  mealHalf?: unknown;
  mealItems?: unknown;
}

export interface TemplateProgress {
  addedOz: number;
  ounces: number;
  goalOz: number;
  percent: number;
}

export interface TemplateProteinProgress {
  addedGrams: number;
  grams: number;
  goalGrams: number;
  percent: number;
}

export interface TemplateConsumeResult {
  entry: ConsumptionResult;
  effectsApplied: StatusEffect[];
  hydration: TemplateProgress;
  protein: TemplateProteinProgress;
  portion: { multiplier: number; calories: number };
  idempotentReplay: boolean;
}

export interface ConsumeTemplateOptions extends ConsumptionOptions {
  store?: ConsumeTemplateStore;
}

function storeOf(options: ConsumeTemplateOptions): ConsumeTemplateStore {
  return options.store ?? getConsumeTemplateStore();
}

function requireUserTemplateId(id: string): void {
  if (!UUID_RE.test(id)) {
    throw new ConsumptionError('not_found', 'Quick slot not found', 404);
  }
}

export function sortTemplates(rows: ConsumeTemplate[]): ConsumeTemplate[] {
  return rows.slice().sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.useCount !== b.useCount) return b.useCount - a.useCount;
    const aUsed = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0;
    const bUsed = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0;
    if (aUsed !== bUsed) return bUsed - aUsed;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt < b.createdAt ? -1 : 1;
  });
}

export async function listTemplates(
  userId: string,
  options: ConsumeTemplateOptions = {},
): Promise<ConsumeTemplate[]> {
  return sortTemplates(await storeOf(options).list(userId));
}

function readLabel(value: unknown, fallback?: string): string {
  const raw = value === undefined || value === null || value === '' ? fallback : value;
  if (typeof raw !== 'string') {
    throw new ConsumptionError('invalid_template', 'label is required (1–80 characters)', 400);
  }
  const label = raw.trim();
  if (!label || label.length > 80) {
    throw new ConsumptionError('invalid_template', 'label is required (1–80 characters)', 400);
  }
  return label;
}

function readIcon(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') {
    throw new ConsumptionError('invalid_template', 'icon must be 1–16 characters', 400);
  }
  const icon = value.trim();
  if (!icon || icon.length > 16) {
    throw new ConsumptionError('invalid_template', 'icon must be 1–16 characters', 400);
  }
  return icon;
}

function readPinned(value: unknown, fallback = false): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new ConsumptionError('invalid_template', 'pinned must be true or false', 400);
  }
  return value;
}

function readSortOrder(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10000) {
    throw new ConsumptionError('invalid_template', 'sortOrder must be an integer from 0 to 10000', 400);
  }
  return value;
}

function readOptionalString(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) {
    throw new ConsumptionError('invalid_template', `${field} must be a string up to ${max} characters`, 400);
  }
  return value.trim();
}

function readFlags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) {
    throw new ConsumptionError('invalid_template', 'ingredientFlags must be an array of up to 8 keys', 400);
  }
  return value.map(flag => {
    if (typeof flag !== 'string' || flag.length > 40 || !FLAG_RE.test(flag)) {
      throw new ConsumptionError('invalid_template', 'ingredientFlags entries must be short lowercase keys', 400);
    }
    return flag;
  });
}

function defaultIcon(payload: ConsumeTemplatePayload): string {
  if (payload.alcohol) return '🍺';
  if (payload.waterOz > 0 && payload.calories === 0 && payload.protein === 0 && payload.caffeineMg === 0) return '💧';
  if (payload.caffeineMg > 0) return '☕';
  if (payload.supplements.length > 0) return '💊';
  return '🍽';
}

function asPayloadRecord(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ConsumptionError('invalid_template', 'payload must be an object', 400);
  }
  if (JSON.stringify(value).length > PAYLOAD_MAX) {
    throw new ConsumptionError('invalid_template', 'payload is too large', 400);
  }
  return value as Record<string, unknown>;
}

function payloadFromParts(
  raw: Record<string, unknown>,
  base: ConsumeTemplatePayload | null,
  now: Date,
): ConsumeTemplatePayload {
  const pick = <T>(key: string, fallback: T): unknown => (
    Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : fallback
  );
  const payload: ConsumeTemplatePayload = {
    itemName: typeof pick('itemName', base?.itemName ?? '') === 'string'
      ? String(pick('itemName', base?.itemName ?? '')).trim()
      : '',
    protein: numberOr(pick('protein', base?.protein ?? 0), 'protein'),
    calories: numberOr(pick('calories', base?.calories ?? 0), 'calories'),
    waterOz: numberOr(pick('waterOz', base?.waterOz ?? 0), 'waterOz'),
    caffeineMg: numberOr(pick('caffeineMg', base?.caffeineMg ?? 0), 'caffeineMg'),
    addedSugarG: numberOr(pick('addedSugarG', base?.addedSugarG ?? 0), 'addedSugarG'),
    totalSugarG: nullableNumber(pick('totalSugarG', base?.totalSugarG ?? null)),
    alcohol: readAlcohol(pick('alcohol', base?.alcohol ?? null)),
    supplements: readSupplements(pick('supplements', base?.supplements ?? [])),
    notes: readOptionalString(pick('notes', base?.notes ?? null), 'notes', 2000),
    buffValue: readOptionalString(pick('buffValue', base?.buffValue ?? null), 'buffValue', 200),
    ingredientFlags: readFlags(pick('ingredientFlags', base?.ingredientFlags ?? [])),
  };
  assertConsumptionInput(inputFromPayload(payload), now);
  return payload;
}

function numberOr(value: unknown, field: string): number {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ConsumptionError('invalid_template', `${field} must be a non-negative number`, 400);
  }
  return value;
}

function nullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = numberOr(value, 'totalSugarG');
  return n > 0 ? n : null;
}

function readAlcohol(value: unknown): AlcoholInput | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ConsumptionError('invalid_template', 'alcohol must be an object or null', 400);
  }
  const raw = value as { volumeOz?: unknown; abvPercent?: unknown };
  return {
    volumeOz: numberOr(raw.volumeOz, 'alcohol.volumeOz'),
    abvPercent: numberOr(raw.abvPercent, 'alcohol.abvPercent'),
  };
}

function readSupplements(value: unknown): SupplementInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ConsumptionError('invalid_template', 'supplements must be an array', 400);
  }
  return value.map(entry => {
    const raw = entry as { key?: unknown; amount?: unknown; unit?: unknown };
    const key = typeof raw?.key === 'string' ? raw.key.trim().toLowerCase() : '';
    if (!key) {
      throw new ConsumptionError('invalid_template', 'each supplement needs a key and a positive amount', 400);
    }
    const supplement: SupplementInput = { key, amount: numberOr(raw.amount, 'supplements.amount') };
    if (typeof raw.unit === 'string' && raw.unit.trim()) supplement.unit = raw.unit.trim();
    return supplement;
  });
}

function inputFromPayload(payload: ConsumeTemplatePayload, extra: ConsumptionInput = {}): ConsumptionInput {
  return {
    itemName: payload.itemName,
    protein: payload.protein,
    calories: payload.calories,
    waterOz: payload.waterOz,
    caffeineMg: payload.caffeineMg,
    addedSugarG: payload.addedSugarG,
    totalSugarG: payload.totalSugarG,
    alcohol: payload.alcohol,
    supplements: payload.supplements,
    notes: payload.notes ?? undefined,
    buffValue: payload.buffValue ?? undefined,
    ingredientFlags: payload.ingredientFlags,
    ...extra,
  };
}

async function payloadForCreate(
  userId: string,
  body: TemplateWriteInput,
  options: ConsumeTemplateOptions,
): Promise<ConsumeTemplatePayload> {
  const now = options.now ?? new Date();
  const entryId = typeof body.entryId === 'string' ? body.entryId.trim() : '';
  let base: ConsumeTemplatePayload | null = null;
  if (entryId) {
    if (entryId.length > 80) throw new ConsumptionError('not_found', 'Consumption entry not found', 404);
    const dateHint = typeof body.date === 'string' && body.date ? body.date : null;
    if (dateHint && !/^\d{4}-\d{2}-\d{2}$/.test(dateHint)) {
      throw new ConsumptionError('invalid_template', 'date must be YYYY-MM-DD', 400);
    }
    const located = await findConsumptionEntry(userId, entryId, dateHint, options);
    if (!located) throw new ConsumptionError('not_found', 'Consumption entry not found', 404);
    base = {
      itemName: located.entry.itemName,
      protein: located.entry.protein,
      calories: located.entry.calories,
      waterOz: located.entry.waterOz,
      caffeineMg: located.entry.caffeineMg,
      addedSugarG: located.entry.addedSugarG,
      totalSugarG: located.entry.totalSugarG,
      alcohol: located.entry.alcohol,
      supplements: located.entry.supplements,
      notes: located.entry.notes,
      buffValue: located.buffValue,
      ingredientFlags: located.entry.dietFlags.filter(flag => FLAG_RE.test(flag)),
    };
  }
  if (!base && (body.payload === undefined || body.payload === null)) {
    throw new ConsumptionError('invalid_template', 'payload or entryId is required', 400);
  }
  return payloadFromParts(asPayloadRecord(body.payload), base, now);
}

export async function createTemplate(
  userId: string,
  body: TemplateWriteInput,
  options: ConsumeTemplateOptions = {},
): Promise<ConsumeTemplate> {
  const now = options.now ?? new Date();
  const payload = await payloadForCreate(userId, body, options);
  const stamp = now.toISOString();
  const row: ConsumeTemplate = {
    id: newTemplateId(),
    userId,
    label: readLabel(body.label, payload.itemName),
    icon: readIcon(body.icon, defaultIcon(payload)),
    payload,
    sortOrder: readSortOrder(body.sortOrder),
    pinned: readPinned(body.pinned),
    useCount: 0,
    lastUsedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return storeOf(options).insert(row);
}

export async function updateTemplate(
  userId: string,
  id: string,
  body: TemplateWriteInput,
  options: ConsumeTemplateOptions = {},
): Promise<ConsumeTemplate> {
  requireUserTemplateId(id);
  const store = storeOf(options);
  const existing = await store.find(userId, id);
  if (!existing) throw new ConsumptionError('not_found', 'Quick slot not found', 404);
  if (body.entryId !== undefined) {
    throw new ConsumptionError('invalid_template', 'entryId cannot be changed on an existing quick slot', 400);
  }
  const now = options.now ?? new Date();
  const payload = body.payload === undefined
    ? existing.payload
    : payloadFromParts(asPayloadRecord(body.payload), existing.payload, now);
  const next = await store.update(userId, id, {
    label: readLabel(body.label === undefined ? existing.label : body.label),
    icon: readIcon(body.icon === undefined ? existing.icon : body.icon, existing.icon),
    payload,
    sortOrder: readSortOrder(body.sortOrder, existing.sortOrder),
    pinned: readPinned(body.pinned, existing.pinned),
    updatedAt: now.toISOString(),
  });
  if (!next) throw new ConsumptionError('not_found', 'Quick slot not found', 404);
  return next;
}

export async function deleteTemplate(
  userId: string,
  id: string,
  options: ConsumeTemplateOptions = {},
): Promise<void> {
  requireUserTemplateId(id);
  const removed = await storeOf(options).remove(userId, id);
  if (!removed) throw new ConsumptionError('not_found', 'Quick slot not found', 404);
}

function readPortion(value: unknown): number {
  if (value === undefined || value === null || value === '') return 1;
  const portion = typeof value === 'number' ? value : Number.NaN;
  if (!PORTIONS.includes(portion as 0.5 | 1 | 2)) {
    throw new ConsumptionError('invalid_template', 'portionMultiplier must be 0.5, 1, or 2', 400);
  }
  return portion;
}

function scaleAmount(value: number, portion: number): number {
  return Math.round(value * portion * 1000) / 1000;
}

export function scalePayload(payload: ConsumeTemplatePayload, portion: number): ConsumeTemplatePayload {
  const alcohol = payload.alcohol
    ? { volumeOz: scaleAmount(payload.alcohol.volumeOz, portion), abvPercent: payload.alcohol.abvPercent }
    : null;
  return {
    ...payload,
    protein: scaleAmount(payload.protein, portion),
    calories: scaleAmount(payload.calories, portion),
    waterOz: scaleAmount(payload.waterOz, portion),
    caffeineMg: scaleAmount(payload.caffeineMg, portion),
    addedSugarG: scaleAmount(payload.addedSugarG, portion),
    totalSugarG: payload.totalSugarG == null ? null : scaleAmount(payload.totalSugarG, portion),
    alcohol: alcohol && alcohol.volumeOz > 0 ? alcohol : null,
    supplements: payload.supplements
      .map(supplement => ({ ...supplement, amount: scaleAmount(supplement.amount, portion) }))
      .filter(supplement => supplement.amount > 0),
    ingredientFlags: payload.ingredientFlags.slice(),
  };
}

function percent(current: number, goal: number): number {
  if (!(goal > 0) || !(current > 0)) return 0;
  return Math.round((current / goal) * 100);
}

function presentConsume(
  logged: ConsumptionResult,
  scaled: ConsumeTemplatePayload,
  portion: number,
): TemplateConsumeResult {
  const cfg = resolveConsumptionConfig();
  const goalOz = cfg.hydration.goalOz;
  const goalGrams = proteinGoalGrams(cfg);
  const ounces = logged.hydrationOz ?? 0;
  return {
    entry: logged,
    effectsApplied: logged.effects,
    hydration: {
      addedOz: scaled.waterOz,
      ounces,
      goalOz,
      percent: percent(ounces, goalOz),
    },
    protein: {
      addedGrams: scaled.protein,
      grams: logged.proteinGrams,
      goalGrams,
      percent: percent(logged.proteinGrams, goalGrams),
    },
    portion: { multiplier: portion, calories: scaled.calories },
    idempotentReplay: logged.idempotentReplay,
  };
}

export async function consumeTemplate(
  userId: string,
  id: string,
  body: TemplateConsumeInput,
  options: ConsumeTemplateOptions = {},
): Promise<TemplateConsumeResult> {
  requireUserTemplateId(id);
  const store = storeOf(options);
  const template = await store.find(userId, id);
  if (!template) throw new ConsumptionError('not_found', 'Quick slot not found', 404);
  if (typeof body.idempotencyKey !== 'string' || !body.idempotencyKey.trim()) {
    throw new ConsumptionError('invalid_template', 'idempotencyKey is required (1–200 characters)', 400);
  }
  const portion = readPortion(body.portionMultiplier);
  const scaled = scalePayload(template.payload, portion);
  const now = options.now ?? new Date();
  const extra: ConsumptionInput = {
    idempotencyKey: body.idempotencyKey.trim(),
    consumedAt: typeof body.consumedAt === 'string' ? body.consumedAt : undefined,
    clientDate: typeof body.clientDate === 'string' ? body.clientDate : undefined,
  };
  if (body.mealQuality !== undefined) extra.mealQuality = body.mealQuality as ConsumptionInput['mealQuality'];
  if (body.mealShare !== undefined) extra.mealShare = body.mealShare as ConsumptionInput['mealShare'];
  if (body.mealHalf !== undefined) extra.mealHalf = body.mealHalf as ConsumptionInput['mealHalf'];
  if (body.mealItems !== undefined) extra.mealItems = body.mealItems as ConsumptionInput['mealItems'];
  const logged = await logConsumption(userId, inputFromPayload(scaled, extra), {
    notifySystem: false,
    authKind: 'user',
    now,
    journal: options.journal,
    config: options.config,
  });
  if (!logged.idempotentReplay) {
    await store.markUsed(userId, id, now.toISOString());
  }
  return presentConsume(logged, scaled, portion);
}
