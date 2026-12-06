import * as THREE from 'three';

/**
 * Clip selection for the avatar's external GLBs.
 *
 * Verified against the files in frontend/src/assets/animations:
 * - prayer.glb animations[0] ("mixamo.com") and [2] are 2-frame T-poses
 *   (duration 0.0667s). The kneel is [3] "mixamo.com.003" (6.9s).
 * - sword-idle.glb [0] is that same T-pose. [3] "mixamo.com.003" matches the
 *   prayer kneel to within 0.009 quaternion units. [4] "mixamo.com.004"
 *   matches the avatar's embedded idle. The file has no sword motion.
 * - idle.glb (and idle-2/3/4) is an Assimp conversion: 53 single-node
 *   actions. [0] targets only mixamorig:Head. The body lives on
 *   `$AssimpFbx$_Rotation` helpers and has to be merged.
 */
export const BIND_POSE_MAX_DURATION = 0.2;
export const PRAYER_CLIP_NAME = 'mixamo.com.003';
/** Verified avatar idle inside sword-idle.glb, not a sword pose. */
export const SWORD_IDLE_CLIP_NAME = 'mixamo.com.004';

const ASSIMP_ROTATION = /_\$AssimpFbx\$_Rotation$/;
const ASSIMP_HELPER = /_\$AssimpFbx\$_/;
const FULL_BODY_BONES = ['Hips', 'Spine', 'LeftUpLeg', 'RightUpLeg'];

export function isBindPoseClip(clip: { duration: number }): boolean {
  return clip.duration < BIND_POSE_MAX_DURATION;
}

export function isFragmentedAssimpClipSet(clips: readonly THREE.AnimationClip[]): boolean {
  if (clips.length < 8) return false;
  return clips.every((clip) => nodeNames(clip).size <= 1);
}

/** Drop Assimp helper channels that are not the bone's rotation. Returns null to skip a track. */
export function retargetAssimpTrackName(trackName: string): string | null {
  const dot = trackName.indexOf('.');
  const node = dot === -1 ? trackName : trackName.slice(0, dot);
  const prop = dot === -1 ? '' : trackName.slice(dot);
  if (ASSIMP_ROTATION.test(node)) {
    if (prop !== '.quaternion' && prop !== '.rotation') return null;
    const bone = node.replace(ASSIMP_ROTATION, '');
    return bone + (prop === '.rotation' ? '.quaternion' : prop);
  }
  if (ASSIMP_HELPER.test(node)) return null;
  return trackName;
}

/**
 * One clip whose tracks cover every single-node Assimp action.
 * Helper translations stay out: idle.glb's hips channel is in the Assimp
 * axis (y ≈ 88) while the avatar's hips translation is y ≈ 2.3.
 */
export function mergeAssimpClipSet(clips: readonly THREE.AnimationClip[], name: string): THREE.AnimationClip {
  const byName = new Map<string, THREE.KeyframeTrack>();
  let duration = 0;
  for (const clip of clips) {
    duration = Math.max(duration, clip.duration);
    for (const track of clip.tracks) {
      const renamed = retargetAssimpTrackName(track.name);
      if (!renamed) continue;
      const cloned = track.clone();
      cloned.name = renamed;
      const previous = byName.get(renamed);
      if (!previous || cloned.times.length > previous.times.length) byName.set(renamed, cloned);
    }
  }
  return new THREE.AnimationClip(name, duration, [...byName.values()]);
}

export function drivesFullBody(clip: THREE.AnimationClip): boolean {
  const bones = new Set<string>();
  for (const track of clip.tracks) bones.add(boneKey(track.name));
  return FULL_BODY_BONES.every((bone) => bones.has(bone));
}

export function selectExternalClip(entryName: string, clips: readonly THREE.AnimationClip[]): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  if (entryName === 'idle' || entryName.startsWith('idle-')) {
    if (isFragmentedAssimpClipSet(clips)) return mergeAssimpClipSet(clips, entryName);
    return richestClip(clips.filter((clip) => !isBindPoseClip(clip)));
  }
  if (entryName === 'Praying' || entryName === 'prayer') {
    return clips.find((clip) => clip.name === PRAYER_CLIP_NAME && !isBindPoseClip(clip)) ?? null;
  }
  if (entryName === 'sword-idle') {
    return clips.find((clip) => clip.name === SWORD_IDLE_CLIP_NAME && !isBindPoseClip(clip)) ?? null;
  }
  return richestClip(clips.filter((clip) => !isBindPoseClip(clip)));
}

/** Prefer a merged full-body idle. Otherwise try later idle files the same way. */
export function selectIdleWithFallback(
  primary: readonly THREE.AnimationClip[],
  fallbacks: readonly (readonly THREE.AnimationClip[])[],
): THREE.AnimationClip | null {
  const first = selectExternalClip('idle', primary);
  if (first && drivesFullBody(first)) return first;
  for (const set of fallbacks) {
    const next = selectExternalClip('idle', set);
    if (next && drivesFullBody(next)) return next;
  }
  return null;
}

export interface ClipCandidate {
  name: string;
  tracks: number;
  duration: number;
}

/** Skip 2-frame T-poses, then most tracks, then longest duration. */
export function pickRichestClip<T extends ClipCandidate>(candidates: readonly T[]): T | null {
  let best: T | null = null;
  for (const candidate of candidates) {
    if (isBindPoseClip(candidate)) continue;
    if (
      !best
      || candidate.tracks > best.tracks
      || (candidate.tracks === best.tracks && candidate.duration > best.duration)
    ) {
      best = candidate;
    }
  }
  return best;
}

function richestClip(clips: readonly THREE.AnimationClip[]): THREE.AnimationClip | null {
  const best = pickRichestClip(clips.map((clip) => ({
    name: clip.name,
    tracks: clip.tracks.length,
    duration: clip.duration,
    clip,
  })));
  return best?.clip ?? null;
}

function nodeNames(clip: THREE.AnimationClip): Set<string> {
  const names = new Set<string>();
  for (const track of clip.tracks) {
    const dot = track.name.indexOf('.');
    names.add(dot === -1 ? track.name : track.name.slice(0, dot));
  }
  return names;
}

function boneKey(trackName: string): string {
  const dot = trackName.indexOf('.');
  const node = dot === -1 ? trackName : trackName.slice(0, dot);
  return node.replace(/^mixamorig:?/, '');
}
