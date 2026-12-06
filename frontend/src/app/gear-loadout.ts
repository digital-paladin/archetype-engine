import { GEAR_SLOTS, GearSlot } from './gear-manifest';
import { GEAR_TIERS, GearTier } from './gear-unlocks.config';

export interface GearLoadoutEntry {
  slot: GearSlot;
  tier: GearTier;
}

/** Plate helm and both pauldrons. Used when this user has no saved loadout. */
export const DEFAULT_GEAR_LOADOUT: readonly GearLoadoutEntry[] = [
  { slot: 'helm', tier: 'plate' },
  { slot: 'pauldron_L', tier: 'plate' },
  { slot: 'pauldron_R', tier: 'plate' },
];

const STORAGE_PREFIX = 'dp-gear-loadout:';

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

export function readGearLoadout(storage: Storage, userId: string): GearLoadoutEntry[] {
  try {
    const raw = storage.getItem(gearLoadoutKey(userId));
    if (!raw) return DEFAULT_GEAR_LOADOUT.map((entry) => ({ ...entry }));
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_GEAR_LOADOUT.map((entry) => ({ ...entry }));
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
  } catch {
    return DEFAULT_GEAR_LOADOUT.map((entry) => ({ ...entry }));
  }
}

export function writeGearLoadout(storage: Storage, userId: string, entries: readonly GearLoadoutEntry[]): void {
  storage.setItem(gearLoadoutKey(userId), JSON.stringify(entries));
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
