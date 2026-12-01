/**
 * Protein floor for the training check-in.
 * This file is the only runtime default. The API, the form, and quest copy
 * read the resolved number from here (or from the user's saved override).
 * TRAINING_CHECKIN_PROTEIN_FLOOR_GRAMS overrides the default when it is a
 * positive number up to 500. A saved training_preferences row wins over both.
 */

export const DEFAULT_PROTEIN_FLOOR_GRAMS = 124;

export const PROTEIN_FLOOR_ENV = 'TRAINING_CHECKIN_PROTEIN_FLOOR_GRAMS';

export type ProteinFloorSource = 'user' | 'env' | 'default';

export interface ResolvedProteinFloor {
  grams: number;
  source: ProteinFloorSource;
}

export function roundGrams(value: number): number {
  return Math.round(value * 10) / 10;
}

export function isProteinFloor(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 500;
}

export function resolveProteinFloorGrams(userGrams: number | null | undefined): ResolvedProteinFloor {
  if (isProteinFloor(userGrams)) {
    return { grams: roundGrams(userGrams), source: 'user' };
  }
  const raw = process.env[PROTEIN_FLOOR_ENV];
  if (raw != null && raw.trim() !== '') {
    const parsed = Number(raw);
    if (isProteinFloor(parsed)) {
      return { grams: roundGrams(parsed), source: 'env' };
    }
  }
  return { grams: DEFAULT_PROTEIN_FLOOR_GRAMS, source: 'default' };
}
