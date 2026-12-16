import { Injectable } from '@angular/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BodyPart } from './body-status.interface';
import { drivesFullBody, selectExternalClip, selectIdleWithFallback, pickRichestClip } from './animation-clips';
import { normalizeCharacterHeight } from './character-bounds';

export interface ActivityAnimation {
  type: 'prayer' | 'workout' | 'coding' | 'redteam' | 'artist' | 'fasting' | 'hydration' | 'protein' | 'levelup' | 'combat';
  animationName: string;
  xpGain: number;
  loop: boolean;
}

export interface BodyPartBoneAnchor {
  /** Bare Mixamo bone name (e.g. 'Head', 'LeftForeArm') — resolveBone() tries both bare and 'mixamorig'-prefixed forms. */
  bone: string;
  /** When set, anchor is the midpoint between `bone` and this bone (approximates a limb segment, not just a joint). */
  secondaryBone?: string;
  anchor: 'joint' | 'midpointToParent';
}

/**
 * Maps every BodyPart zone to a real skeleton bone (or bone pair) so the
 * character panel can place a marker and accept a tap on that region.
 * back-upper/back-lower have no dedicated spine-facing bone in the standard
 * Mixamo rig, so they share the nearest spine bone with chest/abdomen and are
 * disambiguated by which side of the character the camera is on.
 */
const BACK_BODY_PARTS = new Set<BodyPart>(['back-upper', 'back-lower']);
/** World-space distance under which two anchors (chest vs upper back) count as the same hit. */
const ANCHOR_TIE_EPSILON = 0.08;
/** NDC radius for the thin-geometry fallback when a click misses the mesh (feet, hands). */
const SCREEN_PICK_MAX_NDC = 0.14;
const ORBIT_RADIUS_MIN = 1.6;
const ORBIT_RADIUS_MAX = 7.5;
const ORBIT_POLAR_MIN = 0.35;
const ORBIT_POLAR_MAX = 1.75;
/** Phone DPR of 3 paints 9× the pixels of a CSS pixel. 2 is enough for a sharp model. */
export const MAX_PIXEL_RATIO = 2;

export function cappedPixelRatio(devicePixelRatio: number | undefined): number {
  const dpr = devicePixelRatio && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, MAX_PIXEL_RATIO);
}
export const BODY_PART_BONE_MAP: Record<BodyPart, BodyPartBoneAnchor> = {
  head:             { bone: 'Head',        anchor: 'joint' },
  neck:             { bone: 'Neck',        anchor: 'joint' },
  chest:            { bone: 'Spine2',      anchor: 'joint' },
  abdomen:          { bone: 'Spine1',      anchor: 'joint' },
  'left-shoulder':  { bone: 'LeftShoulder',  anchor: 'joint' },
  'right-shoulder': { bone: 'RightShoulder', anchor: 'joint' },
  'left-upper-arm': { bone: 'LeftArm',        secondaryBone: 'LeftForeArm', anchor: 'midpointToParent' },
  'right-upper-arm':{ bone: 'RightArm',       secondaryBone: 'RightForeArm', anchor: 'midpointToParent' },
  'left-forearm':   { bone: 'LeftForeArm',    secondaryBone: 'LeftHand',    anchor: 'midpointToParent' },
  'right-forearm':  { bone: 'RightForeArm',   secondaryBone: 'RightHand',   anchor: 'midpointToParent' },
  'left-hand':      { bone: 'LeftHand',       anchor: 'joint' },
  'right-hand':     { bone: 'RightHand',      anchor: 'joint' },
  'left-hip':       { bone: 'LeftUpLeg',      anchor: 'joint' },
  'right-hip':      { bone: 'RightUpLeg',     anchor: 'joint' },
  'left-thigh':     { bone: 'LeftUpLeg',      secondaryBone: 'LeftLeg',  anchor: 'midpointToParent' },
  'right-thigh':    { bone: 'RightUpLeg',     secondaryBone: 'RightLeg', anchor: 'midpointToParent' },
  'left-knee':      { bone: 'LeftLeg',        anchor: 'joint' },
  'right-knee':     { bone: 'RightLeg',       anchor: 'joint' },
  'left-calf':      { bone: 'LeftLeg',        secondaryBone: 'LeftFoot',  anchor: 'midpointToParent' },
  'right-calf':     { bone: 'RightLeg',       secondaryBone: 'RightFoot', anchor: 'midpointToParent' },
  'left-ankle':     { bone: 'LeftFoot',       anchor: 'joint' },
  'right-ankle':    { bone: 'RightFoot',      anchor: 'joint' },
  'left-foot':      { bone: 'LeftToeBase',    anchor: 'joint' },
  'right-foot':     { bone: 'RightToeBase',   anchor: 'joint' },
  'back-upper':     { bone: 'Spine2',         anchor: 'joint' }, // approximate — no dedicated back-facing bone
  'back-lower':     { bone: 'Spine',          anchor: 'joint' }, // approximate
};

@Injectable({
  providedIn: 'root'
})
export class ThreeCharacterService {
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private character!: THREE.Group;
  private mixer!: THREE.AnimationMixer;
  private animations: Map<string, THREE.AnimationAction> = new Map();
  private currentAnimation: THREE.AnimationAction | null = null;
  private clock = new THREE.Clock();
  private animationFrameId: number | null = null;
  private frameCallbacks: Array<() => void> = [];
  /** Full-body orbit target. The model is normalized to ~1.8 units, feet near y=0. */
  private orbitTarget = new THREE.Vector3(0, 0.9, 0);
  private orbitRadius = 3.8;
  private orbitAzimuth = 0;
  private orbitPolar = Math.PI / 2;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndcPointer = new THREE.Vector2();
  /** True after the player orbits or zooms, so a resize does not snap the camera back. */
  private framingLocked = false;
  private hiddenByDocument = false;
  private hiddenByViewport = false;
  private disposed = false;
  private wasPaused = false;
  private intersectionObserver: IntersectionObserver | null = null;
  private onVisibilityChange: (() => void) | null = null;
  /** PMREM of RoomEnvironment. Metal gear stays flat without it. One renderer, this target. */
  private envMap: THREE.WebGLRenderTarget | null = null;
  /** Runs after the mixer and before the draw, so a grip can override the clip. */
  private poseAdjusters: Array<() => void> = [];

  constructor() {}

  /** Registers a callback invoked once per render-loop tick (after the frame is drawn). */
  onFrame(cb: () => void): void {
    this.frameCallbacks.push(cb);
  }

  /** Unregisters a callback previously passed to onFrame(). */
  offFrame(cb: () => void): void {
    this.frameCallbacks = this.frameCallbacks.filter(c => c !== cb);
  }

  /**
   * Invoked after AnimationMixer.update and before the single renderer draws.
   * Returns a remover. Used for the sword fist, which has to win over the clip.
   */
  addPoseAdjuster(fn: () => void): () => void {
    this.poseAdjusters.push(fn);
    return () => {
      this.poseAdjusters = this.poseAdjusters.filter((item) => item !== fn);
    };
  }

  applyPoseAdjusters(): void {
    for (const fn of this.poseAdjusters) {
      try {
        fn();
      } catch (error) {
        console.warn('[3D] Pose adjuster failed', error);
      }
    }
  }

  getPlayingClipName(): string {
    return this.currentAnimation?.getClip().name ?? '';
  }

  getPlayingClipTime(): number {
    return this.currentAnimation?.time ?? 0;
  }

  initScene(canvas: HTMLCanvasElement): void {
    // Scene setup
    this.scene = new THREE.Scene();
    this.scene.background = null; // Transparent — ESO panel background shows through

    // If canvas has zero size, renderer will be invisible — force minimum
    const width  = canvas.clientWidth  || 240;
    const height = canvas.clientHeight || 400;

    // Full-body framing so feet and other extremities stay on screen and tappable.
    this.camera = new THREE.PerspectiveCamera(
      45,
      width / height,
      0.1,
      1000
    );
    this.resetView();

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ 
      canvas, 
      antialias: true,
      alpha: true 
    });
    this.renderer.setPixelRatio(cappedPixelRatio(window.devicePixelRatio));
    // Leave CSS width/height alone so the stage can resize with the layout.
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;

    // Lighting (3-point lighting for character)
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.0);
    keyLight.position.set(2, 3, 3);
    keyLight.castShadow = true;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
    fillLight.position.set(-2, 1, 1);
    this.scene.add(fillLight);

    const backLight = new THREE.DirectionalLight(0xffffff, 0.6);
    backLight.position.set(0, 2, -2);
    this.scene.add(backLight);

    const ambientLight = new THREE.AmbientLight(0x404040, 0.5);
    this.scene.add(ambientLight);

    // Existing lights stay as they are. The env map only gives metal something to reflect.
    try {
      this.installRoomEnvironment();
    } catch (error) {
      console.warn('[3D] Environment map failed; metal will look flat.', error);
    }

    // Ground plane (optional, for shadow)
    const groundGeometry = new THREE.PlaneGeometry(10, 10);
    const groundMaterial = new THREE.ShadowMaterial({ opacity: 0.3 });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.hiddenByDocument = document.visibilityState === 'hidden';
    this.bindVisibility(canvas);

    // One still frame so the stage isn't blank while the GLB loads.
    if (!this.hiddenByDocument) this.renderer.render(this.scene, this.camera);
  }

  private bindVisibility(canvas: HTMLCanvasElement): void {
    this.unbindVisibility();
    this.onVisibilityChange = () => {
      this.hiddenByDocument = document.visibilityState === 'hidden';
      this.syncPlayback();
    };
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    if (typeof IntersectionObserver === 'undefined') return;
    this.intersectionObserver = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      this.hiddenByViewport = !entry?.isIntersecting;
      this.syncPlayback();
    });
    this.intersectionObserver.observe(canvas);
  }

  private unbindVisibility(): void {
    if (this.onVisibilityChange) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.onVisibilityChange = null;
    }
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
  }

  async loadCharacter(modelPath: string): Promise<void> {
    const loader = new GLTFLoader();

    return new Promise((resolve, reject) => {
      loader.load(
        modelPath,
        async (gltf) => {

          this.character = gltf.scene;
          this.character.position.set(0, 0, 0);

          // Auto-scale before any gear is parented, so armor cannot change the box.
          // A stray Icosphere, if the file has one, is hidden and left out of the box.
          normalizeCharacterHeight(this.character);

          this.character.traverse((node) => {
            if ((node as THREE.Mesh).isMesh) node.castShadow = true;
          });

          this.scene.add(this.character);

          // Setup mixer
          this.mixer = new THREE.AnimationMixer(this.character);

          // Load embedded animations — log track count to diagnose
          gltf.animations.forEach((clip) => {
            const key = clip.name || 'embedded-0';
            console.log('[3D ANIM] Embedded:', key, '— tracks:', clip.tracks.length, '— duration:', clip.duration.toFixed(2));
            this.animations.set(key, this.mixer.clipAction(clip));
          });

          // Load external animation files
          await this.loadExternalAnimations();

          // Skip 2-frame T-poses. Then most tracks, then longest duration.
          const candidates = [...this.animations.entries()].map(([name, action]) => {
            const clip = action.getClip();
            console.log('[3D ANIM] Candidate:', name, '— tracks:', clip.tracks.length, '— duration:', clip.duration.toFixed(2) + 's');
            return { name, tracks: clip.tracks.length, duration: clip.duration };
          });
          const best = pickRichestClip(candidates);
          const bestAction = best ? this.animations.get(best.name) ?? null : null;
          if (bestAction && best) {
            bestAction.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.3).play();
            this.currentAnimation = bestAction;
            console.log('[3D] Playing', best.name, 'with', best.tracks, 'tracks,', best.duration.toFixed(2) + 's');
          } else {
            console.warn('[3D] No animations found at all.');
          }

          resolve();
        },
        undefined,
        (error) => {
          console.error('GLTFLoader ERROR for path:', modelPath);
          console.error('Error details:', error);
          reject(error);
        }
      );
    });
  }

  private async loadExternalAnimations(): Promise<void> {
    const loader = new GLTFLoader();
    const animFiles: Array<{ name: string; path: string; fallbacks?: string[] }> = [
      {
        name: 'idle',
        path: 'assets/animations/idle.glb',
        fallbacks: [
          'assets/animations/idle-2.glb',
          'assets/animations/idle-3.glb',
          'assets/animations/idle-4.glb',
        ],
      },
      { name: 'Praying',    path: 'assets/animations/prayer.glb' },
      { name: 'sword-idle', path: 'assets/animations/sword-idle.glb' },
      { name: 'combat',     path: 'assets/animations/combat.glb' },
    ];

    // Collect ALL named nodes (not just isBone — GLTF loader may produce Object3D joints)
    const charBones: string[] = [];
    this.character.traverse(n => { if (n.name && n.name.length > 0) charBones.push(n.name); });
    console.log('[3D ANIM] Character bones (first 8):', charBones.slice(0, 8));
    console.log('[3D ANIM] Total named nodes in character:', charBones.length);

    for (const entry of animFiles) {
      try {
        const clips = await this.readAnimationClips(loader, entry.path);
        let selected = entry.name === 'idle'
          ? selectIdleWithFallback(clips, [])
          : selectExternalClip(entry.name, clips);
        if (entry.name === 'idle' && (!selected || !drivesFullBody(selected))) {
          const fallbackSets: THREE.AnimationClip[][] = [];
          for (const fallbackPath of entry.fallbacks ?? []) {
            try {
              fallbackSets.push(await this.readAnimationClips(loader, fallbackPath));
            } catch (error) {
              console.warn('[3D ANIM] Could not load animation:', fallbackPath, error);
            }
          }
          selected = selectIdleWithFallback([], fallbackSets);
        }
        if (!selected) {
          console.warn('[3D ANIM] No usable clip in:', entry.path);
          continue;
        }
        const rawTracks = selected.tracks.slice(0, 3).map((track) => track.name);
        console.log('[3D ANIM] Selected', entry.name, selected.name || '(unnamed)', '— sample:', rawTracks);

        // Remap bone names: AnyConv FBX→GLB uses bare names like "Hips"
        // Mixamo GLB uses "mixamorigHips" — remap to match character skeleton
        const remappedClip = this.remapMixamoBoneNames(selected, charBones);

        remappedClip.name = entry.name;
        const action = this.mixer.clipAction(remappedClip);
        this.animations.set(entry.name, action);
        console.log('[3D ANIM] Loaded animation:', entry.name, '— duration:', remappedClip.duration.toFixed(2), 's, tracks:', remappedClip.tracks.length);

        // Post-remap verification: check how many tracks actually resolve against character
        const unresolvedTracks = remappedClip.tracks.filter(t => {
          const dot = t.name.indexOf('.');
          const bn = dot > -1 ? t.name.substring(0, dot) : t.name;
          return !this.character.getObjectByName(bn);
        });
        if (unresolvedTracks.length === 0) {
          console.log(`[3D ANIM] ✅ All ${remappedClip.tracks.length} tracks resolved for "${entry.name}"`);
        } else {
          console.warn(`[3D ANIM] ⚠️ ${unresolvedTracks.length}/${remappedClip.tracks.length} UNRESOLVED tracks in "${entry.name}" — sample:`,
            unresolvedTracks.slice(0, 4).map(t => t.name));
        }
      } catch (e) {
        console.warn('[3D ANIM] Could not load animation:', entry.path, e);
      }
    }
  }

  private readAnimationClips(loader: GLTFLoader, path: string): Promise<THREE.AnimationClip[]> {
    return new Promise((resolve, reject) => {
      loader.load(path, (gltf) => resolve(gltf.animations ?? []), undefined, reject);
    });
  }

  /** One WebGLRenderer, created in initScene. The env map is a target on that renderer. */
  private installRoomEnvironment(): void {
    if (!this.renderer || !this.scene) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    try {
      this.envMap = pmrem.fromScene(room, 0.04);
      this.scene.environment = this.envMap.texture;
    } finally {
      room.dispose();
      pmrem.dispose();
    }
  }

  /** Root of the loaded avatar, after the height normalize. Gear parents to its bones. */
  getCharacterRoot(): THREE.Object3D | null {
    return this.character ?? null;
  }

  private remapMixamoBoneNames(clip: THREE.AnimationClip, charBones: string[]): THREE.AnimationClip {
    const cloned = clip.clone();
    const charBoneSet = new Set(charBones);

    cloned.tracks.forEach((track: THREE.KeyframeTrack) => {
      // track.name format: "BoneName.property"
      const dot = track.name.indexOf('.');
      const boneName = dot > -1 ? track.name.substring(0, dot) : track.name;
      const prop = dot > -1 ? track.name.substring(dot) : '';

      if (charBoneSet.has(boneName)) return; // already matches — no remap needed

      // Case 1: bare name → add mixamorig prefix
      // e.g. "Hips" → "mixamorigHips" (character uses prefixed names)
      const withPrefix = 'mixamorig' + boneName.charAt(0).toUpperCase() + boneName.slice(1);
      if (charBoneSet.has(withPrefix)) {
        track.name = withPrefix + prop;
        return;
      }

      // Case 2: prefixed → strip to bare
      // e.g. "mixamorigHips" → "Hips" (character uses bare names)
      if (boneName.startsWith('mixamorig')) {
        const bare = boneName.slice(9); // strip 'mixamorig' (9 chars)
        if (charBoneSet.has(bare)) {
          track.name = bare + prop;
          return;
        }
      }

      // Case 3: strip "mixamo:" namespace prefix (Maya FBX export format)
      // e.g. "mixamo:Hips" → "mixamorigHips"
      if (boneName.startsWith('mixamo:')) {
        const afterColon = boneName.slice(7);
        const prefixed = 'mixamorig' + afterColon.charAt(0).toUpperCase() + afterColon.slice(1);
        if (charBoneSet.has(prefixed)) { track.name = prefixed + prop; return; }
        if (charBoneSet.has(afterColon)) { track.name = afterColon + prop; return; }
      }

      // Case 4: any other "Namespace:BoneName" format
      const colonIdx = boneName.indexOf(':');
      if (colonIdx > -1) {
        const bare = boneName.slice(colonIdx + 1);
        const prefixed = 'mixamorig' + bare.charAt(0).toUpperCase() + bare.slice(1);
        if (charBoneSet.has(prefixed)) { track.name = prefixed + prop; return; }
        if (charBoneSet.has(bare)) { track.name = bare + prop; return; }
      }
    });

    return cloned;
  }

  triggerLevelUp(): void {
    console.log('[3D] Level-up celebration triggered');

    // ESO-style level-up: camera orbit + sparkle burst + play best celebration anim
    const celebAnim = this.animations.get('Cheering')
      ?? this.animations.get('Victory')
      ?? this.animations.get('idle-2');  // fallback to alternate idle pose

    if (celebAnim) {
      if (this.currentAnimation && this.currentAnimation !== celebAnim) {
        this.currentAnimation.fadeOut(0.3);
      }
      celebAnim.reset().setLoop(THREE.LoopOnce, 1);
      celebAnim.clampWhenFinished = true;
      celebAnim.fadeIn(0.3).play();
      this.currentAnimation = celebAnim;

      // Return to idle after celebration
      const returnToIdle = (e: any) => {
        if (e.action === celebAnim) {
          this.mixer.removeEventListener('finished', returnToIdle);
          const idle = this.animations.get('idle');
          if (idle) {
            celebAnim.fadeOut(0.5);
            idle.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.5).play();
            this.currentAnimation = idle;
          }
        }
      };
      this.mixer.addEventListener('finished', returnToIdle);
    }

    // Visual effects: golden sparkle burst + camera orbit
    const pos = new THREE.Vector3(0, 1.2, 0);
    this.createSparkles(80, pos, 0xc9a84c, true);
    this.createEnergyRings(pos, 3);
    this.createFloatingText('LEVEL UP!', pos, 'legendary');
    this.cameraOrbit(4000);
  }

  playAnimation(name: string, loop: boolean = false): void {
    // Normalize idle aliases → the embedded long-duration idle clip
    const idleAliases = new Set(['idle', 'Idle', 'Standing Idle', 'Happy Idle']);
    const resolvedName = idleAliases.has(name)
      ? (this.animations.has('mixamo.com.001') ? 'mixamo.com.001' : (this.animations.has('mixamo.com') ? 'mixamo.com' : name))
      : name;

    // Try exact name, then lowercase
    const action = this.animations.get(resolvedName) || this.animations.get(resolvedName.toLowerCase());
    
    if (!action) {
      console.warn(`[Three.js] Animation "${name}" not found. Available:`, Array.from(this.animations.keys()));
      // Fall back to a looping idle instead of leaving the character with no
      // active animation (which shows the raw bind pose / T-pose). Guard
      // against recursing forever if idle itself is somehow unavailable.
      const isAlreadyIdleRequest = idleAliases.has(name) || name.toLowerCase() === 'idle';
      if (!isAlreadyIdleRequest) {
        this.playAnimation('idle', true);
      }
      return;
    }

    // Skip if this animation is already running (prevents reset-to-T-pose on every tab switch)
    if (this.currentAnimation === action && action.isRunning()) {
      return;
    }

    // Fade out current animation
    if (this.currentAnimation && this.currentAnimation !== action) {
      this.currentAnimation.fadeOut(0.5);
    }

    // Fade in new animation
    action.reset();
    action.fadeIn(0.5);
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    
    if (!loop) {
      // Return to idle after one-shot animation
      action.clampWhenFinished = true;
      const finishedHandler = (e: any) => {
        if (e.action === action) {
          this.playAnimation('Idle', true);
          this.mixer.removeEventListener('finished', finishedHandler);
        }
      };
      this.mixer.addEventListener('finished', finishedHandler);
    }

    action.play();
    this.currentAnimation = action;
    console.log('[Three.js] Playing animation:', name, 'Loop:', loop);
  }

  // XP Gain Effect Methods
  triggerXPGain(amount: number, position: THREE.Vector3 = new THREE.Vector3(0, 1.5, 0)): void {
    console.log('[Three.js] Triggering XP gain:', amount);
    
    if (amount <= 10) {
      this.smallXPEffect(amount, position);
    } else if (amount <= 50) {
      this.mediumXPEffect(amount, position);
    } else if (amount <= 200) {
      this.largeXPEffect(amount, position);
    } else {
      this.legendaryXPEffect(amount, position);
    }
  }

  private smallXPEffect(amount: number, position: THREE.Vector3): void {
    // Subtle glow + sparkles
    this.createSparkles(5, position, 0x00ff00);
    this.createFloatingText(`+${amount} XP`, position, 'small');
    
    // Character glow pulse (emissive material)
    if (this.character) {
      this.character.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          const mesh = node as THREE.Mesh;
          const material = mesh.material as THREE.MeshStandardMaterial;
          if (material.emissive) {
            const originalIntensity = material.emissiveIntensity || 0;
            let intensity = 0;
            const pulseInterval = setInterval(() => {
              intensity += 0.1;
              material.emissiveIntensity = intensity;
              if (intensity >= 0.3) {
                clearInterval(pulseInterval);
                setTimeout(() => {
                  material.emissiveIntensity = originalIntensity;
                }, 500);
              }
            }, 50);
          }
        }
      });
    }
  }

  private mediumXPEffect(amount: number, position: THREE.Vector3): void {
    // Bright burst + more sparkles
    this.createSparkles(20, position, 0x00aaff, true);
    this.createFloatingText(`+${amount} XP`, position, 'medium');
    
    // Play short animation (if available)
    if (this.animations.has('Happy') || this.animations.has('Cheering')) {
      this.playAnimation('Happy', false);
    }
  }

  private largeXPEffect(amount: number, position: THREE.Vector3): void {
    // Dramatic energy burst
    this.createSparkles(50, position, 0xffaa00, true);
    this.createEnergyRings(position);
    this.createFloatingText(`+${amount} XP`, position, 'large');
    
    // Play victory animation
    this.playAnimation('Victory', false);
    
    // Camera shake (subtle)
    this.cameraShake(0.5, 0.05);
  }

  private legendaryXPEffect(amount: number, position: THREE.Vector3): void {
    // Epic transformation
    this.createSparkles(100, position, 0xffd700, true);
    this.createEnergyRings(position, 3);
    this.createFloatingText(`+${amount} XP`, position, 'legendary');
    
    // Play celebration animation
    if (this.animations.has('Cheering')) {
      this.playAnimation('Cheering', false);
    } else {
      this.playAnimation('Victory', false);
    }
    
    // Camera orbit
    this.cameraOrbit(5000);
  }

  private createSparkles(count: number, position: THREE.Vector3, color: number, radial: boolean = false): void {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const velocities: number[] = [];

    for (let i = 0; i < count; i++) {
      positions.push(
        position.x + (Math.random() - 0.5) * 0.5,
        position.y + (Math.random() - 0.5) * 0.5,
        position.z + (Math.random() - 0.5) * 0.5
      );

      if (radial) {
        const angle = Math.random() * Math.PI * 2;
        const speed = Math.random() * 2 + 1;
        velocities.push(
          Math.cos(angle) * speed,
          Math.random() * 2,
          Math.sin(angle) * speed
        );
      } else {
        velocities.push(0, Math.random() * 2 + 1, 0);
      }
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    
    const material = new THREE.PointsMaterial({
      color,
      size: 0.1,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending
    });

    const particles = new THREE.Points(geometry, material);
    this.scene.add(particles);

    // Animate particles
    let life = 1.5;
    const animateParticles = () => {
      life -= 0.016;
      if (life <= 0) {
        this.scene.remove(particles);
        geometry.dispose();
        material.dispose();
        return;
      }

      const posArray = geometry.attributes['position'].array as Float32Array;
      for (let i = 0; i < count; i++) {
        posArray[i * 3] += velocities[i * 3] * 0.016;
        posArray[i * 3 + 1] += velocities[i * 3 + 1] * 0.016;
        posArray[i * 3 + 2] += velocities[i * 3 + 2] * 0.016;
      }
      geometry.attributes['position'].needsUpdate = true;
      material.opacity = life / 1.5;

      requestAnimationFrame(animateParticles);
    };
    animateParticles();
  }

  private createEnergyRings(position: THREE.Vector3, count: number = 1): void {
    for (let i = 0; i < count; i++) {
      const geometry = new THREE.RingGeometry(0.1, 0.15, 32);
      const material = new THREE.MeshBasicMaterial({
        color: 0xffaa00,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide
      });
      const ring = new THREE.Mesh(geometry, material);
      ring.position.copy(position);
      ring.rotation.x = Math.PI / 2;
      this.scene.add(ring);

      // Animate ring expansion
      let scale = 1;
      const expandRing = () => {
        scale += 0.05;
        ring.scale.set(scale, scale, 1);
        material.opacity = 0.8 - (scale - 1) / 5;

        if (scale >= 6) {
          this.scene.remove(ring);
          geometry.dispose();
          material.dispose();
          return;
        }

        requestAnimationFrame(expandRing);
      };
      setTimeout(() => expandRing(), i * 200);
    }
  }

  private createFloatingText(text: string, position: THREE.Vector3, size: string): void {
    // This will be created as HTML overlay in component
    const event = new CustomEvent('xp-text', { 
      detail: { text, position, size } 
    });
    window.dispatchEvent(event);
  }

  private cameraShake(duration: number, intensity: number): void {
    const originalPosition = this.camera.position.clone();
    const startTime = Date.now();

    const shake = () => {
      const elapsed = Date.now() - startTime;
      if (elapsed >= duration * 1000) {
        this.camera.position.copy(originalPosition);
        return;
      }

      this.camera.position.x = originalPosition.x + (Math.random() - 0.5) * intensity;
      this.camera.position.y = originalPosition.y + (Math.random() - 0.5) * intensity;

      requestAnimationFrame(shake);
    };
    shake();
  }

  private cameraOrbit(duration: number): void {
    const startPosition = this.camera.position.clone();
    const startQuaternion = this.camera.quaternion.clone();
    const startTime = Date.now();

    const orbit = () => {
      const elapsed = Date.now() - startTime;
      if (elapsed >= duration) {
        this.camera.position.copy(startPosition);
        this.camera.quaternion.copy(startQuaternion);
        return;
      }

      const progress = elapsed / duration;
      const angle = progress * Math.PI * 2;
      const radius = 3;
      this.camera.position.x = Math.sin(angle) * radius;
      this.camera.position.z = Math.cos(angle) * radius;
      this.camera.lookAt(this.orbitTarget);

      requestAnimationFrame(orbit);
    };
    orbit();
  }

  /**
   * Starts the render loop. A second call while a frame is already queued does
   * nothing, so a model retry cannot spin a second requestAnimationFrame chain.
   */
  animate(): void {
    this.queueFrame();
  }

  private get renderSuspended(): boolean {
    return this.disposed || this.hiddenByDocument || this.hiddenByViewport;
  }

  private queueFrame(): void {
    if (this.animationFrameId !== null || this.renderSuspended || !this.renderer) return;
    this.animationFrameId = requestAnimationFrame(() => this.onAnimationFrame());
  }

  private onAnimationFrame(): void {
    this.animationFrameId = null;
    if (this.renderSuspended || !this.renderer || !this.scene || !this.camera) return;

    const delta = this.clock.getDelta();
    if (this.mixer) this.mixer.update(delta);
    this.applyPoseAdjusters();
    this.renderer.render(this.scene, this.camera);
    const callbacks = this.frameCallbacks.slice();
    for (const cb of callbacks) cb();
    this.queueFrame();
  }

  private cancelFrame(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  /** Pauses while the tab is hidden or the canvas has scrolled off-screen. */
  private syncPlayback(): void {
    if (this.disposed) return;
    if (this.renderSuspended) {
      this.cancelFrame();
      this.wasPaused = true;
      return;
    }
    if (this.wasPaused) {
      this.clock.getDelta();
      this.wasPaused = false;
    }
    this.queueFrame();
  }

  /**
   * Resolves a bone by name, tolerating either bare ('Head') or Mixamo-prefixed
   * ('mixamorigHead') skeleton naming — mirrors the bare/prefixed cases already
   * handled by remapMixamoBoneNames() for animation tracks.
   */
  private resolveBone(name: string): THREE.Object3D | null {
    if (!this.character) return null;
    let obj = this.character.getObjectByName(name);
    if (obj) return obj;
    obj = this.character.getObjectByName('mixamorig' + name);
    if (obj) return obj;
    if (name.startsWith('mixamorig')) {
      obj = this.character.getObjectByName(name.slice(9));
      if (obj) return obj;
    }
    return null;
  }

  /**
   * World position of a bone, or the midpoint between two bones. Returns null
   * when the primary bone cannot be resolved.
   */
  getBoneWorldPosition(boneName: string, secondaryBoneName?: string): THREE.Vector3 | null {
    const bone = this.resolveBone(boneName);
    if (!bone) return null;

    const pos = new THREE.Vector3();
    bone.getWorldPosition(pos);

    if (secondaryBoneName) {
      const secondBone = this.resolveBone(secondaryBoneName);
      if (secondBone) {
        const pos2 = new THREE.Vector3();
        secondBone.getWorldPosition(pos2);
        pos.lerp(pos2, 0.5);
      }
    }

    return pos;
  }

  /**
   * Projects a bone's (or the midpoint between two bones') current world position
   * through the active camera into 0-100% screen-space coordinates, matching the
   * [style.left.%]/[style.top.%] convention already used for "Floating XP Text".
   * Returns null if the bone can't be resolved or falls outside the camera's view.
   */
  getBoneScreenPosition(boneName: string, secondaryBoneName?: string): { xPct: number; yPct: number } | null {
    if (!this.camera) return null;
    const pos = this.getBoneWorldPosition(boneName, secondaryBoneName);
    if (!pos) return null;

    const ndc = pos.clone().project(this.camera);
    if (ndc.z > 1 || ndc.z < -1) return null; // outside near/far camera range

    return {
      xPct: (ndc.x + 1) / 2 * 100,
      yPct: (1 - ndc.y) / 2 * 100, // NDC +y is up; CSS top.% grows downward
    };
  }

  /** Convenience wrapper — looks up the bone(s) for a BodyPart via BODY_PART_BONE_MAP. */
  getBodyPartScreenPosition(bodyPart: BodyPart): { xPct: number; yPct: number } | null {
    const mapping = BODY_PART_BONE_MAP[bodyPart];
    if (!mapping) return null;
    return this.getBoneScreenPosition(mapping.bone, mapping.secondaryBone);
  }

  getBodyPartAnchorWorldPosition(bodyPart: BodyPart): THREE.Vector3 | null {
    const mapping = BODY_PART_BONE_MAP[bodyPart];
    if (!mapping) return null;
    return this.getBoneWorldPosition(mapping.bone, mapping.secondaryBone);
  }

  /**
   * Restores the default full-body front view. Feet (y ≈ 0) and the head
   * (y ≈ 1.8) both land inside a 45° frame instead of the old chest-height shot.
   */
  resetView(): void {
    if (!this.camera) return;
    this.framingLocked = false;
    this.applyDefaultFraming();
  }

  /**
   * Full-body frame for the current aspect. Vertical FOV is fixed, so a wide
   * pane can move closer until the body fills the height. A narrow pane stays
   * pulled back so the hands remain inside the frame.
   */
  private applyDefaultFraming(): void {
    if (!this.camera) return;
    const aspect = Number.isFinite(this.camera.aspect) && this.camera.aspect > 0
      ? this.camera.aspect
      : 0.6;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    // The name plate sits under the canvas, so the body can fill the frame.
    const radiusForHeight = (1.8 / 0.78) / (2 * tan);
    // Keep the hands inside a narrow rail without pulling the body into a speck.
    const radiusForWidth = 0.62 / (tan * Math.max(aspect, 0.28));
    const radius = THREE.MathUtils.clamp(
      Math.max(radiusForHeight, radiusForWidth),
      ORBIT_RADIUS_MIN,
      ORBIT_RADIUS_MAX,
    );
    this.orbitTarget.set(0, 0.9, 0);
    this.orbitRadius = radius;
    this.orbitAzimuth = 0;
    const lift = 0.06;
    this.orbitPolar = Math.acos(THREE.MathUtils.clamp(lift / radius, -1, 1));
    this.applyOrbit();
  }

  /** Drag-to-orbit. Angles are radians; polar is clamped so the camera stays above the floor. */
  orbitBy(deltaAzimuth: number, deltaPolar: number): void {
    if (!this.camera) return;
    this.framingLocked = true;
    this.orbitAzimuth += deltaAzimuth;
    this.orbitPolar = THREE.MathUtils.clamp(this.orbitPolar + deltaPolar, ORBIT_POLAR_MIN, ORBIT_POLAR_MAX);
    this.applyOrbit();
  }

  /** Scroll / button zoom. Positive delta pulls the camera back. */
  dolly(deltaRadius: number): void {
    if (!this.camera) return;
    this.framingLocked = true;
    this.orbitRadius = THREE.MathUtils.clamp(this.orbitRadius + deltaRadius, ORBIT_RADIUS_MIN, ORBIT_RADIUS_MAX);
    this.applyOrbit();
  }

  /**
   * Picks the body region under an NDC click (-1..1, +y up).
   * A mesh hit uses the nearest bone anchor in world space. A miss (thin feet
   * or hands) falls back to the nearest on-screen anchor within a small radius.
   * Chest/back share a spine bone, so the camera side breaks that tie.
   */
  pickBodyPartFromNdc(ndcX: number, ndcY: number): BodyPart | null {
    if (!this.camera || !this.character) return null;

    this.ndcPointer.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndcPointer, this.camera);
    const hits = this.raycaster.intersectObject(this.character, true);
    if (hits.length > 0) {
      return this.pickNearestBodyPart(hits[0].point);
    }
    return this.pickBodyPartNearNdc(ndcX, ndcY);
  }

  pickNearestBodyPart(worldPoint: THREE.Vector3): BodyPart | null {
    const ranked: { part: BodyPart; dist: number }[] = [];
    for (const part of Object.keys(BODY_PART_BONE_MAP) as BodyPart[]) {
      const anchor = this.getBodyPartAnchorWorldPosition(part);
      if (!anchor) continue;
      ranked.push({ part, dist: anchor.distanceTo(worldPoint) });
    }
    if (ranked.length === 0) return null;
    ranked.sort((a, b) => a.dist - b.dist);
    const best = ranked[0].dist;
    const tied = ranked.filter(entry => entry.dist <= best + ANCHOR_TIE_EPSILON);
    return this.preferFacing(tied);
  }

  private pickBodyPartNearNdc(ndcX: number, ndcY: number): BodyPart | null {
    const ranked: { part: BodyPart; dist: number }[] = [];
    for (const part of Object.keys(BODY_PART_BONE_MAP) as BodyPart[]) {
      const anchor = this.getBodyPartAnchorWorldPosition(part);
      if (!anchor) continue;
      const ndc = anchor.clone().project(this.camera);
      if (ndc.z > 1 || ndc.z < -1) continue;
      const dist = Math.hypot(ndc.x - ndcX, ndc.y - ndcY);
      if (dist <= SCREEN_PICK_MAX_NDC) ranked.push({ part, dist });
    }
    if (ranked.length === 0) return null;
    ranked.sort((a, b) => a.dist - b.dist);
    const best = ranked[0].dist;
    const tied = ranked.filter(entry => entry.dist <= best + 0.01);
    return this.preferFacing(tied);
  }

  /** Mixamo characters face +Z, so a camera on the -Z side is looking at their back. */
  private isCameraBehindCharacter(): boolean {
    if (!this.camera || !this.character) return false;
    const root = new THREE.Vector3();
    this.character.getWorldPosition(root);
    return this.camera.position.z < root.z;
  }

  private preferFacing(candidates: { part: BodyPart; dist: number }[]): BodyPart {
    const behind = this.isCameraBehindCharacter();
    const facing = candidates.filter(candidate => BACK_BODY_PARTS.has(candidate.part) === behind);
    const pool = facing.length > 0 ? facing : candidates;
    pool.sort((a, b) => a.dist - b.dist);
    return pool[0].part;
  }

  private syncOrbitFromCamera(): void {
    const offset = new THREE.Vector3().subVectors(this.camera.position, this.orbitTarget);
    this.orbitRadius = Math.max(offset.length(), 0.001);
    this.orbitPolar = Math.acos(THREE.MathUtils.clamp(offset.y / this.orbitRadius, -1, 1));
    this.orbitAzimuth = Math.atan2(offset.x, offset.z);
  }

  private applyOrbit(): void {
    const sinPolar = Math.sin(this.orbitPolar);
    this.camera.position.set(
      this.orbitTarget.x + this.orbitRadius * sinPolar * Math.sin(this.orbitAzimuth),
      this.orbitTarget.y + this.orbitRadius * Math.cos(this.orbitPolar),
      this.orbitTarget.z + this.orbitRadius * sinPolar * Math.cos(this.orbitAzimuth),
    );
    this.camera.lookAt(this.orbitTarget);
  }

  onWindowResize(width: number, height: number): void {
    if (!this.camera || !this.renderer || width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (!this.framingLocked) this.applyDefaultFraming();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelFrame();
    this.unbindVisibility();
    this.frameCallbacks = [];
    this.poseAdjusters = [];
    this.envMap?.dispose();
    this.envMap = null;
    if (this.scene) this.scene.environment = null;
    this.renderer?.dispose();
    this.scene?.clear();
    this.animationFrameId = null;
    console.log('[Three.js] Service disposed');
  }

  // Helper method to trigger activity-specific animations
  triggerActivityAnimation(activity: ActivityAnimation): void {
    console.log('[Three.js] Activity triggered:', activity);
    this.playAnimation(activity.animationName, activity.loop);
    this.triggerXPGain(activity.xpGain);
  }
}
