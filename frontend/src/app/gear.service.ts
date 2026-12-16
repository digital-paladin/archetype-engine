import { Injectable, signal } from '@angular/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  collectBodyMaterials,
  loadoutNeedsBodyTint,
  PLATE_BODY_TINT,
} from './gear-body-tint';
import {
  GEAR_ASSET_BASE,
  GEAR_MANIFEST_URL,
  GEAR_SLOTS,
  GearManifest,
  GearPiece,
  GearSlot,
  gearNodeName,
  parseGearManifest,
} from './gear-manifest';
import { GearTier, isGearTierEquippable } from './gear-unlocks.config';
import {
  DEFAULT_GEAR_LOADOUT,
  GearLoadoutEntry,
  gearUserIdFromToken,
  readGearLoadoutRecord,
  writeGearLoadout,
} from './gear-loadout';

export interface GearGltfSource {
  scene: THREE.Object3D;
}

export interface GearGltfLoader {
  loadAsync(url: string): Promise<GearGltfSource>;
}

interface BodyTintOriginal {
  material: THREE.MeshStandardMaterial;
  color: THREE.Color;
}

/**
 * Loads manifest.json and attaches each equipped piece.
 * Rigid pieces are parented with bone.add(gltf.scene) and no offset. The
 * glTF root scale (100) is left alone so it keeps cancelling the armature's
 * 0.01. Skinned pieces are moved next to Beta_Surface and rebound to that
 * skeleton; the gear file's own bones are not added to the scene.
 * GLBs are fetched when a slot is equipped. They are not part of the JS bundle.
 * Unequip and destroy both release the geometry and materials of the objects
 * they drop.
 */
@Injectable({ providedIn: 'root' })
export class GearService {
  readonly equipped = signal<GearLoadoutEntry[]>(this.readStored());

  private loader: GearGltfLoader = new GLTFLoader();
  private manifest: GearManifest | null = null;
  private root: THREE.Object3D | null = null;
  private level = 1;
  private destroyed = false;
  private chain: Promise<void> = Promise.resolve();
  private readonly cache = new Map<string, THREE.Object3D>();
  private readonly attached = new Map<GearSlot, THREE.Object3D>();
  private readonly bodyTintOriginal = new Map<string, BodyTintOriginal>();

  /** Test seam. Angular constructs the service with the real GLTFLoader. */
  useLoader(loader: GearGltfLoader): void {
    this.loader = loader;
  }

  isEquipped(slot: GearSlot): boolean {
    return this.equipped().some((entry) => entry.slot === slot);
  }

  slots(): readonly GearSlot[] {
    return GEAR_SLOTS;
  }

  mount(root: THREE.Object3D, level: number): Promise<void> {
    return this.enqueue(async () => {
      if (this.destroyed) return;
      this.root = root;
      this.level = level;
      await this.ensureManifest();
      await this.apply();
    });
  }

  async setSlot(slot: GearSlot, on: boolean, level: number): Promise<boolean> {
    this.level = level;
    const tier: GearTier = 'plate';
    if (on && !isGearTierEquippable(tier, level)) return false;
    const without = this.equipped().filter((entry) => entry.slot !== slot);
    const next = on ? [...without, { slot, tier }] : without;
    this.equipped.set(next);
    this.persist(next);
    try {
      await this.enqueue(async () => {
        await this.ensureManifest();
        await this.apply();
      });
    } catch (error) {
      console.warn('[Gear] Could not update slot', slot, error);
      return false;
    }
    return this.isEquipped(slot) === on;
  }

  unequip(slot: GearSlot): void {
    const node = this.attached.get(slot);
    if (!node) return;
    this.attached.delete(slot);
    const meshes = node.userData['meshes'] as THREE.Object3D[] | undefined;
    if (meshes) {
      for (const mesh of meshes) disposeObjectResources(mesh);
    }
    disposeObjectResources(node);
  }

  destroy(): void {
    this.destroyed = true;
    this.restoreBodyTint();
    for (const slot of [...this.attached.keys()]) this.unequip(slot);
    for (const scene of this.cache.values()) disposeObjectResources(scene);
    this.cache.clear();
    this.root = null;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.chain.then(task, task);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async ensureManifest(): Promise<void> {
    if (this.manifest || this.destroyed) return;
    const response = await fetch(GEAR_MANIFEST_URL);
    if (!response.ok) throw new Error(`Gear manifest request failed: ${response.status}`);
    this.manifest = parseGearManifest(await response.json());
  }

  private async apply(): Promise<void> {
    if (!this.root || !this.manifest || this.destroyed) return;
    for (const slot of GEAR_SLOTS) {
      const want = this.equipped().find((entry) => entry.slot === slot);
      const current = this.attached.get(slot);
      if (!want) {
        if (current) this.unequip(slot);
        continue;
      }
      if (current?.userData['tier'] === want.tier) continue;
      if (current) this.unequip(slot);
      const attached = await this.attachPiece(slot, want.tier);
      if (!attached) {
        const remaining = this.equipped().filter((entry) => entry.slot !== slot);
        this.equipped.set(remaining);
        this.persist(remaining);
      }
    }
    this.syncBodyTint();
  }

  private async attachPiece(slot: GearSlot, tier: GearTier): Promise<boolean> {
    if (!this.root || !this.manifest || this.destroyed) return false;
    if (!isGearTierEquippable(tier, this.level)) return false;
    if (!this.manifest.tiersAvailable.includes(tier)) return false;
    const piece = this.manifest.pieces.find((entry) => entry.slot === slot && entry.tier === tier);
    if (!piece) return false;

    const source = await this.loadScene(piece);
    if (this.destroyed || !this.root) return false;

    const instance = cloneGearScene(source);
    instance.name = gearNodeName(tier, slot);
    instance.userData['tier'] = tier;
    instance.userData['slot'] = slot;
    instance.userData['binding'] = piece.binding;
    instance.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = true;
    });

    const node = piece.binding === 'skinned'
      ? this.attachSkinned(instance, piece)
      : this.attachRigid(instance, piece);
    if (!node) return false;
    this.attached.set(slot, node);
    return true;
  }

  /** bone.add(scene). The exported scale of 100 stays on the glTF root. */
  private attachRigid(instance: THREE.Object3D, piece: GearPiece): THREE.Object3D | null {
    const bone = this.root?.getObjectByName(piece.bone);
    if (!bone) {
      disposeObjectResources(instance);
      console.warn('[Gear] Bone not found:', piece.bone);
      return null;
    }
    bone.add(instance);
    return instance;
  }

  /**
   * Move each SkinnedMesh next to Beta_Surface and bind it to the avatar
   * skeleton. The gear armature stays out of the scene so every bone name
   * exists once. The 1.8 m auto-scale already applies: the mesh shares
   * the body's parent. An empty handle carries the slot name for unequip.
   */
  private attachSkinned(instance: THREE.Object3D, piece: GearPiece): THREE.Object3D | null {
    const body = this.findBodyMesh();
    const meshes: THREE.SkinnedMesh[] = [];
    instance.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(obj as THREE.SkinnedMesh);
    });
    if (!body?.parent || !body.skeleton || meshes.length === 0) {
      disposeObjectResources(instance);
      console.warn('[Gear] No body skeleton for skinned piece:', piece.slot);
      return null;
    }
    for (const mesh of meshes) mesh.removeFromParent();
    const parent = body.parent;
    meshes.forEach((mesh, index) => {
      mesh.name = `${instance.name}#${index + 1}`;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.userData['slot'] = piece.slot;
      parent.add(mesh);
      mesh.bind(body.skeleton, body.bindMatrix);
    });
    const handle = new THREE.Group();
    handle.name = instance.name;
    handle.userData['tier'] = instance.userData['tier'];
    handle.userData['slot'] = piece.slot;
    handle.userData['binding'] = 'skinned';
    handle.userData['meshes'] = meshes;
    parent.add(handle);
    return handle;
  }

  private findBodyMesh(): THREE.SkinnedMesh | null {
    const named = this.root?.getObjectByName('Beta_Surface');
    if (named && (named as THREE.SkinnedMesh).isSkinnedMesh) return named as THREE.SkinnedMesh;
    return null;
  }

  private syncBodyTint(): void {
    if (!this.root) return;
    const on = loadoutNeedsBodyTint(this.equipped());
    for (const material of collectBodyMaterials(this.root)) {
      let saved = this.bodyTintOriginal.get(material.uuid);
      if (!saved) {
        saved = { material, color: material.color.clone() };
        this.bodyTintOriginal.set(material.uuid, saved);
      }
      material.color.copy(on ? PLATE_BODY_TINT : saved.color);
    }
  }

  private restoreBodyTint(): void {
    for (const saved of this.bodyTintOriginal.values()) {
      saved.material.color.copy(saved.color);
    }
  }

  private async loadScene(piece: GearPiece): Promise<THREE.Object3D> {
    const key = `${piece.tier}/${piece.slot}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const gltf = await this.loader.loadAsync(GEAR_ASSET_BASE + piece.file);
    this.cache.set(key, gltf.scene);
    return gltf.scene;
  }

  private readStored(): GearLoadoutEntry[] {
    const userId = this.userId();
    let record;
    try {
      record = readGearLoadoutRecord(localStorage, userId);
    } catch {
      return DEFAULT_GEAR_LOADOUT.map((entry) => ({ ...entry }));
    }
    if (record.legacy) this.persist(record.entries);
    return record.entries;
  }

  private persist(entries: readonly GearLoadoutEntry[]): void {
    try {
      writeGearLoadout(localStorage, this.userId(), entries);
    } catch {
      // Quota or a locked-down webview. The in-memory loadout still applies.
    }
  }

  private userId(): string {
    try {
      return gearUserIdFromToken(localStorage.getItem('auth_token'));
    } catch {
      return 'guest';
    }
  }
}

export function cloneGearScene(source: THREE.Object3D): THREE.Object3D {
  const clone = source.clone(true);
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone();
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((material) => material.clone());
    } else if (mesh.material) {
      mesh.material = mesh.material.clone();
    }
  });
  return clone;
}

export function disposeObjectResources(root: THREE.Object3D): void {
  root.removeFromParent();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of list) {
      if (material) materials.add(material);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

export { DEFAULT_GEAR_LOADOUT };
