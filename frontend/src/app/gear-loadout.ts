import { GEAR_SLOTS, GearSlot, LEGACY_GEAR_SLOTS } from './gear-manifest';
import { GEAR_TIERS, GearTier } from './gear-unlocks.config';

export interface GearLoadoutEntry {
  slot: GearSlot;
  tier: GearTier;
}

/** Full plate set, sword, and shield. Used when this user has no saved loadout. */
export const DEFAULT_GEAR_LOADOUT: readonly GearLoadoutEntry[] = GEAR_SLOTS.map((slot) => ({
  slot,
  tier: 'plate' as const,
}));

/** Written by this version. #61 stored a bare array of the three pieces it knew. */
export const GEAR_LOADOUT_VERSION = 2;

const STORAGE_PREFIX = 'dp-gear-loadout:';
const LEGACY_SLOTS = new Set<string>(LEGACY_GEAR_SLOTS);

export function gearLoadoutKey(userId: string): string {
  return STORAGE_PREFIX + userId;
}

/**
 * Supabase access tokens carry the user id in `sub`. Other credentials
 * (demo tokens, API keys) get a one-way fingerprint so two people do not
 * share a loadout and the token itself is not written into the key.
 */
export function gearUserIdFromToken(token: string | null | undefined): string {
  if (!token) return 'guest';
  const parts = token.split('.');
  if (parts.length >= 2) {
    try {
      const json = JSON.parse(decodeBase64Url(parts[1])) as { sub?: unknown };
      if (typeof json.sub === 'string' && json.sub.length > 0 && json.sub.length < 128) {
        return json.sub;
      }
    } catch {
      // Not a JWT. Fall through to a fingerprint.
    }
  }
  return `key-${fnv1a(token)}`;
}

export interface GearLoadoutRecord {
  entries: GearLoadoutEntry[];
  /** True when the stored value was a #61 array and new slots were merged in. */
  legacy: boolean;
}

export function readGearLoadout(storage: Storage, userId: string): GearLoadoutEntry[] {
  return readGearLoadoutRecord(storage, userId).entries;
}

export function readGearLoadoutRecord(storage: Storage, userId: string): GearLoadoutRecord {
  const fallback = (): GearLoadoutRecord => ({
    entries: DEFAULT_GEAR_LOADOUT.map((entry) => ({ ...entry })),
    legacy: false,
  });
  try {
    const raw = storage.getItem(gearLoadoutKey(userId));
    if (!raw) return fallback();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return { entries: migrateLegacyEntries(parsed), legacy: true };
    }
    if (parsed && typeof parsed === 'object') {
      const entries = (parsed as { entries?: unknown }).entries;
      if (Array.isArray(entries)) {
        return { entries: sanitizeEntries(entries), legacy: false };
      }
    }
    return fallback();
  } catch {
    return fallback();
  }
}

export function writeGearLoadout(storage: Storage, userId: string, entries: readonly GearLoadoutEntry[]): void {
  storage.setItem(gearLoadoutKey(userId), JSON.stringify({
    v: GEAR_LOADOUT_VERSION,
    entries,
  }));
}

/**
 * #61 saved only the slots it had. Those on/off choices stay. Every slot
 * it could not represent is filled from the full-set default.
 */
function migrateLegacyEntries(parsed: unknown[]): GearLoadoutEntry[] {
  const stored = new Map<GearSlot, GearLoadoutEntry>();
  for (const entry of sanitizeEntries(parsed)) stored.set(entry.slot, entry);
  const entries: GearLoadoutEntry[] = [];
  for (const slot of GEAR_SLOTS) {
    const existing = stored.get(slot);
    if (existing) {
      entries.push(existing);
      continue;
    }
    if (!LEGACY_SLOTS.has(slot)) entries.push({ slot, tier: 'plate' });
  }
  return entries;
}

function sanitizeEntries(parsed: unknown[]): GearLoadoutEntry[] {
  const entries: GearLoadoutEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const slot = (item as { slot?: unknown }).slot;
    const tier = (item as { tier?: unknown }).tier;
    if (!isSlot(slot) || !isTier(tier)) continue;
    if (entries.some((entry) => entry.slot === slot)) continue;
    entries.push({ slot, tier });
  }
  return entries;
}

function isSlot(value: unknown): value is GearSlot {
  return typeof value === 'string' && (GEAR_SLOTS as readonly string[]).includes(value);
}

function isTier(value: unknown): value is GearTier {
  return typeof value === 'string' && (GEAR_TIERS as readonly string[]).includes(value);
}

function decodeBase64Url(segment: string): string {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return atob(padded);
}

function fnv1a(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}
