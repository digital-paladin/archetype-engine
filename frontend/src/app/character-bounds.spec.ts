import * as THREE from 'three';
import { detachStrayBoundsNodes, normalizeCharacterHeight } from './character-bounds';

describe('normalizeCharacterHeight', () => {
  function body(height: number): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, height, 0.3), new THREE.MeshBasicMaterial());
    mesh.geometry.computeBoundingBox();
    mesh.position.y = height / 2;
    return mesh;
  }

  it('hides an unparented Icosphere and keeps the body at 1.8', () => {
    const root = new THREE.Group();
    const figure = body(1.8);
    const icosphere = new THREE.Mesh(new THREE.SphereGeometry(1, 3, 2), new THREE.MeshBasicMaterial());
    icosphere.name = 'Icosphere';
    icosphere.position.set(0, 5, 0);
    root.add(figure, icosphere);

    const inflated = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y;
    expect(inflated).toBeGreaterThan(4);

    const scale = normalizeCharacterHeight(root);
    expect(scale).toBeCloseTo(1, 5);
    expect(icosphere.visible).toBe(false);
    expect(icosphere.parent).toBeNull();
    expect(detachStrayBoundsNodes(root)).toEqual([]);
    const sized = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y;
    expect(sized).toBeCloseTo(1.8, 5);
  });

  it('does not change a figure that has no stray node', () => {
    const root = new THREE.Group();
    root.add(body(3.6));
    expect(normalizeCharacterHeight(root)).toBeCloseTo(0.5, 5);
    expect(root.children).toHaveLength(1);
  });
});
