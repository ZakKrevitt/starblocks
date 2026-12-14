import * as THREE from 'three';
import type { Primitive } from './rig';

// Shared by the rig stage and the model stage: how one rig primitive (src/lib/rig.ts) becomes a
// unit mesh placed, turned and scaled in the scene.

const up = new THREE.Vector3(0, 1, 0);
const dir = new THREE.Vector3();

export type UnitGeometries = { cyl: THREE.BufferGeometry; box: THREE.BufferGeometry; ball: THREE.BufferGeometry; wheel: THREE.BufferGeometry };

export const unitGeometries = (): UnitGeometries => ({
  cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
  box: new THREE.BoxGeometry(1, 1, 1),
  ball: new THREE.SphereGeometry(1, 18, 12),
  wheel: new THREE.CylinderGeometry(1, 1, 1, 22),
});

export const geometryFor = (g: UnitGeometries, p: Primitive) => (p.kind === 'limb' ? g.cyl : p.kind === 'box' ? g.box : p.kind === 'sphere' ? g.ball : g.wheel);

export function placePrimitive(m: THREE.Object3D, p: Primitive) {
  m.rotation.set(0, 0, 0);
  m.quaternion.identity();
  if (p.kind === 'limb') {
    const a = new THREE.Vector3(...p.a);
    const b = new THREE.Vector3(...p.b);
    dir.subVectors(b, a);
    const len = Math.max(dir.length(), 1e-5);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.scale.set(p.r * (p.widthScale ?? 1), len, p.r);
    m.quaternion.setFromUnitVectors(up, dir.normalize());
  } else if (p.kind === 'box') {
    m.position.set(...p.c);
    m.scale.set(...p.size);
    m.rotation.set(p.pitch, p.yaw, 0, 'YXZ');
  } else if (p.kind === 'sphere') {
    m.position.set(...p.c);
    m.scale.set(p.r * (p.widthScale ?? 1), p.r, p.r);
  } else {
    m.position.set(...p.c);
    m.scale.set(p.r, p.w, p.r);
    if (p.axis === 'x') m.rotation.set(p.spin, 0, Math.PI / 2, 'XYZ');
    else m.rotation.set(0, p.spin, 0);
  }
}

/** The 1.75 m figure the stages stand beside every machine, for scale. */
export function scaleFigure(material: THREE.Material) {
  const figure = new THREE.Group();
  const torsoGeo = new THREE.CapsuleGeometry(0.19, 0.95, 6, 16);
  const headGeo = new THREE.SphereGeometry(0.12, 18, 12);
  const torso = new THREE.Mesh(torsoGeo, material);
  torso.position.y = 0.19 + 0.475 + 0.02;
  const head = new THREE.Mesh(headGeo, material);
  head.position.y = 1.63;
  figure.add(torso, head);
  figure.traverse((o) => (o.castShadow = true));
  return { figure, dispose: () => (torsoGeo.dispose(), headGeo.dispose()) };
}
