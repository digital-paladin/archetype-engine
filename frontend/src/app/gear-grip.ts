import * as THREE from 'three';

/**
 * Right-hand fist copied from paladin-novice.glb `mixamo.com.001`.
 * Those keys are constant (the idle already closes the hand). combat.glb
 * keys only RightHand and RightHandIndex1, so joints 2 and 3 stay open
 * and the sword sits on a flat palm. Applied after AnimationMixer.update,
 * and only while the sword is equipped and the combat clip is playing.
 * Quaternions are glTF xyzw.
 */
export const RIGHT_HAND_FIST: Readonly<Record<string, readonly [number, number, number, number]>> = {
  mixamorigRightHandThumb1: [0.458589, 0.013096, 0.054082, 0.886904],
  mixamorigRightHandThumb2: [-0.090587, -0.157795, -0.029419, 0.982868],
  mixamorigRightHandThumb3: [-0.162274, 0.133909, 0.101501, 0.972334],
  mixamorigRightHandThumb4: [0.005775, -0.117510, -0.048744, 0.991858],
  mixamorigRightHandIndex1: [0.510561, 0.013973, 0.022317, 0.859438],
  mixamorigRightHandIndex2: [0.548694, -0.020962, -0.031800, 0.835155],
  mixamorigRightHandIndex3: [0.495759, -0.012730, 0.011483, 0.868291],
  mixamorigRightHandIndex4: [0, 0.001003, 0.000087, 1],
  mixamorigRightHandMiddle1: [0.561157, 0.009227, -0.005599, 0.827639],
  mixamorigRightHandMiddle2: [0.671766, -0.027690, -0.031481, 0.739576],
  mixamorigRightHandMiddle3: [0.281471, -0.004507, 0.013123, 0.959469],
  mixamorigRightHandMiddle4: [0, 0.000929, 0.000166, 1],
  mixamorigRightHandRing1: [0.636599, 0.019819, 0.036046, 0.770097],
  mixamorigRightHandRing2: [0.596525, -0.001022, -0.011870, 0.802506],
  mixamorigRightHandRing3: [0.334982, 0.004004, 0.009560, 0.942168],
  mixamorigRightHandRing4: [0, 0.000146, -0.000799, 1],
  mixamorigRightHandPinky1: [0.686426, 0.024771, -0.023891, 0.726385],
  mixamorigRightHandPinky2: [0.457215, 0.000378, 0.000170, 0.889356],
  mixamorigRightHandPinky3: [0.223504, -0.000106, -0.000758, 0.974703],
  mixamorigRightHandPinky4: [0, 0.001569, -0.000041, 0.999999],
};

/**
 * combat.glb has no sword motion. Around t = 5.5 s the high guard drives
 * the blade through the head: at t = 5.50 s, 92 blade vertices sit inside
 * a 13 cm sphere on mixamorigHead, closest approach 5.7 cm (about 7 cm
 * into that sphere). A +18° yaw on the sword's bone-local node, full
 * strength at t = 5.52 s and zero outside ±0.70 s, brings that count to 0
 * from t = 5.40 s through t = 5.90 s. The t = 0.5 design grip is unchanged.
 *
 * What remains: at t ≈ 5.4–5.5 s the blade still passes about 1.0–1.7 cm
 * from the helm shell, because the hand is held against the visor. A
 * larger yaw starts to twist the grip out of the palm. The prayer kneel
 * still plants the sword in the leg; that clip has no sheathe.
 */
export const SWORD_HELM_CLEARANCE_TIME = 5.52;
export const SWORD_HELM_CLEARANCE_HALF_WINDOW = 0.7;
export const SWORD_HELM_CLEARANCE_YAW = THREE.MathUtils.degToRad(18);

const SWORD_NODE = 'gear:plate:sword';
const CLEARANCE_AXIS = new THREE.Vector3(0, 1, 0);
const CLEARANCE_QUAT = new THREE.Quaternion().setFromAxisAngle(CLEARANCE_AXIS, SWORD_HELM_CLEARANCE_YAW);
const scratchQuat = new THREE.Quaternion();

export function swordHelmClearanceWeight(time: number): number {
  const distance = Math.abs(time - SWORD_HELM_CLEARANCE_TIME);
  if (distance >= SWORD_HELM_CLEARANCE_HALF_WINDOW) return 0;
  const x = 1 - distance / SWORD_HELM_CLEARANCE_HALF_WINDOW;
  return x * x * (3 - 2 * x);
}

export interface SwordGripPose {
  swordEquipped: boolean;
  clipName: string;
  clipTime: number;
}

/**
 * Fist the right-hand fingers and, near the high guard, yaw the sword
 * off the helm. No-op unless the sword is equipped. Idle and the other
 * clips already close the hands, so their finger tracks are left alone.
 * The sword node is the glTF scene parented to mixamorigRightHand; its
 * child keeps the exported scale of 100.
 */
export function applySwordGripPose(root: THREE.Object3D, pose: SwordGripPose): void {
  if (!pose.swordEquipped) return;
  const sword = root.getObjectByName(SWORD_NODE);
  if (pose.clipName !== 'combat') {
    if (sword) {
      sword.quaternion.identity();
      sword.position.set(0, 0, 0);
    }
    return;
  }
  for (const [name, xyzw] of Object.entries(RIGHT_HAND_FIST)) {
    const bone = root.getObjectByName(name);
    if (!bone) continue;
    bone.quaternion.set(xyzw[0], xyzw[1], xyzw[2], xyzw[3]);
  }
  if (!sword) return;
  const weight = swordHelmClearanceWeight(pose.clipTime);
  if (weight <= 0) {
    sword.quaternion.identity();
    return;
  }
  sword.quaternion.copy(scratchQuat.identity().slerp(CLEARANCE_QUAT, weight));
}
