import { GEAR_TIERS, GearTier } from './gear-unlocks.config';

export const GEAR_SLOTS = ['helm', 'pauldron_L', 'pauldron_R'] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

export const GEAR_SLOT_LABEL: Record<GearSlot, string> = {
  helm: 'Helm',
  pauldron_L: 'Left pauldron',
  pauldron_R: 'Right pauldron',
};

export const GEAR_MANIFEST_URL = 'assets/gear/manifest.json';
export const GEAR_ASSET_BASE = 'assets/gear/';

export interface GearPiece {
  slot: GearSlot;
  tier: GearTier;
  /** Path under assets/gear/, e.g. plate/helm.glb. Never an avatar_space file. */
  file: string;
  /** three.js bone name. The loader strips Mixamo's colon, so this is mixamorigHead. */
  bone: string;
}

export interface GearManifest {
  schemaVersion: string;
  pieces: GearPiece[];
  tiersAvailable: GearTier[];
}

export function gearNodeName(tier: GearTier, slot: GearSlot): string {
  return `gear:${tier}:${slot}`;
}

export function parseGearManifest(raw: unknown): GearManifest {
  if (!raw || typeof raw !== 'object') throw new Error('Gear manifest is not an object');
  const data = raw as Record<string, unknown>;
  if (data['schema_version'] !== '1.0') {
    throw new Error(`Unsupported gear manifest schema: ${String(data['schema_version'])}`);
  }
  if (!Array.isArray(data['pieces'])) throw new Error('Gear manifest has no pieces');

  const pieces = data['pieces'].map((entry) => parsePiece(entry));
  const tiersAvailable = parseTiersAvailable(data['tiers_available'], pieces);
  return { schemaVersion: '1.0', pieces, tiersAvailable };
}

function parsePiece(raw: unknown): GearPiece {
  if (!raw || typeof raw !== 'object') throw new Error('Gear piece is not an object');
  const piece = raw as Record<string, unknown>;
  const slot = piece['slot'];
  const tier = piece['tier'];
  const file = piece['file'];
  const boneRecord = piece['bone'];
  const bone = boneRecord && typeof boneRecord === 'object'
    ? (boneRecord as Record<string, unknown>)['three']
    : undefined;

  if (!isGearSlot(slot) || !isGearTier(tier) || typeof file !== 'string' || typeof bone !== 'string' || bone.length === 0) {
    throw new Error('Gear piece is missing slot, tier, file, or bone.three');
  }
  if (file.includes('avatar_space') || file.includes('..') || file.startsWith('/')) {
    throw new Error(`Gear file is not a bone-local asset: ${file}`);
  }
  return { slot, tier, file, bone };
}

function parseTiersAvailable(raw: unknown, pieces: GearPiece[]): GearTier[] {
  if (raw == null) {
    return [...new Set(pieces.map((piece) => piece.tier))];
  }
  if (!Array.isArray(raw) || raw.some((tier) => !isGearTier(tier))) {
    throw new Error('Gear manifest tiers_available is invalid');
  }
  return raw;
}

function isGearSlot(value: unknown): value is GearSlot {
  return typeof value === 'string' && (GEAR_SLOTS as readonly string[]).includes(value);
}

function isGearTier(value: unknown): value is GearTier {
  return typeof value === 'string' && (GEAR_TIERS as readonly string[]).includes(value);
}
