/**
 * Structured training-session templates.
 *
 * A coach agent pushes a day's template. The player fills sets, reps, holds,
 * assist, load, pain, and notes in the app. Logging a session does not award XP.
 *
 * Thursday is a rest day: nothing here auto-assigns a template to Thursday.
 * An agent may still store an explicit Thursday template; that is their post,
 * not a schedule this module invents.
 *
 * Pure module: no database, no XP, no Node-only imports. The Angular form
 * imports this file so the editor and the API share one schema.
 */

export const SAMPLE_TEMPLATE_KEY = 'sample:rings-metcon';

/** Objective id on the daily check-in quest from open PR #53. */
export const TRAINING_CHECKIN_OBJECTIVE_ID = 'logged';

export function trainingCheckinQuestKey(sessionDate: string): string {
  return `grokbot-daily-${sessionDate}-training-checkin`;
}

export class TrainingTemplateError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'TrainingTemplateError';
  }
}

export type TemplateSource = 'agent' | 'user' | 'sample';
export type PerSetField = 'reps' | 'holdSeconds' | 'assistLb' | 'load';
export type PerExerciseField = 'assistLb' | 'load';
export type LineInput = 'count' | 'seconds';
export type FieldMode = 'off' | 'set' | 'once';

export interface PainSite {
  id: string;
  label: string;
}

export interface SetsRepsPrescription {
  type: 'sets_reps';
  sets: number;
  reps: number;
}

export interface SetsSecondsPrescription {
  type: 'sets_seconds';
  sets: number;
  seconds: number;
}

export interface SetsMaxPrescription {
  type: 'sets_max';
  sets: number;
  targetMinSeconds: number | null;
  targetMaxSeconds: number | null;
}

export type ExercisePrescription =
  | SetsRepsPrescription
  | SetsSecondsPrescription
  | SetsMaxPrescription;

export interface ExerciseBlock {
  id: string;
  kind: 'exercise';
  name: string;
  prescription: ExercisePrescription;
  rest: string;
  regression: string | null;
  perSet: PerSetField[];
  perExercise: PerExerciseField[];
}

export interface RetestLine {
  id: string;
  label: string;
  input: LineInput;
  /** Printed after the number, for example "s". */
  unit: string | null;
}

export interface RetestBlock {
  id: string;
  kind: 'retest';
  name: string;
  lines: RetestLine[];
}

export interface CircuitMove {
  id: string;
  label: string;
  count: boolean;
  assistLb: boolean;
  /** Printed after the count, for example "per leg". */
  suffix: string | null;
}

export interface CircuitBlock {
  id: string;
  kind: 'circuit';
  name: string;
  restBetween: string | null;
  moves: CircuitMove[];
}

export interface FinisherBlock {
  id: string;
  kind: 'finisher';
  name: string;
  durationMinutes: number | null;
}

export type TrainingBlock = ExerciseBlock | RetestBlock | CircuitBlock | FinisherBlock;

export interface TrainingDefinition {
  title: string;
  location: string;
  /** Null marks a reusable library template, not a day assignment. */
  sessionDate: string | null;
  painSites: PainSite[];
  includeRpe: boolean;
  includeDuration: boolean;
  blocks: TrainingBlock[];
}

export interface SetEntry {
  reps: number | null;
  holdSeconds: number | null;
  assistLb: number | null;
  load: number | null;
}

export interface ExerciseResponse {
  kind: 'exercise';
  sets: SetEntry[];
  assistLb: number | null;
  load: number | null;
}

export interface RetestResponse {
  kind: 'retest';
  lines: Record<string, number | null>;
}

export interface CircuitMoveResponse {
  count: number | null;
  assistLb: number | null;
}

export interface CircuitResponse {
  kind: 'circuit';
  moves: Record<string, CircuitMoveResponse>;
}

export interface FinisherResponse {
  kind: 'finisher';
  done: boolean | null;
}

export type BlockResponse = ExerciseResponse | RetestResponse | CircuitResponse | FinisherResponse;

export interface TrainingResponses {
  painBefore: Record<string, number | null>;
  painAfter: Record<string, number | null>;
  rpe: number | null;
  durationMinutes: number | null;
  notes: string;
  blocks: Record<string, BlockResponse>;
}

export interface TemplateChoice {
  key: string;
  source: TemplateSource;
  sessionDate: string | null;
}

const PER_SET: readonly PerSetField[] = ['reps', 'holdSeconds', 'assistLb', 'load'];
const PER_EXERCISE: readonly PerExerciseField[] = ['assistLb', 'load'];
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/;

function fail(message: string): never {
  throw new TrainingTemplateError('invalid_training_template', message, 400);
}

export function isRealIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Sunday = 0 … Saturday = 6, from the calendar date, not the local timezone. */
export function weekdayIndex(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isThursday(isoDate: string): boolean {
  return isRealIsoDate(isoDate) && weekdayIndex(isoDate) === 4;
}

export function formatSessionDate(isoDate: string): string {
  if (!isRealIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const month = dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${weekday} ${month} ${d}`;
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Known JSON keys. Not an index signature, so both compilers allow dot access. */
interface JsonObject {
  id?: unknown;
  kind?: unknown;
  name?: unknown;
  title?: unknown;
  location?: unknown;
  sessionDate?: unknown;
  painSites?: unknown;
  includeRpe?: unknown;
  includeDuration?: unknown;
  blocks?: unknown;
  prescription?: unknown;
  rest?: unknown;
  regression?: unknown;
  perSet?: unknown;
  perExercise?: unknown;
  lines?: unknown;
  moves?: unknown;
  input?: unknown;
  unit?: unknown;
  label?: unknown;
  count?: unknown;
  assistLb?: unknown;
  load?: unknown;
  suffix?: unknown;
  restBetween?: unknown;
  durationMinutes?: unknown;
  type?: unknown;
  sets?: unknown;
  reps?: unknown;
  seconds?: unknown;
  holdSeconds?: unknown;
  targetMinSeconds?: unknown;
  targetMaxSeconds?: unknown;
  notes?: unknown;
  painBefore?: unknown;
  painAfter?: unknown;
  rpe?: unknown;
  done?: unknown;
}

function asRecord(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value as JsonObject;
}

function readId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !ID_RE.test(value)) {
    fail(`${label} must be 1–40 letters, numbers, "_" or "-"`);
  }
  return value;
}

function readText(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') fail(`${label} is required`);
  const text = value.trim();
  if (text.length < min || text.length > max || /[\r\n]/.test(text)) {
    fail(`${label} must be ${min}–${max} characters on one line`);
  }
  return text;
}

function readOptionalText(value: unknown, label: string, max: number): string | null {
  if (value == null || value === '') return null;
  return readText(value, label, 1, max);
}

function readBool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') fail(`${label} must be true or false`);
  return value;
}

function readInt(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${label} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function readOptionalScore(
  value: unknown,
  label: string,
  min: number,
  max: number,
  integer: boolean,
): number | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a number`);
  if (integer && !Number.isInteger(value)) fail(`${label} must be a whole number`);
  if (value < min || value > max) fail(`${label} must be between ${min} and ${max}`);
  if (!integer) {
    const scaled = value * 100;
    if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
      fail(`${label} can have at most 2 decimal places`);
    }
  }
  return value;
}

function uniqueIds(ids: string[], label: string): void {
  if (new Set(ids).size !== ids.length) fail(`${label} ids must be unique`);
}

function readStringList(value: unknown, allowed: readonly string[], label: string): string[] {
  if (!Array.isArray(value)) fail(`${label} must be a list`);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !allowed.includes(item)) fail(`${label} has an unknown field`);
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function readPrescription(value: unknown): ExercisePrescription {
  const raw = asRecord(value, 'prescription');
  const type = raw.type;
  const sets = readInt(raw.sets, 'sets', 1, 20);
  if (type === 'sets_reps') {
    return { type, sets, reps: readInt(raw.reps, 'reps', 1, 500) };
  }
  if (type === 'sets_seconds') {
    return { type, sets, seconds: readInt(raw.seconds, 'seconds', 1, 600) };
  }
  if (type === 'sets_max') {
    const targetMinSeconds = readOptionalScore(raw.targetMinSeconds, 'target min seconds', 0, 600, true);
    const targetMaxSeconds = readOptionalScore(raw.targetMaxSeconds, 'target max seconds', 0, 600, true);
    if (targetMinSeconds != null && targetMaxSeconds != null && targetMinSeconds > targetMaxSeconds) {
      fail('target min seconds cannot be above target max seconds');
    }
    return { type, sets, targetMinSeconds, targetMaxSeconds };
  }
  fail('prescription type must be sets_reps, sets_seconds, or sets_max');
}

function readExercise(raw: JsonObject): ExerciseBlock {
  const perSet = readStringList(raw.perSet, PER_SET, 'perSet') as PerSetField[];
  const perExercise = readStringList(raw.perExercise, PER_EXERCISE, 'perExercise') as PerExerciseField[];
  for (const field of perExercise) {
    if (perSet.includes(field)) fail(`${field} cannot be both per set and once for the exercise`);
  }
  if (perSet.length + perExercise.length < 1) fail('an exercise needs at least one input field');
  return {
    id: readId(raw.id, 'exercise id'),
    kind: 'exercise',
    name: readText(raw.name, 'exercise name', 1, 80),
    prescription: readPrescription(raw.prescription),
    rest: readText(raw.rest, 'rest', 1, 40),
    regression: readOptionalText(raw.regression, 'regression', 80),
    perSet,
    perExercise,
  };
}

function readRetest(raw: JsonObject): RetestBlock {
  if (!Array.isArray(raw.lines) || raw.lines.length < 1 || raw.lines.length > 12) {
    fail('a retest needs 1–12 lines');
  }
  const lines: RetestLine[] = raw.lines.map((line, index) => {
    const row = asRecord(line, `retest line ${index + 1}`);
    const input = row.input;
    if (input !== 'count' && input !== 'seconds') fail('retest input must be count or seconds');
    return {
      id: readId(row.id, 'retest line id'),
      label: readText(row.label, 'retest label', 1, 80),
      input,
      unit: readOptionalText(row.unit, 'retest unit', 12),
    };
  });
  uniqueIds(lines.map(line => line.id), 'retest line');
  return {
    id: readId(raw.id, 'retest id'),
    kind: 'retest',
    name: readText(raw.name, 'retest name', 1, 80),
    lines,
  };
}

function readCircuit(raw: JsonObject): CircuitBlock {
  if (!Array.isArray(raw.moves) || raw.moves.length < 1 || raw.moves.length > 12) {
    fail('a circuit needs 1–12 moves');
  }
  const moves = raw.moves.map((move, index) => {
    const row = asRecord(move, `circuit move ${index + 1}`);
    const count = readBool(row.count, 'circuit count');
    const assistLb = readBool(row.assistLb, 'circuit assist');
    if (!count && !assistLb) fail('a circuit move needs a count, assist, or both');
    return {
      id: readId(row.id, 'circuit move id'),
      label: readText(row.label, 'circuit move', 1, 80),
      count,
      assistLb,
      suffix: readOptionalText(row.suffix, 'circuit suffix', 24),
    };
  });
  uniqueIds(moves.map(move => move.id), 'circuit move');
  return {
    id: readId(raw.id, 'circuit id'),
    kind: 'circuit',
    name: readText(raw.name, 'circuit name', 1, 80),
    restBetween: readOptionalText(raw.restBetween, 'rest between', 40),
    moves,
  };
}

function readFinisher(raw: JsonObject): FinisherBlock {
  return {
    id: readId(raw.id, 'finisher id'),
    kind: 'finisher',
    name: readText(raw.name, 'finisher name', 1, 80),
    durationMinutes: readOptionalScore(raw.durationMinutes, 'finisher minutes', 1, 180, true),
  };
}

function readBlock(value: unknown, index: number): TrainingBlock {
  const raw = asRecord(value, `block ${index + 1}`);
  if (raw.kind === 'exercise') return readExercise(raw);
  if (raw.kind === 'retest') return readRetest(raw);
  if (raw.kind === 'circuit') return readCircuit(raw);
  if (raw.kind === 'finisher') return readFinisher(raw);
  fail(`block ${index + 1} kind must be exercise, retest, circuit, or finisher`);
}

export function parseDefinition(value: unknown): TrainingDefinition {
  const raw = asRecord(value, 'template');
  if (!Array.isArray(raw.blocks) || raw.blocks.length < 1 || raw.blocks.length > 40) {
    fail('template needs 1–40 blocks');
  }
  if (!Array.isArray(raw.painSites) || raw.painSites.length > 12) fail('pain sites must be a list of at most 12');
  const painSites = raw.painSites.map((site, index) => {
    const row = asRecord(site, `pain site ${index + 1}`);
    return {
      id: readId(row.id, 'pain site id'),
      label: readText(row.label, 'pain site', 1, 40),
    };
  });
  uniqueIds(painSites.map(site => site.id), 'pain site');
  const blocks = raw.blocks.map((block, index) => readBlock(block, index));
  uniqueIds(blocks.map(block => block.id), 'block');
  const sessionDate = raw.sessionDate == null || raw.sessionDate === ''
    ? null
    : readText(raw.sessionDate, 'sessionDate', 10, 10);
  if (sessionDate != null && !isRealIsoDate(sessionDate)) fail('sessionDate must be YYYY-MM-DD');
  return {
    title: readText(raw.title, 'title', 1, 80),
    location: raw.location == null || raw.location === '' ? '' : readText(raw.location, 'location', 1, 80),
    sessionDate,
    painSites,
    includeRpe: raw.includeRpe == null ? false : readBool(raw.includeRpe, 'includeRpe'),
    includeDuration: raw.includeDuration == null ? false : readBool(raw.includeDuration, 'includeDuration'),
    blocks,
  };
}

export function readIdempotencyKey(value: unknown, max = 140): string {
  if (typeof value !== 'string') fail(`idempotencyKey is required (1–${max} characters)`);
  const key = value.trim();
  if (!key || key.length > max || /[\r\n]/.test(key)) {
    fail(`idempotencyKey is required (1–${max} characters)`);
  }
  return key;
}

function blankSet(): SetEntry {
  return { reps: null, holdSeconds: null, assistLb: null, load: null };
}

function emptyExerciseResponse(block: ExerciseBlock): ExerciseResponse {
  return {
    kind: 'exercise',
    sets: Array.from({ length: block.prescription.sets }, () => blankSet()),
    assistLb: null,
    load: null,
  };
}

export function emptyResponses(definition: TrainingDefinition): TrainingResponses {
  const painBefore: Record<string, number | null> = {};
  const painAfter: Record<string, number | null> = {};
  for (const site of definition.painSites) {
    painBefore[site.id] = null;
    painAfter[site.id] = null;
  }
  const blocks: Record<string, BlockResponse> = {};
  for (const block of definition.blocks) {
    if (block.kind === 'exercise') blocks[block.id] = emptyExerciseResponse(block);
    else if (block.kind === 'retest') {
      const lines: Record<string, number | null> = {};
      for (const line of block.lines) lines[line.id] = null;
      blocks[block.id] = { kind: 'retest', lines };
    } else if (block.kind === 'circuit') {
      const moves: Record<string, CircuitMoveResponse> = {};
      for (const move of block.moves) moves[move.id] = { count: null, assistLb: null };
      blocks[block.id] = { kind: 'circuit', moves };
    } else {
      blocks[block.id] = { kind: 'finisher', done: null };
    }
  }
  return {
    painBefore,
    painAfter,
    rpe: null,
    durationMinutes: null,
    notes: '',
    blocks,
  };
}

function readSetEntry(value: unknown, index: number): SetEntry {
  const raw = asRecord(value, `set ${index + 1}`);
  return {
    reps: readOptionalScore(raw.reps, `set ${index + 1} reps`, 0, 500, true),
    holdSeconds: readOptionalScore(raw.holdSeconds, `set ${index + 1} hold seconds`, 0, 3600, true),
    assistLb: readOptionalScore(raw.assistLb, `set ${index + 1} assist lb`, 0, 2000, false),
    load: readOptionalScore(raw.load, `set ${index + 1} load`, 0, 2000, false),
  };
}

function isExerciseResponse(value: BlockResponse | undefined): value is ExerciseResponse {
  return !!value && value.kind === 'exercise';
}

function isRetestResponse(value: BlockResponse | undefined): value is RetestResponse {
  return !!value && value.kind === 'retest';
}

function isCircuitResponse(value: BlockResponse | undefined): value is CircuitResponse {
  return !!value && value.kind === 'circuit';
}

function isFinisherResponse(value: BlockResponse | undefined): value is FinisherResponse {
  return !!value && value.kind === 'finisher';
}

/**
 * Keep entered numbers for blocks, sets, lines, and pain sites that still exist.
 * Drop values whose block or field was removed. New slots stay empty.
 */
export function reconcileResponses(
  next: TrainingDefinition,
  previous: TrainingResponses | null,
): TrainingResponses {
  const base = emptyResponses(next);
  if (!previous) return base;
  for (const site of next.painSites) {
    const before = previous.painBefore?.[site.id];
    const after = previous.painAfter?.[site.id];
    if (typeof before === 'number') base.painBefore[site.id] = before;
    if (typeof after === 'number') base.painAfter[site.id] = after;
  }
  if (next.includeRpe && typeof previous.rpe === 'number') base.rpe = previous.rpe;
  if (next.includeDuration && typeof previous.durationMinutes === 'number') {
    base.durationMinutes = previous.durationMinutes;
  }
  base.notes = typeof previous.notes === 'string' ? previous.notes : '';
  for (const block of next.blocks) {
    const prior = previous.blocks?.[block.id];
    if (block.kind === 'exercise' && isExerciseResponse(prior)) {
      const response = base.blocks[block.id] as ExerciseResponse;
      response.sets = response.sets.map((slot, index) => {
        const old = prior.sets[index] ?? blankSet();
        return {
          reps: block.perSet.includes('reps') ? old.reps : null,
          holdSeconds: block.perSet.includes('holdSeconds') ? old.holdSeconds : null,
          assistLb: block.perSet.includes('assistLb') ? old.assistLb : null,
          load: block.perSet.includes('load') ? old.load : null,
        };
      });
      response.assistLb = block.perExercise.includes('assistLb') ? prior.assistLb : null;
      response.load = block.perExercise.includes('load') ? prior.load : null;
    } else if (block.kind === 'retest' && isRetestResponse(prior)) {
      const response = base.blocks[block.id] as RetestResponse;
      for (const line of block.lines) {
        const value = prior.lines[line.id];
        if (typeof value === 'number') response.lines[line.id] = value;
      }
    } else if (block.kind === 'circuit' && isCircuitResponse(prior)) {
      const response = base.blocks[block.id] as CircuitResponse;
      for (const move of block.moves) {
        const old = prior.moves[move.id];
        if (!old) continue;
        response.moves[move.id] = {
          count: move.count && typeof old.count === 'number' ? old.count : null,
          assistLb: move.assistLb && typeof old.assistLb === 'number' ? old.assistLb : null,
        };
      }
    } else if (block.kind === 'finisher' && isFinisherResponse(prior)) {
      (base.blocks[block.id] as FinisherResponse).done = prior.done;
    }
  }
  return base;
}

function looseResponses(value: unknown): TrainingResponses {
  const raw = asRecord(value, 'responses');
  const blocksRaw = raw.blocks == null ? {} : asRecord(raw.blocks, 'responses.blocks');
  const blocks: Record<string, BlockResponse> = {};
  for (const [id, block] of Object.entries(blocksRaw)) {
    if (!ID_RE.test(id)) continue;
    const row = asRecord(block, `response ${id}`);
    if (row.kind === 'exercise') {
      const sets = Array.isArray(row.sets) ? row.sets.map((set, index) => readSetEntry(set, index)) : [];
      blocks[id] = {
        kind: 'exercise',
        sets,
        assistLb: readOptionalScore(row.assistLb, 'assist lb', 0, 2000, false),
        load: readOptionalScore(row.load, 'load', 0, 2000, false),
      };
    } else if (row.kind === 'retest') {
      const linesRaw = row.lines == null ? {} : asRecord(row.lines, 'retest lines');
      const lines: Record<string, number | null> = {};
      for (const [lineId, lineValue] of Object.entries(linesRaw)) {
        if (!ID_RE.test(lineId)) continue;
        lines[lineId] = readOptionalScore(lineValue, lineId, 0, 3600, true);
      }
      blocks[id] = { kind: 'retest', lines };
    } else if (row.kind === 'circuit') {
      const movesRaw = row.moves == null ? {} : asRecord(row.moves, 'circuit moves');
      const moves: Record<string, CircuitMoveResponse> = {};
      for (const [moveId, moveValue] of Object.entries(movesRaw)) {
        if (!ID_RE.test(moveId)) continue;
        const move = asRecord(moveValue, moveId);
        moves[moveId] = {
          count: readOptionalScore(move.count, `${moveId} count`, 0, 500, true),
          assistLb: readOptionalScore(move.assistLb, `${moveId} assist lb`, 0, 2000, false),
        };
      }
      blocks[id] = { kind: 'circuit', moves };
    } else if (row.kind === 'finisher') {
      const done = row.done == null ? null : readBool(row.done, 'done');
      blocks[id] = { kind: 'finisher', done };
    }
  }
  const painBefore = asRecord(raw.painBefore ?? {}, 'pain before');
  const painAfter = asRecord(raw.painAfter ?? {}, 'pain after');
  const readPain = (bag: JsonObject): Record<string, number | null> => {
    const out: Record<string, number | null> = {};
    for (const [id, score] of Object.entries(bag)) {
      if (!ID_RE.test(id)) continue;
      out[id] = readOptionalScore(score, `pain ${id}`, 0, 10, true);
    }
    return out;
  };
  const notes = raw.notes == null ? '' : raw.notes;
  if (typeof notes !== 'string' || notes.length > 4000) fail('notes must be 4000 characters or fewer');
  return {
    painBefore: readPain(painBefore),
    painAfter: readPain(painAfter),
    rpe: readOptionalScore(raw.rpe, 'RPE', 1, 10, true),
    durationMinutes: readOptionalScore(raw.durationMinutes, 'duration minutes', 1, 600, true),
    notes,
    blocks,
  };
}

/** Validate a filled session and drop fields the template no longer asks for. */
export function parseResponses(definition: TrainingDefinition, value: unknown): TrainingResponses {
  return reconcileResponses(definition, looseResponses(value));
}

function blank(value: number | null): string {
  return value == null ? '__' : String(value);
}

function joinBlanks(values: Array<number | null>): string {
  return values.map(value => blank(value)).join(' ');
}

export function formatPrescription(block: ExerciseBlock): string {
  const prescription = block.prescription;
  if (prescription.type === 'sets_reps') return `${prescription.sets}x${prescription.reps}`;
  if (prescription.type === 'sets_seconds') return `${prescription.sets}x${prescription.seconds}s`;
  const parts: string[] = [];
  if (prescription.targetMinSeconds != null && prescription.targetMaxSeconds != null) {
    parts.push(`tgt ${prescription.targetMinSeconds}-${prescription.targetMaxSeconds}s`);
  } else if (prescription.targetMinSeconds != null) {
    parts.push(`tgt ${prescription.targetMinSeconds}s`);
  } else if (prescription.targetMaxSeconds != null) {
    parts.push(`tgt ${prescription.targetMaxSeconds}s`);
  }
  if (block.regression) parts.push(`regress ${block.regression}`);
  return `${prescription.sets}x max${parts.length ? ` (${parts.join('; ')})` : ''}`;
}

function exerciseLine(block: ExerciseBlock, response: ExerciseResponse): string {
  const chunks = [`${block.name} ${formatPrescription(block)}`];
  if (block.prescription.type !== 'sets_max' && block.regression) {
    chunks[0] += ` (regress: ${block.regression})`;
  }
  if (block.rest) chunks.push(`rest ${block.rest}`);
  const fields: string[] = [];
  if (block.perSet.includes('reps')) fields.push(`reps: ${joinBlanks(response.sets.map(set => set.reps))}`);
  if (block.perSet.includes('holdSeconds')) {
    fields.push(`hold s: ${joinBlanks(response.sets.map(set => set.holdSeconds))}`);
  }
  if (block.perSet.includes('assistLb')) {
    fields.push(`assist lb: ${joinBlanks(response.sets.map(set => set.assistLb))}`);
  } else if (block.perExercise.includes('assistLb')) {
    fields.push(`assist lb: ${blank(response.assistLb)}`);
  }
  if (block.perSet.includes('load')) fields.push(`load: ${joinBlanks(response.sets.map(set => set.load))}`);
  else if (block.perExercise.includes('load')) fields.push(`load: ${blank(response.load)}`);
  if (fields.length) chunks.push(fields.join('  '));
  return chunks.join('  ');
}

function painLine(sites: PainSite[], scores: Record<string, number | null>): string {
  return sites.map(site => `${site.label} ${blank(scores[site.id] ?? null)}`).join(' ');
}

function doneToken(done: boolean | null): string {
  if (done === true) return 'yes';
  if (done === false) return 'no';
  return '__';
}

/** Plain text a coach agent can read. Empty inputs stay as `__`. */
export function renderSession(
  definition: TrainingDefinition,
  responses: TrainingResponses,
  sessionDate: string,
): string {
  const place = definition.location ? `${definition.title} – ${definition.location}` : definition.title;
  const lines = [
    `${place}, ${formatSessionDate(sessionDate)}    Pain before: ${painLine(definition.painSites, responses.painBefore)}`,
  ];
  for (const block of definition.blocks) {
    const response = responses.blocks[block.id];
    if (block.kind === 'exercise' && isExerciseResponse(response)) {
      lines.push(exerciseLine(block, response));
    } else if (block.kind === 'retest' && isRetestResponse(response)) {
      const parts = block.lines.map(line => {
        const value = blank(response.lines[line.id] ?? null);
        return line.unit ? `${line.label} ${value} ${line.unit}` : `${line.label} ${value}`;
      });
      lines.push(`${block.name}: ${parts.join(' | ')}`);
    } else if (block.kind === 'circuit' && isCircuitResponse(response)) {
      const parts = block.moves.map(move => {
        const filled = response.moves[move.id] ?? { count: null, assistLb: null };
        let text = move.label;
        if (move.count) text += ` ${blank(filled.count)}`;
        if (move.assistLb) text += ` (assist lb ${blank(filled.assistLb)})`;
        if (move.suffix) text += ` ${move.suffix}`;
        return text;
      });
      let text = `${block.name}: ${parts.join(' | ')}`;
      if (block.restBetween) text += `  rest ${block.restBetween}`;
      lines.push(text);
    } else if (block.kind === 'finisher' && isFinisherResponse(response)) {
      const minutes = block.durationMinutes != null ? ` ${block.durationMinutes} min` : '';
      lines.push(`${block.name}${minutes}: done ${doneToken(response.done)}`);
    }
  }
  if (definition.painSites.length) {
    lines.push(`Pain after: ${painLine(definition.painSites, responses.painAfter)}`);
  }
  if (definition.includeRpe) lines.push(`Intensity (RPE): ${blank(responses.rpe)}`);
  if (definition.includeDuration) lines.push(`Duration min: ${blank(responses.durationMinutes)}`);
  lines.push('Notes:');
  if (responses.notes.trim()) lines.push(responses.notes.trim());
  return lines.join('\n');
}

function replaceBlock(definition: TrainingDefinition, id: string, block: TrainingBlock): TrainingDefinition {
  const index = definition.blocks.findIndex(item => item.id === id);
  if (index < 0) fail('block not found');
  const blocks = definition.blocks.slice();
  blocks[index] = block;
  return { ...definition, blocks };
}

export function updateExercise(
  definition: TrainingDefinition,
  id: string,
  patch: Partial<Omit<ExerciseBlock, 'id' | 'kind'>>,
): TrainingDefinition {
  const current = definition.blocks.find(block => block.id === id);
  if (!current || current.kind !== 'exercise') fail('exercise not found');
  return parseDefinition(replaceBlock(definition, id, { ...current, ...patch, id, kind: 'exercise' }));
}

export function setExerciseField(block: ExerciseBlock, field: PerSetField, mode: FieldMode): ExerciseBlock {
  const perSet = block.perSet.filter(item => item !== field);
  const perExercise = block.perExercise.filter(item => item !== field);
  if (mode === 'set') perSet.push(field);
  else if (mode === 'once') {
    if (field !== 'assistLb' && field !== 'load') fail(`${field} is entered per set`);
    perExercise.push(field);
  }
  return { ...block, perSet, perExercise };
}

export function setPrescriptionType(block: ExerciseBlock, type: ExercisePrescription['type']): ExerciseBlock {
  const sets = block.prescription.sets;
  if (type === 'sets_reps') return { ...block, prescription: { type, sets, reps: 8 } };
  if (type === 'sets_seconds') return { ...block, prescription: { type, sets, seconds: 20 } };
  return {
    ...block,
    prescription: { type, sets, targetMinSeconds: 20, targetMaxSeconds: 30 },
  };
}

export function addBlock(
  definition: TrainingDefinition,
  block: TrainingBlock,
  index = definition.blocks.length,
): TrainingDefinition {
  const blocks = definition.blocks.slice();
  const at = Math.max(0, Math.min(index, blocks.length));
  blocks.splice(at, 0, block);
  return parseDefinition({ ...definition, blocks });
}

export function removeBlock(definition: TrainingDefinition, id: string): TrainingDefinition {
  return parseDefinition({
    ...definition,
    blocks: definition.blocks.filter(block => block.id !== id),
  });
}

export function moveBlock(definition: TrainingDefinition, index: number, direction: -1 | 1): TrainingDefinition {
  const next = index + direction;
  if (index < 0 || index >= definition.blocks.length || next < 0 || next >= definition.blocks.length) {
    return definition;
  }
  const blocks = definition.blocks.slice();
  const [item] = blocks.splice(index, 1);
  blocks.splice(next, 0, item);
  return { ...definition, blocks };
}

export function reorderBlocks(definition: TrainingDefinition, from: number, to: number): TrainingDefinition {
  if (from === to || from < 0 || to < 0 || from >= definition.blocks.length || to >= definition.blocks.length) {
    return definition;
  }
  const blocks = definition.blocks.slice();
  const [item] = blocks.splice(from, 1);
  blocks.splice(to, 0, item);
  return { ...definition, blocks };
}

export function setPainSites(definition: TrainingDefinition, painSites: PainSite[]): TrainingDefinition {
  return parseDefinition({ ...definition, painSites });
}

let idSeq = 0;

export function newLocalId(prefix: string): string {
  idSeq += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${rand}${idSeq}`;
}

export function blankExercise(id = newLocalId('ex')): ExerciseBlock {
  return {
    id,
    kind: 'exercise',
    name: 'Exercise',
    prescription: { type: 'sets_reps', sets: 3, reps: 8 },
    rest: '60s',
    regression: null,
    perSet: ['reps'],
    perExercise: [],
  };
}

export function blankRetest(id = newLocalId('retest')): RetestBlock {
  return {
    id,
    kind: 'retest',
    name: 'Retest',
    lines: [{ id: newLocalId('line'), label: 'Test', input: 'count', unit: null }],
  };
}

export function blankCircuit(id = newLocalId('circuit')): CircuitBlock {
  return {
    id,
    kind: 'circuit',
    name: 'Circuit',
    restBetween: '60s',
    moves: [{ id: newLocalId('move'), label: 'Move', count: true, assistLb: false, suffix: null }],
  };
}

export function blankFinisher(id = newLocalId('finisher')): FinisherBlock {
  return { id, kind: 'finisher', name: 'Finisher', durationMinutes: null };
}

/**
 * What the form opens on its own.
 * Thursday never receives the sample or a library template automatically.
 * A template whose sessionDate is that Thursday was stored on purpose and can open.
 */
export function suggestTemplate(date: string, choices: TemplateChoice[]): TemplateChoice | null {
  if (!isRealIsoDate(date)) return null;
  const assigned = choices.filter(choice => choice.sessionDate === date && choice.source !== 'sample');
  const userCopy = assigned.find(choice => choice.source === 'user');
  if (userCopy) return userCopy;
  const agent = assigned.find(choice => choice.source === 'agent');
  if (agent) return agent;
  if (isThursday(date)) return null;
  return choices.find(choice => choice.source === 'sample')
    ?? null;
}

export function forkIdempotencyKey(parentKey: string, mode: 'day' | 'library', sessionDate: string | null): string {
  const key = mode === 'library'
    ? `library:${parentKey}`
    : `day-copy:${parentKey}:${sessionDate ?? ''}`;
  if (mode === 'day' && (!sessionDate || !isRealIsoDate(sessionDate))) fail('a day copy needs a session date');
  if (key.length > 160) fail('that template key is too long to copy');
  return key;
}

export const SAMPLE_RINGS_METCON: TrainingDefinition = {
  title: 'RINGS + MetCon',
  location: 'TTI',
  sessionDate: '2026-12-02',
  painSites: [
    { id: 'wrist', label: 'wrist' },
    { id: 'elbow', label: 'elbow' },
    { id: 'foot', label: 'foot' },
  ],
  includeRpe: true,
  includeDuration: true,
  blocks: [
    {
      id: 'ring-hang',
      kind: 'exercise',
      name: 'Ring hang',
      prescription: { type: 'sets_seconds', sets: 2, seconds: 20 },
      rest: '60s',
      regression: null,
      perSet: ['holdSeconds'],
      perExercise: [],
    },
    {
      id: 'scap-pull-ups',
      kind: 'exercise',
      name: 'Scap pull-ups',
      prescription: { type: 'sets_reps', sets: 3, reps: 8 },
      rest: '60s',
      regression: null,
      perSet: ['reps'],
      perExercise: [],
    },
    {
      id: 'ring-push-ups',
      kind: 'exercise',
      name: 'Ring push-ups (feet 6")',
      prescription: { type: 'sets_reps', sets: 2, reps: 10 },
      rest: '60s',
      regression: null,
      perSet: ['reps'],
      perExercise: [],
    },
    {
      id: 'ring-dips',
      kind: 'exercise',
      name: 'Ring dips',
      prescription: { type: 'sets_reps', sets: 3, reps: 5 },
      rest: '90-120s',
      regression: 'assisted 3x3-5',
      perSet: ['reps'],
      perExercise: ['assistLb'],
    },
    {
      id: 'false-grip-hang',
      kind: 'exercise',
      name: 'False-grip hang',
      prescription: { type: 'sets_seconds', sets: 3, seconds: 10 },
      rest: '90s',
      regression: null,
      perSet: ['holdSeconds'],
      perExercise: [],
    },
    {
      id: 'tuck-l-sit',
      kind: 'exercise',
      name: 'Tuck L-sit',
      prescription: { type: 'sets_max', sets: 3, targetMinSeconds: 20, targetMaxSeconds: 30 },
      rest: '60s',
      regression: '5-10s',
      perSet: ['holdSeconds'],
      perExercise: [],
    },
    {
      id: 'gate-1',
      kind: 'retest',
      name: 'Gate 1 retest',
      lines: [
        { id: 'strict-pull-ups', label: 'strict pull-ups max', input: 'count', unit: null },
        { id: 'squat-hold', label: 'squat hold', input: 'seconds', unit: 's' },
      ],
    },
    {
      id: 'metcon',
      kind: 'circuit',
      name: 'MetCon',
      restBetween: '60s between moves',
      moves: [
        { id: 'push-ups', label: 'push-ups', count: true, assistLb: false, suffix: null },
        { id: 'pull-ups', label: 'strict/assisted pull-ups', count: true, assistLb: true, suffix: null },
        { id: 'pistols', label: 'pistols/box', count: true, assistLb: false, suffix: 'per leg' },
      ],
    },
    {
      id: 'neck',
      kind: 'finisher',
      name: 'Neck finisher',
      durationMinutes: 10,
    },
  ],
};

export function sampleDefinition(): TrainingDefinition {
  return clone(SAMPLE_RINGS_METCON);
}

export const EMPTY_SAMPLE_TEXT = [
  'RINGS + MetCon – TTI, Wed Dec 2    Pain before: wrist __ elbow __ foot __',
  'Ring hang 2x20s  rest 60s  hold s: __ __',
  'Scap pull-ups 3x8  rest 60s  reps: __ __ __',
  'Ring push-ups (feet 6") 2x10  rest 60s  reps: __ __',
  'Ring dips 3x5 (regress: assisted 3x3-5)  rest 90-120s  reps: __ __ __  assist lb: __',
  'False-grip hang 3x10s  rest 90s  hold s: __ __ __',
  'Tuck L-sit 3x max (tgt 20-30s; regress 5-10s)  rest 60s  hold s: __ __ __',
  'Gate 1 retest: strict pull-ups max __ | squat hold __ s',
  'MetCon: push-ups __ | strict/assisted pull-ups __ (assist lb __) | pistols/box __ per leg  rest 60s between moves',
  'Neck finisher 10 min: done __',
  'Pain after: wrist __ elbow __ foot __',
  'Intensity (RPE): __',
  'Duration min: __',
  'Notes:',
].join('\n');
