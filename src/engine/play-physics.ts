import * as THREE from 'three';
import { MeshBVH, StaticGeometryGenerator } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CodeWorld } from './code-world';
import { spawnHeight } from './play';

// Play mode's movement: a kinematic capsule (no physics engine) against a triangle BVH built with
// three-mesh-bvh (MIT). Compared with Rapier's character controller (a WASM physics engine, about
// 1.5 MB, with its own world to keep in sync), a BVH shapecast does the one job needed, colliding a
// capsule with static triangles, works the same for plan boxes, uploaded GLB worlds and Marble or
// Atlas collider meshes, and runs in Node for tests. Gravity, jumping, steps and slopes are here.

export type Collider = { bvh: MeshBVH; geometry: THREE.BufferGeometry; bounds: THREE.Box3 };

/** Triangles (positions only, non-indexed) merged into one BVH. */
export function colliderFrom(geometries: THREE.BufferGeometry[]): Collider {
  const flat = geometries.map((g) => {
    const plain = new THREE.BufferGeometry();
    const src = g.index ? g.toNonIndexed() : g;
    plain.setAttribute('position', src.getAttribute('position').clone());
    return plain;
  });
  const geometry = flat.length === 1 ? flat[0] : mergeGeometries(flat, false)!;
  const bvh = new MeshBVH(geometry);
  geometry.boundsTree = bvh;
  geometry.computeBoundingBox();
  return { bvh, geometry, bounds: geometry.boundingBox!.clone() };
}

const box = (c: [number, number, number], size: [number, number, number], yaw = 0) => {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...c), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(...size)));
  return g;
};

/**
 * The code world as something to walk into: the floor (as large as the drawn one, 3 times the room
 * outdoors), every wall piece and every planned object as a solid box, and the ceiling indoors.
 */
export function codeWorldCollider(world: Pick<CodeWorld, 'room' | 'walls' | 'objects' | 'outdoor'>): Collider {
  const { width: W, depth: D, height: H } = world.room;
  const span = world.outdoor ? 3 : 1;
  const parts = [box([W / 2, -0.25, -D / 2], [W * span, 0.5, D * span])];
  for (const b of [...world.walls, ...world.objects]) {
    if (!b.parts) parts.push(box(b.c, b.size, b.yaw));
    else for (const [x,y,z,w,h,d] of b.parts) {
      parts.push(box([x,y,z], [w,h,d]).rotateY(b.yaw).translate(...b.c));
    }
  }
  if (!world.outdoor) parts.push(box([W / 2, H + 0.1, -D / 2], [W, 0.2, D]));
  return colliderFrom(parts);
}

/** Every mesh under an object (a loaded GLB world or collider), in world space, as one collider. */
export function objectCollider(root: THREE.Object3D): Collider | null {
  root.updateMatrixWorld(true);
  let meshes = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes++;
  });
  if (!meshes) return null;
  const generator = new StaticGeometryGenerator(root);
  generator.attributes = ['position'];
  return colliderFrom([generator.generate()]);
}

/** A large flat floor at a height, for worlds with nothing to stand on (splats without a collider). */
export function groundCollider(y: number, size = 400): Collider {
  return colliderFrom([box([0, y - 0.25, 0], [size, 0.5, size])]);
}

// ---- The character -----------------------------------------------------------------------------

export type Body = {
  /** Feet position (the bottom of the capsule). */
  position: THREE.Vector3;
  /** Horizontal velocity from input, metres a second. */
  vx: number;
  vz: number;
  vy: number;
  grounded: boolean;
  /** Seconds since last on the ground, for a little grace when jumping off an edge. */
  airTime: number;
};
export type Capsule = { radius: number; height: number };
export const GRAVITY = 18;

export const newBody = (x: number, y: number, z: number): Body => ({ position: new THREE.Vector3(x, y, z), vx: 0, vz: 0, vy: 0, grounded: false, airTime: 0 });

/** A capsule that fits a character `height` tall and `reach` across from its centre. */
export function capsuleFor(height: number, reach: number): Capsule {
  const h = Math.max(0.1, height);
  // Long machines get a rounder capsule (up to three quarters of their height), so their nose
  // and tail stay out of walls; the capsule may then reach a little above a low machine.
  return { radius: Math.min(Math.max(0.08, reach * 0.6), 1.5, h * 0.75), height: h };
}

/** Jump speed for a jump about a third of the character's height (at least 0.35 m). */
export const jumpSpeed = (c: Capsule) => Math.sqrt(2 * GRAVITY * Math.max(0.35, c.height * 0.35));

const seg = new THREE.Line3();
const aabb = new THREE.Box3();
const triPoint = new THREE.Vector3();
const capPoint = new THREE.Vector3();
const dir = new THREE.Vector3();
const nrm = new THREE.Vector3();
/** Floors steeper than this are walls: about 50 degrees. */
const MAX_SLOPE_COS = Math.cos((50 * Math.PI) / 180);

/**
 * Pushes the capsule at `feet` out of every triangle it overlaps. Returns how far it moved and
 * whether something below held it up (a floor no steeper than 50 degrees).
 */
function resolve(collider: Collider, c: Capsule, feet: THREE.Vector3) {
  const r = c.radius;
  seg.start.set(feet.x, feet.y + r, feet.z);
  seg.end.set(feet.x, feet.y + Math.max(r, c.height - r), feet.z);
  let floor = false;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    aabb.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end).expandByScalar(r);
    collider.bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(aabb),
      intersectsTriangle: (tri) => {
        const d = tri.closestPointToSegment(seg, triPoint, capPoint);
        if (d >= r) return false;
        dir.subVectors(capPoint, triPoint);
        if (dir.lengthSq() < 1e-12) tri.getNormal(dir);
        dir.normalize();
        // The face's own slope decides: a floor (even touched on its edge, as when stepping up a
        // kerb) may push the capsule up; a steep face only pushes it straight out, never up it.
        tri.getNormal(nrm);
        if (nrm.dot(dir) < 0) nrm.negate();
        if (nrm.y >= MAX_SLOPE_COS) floor = true;
        else if (dir.y > 0) {
          dir.y = 0;
          if (dir.lengthSq() < 1e-12) return false;
          dir.normalize();
        }
        const depth = r - d;
        seg.start.addScaledVector(dir, depth);
        seg.end.addScaledVector(dir, depth);
        moved = true;
        return false;
      },
    });
    if (!moved) break;
  }
  const out = new THREE.Vector3(seg.start.x, seg.start.y - r, seg.start.z);
  return { out, floor };
}

/** True when the capsule at `feet` overlaps any triangle by more than a millimetre. */
function overlaps(collider: Collider, c: Capsule, feet: THREE.Vector3) {
  const r = c.radius - 0.001;
  seg.start.set(feet.x, feet.y + c.radius, feet.z);
  seg.end.set(feet.x, feet.y + Math.max(c.radius, c.height - c.radius), feet.z);
  aabb.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end).expandByScalar(r);
  return collider.bvh.shapecast({
    intersectsBounds: (b) => b.intersectsBox(aabb),
    intersectsTriangle: (tri) => tri.closestPointToSegment(seg, triPoint, capPoint) < r,
  });
}

/**
 * Lowers the capsule straight down by up to `depth` onto whatever is below (found by bisection, so
 * it rests on an edge or a step top instead of being pushed sideways off it). No floor within
 * reach, or already touching something, leaves it where it is.
 */
function settle(collider: Collider, c: Capsule, from: THREE.Vector3, depth: number) {
  const at = from.clone();
  if (overlaps(collider, c, at) || !overlaps(collider, c, at.setY(from.y - depth))) return { out: from.clone(), floor: false };
  let lo = from.y - depth;
  let hi = from.y;
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    if (overlaps(collider, c, at.setY(mid))) lo = mid;
    else hi = mid;
  }
  return { out: at.setY(hi), floor: true };
}

/**
 * One step of the character: horizontal velocity eases toward the wanted one, gravity pulls, a jump
 * leaves the ground, the capsule moves in short substeps (so thin walls cannot be skipped) and is
 * pushed out of anything it hits. A blocked move on the ground tries again lifted by `stepHeight`,
 * so stairs and kerbs are climbed. Falling far below the world puts it back at `respawn`.
 */
export function stepBody(
  body: Body,
  c: Capsule,
  collider: Collider,
  input: { vx: number; vz: number; jump: boolean; jumpHeight?: number },
  dt: number,
  respawn: THREE.Vector3,
) {
  const accel = body.grounded ? 14 : 4;
  const k = Math.min(1, accel * dt);
  body.vx += (input.vx - body.vx) * k;
  body.vz += (input.vz - body.vz) * k;
  if (input.jump && (body.grounded || body.airTime < 0.12)) {
    body.vy = jumpSpeed(c) * Math.sqrt(input.jumpHeight ?? 1);
    body.grounded = false;
    body.airTime = 1;
  }
  body.vy -= GRAVITY * dt;
  const stepHeight = Math.min(0.45, Math.max(0.12, c.height * 0.3), c.radius * 1.2);
  const travel = Math.hypot(body.vx, body.vz, body.vy) * dt;
  const n = Math.max(1, Math.ceil(travel / (c.radius * 0.5)));
  const h = dt / n;
  let grounded = false;
  for (let i = 0; i < n; i++) {
    const start = body.position.clone();
    const want = new THREE.Vector3(body.vx * h, body.vy * h, body.vz * h);
    let { out, floor } = resolve(collider, c, start.clone().add(want));
    // Blocked on the ground: is there a step? Find the lowest height, up to the step height, at
    // which the capsule fits at the place it wanted to reach, and stand there.
    const flat = Math.hypot(want.x, want.z);
    const made = Math.hypot(out.x - start.x, out.z - start.z);
    if ((body.grounded || grounded) && flat > 1e-5 && made < flat * 0.5) {
      // Look a little further than this substep, so the step's top is under the capsule.
      const reach = Math.max(flat, c.radius * 0.5) / flat;
      const at = new THREE.Vector3(start.x + want.x * reach, start.y, start.z + want.z * reach);
      const fits = (y: number) => !overlaps(collider, c, at.setY(y));
      if (fits(start.y + stepHeight) && fits(start.y + stepHeight + c.radius * 0.5)) {
        let lo = start.y;
        let hi = start.y + stepHeight;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
        // Only onto a flat top: a steep ramp is not climbed a step at a time.
        if (hi > start.y + 0.01 && resolve(collider, c, at.setY(hi - 0.004)).floor) {
          // Keep this substep's own distance, at the step's height.
          const landed = resolve(collider, c, new THREE.Vector3(start.x + want.x, hi + 0.002, start.z + want.z));
          if (landed.out.y > start.y + 0.01) {
            out = landed.out;
            floor = true;
          }
        }
      }
    }
    // Pushed back against the motion: lose the velocity going into the surface.
    const push = out.clone().sub(start).sub(want);
    if (push.lengthSq() > 1e-12) {
      const nrm = push.clone().normalize();
      if (floor && body.vy < 0) body.vy = 0;
      else {
        const into = body.vx * nrm.x + body.vy * nrm.y + body.vz * nrm.z;
        if (into < 0) {
          body.vx -= into * nrm.x;
          body.vy -= into * nrm.y;
          body.vz -= into * nrm.z;
        }
      }
    }
    body.position.copy(out);
    grounded = grounded || floor;
  }
  // Stay on the ground walking down slopes and steps: settle down a little if there is floor there.
  if (!grounded && body.grounded && body.vy <= 0) {
    const probe = settle(collider, c, body.position, stepHeight);
    if (probe.floor && probe.out.y < body.position.y) {
      body.position.copy(probe.out);
      grounded = true;
      body.vy = 0;
    }
  }
  body.grounded = grounded;
  body.airTime = grounded ? 0 : body.airTime + dt;
  if (body.position.y < collider.bounds.min.y - 30) {
    body.position.copy(respawn);
    body.vx = body.vz = body.vy = 0;
  }
  return body;
}

// ---- Rays ------------------------------------------------------------------------------------------

const ray = new THREE.Ray();

/** Distance along a ray to the first triangle, or null. */
export function rayHit(collider: Collider, from: THREE.Vector3, direction: THREE.Vector3, far: number): number | null {
  ray.origin.copy(from);
  ray.direction.copy(direction).normalize();
  const hit = collider.bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
  return hit && hit.distance <= far ? hit.distance : null;
}

/** Where to drop a character of `height` at x, z: the highest floor under it with room above. */
export function dropPoint(collider: Collider, x: number, z: number, height: number): THREE.Vector3 | null {
  const top = collider.bounds.max.y + 1;
  ray.origin.set(x, top, z);
  ray.direction.set(0, -1, 0);
  const hits = collider.bvh.raycast(ray, THREE.DoubleSide);
  // Floors face up; every surface counts as something above a floor.
  const floors = hits.filter((h) => h.face && Math.abs(h.face.normal.y) > 0.3 && h.face.normal.y * -1 < 0).map((h) => top - h.distance);
  const y = spawnHeight(floors, hits.map((h) => top - h.distance), height);
  return y === null ? null : new THREE.Vector3(x, y + 0.02, z);
}

/**
 * Where to start among candidate spots (x, z), in order of preference: the first where the
 * character fits on a floor with room behind it for the camera and ahead of it to walk, facing
 * `heading`; failing that, the roomiest.
 */
export function pickStart(collider: Collider, c: Capsule, spots: [number, number][], heading: number): THREE.Vector3 | null {
  let best: THREE.Vector3 | null = null;
  let score = -Infinity;
  const ahead = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
  const behind = new THREE.Vector3(-ahead.x, Math.tan(0.32), -ahead.z).normalize();
  const left = new THREE.Vector3(ahead.z, 0, -ahead.x);
  const needBehind = Math.max(2.5, c.height * 3);
  for (const [x, z] of spots) {
    const p = dropPoint(collider, x, z, c.height);
    if (!p || overlaps(collider, c, p.clone().setY(p.y + 0.01))) continue;
    const eye = p.clone().setY(p.y + c.height * 0.7);
    const room = (d: THREE.Vector3) => Math.min(8, rayHit(collider, eye, d, 8) ?? 8);
    const back = room(behind);
    const front = room(ahead);
    const side = Math.min(room(left), room(left.clone().negate()));
    // Something behind within reach keeps the camera inside: a camera ray that runs out through a
    // doorway into open air would look in from outside.
    if (back >= needBehind && back < 8 && front >= c.radius * 3 && side >= c.radius * 1.5) return p;
    const s = Math.min(back, needBehind) * 2 + Math.min(front, 4) + side;
    if (s > score) [score, best] = [s, p];
  }
  return best;
}
