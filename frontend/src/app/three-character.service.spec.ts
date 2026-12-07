// three-character.service.spec.ts
// Unit tests for the bone-projection overlay pieces (BODY_PART_BONE_MAP,
// getBoneScreenPosition, getBodyPartScreenPosition, onFrame/offFrame).
// initScene()/animate() need a real WebGL context and are not covered here —
// these tests exercise the pure Vector3.project() math against a hand-built
// bone hierarchy + camera, bypassing initScene() by setting the private
// character/camera fields directly.

import * as THREE from 'three';
import { ThreeCharacterService, BODY_PART_BONE_MAP, cappedPixelRatio } from './three-character.service';
import { BodyPart } from './body-status.interface';

function makeCameraLookingAtOrigin(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.position.set(0, 1.5, 3);
  camera.lookAt(0, 1.2, 0);
  camera.updateMatrixWorld();
  return camera;
}

/** Minimal fake skeleton: a character Group with a few named child bones at known positions. */
function makeFakeCharacter(bones: Record<string, THREE.Vector3>): THREE.Group {
  const character = new THREE.Group();
  for (const [name, pos] of Object.entries(bones)) {
    const bone = new THREE.Object3D();
    bone.name = name;
    bone.position.copy(pos);
    character.add(bone);
  }
  character.updateMatrixWorld(true);
  return character;
}

function makeService(character: THREE.Group, camera: THREE.PerspectiveCamera): ThreeCharacterService {
  const svc = new ThreeCharacterService();
  (svc as any).character = character;
  (svc as any).camera = camera;
  return svc;
}

describe('BODY_PART_BONE_MAP', () => {
  const ALL_BODY_PARTS: BodyPart[] = [
    'head', 'neck', 'chest', 'abdomen',
    'left-shoulder', 'right-shoulder',
    'left-upper-arm', 'right-upper-arm',
    'left-forearm', 'right-forearm',
    'left-hand', 'right-hand',
    'left-hip', 'right-hip',
    'left-thigh', 'right-thigh',
    'left-knee', 'right-knee',
    'left-calf', 'right-calf',
    'left-ankle', 'right-ankle',
    'left-foot', 'right-foot',
    'back-upper', 'back-lower',
  ];

  it('covers all 26 BodyPart values', () => {
    for (const part of ALL_BODY_PARTS) {
      expect(BODY_PART_BONE_MAP[part]).toBeDefined();
      expect(BODY_PART_BONE_MAP[part].bone.length).toBeGreaterThan(0);
    }
    expect(Object.keys(BODY_PART_BONE_MAP)).toHaveLength(ALL_BODY_PARTS.length);
  });

  it('every midpointToParent entry declares a secondaryBone', () => {
    for (const mapping of Object.values(BODY_PART_BONE_MAP)) {
      if (mapping.anchor === 'midpointToParent') {
        expect(mapping.secondaryBone).toBeTruthy();
      }
    }
  });
});

describe('getBoneScreenPosition', () => {
  it('returns null when the bone cannot be resolved at all', () => {
    const character = makeFakeCharacter({ Head: new THREE.Vector3(0, 1.6, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    expect(svc.getBoneScreenPosition('NoSuchBone')).toBeNull();
  });

  it('resolves a bare bone name directly when it exists on the character', () => {
    const character = makeFakeCharacter({ Head: new THREE.Vector3(0, 1.2, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    const result = svc.getBoneScreenPosition('Head');
    expect(result).not.toBeNull();
    // Camera looks directly at (0, 1.2, 0) — should project near dead-center.
    expect(result!.xPct).toBeCloseTo(50, 0);
    expect(result!.yPct).toBeCloseTo(50, 0);
  });

  it('resolves a bare name to its mixamorig-prefixed equivalent on the skeleton', () => {
    const character = makeFakeCharacter({ mixamorigHead: new THREE.Vector3(0, 1.2, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    const result = svc.getBoneScreenPosition('Head');
    expect(result).not.toBeNull();
  });

  it('resolves a mixamorig-prefixed name to its bare equivalent on the skeleton', () => {
    const character = makeFakeCharacter({ Head: new THREE.Vector3(0, 1.2, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    const result = svc.getBoneScreenPosition('mixamorigHead');
    expect(result).not.toBeNull();
  });

  it('computes the midpoint when a secondaryBoneName is provided', () => {
    const character = makeFakeCharacter({
      LeftArm:     new THREE.Vector3(-0.5, 1.4, 0),
      LeftForeArm: new THREE.Vector3(-0.5, 1.0, 0),
    });
    const svc = makeService(character, makeCameraLookingAtOrigin());

    const midpoint = svc.getBoneScreenPosition('LeftArm', 'LeftForeArm');
    const jointOnly = svc.getBoneScreenPosition('LeftArm');

    expect(midpoint).not.toBeNull();
    expect(jointOnly).not.toBeNull();
    // Midpoint sits lower (higher yPct) than the upper joint alone, given the camera framing.
    expect(midpoint!.yPct).not.toBeCloseTo(jointOnly!.yPct, 3);
  });

  it('falls back to the primary bone alone when the secondary bone does not resolve', () => {
    const character = makeFakeCharacter({ LeftArm: new THREE.Vector3(-0.5, 1.4, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    const result = svc.getBoneScreenPosition('LeftArm', 'NoSuchBone');
    expect(result).not.toBeNull();
  });

  it('returns null when there is no camera set', () => {
    const character = makeFakeCharacter({ Head: new THREE.Vector3(0, 1.2, 0) });
    const svc = new ThreeCharacterService();
    (svc as any).character = character;
    expect(svc.getBoneScreenPosition('Head')).toBeNull();
  });

  it('differentiates left/right screen position for offset bones', () => {
    const character = makeFakeCharacter({
      LeftHand:  new THREE.Vector3(-0.6, 1.2, 0),
      RightHand: new THREE.Vector3(0.6, 1.2, 0),
    });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    const left = svc.getBoneScreenPosition('LeftHand');
    const right = svc.getBoneScreenPosition('RightHand');
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.xPct).toBeLessThan(right!.xPct);
  });
});

describe('getBodyPartScreenPosition', () => {
  it('delegates to the mapped bone for a joint-anchor body part', () => {
    const character = makeFakeCharacter({ Head: new THREE.Vector3(0, 1.7, 0) });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    expect(svc.getBodyPartScreenPosition('head')).not.toBeNull();
  });

  it('delegates to the bone pair for a midpointToParent-anchor body part', () => {
    const character = makeFakeCharacter({
      LeftLeg:  new THREE.Vector3(-0.2, 0.5, 0),
      LeftFoot: new THREE.Vector3(-0.2, 0.05, 0),
    });
    const svc = makeService(character, makeCameraLookingAtOrigin());
    expect(svc.getBodyPartScreenPosition('left-calf')).not.toBeNull();
  });

  it('returns null when the mapped bone is absent from this skeleton', () => {
    const character = makeFakeCharacter({}); // empty skeleton
    const svc = makeService(character, makeCameraLookingAtOrigin());
    expect(svc.getBodyPartScreenPosition('head')).toBeNull();
  });
});

describe('full-body framing', () => {
  function projectY(camera: THREE.PerspectiveCamera, y: number): number {
    camera.updateMatrixWorld(true);
    const ndc = new THREE.Vector3(0.12, y, 0.08).project(camera);
    return (1 - ndc.y) / 2 * 100;
  }

  it('keeps feet and the head inside the default frame', () => {
    const camera = new THREE.PerspectiveCamera(45, 0.55, 0.1, 1000);
    const svc = new ThreeCharacterService();
    (svc as any).camera = camera;
    svc.resetView();

    const foot = projectY(camera, 0.02);
    const head = projectY(camera, 1.75);
    // Full-body frame: feet near the bottom, head near the top, both on screen.
    expect(foot).toBeGreaterThan(72);
    expect(foot).toBeLessThan(94);
    expect(head).toBeGreaterThan(6);
    expect(head).toBeLessThan(30);
    expect(head).toBeLessThan(foot);
  });

  it('pulls back on a narrow pane and moves closer when the pane is wide', () => {
    const narrow = new THREE.PerspectiveCamera(45, 0.45, 0.1, 1000);
    const svc = new ThreeCharacterService();
    (svc as any).camera = narrow;
    svc.resetView();
    narrow.updateMatrixWorld(true);
    const hand = new THREE.Vector3(0.55, 1.15, 0.1).project(narrow);
    expect(Math.abs(hand.x)).toBeLessThan(0.92);
    const narrowZ = narrow.position.z;

    const wide = new THREE.PerspectiveCamera(45, 1.15, 0.1, 1000);
    (svc as any).camera = wide;
    svc.resetView();
    expect(wide.position.z).toBeLessThan(narrowZ - 0.4);
  });

  it('reframes on resize until the player orbits', () => {
    const camera = new THREE.PerspectiveCamera(45, 0.45, 0.1, 1000);
    const svc = new ThreeCharacterService();
    const setSize = vi.fn();
    (svc as any).camera = camera;
    (svc as any).renderer = { setSize, setPixelRatio() {} };
    svc.resetView();
    const narrowZ = camera.position.z;

    svc.onWindowResize(920, 800);
    expect(setSize).toHaveBeenCalledWith(920, 800, false);
    expect(camera.aspect).toBeCloseTo(920 / 800, 5);
    expect(camera.position.z).toBeLessThan(narrowZ - 0.3);

    svc.orbitBy(0.6, 0);
    const orbitedX = camera.position.x;
    svc.onWindowResize(360, 800);
    expect(camera.position.x).toBeCloseTo(orbitedX, 5);
  });

  it('orbits, dollies, and clamps zoom around the full-body target', () => {
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    const svc = new ThreeCharacterService();
    (svc as any).camera = camera;
    svc.resetView();
    const target = new THREE.Vector3(0, 0.9, 0);
    const start = camera.position.clone();

    svc.orbitBy(0.5, 0);
    expect(camera.position.distanceTo(start)).toBeGreaterThan(0.2);

    const radius = camera.position.distanceTo(target);
    svc.dolly(-0.4);
    expect(camera.position.distanceTo(target)).toBeLessThan(radius - 0.2);

    for (let i = 0; i < 40; i++) svc.dolly(-1);
    expect(camera.position.distanceTo(target)).toBeGreaterThan(1.5);
    expect(camera.position.distanceTo(target)).toBeLessThan(1.7);

    svc.resetView();
    expect(camera.position.x).toBeCloseTo(0, 5);
    expect(camera.position.z).toBeGreaterThan(2);
    expect(camera.position.y).toBeGreaterThan(0.9);
    expect(camera.position.y).toBeLessThan(1.15);
  });
});

describe('pickBodyPartFromNdc', () => {
  function framedService(character: THREE.Group): ThreeCharacterService {
    const camera = new THREE.PerspectiveCamera(45, 0.55, 0.1, 1000);
    const svc = makeService(character, camera);
    svc.resetView();
    camera.updateMatrixWorld(true);
    character.updateMatrixWorld(true);
    return svc;
  }

  it('picks the foot when the ray hits the foot mesh', () => {
    const character = makeFakeCharacter({
      RightToeBase: new THREE.Vector3(0.15, 0.02, 0),
      LeftToeBase: new THREE.Vector3(-0.15, 0.02, 0),
      Head: new THREE.Vector3(0, 1.7, 0),
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), new THREE.MeshBasicMaterial());
    mesh.position.set(0.15, 0.05, 0);
    character.add(mesh);
    const svc = framedService(character);

    const ndc = new THREE.Vector3(0.15, 0.05, 0).project((svc as any).camera);
    expect(svc.pickBodyPartFromNdc(ndc.x, ndc.y)).toBe('right-foot');
  });

  it('prefers chest from the front and upper back when the camera is behind', () => {
    const character = makeFakeCharacter({ Spine2: new THREE.Vector3(0, 1.3, 0) });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial());
    mesh.position.set(0, 1.3, 0);
    character.add(mesh);
    const svc = framedService(character);
    const camera = (svc as any).camera as THREE.PerspectiveCamera;

    const front = new THREE.Vector3(0, 1.3, 0).project(camera);
    expect(svc.pickBodyPartFromNdc(front.x, front.y)).toBe('chest');

    camera.position.set(0, 0.95, -3.8);
    camera.lookAt(0, 0.9, 0);
    camera.updateMatrixWorld(true);
    const back = new THREE.Vector3(0, 1.3, 0).project(camera);
    expect(svc.pickBodyPartFromNdc(back.x, back.y)).toBe('back-upper');
  });

  it('falls back to the nearest on-screen anchor when the ray misses, and ignores empty space', () => {
    const character = makeFakeCharacter({
      RightToeBase: new THREE.Vector3(0.15, 0.02, 0),
      Head: new THREE.Vector3(0, 1.7, 0),
    });
    const svc = framedService(character);
    const camera = (svc as any).camera as THREE.PerspectiveCamera;
    const footNdc = new THREE.Vector3(0.15, 0.02, 0).project(camera);

    expect(svc.pickBodyPartFromNdc(footNdc.x + 0.04, footNdc.y)).toBe('right-foot');
    expect(svc.pickBodyPartFromNdc(-0.95, 0.95)).toBeNull();
  });
});

describe('onFrame / offFrame', () => {
  it('runs a pose adjuster after the mixer and lets the caller remove it', () => {
    const svc = new ThreeCharacterService();
    const fn = vi.fn();
    const remove = svc.addPoseAdjuster(fn);
    svc.applyPoseAdjusters();
    expect(fn).toHaveBeenCalledTimes(1);
    remove();
    svc.applyPoseAdjusters();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('registers a callback that can later be removed', () => {
    const svc = new ThreeCharacterService();
    let calls = 0;
    const cb = () => { calls++; };

    svc.onFrame(cb);
    expect((svc as any).frameCallbacks).toContain(cb);

    svc.offFrame(cb);
    expect((svc as any).frameCallbacks).not.toContain(cb);
    expect(calls).toBe(0); // never manually invoked in this test — just registration bookkeeping
  });

  it('dispose() clears any registered frame callbacks', () => {
    const svc = new ThreeCharacterService();
    (svc as any).renderer = { dispose: () => {} };
    (svc as any).scene = { clear: () => {} };
    svc.onFrame(() => {});
    svc.dispose();
    expect((svc as any).frameCallbacks).toHaveLength(0);
    expect((svc as any).animationFrameId).toBeNull();
  });
});

describe('cappedPixelRatio', () => {
  it('caps a high device pixel ratio and rejects empty values', () => {
    expect(cappedPixelRatio(3)).toBe(2);
    expect(cappedPixelRatio(2)).toBe(2);
    expect(cappedPixelRatio(1.25)).toBe(1.25);
    expect(cappedPixelRatio(0)).toBe(1);
    expect(cappedPixelRatio(undefined)).toBe(1);
  });
});

describe('render loop guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function bareService() {
    const svc = new ThreeCharacterService();
    const render = vi.fn();
    (svc as any).renderer = { dispose: vi.fn(), render, setSize: vi.fn(), setPixelRatio: vi.fn() };
    (svc as any).scene = { clear: vi.fn() };
    (svc as any).camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    (svc as any).clock = { getDelta: () => 0.016 };
    return { svc, render };
  }

  it('ignores a second animate() while a frame is already queued', () => {
    const { svc } = bareService();
    const raf = vi.fn().mockReturnValue(11);
    vi.stubGlobal('requestAnimationFrame', raf);
    svc.animate();
    svc.animate();
    expect(raf).toHaveBeenCalledTimes(1);
    expect((svc as any).animationFrameId).toBe(11);
  });

  it('dispose cancels the frame and nulls animationFrameId', () => {
    const { svc } = bareService();
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', vi.fn().mockReturnValue(21));
    vi.stubGlobal('cancelAnimationFrame', cancel);
    svc.animate();
    svc.dispose();
    expect(cancel).toHaveBeenCalledWith(21);
    expect((svc as any).animationFrameId).toBeNull();
  });

  it('pauses while the document is hidden and resumes a single loop', () => {
    const { svc, render } = bareService();
    let queued = 0;
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => {
      queued += 1;
      return queued;
    }));
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);

    svc.animate();
    expect(queued).toBe(1);

    (svc as any).hiddenByDocument = true;
    (svc as any).syncPlayback();
    expect(cancel).toHaveBeenCalled();
    expect((svc as any).animationFrameId).toBeNull();

    const frame = (svc as any).onAnimationFrame.bind(svc);
    frame();
    expect(render).not.toHaveBeenCalled();

    (svc as any).hiddenByDocument = false;
    (svc as any).syncPlayback();
    expect(queued).toBe(2);
    svc.animate();
    expect(queued).toBe(2);
  });

  it('does not draw while the canvas is off-screen', () => {
    const { svc, render } = bareService();
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    (svc as any).hiddenByViewport = true;
    svc.animate();
    expect(render).not.toHaveBeenCalled();
    expect((svc as any).animationFrameId).toBeNull();
  });
});
