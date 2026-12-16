import * as THREE from 'three';
import { GearSlot } from './gear-manifest';

/**
 * Plate that covers the torso or a limb. Helm, cape, and weapons leave the
 * mannequin color alone. While any of these are on, the pink body reads as
 * a dark arming doublet in the gaps (armpits, behind the knees).
 */
export const TORSO_LIMB_PLATE_SLOTS: readonly GearSlot[] = [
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
];

const TORSO_LIMB = new Set<string>(TORSO_LIMB_PLATE_SLOTS);

/** sRGB #141318. Near-black, slightly cool, matching the tinted reference gaps. */
export const PLATE_BODY_TINT = new THREE.Color(0x141318);

export const BODY_MESH_NAMES = ['Beta_Surface', 'Beta_Joints'] as const;

export function loadoutNeedsBodyTint(entries: readonly { slot: string }[]): boolean {
  return entries.some((entry) => TORSO_LIMB.has(entry.slot));
}

export function collectBodyMaterials(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const found: THREE.MeshStandardMaterial[] = [];
  const seen = new Set<string>();
  for (const name of BODY_MESH_NAMES) {
    const obj = root.getObjectByName(name);
    if (!obj) continue;
    const meshes: THREE.Mesh[] = [];
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
    obj.traverse((node) => {
      if (node !== obj && (node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
    });
    for (const mesh of meshes) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of list) {
        const std = material as THREE.MeshStandardMaterial;
        if (!std?.isMeshStandardMaterial || seen.has(std.uuid)) continue;
        seen.add(std.uuid);
        found.push(std);
      }
    }
  }
  return found;
}
