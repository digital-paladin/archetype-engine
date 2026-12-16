import * as THREE from 'three';
import { PLATE_BODY_TINT } from './gear-body-tint';
import { GEAR_SLOTS, GEAR_SLOT_GROUPS, parseGearManifest } from './gear-manifest';
import { GearService } from './gear.service';
import { GEAR_TIER_REQUIRED_LEVEL, GEAR_UNLOCKS_ENFORCED, isGearTierEquippable } from './gear-unlocks.config';
import {
  GEAR_LOADOUT_VERSION,
  gearLoadoutKey,
  gearUserIdFromToken,
  readGearLoadout,
  writeGearLoadout,
} from './gear-loadout';

const SKINNED = new Set([
  'cuirass', 'fauld_tassets', 'gauntlet_L', 'gauntlet_R',
  'poleyn_L', 'poleyn_R', 'sabaton_L', 'sabaton_R', 'cape',
]);

const RIGID_BONE: Record<string, string> = {
  helm: 'mixamorigHead',
  pauldron_L: 'mixamorigLeftArm',
  pauldron_R: 'mixamorigRightArm',
  rerebrace_L: 'mixamorigLeftArm',
  rerebrace_R: 'mixamorigRightArm',
  couter_L: 'mixamorigLeftForeArm',
  couter_R: 'mixamorigRightForeArm',
  vambrace_L: 'mixamorigLeftForeArm',
  vambrace_R: 'mixamorigRightForeArm',
  cuisse_L: 'mixamorigLeftUpLeg',
  cuisse_R: 'mixamorigRightUpLeg',
  greave_L: 'mixamorigLeftLeg',
  greave_R: 'mixamorigRightLeg',
  sword: 'mixamorigRightHand',
  shield: 'mixamorigLeftForeArm',
};

const MANIFEST = {
  schema_version: '1.1',
  tiers_available: ['plate'],
  pieces: GEAR_SLOTS.map((slot) => {
    const skinned = SKINNED.has(slot);
    return {
      slot,
      tier: 'plate',
      category: slot === 'sword' || slot === 'shield' ? 'weapon' : 'armor',
      binding: skinned ? 'skinned' : 'rigid',
      file: `plate/${slot}.glb`,
      ...(skinned
        ? { bones: ['mixamorigHips', 'mixamorigSpine'] }
        : { bone: { three: RIGID_BONE[slot], blender: 'mixamorig:Bone' } }),
    };
  }),
};

const LEGACY_MANIFEST = {
  schema_version: '1.0',
  tiers_available: ['plate'],
  pieces: [
    { slot: 'helm', tier: 'plate', file: 'plate/helm.glb', bone: { three: 'mixamorigHead', blender: 'mixamorig:Head' } },
    { slot: 'pauldron_L', tier: 'plate', file: 'plate/pauldron_L.glb', bone: { three: 'mixamorigLeftArm', blender: 'mixamorig:LeftArm' } },
    { slot: 'pauldron_R', tier: 'plate', file: 'plate/pauldron_R.glb', bone: { three: 'mixamorigRightArm', blender: 'mixamorig:RightArm' } },
  ],
};

function jwt(sub: string): string {
  const payload = btoa(JSON.stringify({ sub })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `eyJhbGciOiJub25lIn0.${payload}.sig`;
}

function rigidScene(): { scene: THREE.Group; geometry: THREE.BufferGeometry; material: THREE.Material } {
  const geometry = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const material = new THREE.MeshStandardMaterial({ color: 0xaaaaaa });
  const scene = new THREE.Group();
  scene.scale.set(100, 100, 100);
  scene.add(new THREE.Mesh(geometry, material));
  return { scene, geometry, material };
}

function skinnedScene(): { scene: THREE.Group; geometry: THREE.BufferGeometry; material: THREE.Material } {
  const geometry = new THREE.BoxGeometry(0.2, 0.4, 0.2);
  const material = new THREE.MeshStandardMaterial({ color: 0xcccccc });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  const bone = new THREE.Bone();
  bone.name = 'mixamorigHips';
  mesh.bind(new THREE.Skeleton([bone]));
  const scene = new THREE.Group();
  scene.add(bone);
  scene.add(mesh);
  return { scene, geometry, material };
}

function character(): { root: THREE.Group; body: THREE.SkinnedMesh; joints: THREE.SkinnedMesh } {
  const root = new THREE.Group();
  const armature = new THREE.Group();
  armature.name = 'Armature';
  const hips = new THREE.Bone();
  hips.name = 'mixamorigHips';
  const skeleton = new THREE.Skeleton([hips]);
  const body = new THREE.SkinnedMesh(
    new THREE.BoxGeometry(0.4, 1.2, 0.2),
    new THREE.MeshStandardMaterial({ color: 0xff6688 }),
  );
  body.name = 'Beta_Surface';
  body.add(hips);
  body.bind(skeleton);
  const joints = new THREE.SkinnedMesh(
    new THREE.BoxGeometry(0.05, 0.05, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x662222 }),
  );
  joints.name = 'Beta_Joints';
  joints.bind(skeleton);
  armature.add(body);
  armature.add(joints);
  for (const name of new Set(Object.values(RIGID_BONE))) {
    const bone = new THREE.Bone();
    bone.name = name;
    armature.add(bone);
  }
  root.add(armature);
  return { root, body, joints };
}

function countNamed(root: THREE.Object3D, name: string): number {
  let count = 0;
  root.traverse((obj) => {
    if (obj.name === name) count += 1;
  });
  return count;
}

describe('gear manifest and unlocks', () => {
  it('reads a 1.0 manifest as rigid pieces on their three.js bone', () => {
    const manifest = parseGearManifest(LEGACY_MANIFEST);
    expect(manifest.schemaVersion).toBe('1.0');
    expect(manifest.tiersAvailable).toEqual(['plate']);
    expect(manifest.pieces.map((piece) => [piece.slot, piece.bone, piece.binding, piece.file])).toEqual([
      ['helm', 'mixamorigHead', 'rigid', 'plate/helm.glb'],
      ['pauldron_L', 'mixamorigLeftArm', 'rigid', 'plate/pauldron_L.glb'],
      ['pauldron_R', 'mixamorigRightArm', 'rigid', 'plate/pauldron_R.glb'],
    ]);
  });

  it('reads schema 1.1 skinned pieces that have bones and no bone.three', () => {
    const manifest = parseGearManifest(MANIFEST);
    expect(manifest.schemaVersion).toBe('1.1');
    expect(manifest.pieces).toHaveLength(GEAR_SLOTS.length);
    const cuirass = manifest.pieces.find((piece) => piece.slot === 'cuirass')!;
    expect(cuirass.binding).toBe('skinned');
    expect(cuirass.category).toBe('armor');
    expect(cuirass.bones).toEqual(['mixamorigHips', 'mixamorigSpine']);
    const sword = manifest.pieces.find((piece) => piece.slot === 'sword')!;
    expect(sword.binding).toBe('rigid');
    expect(sword.category).toBe('weapon');
    expect(sword.bone).toBe('mixamorigRightHand');
    expect(GEAR_SLOT_GROUPS.map((group) => group.id)).toEqual(['armor', 'weapon']);
    expect(GEAR_SLOT_GROUPS[0].slots).not.toContain('sword');
    expect(GEAR_SLOT_GROUPS[1].slots).toEqual(['sword', 'shield']);
  });

  it('rejects an avatar-space file and an unknown schema', () => {
    expect(() => parseGearManifest({
      ...LEGACY_MANIFEST,
      pieces: [{ ...LEGACY_MANIFEST.pieces[0], file: 'plate/avatar_space/helm.glb' }],
    })).toThrow(/avatar_space/);
    expect(() => parseGearManifest({ ...LEGACY_MANIFEST, schema_version: '9' })).toThrow(/schema/);
  });

  it('leaves every tier equippable while Paul has not set the levels', () => {
    expect(GEAR_UNLOCKS_ENFORCED).toBe(false);
    expect(GEAR_TIER_REQUIRED_LEVEL).toEqual({ leather: null, chain: null, plate: null });
    for (const tier of ['leather', 'chain', 'plate'] as const) {
      expect(isGearTierEquippable(tier, 1)).toBe(true);
      expect(isGearTierEquippable(tier, 99)).toBe(true);
    }
  });
});

describe('gear loadout storage', () => {
  it('keys the loadout by the token subject, not the token', () => {
    const token = jwt('user-a');
    expect(gearUserIdFromToken(token)).toBe('user-a');
    expect(gearLoadoutKey('user-a')).not.toContain(token);
    expect(gearUserIdFromToken(null)).toBe('guest');
    expect(gearUserIdFromToken('e2e-layout-token')).toMatch(/^key-/);
  });

  it('falls back to the full plate set when storage is empty', () => {
    const storage = localStorage;
    storage.clear();
    expect(readGearLoadout(storage, 'user-a').map((entry) => entry.slot)).toEqual([...GEAR_SLOTS]);
  });

  it('keeps a #61 loadout and fills the slots that version could not store', () => {
    const storage = localStorage;
    storage.clear();
    storage.setItem(gearLoadoutKey('user-a'), JSON.stringify([
      { slot: 'helm', tier: 'plate' },
      { slot: 'pauldron_L', tier: 'plate' },
    ]));
    const entries = readGearLoadout(storage, 'user-a');
    expect(entries.some((entry) => entry.slot === 'pauldron_R')).toBe(false);
    expect(entries.find((entry) => entry.slot === 'helm')).toEqual({ slot: 'helm', tier: 'plate' });
    expect(entries.find((entry) => entry.slot === 'cuirass')).toEqual({ slot: 'cuirass', tier: 'plate' });
    expect(entries.find((entry) => entry.slot === 'sword')).toEqual({ slot: 'sword', tier: 'plate' });
    expect(entries.find((entry) => entry.slot === 'shield')).toEqual({ slot: 'shield', tier: 'plate' });
    expect(entries).toHaveLength(GEAR_SLOTS.length - 1);
  });

  it('does not resurrect a slot the current format saved as off', () => {
    const storage = localStorage;
    storage.clear();
    writeGearLoadout(storage, 'user-a', [{ slot: 'helm', tier: 'plate' }]);
    const raw = JSON.parse(storage.getItem(gearLoadoutKey('user-a'))!);
    expect(raw.v).toBe(GEAR_LOADOUT_VERSION);
    expect(readGearLoadout(storage, 'user-a').map((entry) => entry.slot)).toEqual(['helm']);
  });
});

describe('GearService', () => {
  beforeEach(() => localStorage.clear());

  function setup() {
    const built = new Map<string, ReturnType<typeof rigidScene> | ReturnType<typeof skinnedScene>>();
    const loader = {
      loadAsync: vi.fn(async (url: string) => {
        const slot = url.split('/').pop()!.replace('.glb', '');
        const piece = SKINNED.has(slot) ? skinnedScene() : rigidScene();
        built.set(url, piece);
        return { scene: piece.scene };
      }),
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => MANIFEST,
    })));
    const service = new GearService();
    service.useLoader(loader);
    const avatar = character();
    return { service, loader, built, ...avatar };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('attaches rigid pieces to their bones, rebinds skinned pieces, and keeps the root scale of 100', async () => {
    const { service, loader, root, body } = setup();
    await service.mount(root, 4);

    expect(loader.loadAsync).toHaveBeenCalledTimes(GEAR_SLOTS.length);
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/helm.glb');
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/sword.glb');
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/cuirass.glb');

    const helm = root.getObjectByName('mixamorigHead')!.getObjectByName('gear:plate:helm')!;
    const sword = root.getObjectByName('mixamorigRightHand')!.getObjectByName('gear:plate:sword')!;
    const shield = root.getObjectByName('mixamorigLeftForeArm')!.getObjectByName('gear:plate:shield')!;
    expect(helm.scale.toArray()).toEqual([100, 100, 100]);
    expect(helm.position.length()).toBe(0);
    expect(sword.quaternion.w).toBe(1);
    expect(shield.scale.x).toBe(100);

    const cuirass = body.parent!.children.find((child) => child.name === 'gear:plate:cuirass#1') as THREE.SkinnedMesh;
    expect(cuirass.isSkinnedMesh).toBe(true);
    expect(cuirass.skeleton).toBe(body.skeleton);
    expect(cuirass.frustumCulled).toBe(false);
    expect(countNamed(root, 'mixamorigHips')).toBe(1);
    expect(service.isEquipped('cuirass')).toBe(true);
    expect(service.isEquipped('sword')).toBe(true);
    service.destroy();
  });

  it('tints the body while torso plate is on and restores the pink when it comes off', async () => {
    writeGearLoadout(localStorage, 'guest', [{ slot: 'helm', tier: 'plate' }]);
    const { service, root, body, joints } = setup();
    const skin = (body.material as THREE.MeshStandardMaterial).color.clone();
    const joint = (joints.material as THREE.MeshStandardMaterial).color.clone();

    await service.mount(root, 4);
    expect((body.material as THREE.MeshStandardMaterial).color.equals(skin)).toBe(true);

    await service.setSlot('cuirass', true, 4);
    expect((body.material as THREE.MeshStandardMaterial).color.equals(PLATE_BODY_TINT)).toBe(true);
    expect((joints.material as THREE.MeshStandardMaterial).color.equals(PLATE_BODY_TINT)).toBe(true);

    await service.setSlot('cuirass', false, 4);
    expect((body.material as THREE.MeshStandardMaterial).color.equals(skin)).toBe(true);
    expect((joints.material as THREE.MeshStandardMaterial).color.equals(joint)).toBe(true);
    expect(service.isEquipped('helm')).toBe(true);
    service.destroy();
  });

  it('unequip disposes the attached geometry and materials, and a later equip reuses the cache', async () => {
    const { service, loader, root, built } = setup();
    await service.mount(root, 4);
    const cached = built.get('assets/gear/plate/helm.glb')!;
    const helm = root.getObjectByName('gear:plate:helm')!;
    let attachedGeometry: THREE.BufferGeometry | null = null;
    let attachedMaterial: THREE.Material | null = null;
    helm.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      attachedGeometry = mesh.geometry;
      attachedMaterial = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    });
    const geometryDispose = vi.spyOn(attachedGeometry!, 'dispose');
    const materialDispose = vi.spyOn(attachedMaterial!, 'dispose');
    const cachedGeometryDispose = vi.spyOn(cached.geometry, 'dispose');

    await service.setSlot('helm', false, 4);

    expect(root.getObjectByName('gear:plate:helm')).toBeUndefined();
    expect(geometryDispose).toHaveBeenCalled();
    expect(materialDispose).toHaveBeenCalled();
    expect(cachedGeometryDispose).not.toHaveBeenCalled();
    expect(service.isEquipped('helm')).toBe(false);

    await service.setSlot('helm', true, 4);
    expect(loader.loadAsync).toHaveBeenCalledTimes(GEAR_SLOTS.length);
    expect(root.getObjectByName('mixamorigHead')!.getObjectByName('gear:plate:helm')).toBeTruthy();
    service.destroy();
    expect(cachedGeometryDispose).toHaveBeenCalled();
  });

  it('stores the loadout per user and rewrites a legacy array as version 2', async () => {
    localStorage.setItem('auth_token', jwt('user-a'));
    localStorage.setItem(gearLoadoutKey('user-a'), JSON.stringify([
      { slot: 'helm', tier: 'plate' },
      { slot: 'pauldron_L', tier: 'plate' },
      { slot: 'pauldron_R', tier: 'plate' },
    ]));
    const { service, root } = setup();
    expect(service.isEquipped('sword')).toBe(true);
    expect(JSON.parse(localStorage.getItem(gearLoadoutKey('user-a'))!).v).toBe(GEAR_LOADOUT_VERSION);
    await service.mount(root, 8);
    await service.setSlot('pauldron_R', false, 8);
    service.destroy();

    localStorage.setItem('auth_token', jwt('user-b'));
    const other = setup();
    expect(other.service.isEquipped('pauldron_R')).toBe(true);
    other.service.destroy();

    localStorage.setItem('auth_token', jwt('user-a'));
    const again = setup();
    expect(again.service.isEquipped('pauldron_R')).toBe(false);
    expect(again.service.isEquipped('helm')).toBe(true);
    expect(again.service.isEquipped('sword')).toBe(true);
    again.service.destroy();
  });
});
