import { Injectable, signal } from '@angular/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
  readGearLoadout,
  writeGearLoadout,
} from './gear-loadout';

export interface GearGltfSource {
  scene: THREE.Object3D;
}

export interface GearGltfLoader {
  loadAsync(url: string): Promise<GearGltfSource>;
}

/**
 * Loads manifest.json, caches each equipped GLTF, and parents the piece to
 * its bone with no extra offset. The glTF root scale (100) is left alone so
 * it keeps cancelling the armature's 0.01. Unequip and destroy both release
 * the geometry and materials of the objects they drop.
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
    disposeObjectResources(node);
  }

  destroy(): void {
    this.destroyed = true;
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
    instance.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) (obj as THREE.Mesh).castShadow = true;
    });

    const bone = this.root.getObjectByName(piece.bone);
    if (!bone) {
      disposeObjectResources(instance);
      console.warn('[Gear] Bone not found:', piece.bone);
      return false;
    }
    bone.add(instance);
    this.attached.set(slot, instance);
    return true;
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
    return readGearLoadout(localStorage, this.userId());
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
