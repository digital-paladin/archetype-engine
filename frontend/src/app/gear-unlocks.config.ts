/**
 * Level required before a gear tier can be equipped.
 *
 * TODO(paul): replace each `null` with the real level. These are placeholders
 * until Paul decides the gates for leather, chain, and plate.
 * Nothing is gated while GEAR_UNLOCKS_ENFORCED is false: every piece that
 * exists in the manifest can be equipped.
 */
export const GEAR_TIERS = ['leather', 'chain', 'plate'] as const;
export type GearTier = (typeof GEAR_TIERS)[number];

export const GEAR_TIER_REQUIRED_LEVEL: Record<GearTier, number | null> = {
  leather: null, // TODO(paul): decide the leather unlock level
  chain: null, // TODO(paul): decide the chain unlock level
  plate: null, // TODO(paul): decide the plate unlock level
};

/**
 * Paul has not signed off on the thresholds above.
 * Leave this false so available pieces stay equippable.
 */
export const GEAR_UNLOCKS_ENFORCED = false;

export function isGearTierEquippable(tier: GearTier, level: number): boolean {
  if (!GEAR_UNLOCKS_ENFORCED) return true;
  const required = GEAR_TIER_REQUIRED_LEVEL[tier];
  if (required == null) return true;
  return level >= required;
}
