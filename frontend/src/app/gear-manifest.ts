import { GEAR_TIERS, GearTier } from './gear-unlocks.config';

/**
 * Plate slots in equip order: armor, then weapons.
 * Schema 1.1 of gear/manifest.json. Helm and the pauldrons are the 1.0 set.
 */
export const GEAR_SLOTS = [
  'helm',
  'pauldron_L',
  'pauldron_R',
  'cuirass',
  'fauld_tassets',
  'rerebrace_L',
  'rerebrace_R',
  'couter_L',
  'couter_R',
  'vambrace_L',
  'vambrace_R',
  'gauntlet_L',
  'gauntlet_R',
  'cuisse_L',
  'cuisse_R',
  'poleyn_L',
  'poleyn_R',
  'greave_L',
  'greave_R',
  'sabaton_L',
  'sabaton_R',
  'cape',
  'sword',
  'shield',
] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

/** Slots a #61 loadout could store. Newer slots are filled from the defaults. */
export const LEGACY_GEAR_SLOTS = ['helm', 'pauldron_L', 'pauldron_R'] as const;

export const GEAR_SLOT_LABEL: Record<GearSlot, string> = {
  helm: 'Helm',
  pauldron_L: 'Left pauldron',
  pauldron_R: 'Right pauldron',
  cuirass: 'Cuirass',
  fauld_tassets: 'Fauld & tassets',
  rerebrace_L: 'Left rerebrace',
  rerebrace_R: 'Right rerebrace',
  couter_L: 'Left couter',
  couter_R: 'Right couter',
  vambrace_L: 'Left vambrace',
  vambrace_R: 'Right vambrace',
  gauntlet_L: 'Left gauntlet',
  gauntlet_R: 'Right gauntlet',
  cuisse_L: 'Left cuisse',
  cuisse_R: 'Right cuisse',
  poleyn_L: 'Left poleyn',
  poleyn_R: 'Right poleyn',
  greave_L: 'Left greave',
  greave_R: 'Right greave',
  sabaton_L: 'Left sabaton',
  sabaton_R: 'Right sabaton',
  cape: 'Cape',
  sword: 'Sword',
  shield: 'Shield',
};

export type GearBinding = 'rigid' | 'skinned';
export type GearCategory = 'armor' | 'weapon';

const WEAPON_SLOTS = new Set<GearSlot>(['sword', 'shield']);

export interface GearSlotGroup {
  id: GearCategory;
  label: string;
  slots: readonly GearSlot[];
}

/** Armor first, then weapons. Slot order inside each group follows GEAR_SLOTS. */
export const GEAR_SLOT_GROUPS: readonly GearSlotGroup[] = [
  {
    id: 'armor',
    label: 'Armor',
    slots: GEAR_SLOTS.filter((slot) => !WEAPON_SLOTS.has(slot)),
  },
  {
    id: 'weapon',
    label: 'Weapons',
    slots: GEAR_SLOTS.filter((slot) => WEAPON_SLOTS.has(slot)),
  },
];

export const GEAR_MANIFEST_URL = 'assets/gear/manifest.json';
export const GEAR_ASSET_BASE = 'assets/gear/';

const SUPPORTED_SCHEMAS = new Set(['1.0', '1.1']);

export interface GearPiece {
  slot: GearSlot;
  tier: GearTier;
  category: GearCategory;
  binding: GearBinding;
  /** Path under assets/gear/, e.g. plate/helm.glb. Never an avatar_space file. */
  file: string;
  /**
   * Rigid attach bone (three.js name, colon stripped). Skinned pieces list
   * their influences in `bones` and are not parented to this bone.
   */
  bone: string;
  bones: readonly string[];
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
  const schemaVersion = String(data['schema_version'] ?? '');
  if (!SUPPORTED_SCHEMAS.has(schemaVersion)) {
    throw new Error(`Unsupported gear manifest schema: ${schemaVersion}`);
  }
  if (!Array.isArray(data['pieces'])) throw new Error('Gear manifest has no pieces');

  const pieces = data['pieces'].map((entry) => parsePiece(entry));
  const tiersAvailable = parseTiersAvailable(data['tiers_available'], pieces);
  return { schemaVersion, pieces, tiersAvailable };
}

function parsePiece(raw: unknown): GearPiece {
  if (!raw || typeof raw !== 'object') throw new Error('Gear piece is not an object');
  const piece = raw as Record<string, unknown>;
  const slot = piece['slot'];
  const tier = piece['tier'];
  const file = piece['file'];
  const binding = parseBinding(piece['binding']);
  const boneRecord = piece['bone'];
  const boneThree = boneRecord && typeof boneRecord === 'object'
    ? (boneRecord as Record<string, unknown>)['three']
    : undefined;
  const bones = parseBones(piece['bones']);
  const bone = typeof boneThree === 'string' && boneThree.length > 0
    ? boneThree
    : (bones[0] ?? '');

  if (!isGearSlot(slot) || !isGearTier(tier) || typeof file !== 'string') {
    throw new Error('Gear piece is missing slot, tier, or file');
  }
  if (binding === 'rigid' && bone.length === 0) {
    throw new Error('Gear piece is missing slot, tier, file, or bone.three');
  }
  if (binding === 'skinned' && bones.length === 0 && bone.length === 0) {
    throw new Error(`Skinned gear piece ${slot} has no bones`);
  }
  if (file.includes('avatar_space') || file.includes('..') || file.startsWith('/')) {
    throw new Error(`Gear file is not a bone-local asset: ${file}`);
  }
  return {
    slot,
    tier,
    category: parseCategory(piece['category'], slot),
    binding,
    file,
    bone,
    bones: bones.length > 0 ? bones : [bone],
  };
}

function parseBinding(raw: unknown): GearBinding {
  if (raw == null) return 'rigid';
  if (raw === 'rigid' || raw === 'skinned') return raw;
  throw new Error(`Unknown gear binding: ${String(raw)}`);
}

function parseCategory(raw: unknown, slot: GearSlot): GearCategory {
  if (raw === 'weapon' || raw === 'armor') return raw;
  if (raw == null) return WEAPON_SLOTS.has(slot) ? 'weapon' : 'armor';
  throw new Error(`Unknown gear category: ${String(raw)}`);
}

function parseBones(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.some((bone) => typeof bone !== 'string' || bone.length === 0)) {
    throw new Error('Gear piece bones must be a list of names');
  }
  return raw;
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
