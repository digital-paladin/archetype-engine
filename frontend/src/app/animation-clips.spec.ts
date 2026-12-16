import * as THREE from 'three';
import {
  drivesFullBody,
  pickRichestClip,
  selectExternalClip,
  selectIdleWithFallback,
} from './animation-clips';

function quatTrack(name: string, duration: number, keys = 4): THREE.QuaternionKeyframeTrack {
  const times = Array.from({ length: keys }, (_, index) => (keys === 1 ? 0 : (duration * index) / (keys - 1)));
  const values = new Array(keys * 4).fill(0);
  for (let index = 0; index < keys; index++) values[index * 4 + 3] = 1;
  return new THREE.QuaternionKeyframeTrack(name, times, values);
}

function clip(name: string, duration: number, tracks: THREE.KeyframeTrack[]): THREE.AnimationClip {
  return new THREE.AnimationClip(name, duration, tracks);
}

function prayerFile(): THREE.AnimationClip[] {
  const bone = 'mixamorig:Hips.quaternion';
  return [
    clip('mixamo.com', 0.0667, [quatTrack(bone, 0.0667, 2)]),
    clip('mixamo.com.001', 3.633, [quatTrack(bone, 3.633)]),
    clip('mixamo.com.002', 0.0667, [quatTrack(bone, 0.0667, 2)]),
    clip('mixamo.com.003', 6.9, [quatTrack(bone, 6.9)]),
  ];
}

describe('selectExternalClip', () => {
  it('selects the prayer kneel by name, not the 2-frame T-pose at index 0', () => {
    const clips = prayerFile();
    const selected = selectExternalClip('Praying', clips);
    expect(selected).not.toBe(clips[0]);
    expect(selected?.name).toBe('mixamo.com.003');
    expect(selected?.duration).toBeCloseTo(6.9);
  });

  it('treats sword-idle index 4 as the avatar idle and skips the prayer kneel', () => {
    const clips = [
      ...prayerFile(),
      clip('mixamo.com.004', 3.633, [quatTrack('mixamorig:Hips.quaternion', 3.633)]),
    ];
    const selected = selectExternalClip('sword-idle', clips);
    expect(selected).not.toBe(clips[0]);
    expect(selected?.name).toBe('mixamo.com.004');
    expect(selected?.name).not.toBe('mixamo.com.003');
  });

  it('merges Assimp single-bone idle actions onto the body bones instead of taking the head clip', () => {
    const fragments = [
      clip('', 3.6, [quatTrack('mixamorig:Head.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:Hips_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:Spine_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:LeftUpLeg_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:RightUpLeg_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:LeftArm_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [quatTrack('mixamorig:RightArm_$AssimpFbx$_Rotation.quaternion', 3.6)]),
      clip('', 3.6, [new THREE.VectorKeyframeTrack(
        'mixamorig:Hips_$AssimpFbx$_Translation.position',
        [0, 3.6],
        [0, 88, 0, 0, 88, 0],
      )]),
    ];
    const selected = selectExternalClip('idle', fragments);
    expect(selected).not.toBe(fragments[0]);
    expect(selected!.tracks.length).toBeGreaterThan(1);
    expect(selected!.tracks.some((track) => track.name.startsWith('mixamorig:Head'))).toBe(true);
    expect(selected!.tracks.some((track) => track.name.startsWith('mixamorig:Hips'))).toBe(true);
    expect(selected!.tracks.some((track) => track.name.includes('Assimp'))).toBe(false);
    expect(selected!.tracks.some((track) => track.name.endsWith('.position'))).toBe(false);
    expect(drivesFullBody(selected!)).toBe(true);
  });

  it('falls back when the merged idle only moves the head', () => {
    const headOnly = Array.from({ length: 8 }, () =>
      clip('', 3.6, [quatTrack('mixamorig:Head.quaternion', 3.6)]));
    const working = [clip('idle-2', 7.4, [
      quatTrack('mixamorig:Hips.quaternion', 7.4),
      quatTrack('mixamorig:Spine.quaternion', 7.4),
      quatTrack('mixamorig:LeftUpLeg.quaternion', 7.4),
      quatTrack('mixamorig:RightUpLeg.quaternion', 7.4),
    ])];
    const selected = selectIdleWithFallback(headOnly, [working]);
    expect(selected?.name).toBe('idle-2');
    expect(drivesFullBody(selected!)).toBe(true);
  });

  it('skips a 2-frame T-pose even when it has as many tracks as the real clip', () => {
    const best = pickRichestClip([
      { name: 'mixamo.com', tracks: 195, duration: 0.0667 },
      { name: 'mixamo.com.001', tracks: 195, duration: 3.633 },
    ]);
    expect(best?.name).toBe('mixamo.com.001');
  });

  it('keeps combat\'s only full clip', () => {
    const combat = clip('combat', 8, [quatTrack('mixamorig:Hips.quaternion', 8)]);
    expect(selectExternalClip('combat', [combat])).toBe(combat);
  });
});
