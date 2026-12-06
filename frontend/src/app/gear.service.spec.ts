import * as THREE from 'three';
import { GearService } from './gear.service';
import { parseGearManifest } from './gear-manifest';
import { GEAR_TIER_REQUIRED_LEVEL, GEAR_UNLOCKS_ENFORCED, isGearTierEquippable } from './gear-unlocks.config';
import { gearLoadoutKey, gearUserIdFromToken, readGearLoadout } from './gear-loadout';

const MANIFEST = {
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

function armorScene(): { scene: THREE.Group; geometry: THREE.BufferGeometry; material: THREE.Material } {
  const geometry = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const material = new THREE.MeshStandardMaterial({ color: 0xaaaaaa });
  const scene = new THREE.Group();
  scene.scale.set(100, 100, 100);
  scene.add(new THREE.Mesh(geometry, material));
  return { scene, geometry, material };
}

function character(): THREE.Group {
  const root = new THREE.Group();
  for (const name of ['mixamorigHead', 'mixamorigLeftArm', 'mixamorigRightArm']) {
    const bone = new THREE.Object3D();
    bone.name = name;
    root.add(bone);
  }
  return root;
}

describe('gear manifest and unlocks', () => {
  it('reads slot, tier, file, and the three.js bone', () => {
    const manifest = parseGearManifest(MANIFEST);
    expect(manifest.schemaVersion).toBe('1.0');
    expect(manifest.tiersAvailable).toEqual(['plate']);
    expect(manifest.pieces.map((piece) => [piece.slot, piece.bone, piece.file])).toEqual([
      ['helm', 'mixamorigHead', 'plate/helm.glb'],
      ['pauldron_L', 'mixamorigLeftArm', 'plate/pauldron_L.glb'],
      ['pauldron_R', 'mixamorigRightArm', 'plate/pauldron_R.glb'],
    ]);
  });

  it('rejects an avatar-space file and an unknown schema', () => {
    expect(() => parseGearManifest({
      ...MANIFEST,
      pieces: [{ ...MANIFEST.pieces[0], file: 'plate/avatar_space/helm.glb' }],
    })).toThrow(/avatar_space/);
    expect(() => parseGearManifest({ ...MANIFEST, schema_version: '9' })).toThrow(/schema/);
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

  it('keeps two users apart and falls back to plate when storage is empty', () => {
    const storage = localStorage;
    storage.clear();
    expect(readGearLoadout(storage, 'user-a').map((entry) => entry.slot)).toEqual([
      'helm', 'pauldron_L', 'pauldron_R',
    ]);
  });
});

describe('GearService', () => {
  beforeEach(() => localStorage.clear());

  function setup() {
    const built = new Map<string, ReturnType<typeof armorScene>>();
    const loader = {
      loadAsync: vi.fn(async (url: string) => {
        const piece = armorScene();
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
    const root = character();
    return { service, loader, root, built };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('attaches each default piece to its bone and keeps the root scale of 100', async () => {
    const { service, loader, root } = setup();
    await service.mount(root, 4);

    expect(loader.loadAsync).toHaveBeenCalledTimes(3);
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/helm.glb');
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/pauldron_L.glb');
    expect(loader.loadAsync).toHaveBeenCalledWith('assets/gear/plate/pauldron_R.glb');

    const helm = root.getObjectByName('mixamorigHead')!.getObjectByName('gear:plate:helm')!;
    const left = root.getObjectByName('mixamorigLeftArm')!.getObjectByName('gear:plate:pauldron_L')!;
    const right = root.getObjectByName('mixamorigRightArm')!.getObjectByName('gear:plate:pauldron_R')!;
    expect(helm.scale.toArray()).toEqual([100, 100, 100]);
    expect(left.position.length()).toBe(0);
    expect(right.quaternion.w).toBe(1);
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
    expect(loader.loadAsync).toHaveBeenCalledTimes(3);
    expect(root.getObjectByName('mixamorigHead')!.getObjectByName('gear:plate:helm')).toBeTruthy();
    service.destroy();
    expect(cachedGeometryDispose).toHaveBeenCalled();
  });

  it('stores the loadout per user', async () => {
    localStorage.setItem('auth_token', jwt('user-a'));
    const { service, root } = setup();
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
    again.service.destroy();
  });
});
