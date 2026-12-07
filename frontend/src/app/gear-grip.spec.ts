import * as THREE from 'three';
import {
  RIGHT_HAND_FIST,
  SWORD_HELM_CLEARANCE_YAW,
  applySwordGripPose,
  swordHelmClearanceWeight,
} from './gear-grip';

function hand(): { root: THREE.Group; index: THREE.Bone; sword: THREE.Group } {
  const root = new THREE.Group();
  const index = new THREE.Bone();
  index.name = 'mixamorigRightHandIndex2';
  index.quaternion.identity();
  const sword = new THREE.Group();
  sword.name = 'gear:plate:sword';
  sword.scale.set(100, 100, 100);
  root.add(index);
  root.add(sword);
  return { root, index, sword };
}

describe('sword grip override', () => {
  it('weights the helm clearance around the high guard and leaves the design grip alone', () => {
    expect(swordHelmClearanceWeight(0.5)).toBe(0);
    expect(swordHelmClearanceWeight(2)).toBe(0);
    expect(swordHelmClearanceWeight(5.52)).toBeCloseTo(1);
    expect(swordHelmClearanceWeight(5.52 + 0.7)).toBe(0);
    expect(swordHelmClearanceWeight(5.52 - 0.7)).toBe(0);
    expect(SWORD_HELM_CLEARANCE_YAW).toBeCloseTo(THREE.MathUtils.degToRad(18));
  });

  it('closes the right-hand fingers during combat and yaws the sword only near t = 5.52 s', () => {
    const { root, index, sword } = hand();
    applySwordGripPose(root, { swordEquipped: true, clipName: 'combat', clipTime: 0.5 });

    const fist = RIGHT_HAND_FIST['mixamorigRightHandIndex2'];
    expect(index.quaternion.toArray().map((value) => +value.toFixed(6))).toEqual(fist.map((value) => +value.toFixed(6)));
    expect(sword.quaternion.w).toBeCloseTo(1);
    expect(sword.scale.toArray()).toEqual([100, 100, 100]);

    applySwordGripPose(root, { swordEquipped: true, clipName: 'combat', clipTime: 5.52 });
    const angle = 2 * Math.acos(Math.min(1, Math.abs(sword.quaternion.w)));
    expect(angle).toBeCloseTo(SWORD_HELM_CLEARANCE_YAW, 5);
    expect(sword.scale.x).toBe(100);
  });

  it('does not override idle fingers, and does nothing when the sword is off', () => {
    const { root, index, sword } = hand();
    applySwordGripPose(root, { swordEquipped: true, clipName: 'mixamo.com.001', clipTime: 1 });
    expect(index.quaternion.w).toBeCloseTo(1);
    expect(sword.quaternion.w).toBeCloseTo(1);

    index.quaternion.set(0.2, 0, 0, 0.98).normalize();
    const before = index.quaternion.clone();
    applySwordGripPose(root, { swordEquipped: false, clipName: 'combat', clipTime: 5.52 });
    expect(index.quaternion.angleTo(before)).toBe(0);
  });
});
