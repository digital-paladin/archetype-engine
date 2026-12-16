import * as THREE from 'three';

/**
 * Blender's default name for an unparented primitive. The current
 * paladin-novice.glb has no node by this name (the body meshes already
 * bound a ~1.81 m figure). If a later export includes one, it must not
 * enter the 1.8 / size.y auto-scale box: setFromObject does not skip
 * invisible meshes, so the node is detached as well as hidden.
 */
export const STRAY_BOUNDS_NODE_NAME = 'Icosphere';

export function detachStrayBoundsNodes(root: THREE.Object3D): THREE.Object3D[] {
  const stray: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.name === STRAY_BOUNDS_NODE_NAME) stray.push(obj);
  });
  for (const node of stray) {
    node.visible = false;
    node.removeFromParent();
  }
  return stray;
}

/** Normalize the avatar's world height. Gear must be attached after this runs. */
export function normalizeCharacterHeight(root: THREE.Object3D, targetHeight = 1.8): number {
  detachStrayBoundsNodes(root);
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  if (size.y > 0.01) {
    const scale = targetHeight / size.y;
    root.scale.setScalar(scale);
    return scale;
  }
  return root.scale.x;
}
